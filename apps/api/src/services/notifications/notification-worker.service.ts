import crypto from "crypto";
import {
  NotificationAttemptOutcome,
  NotificationChannel,
  NotificationDeliveryStatus,
  Prisma,
} from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { env } from "../../config/env";
import { logger } from "../../config/logger";
import { AppError } from "../../types";
import { getNotificationAdapter } from "./adapters/mock-notification-adapters";
import { NotificationDeliveryAdapterError } from "./adapters/notification-adapter.interface";
import { notificationDeviceService } from "./notification-device.service";

interface ClaimedDeliveryRow {
  id: string;
  notificationId: string;
  recipientUserId: string;
  channel: NotificationChannel;
  provider: string;
  idempotencyKey: string;
  attempts: number;
  maxAttempts: number;
  maxRetryUntil: Date;
  lockedAtText: string;
  workerToken: string;
  payloadSnapshot: Prisma.JsonValue;
  createdAt: Date;
}

export interface NotificationWorkerBatchOptions {
  batchSize?: number;
  leaseDurationMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  jitterRatio?: number;
}

export interface NotificationWorkerBatchResult {
  claimed: number;
  delivered: number;
  retryScheduled: number;
  failedPermanent: number;
  deadLettered: number;
  staleLeaseIgnored: number;
  uncertainOutcomes: number;
  releasedOnShutdown: number;
}

export function computeNotificationBackoffMs(params: {
  attemptNumber: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  jitterRatio?: number;
  randomValue?: number;
}): number {
  const baseMs = Math.max(100, params.baseBackoffMs ?? 5_000);
  const maxMs = Math.max(baseMs, params.maxBackoffMs ?? 15 * 60 * 1000);
  const exponent = Math.max(0, params.attemptNumber - 1);
  const rawExponential = Math.min(maxMs, baseMs * Math.pow(2, exponent));
  const ratio = Math.min(0.5, Math.max(0, params.jitterRatio ?? 0.25));
  const rand = typeof params.randomValue === "number" ? params.randomValue : Math.random();
  // Symmetric bounded jitter within [1 - ratio, 1 + ratio], clamped cleanly to [100, maxMs]
  const multiplier = 1 + (rand * 2 - 1) * ratio;
  return Math.min(maxMs, Math.max(100, Math.round(rawExponential * multiplier)));
}

function sanitizeErrorCode(err: unknown): string {
  if (err instanceof NotificationDeliveryAdapterError || err instanceof AppError) {
    return err.code.slice(0, 80);
  }
  return "DELIVERY_EXCEPTION";
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || "Unknown delivery failure");
  return raw
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    .slice(0, 500);
}

const PERMANENT_CRYPTO_ERROR_CODES = new Set<string>([
  "MALFORMED_DEVICE_TOKEN_CIPHERTEXT",
  "DEVICE_TOKEN_DECRYPTION_FAILED",
]);

function extractSnapshotStrings(snapshot: Prisma.JsonValue): {
  title: string;
  body: string;
  emailSubject: string;
  emailBodyHtml: string;
  smsBody: string;
  pushTitle: string;
  pushBody: string;
  deepLink: string | null;
} {
  const obj =
    snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)
      ? (snapshot as Record<string, unknown>)
      : {};
  return {
    title: typeof obj.title === "string" ? obj.title : "KaamConnect Notification",
    body: typeof obj.body === "string" ? obj.body : "",
    emailSubject:
      typeof obj.emailSubject === "string" ? obj.emailSubject : "KaamConnect Notification",
    emailBodyHtml: typeof obj.emailBodyHtml === "string" ? obj.emailBodyHtml : "",
    smsBody: typeof obj.smsBody === "string" ? obj.smsBody : "",
    pushTitle: typeof obj.pushTitle === "string" ? obj.pushTitle : "KaamConnect",
    pushBody: typeof obj.pushBody === "string" ? obj.pushBody : "",
    deepLink: typeof obj.deepLink === "string" ? obj.deepLink : null,
  };
}

export class NotificationWorkerService {
  private pollTimer: NodeJS.Timeout | null = null;
  private isTickRunning = false;
  private isShuttingDown = false;
  private activeBatchPromise: Promise<NotificationWorkerBatchResult> | null = null;

  public isWorkerShuttingDown(): boolean {
    return this.isShuttingDown;
  }

  public resetWorkerLifecycleForRestart(): void {
    this.isShuttingDown = false;
  }

  /**
   * Atomically claims due or lease-expired delivery rows using PostgreSQL
   * `FOR UPDATE OF nd SKIP LOCKED`, issuing a unique workerToken and lease window.
   * First sweeps any expired-lease PROCESSING rows whose retry budget/window is already
   * exhausted directly to DEAD_LETTERED so attempts can never exceed maxAttempts.
   */
  public async claimBatch(
    batchSize = 20,
    leaseDurationMs = 30_000
  ): Promise<ClaimedDeliveryRow[]> {
    if (this.isShuttingDown) {
      return [];
    }

    const safeBatchSize = Math.max(1, Math.min(100, Math.trunc(batchSize)));
    const safeLeaseMs = Math.max(1_000, Math.min(300_000, Math.trunc(leaseDurationMs)));
    const workerToken = crypto.randomUUID();

    return prisma.$transaction(async (tx) => {
      // Sweep expired PROCESSING leases that already hit maxAttempts or maxRetryUntil -> DEAD_LETTERED
      await tx.$executeRaw`
        WITH exhausted_processing AS (
          SELECT nd."id"
          FROM "notification_deliveries" nd
          WHERE nd."status" = 'PROCESSING'::"NotificationDeliveryStatus"
            AND nd."leaseExpiresAt" IS NOT NULL
            AND nd."leaseExpiresAt" <= clock_timestamp()
            AND (nd."attempts" >= nd."maxAttempts" OR nd."maxRetryUntil" <= clock_timestamp())
          FOR UPDATE OF nd SKIP LOCKED
        )
        UPDATE "notification_deliveries" nd
        SET
          "status" = 'DEAD_LETTERED'::"NotificationDeliveryStatus",
          "deadLetteredAt" = clock_timestamp(),
          "lockedAt" = NULL,
          "leaseExpiresAt" = NULL,
          "workerToken" = NULL,
          "lastErrorCode" = COALESCE(nd."lastErrorCode", 'LEASE_EXPIRED_BUDGET_EXHAUSTED'),
          "lastErrorMessage" = COALESCE(
            nd."lastErrorMessage",
            'Delivery worker lease expired after exhausting retry budget'
          ),
          "lastErrorAt" = clock_timestamp(),
          "updatedAt" = clock_timestamp()
        FROM exhausted_processing
        WHERE nd."id" = exhausted_processing."id"
      `;

      const rows = await tx.$queryRaw<ClaimedDeliveryRow[]>`
        WITH candidate_deliveries AS (
          SELECT nd."id"
          FROM "notification_deliveries" nd
          WHERE (
            nd."status" IN ('PENDING'::"NotificationDeliveryStatus", 'RETRY_SCHEDULED'::"NotificationDeliveryStatus")
            AND nd."nextAttemptAt" <= clock_timestamp()
            AND nd."attempts" < nd."maxAttempts"
            AND nd."maxRetryUntil" > clock_timestamp()
          ) OR (
            nd."status" = 'PROCESSING'::"NotificationDeliveryStatus"
            AND nd."leaseExpiresAt" IS NOT NULL
            AND nd."leaseExpiresAt" <= clock_timestamp()
            AND nd."attempts" < nd."maxAttempts"
            AND nd."maxRetryUntil" > clock_timestamp()
          )
          ORDER BY nd."nextAttemptAt" ASC, nd."createdAt" ASC
          LIMIT ${safeBatchSize}
          FOR UPDATE OF nd SKIP LOCKED
        )
        UPDATE "notification_deliveries" nd
        SET
          "status" = 'PROCESSING'::"NotificationDeliveryStatus",
          "attempts" = nd."attempts" + 1,
          "lockedAt" = clock_timestamp(),
          "leaseExpiresAt" = clock_timestamp() + (${safeLeaseMs}::integer * INTERVAL '1 millisecond'),
          "workerToken" = ${workerToken}::uuid,
          "updatedAt" = clock_timestamp()
        FROM candidate_deliveries
        WHERE nd."id" = candidate_deliveries."id"
        RETURNING
          nd."id",
          nd."notificationId",
          nd."recipientUserId",
          nd."channel",
          nd."provider",
          nd."idempotencyKey",
          nd."attempts",
          nd."maxAttempts",
          nd."maxRetryUntil",
          nd."lockedAt"::text AS "lockedAtText",
          nd."workerToken"::text AS "workerToken",
          nd."payloadSnapshot",
          nd."createdAt"
      `;
      return rows;
    });
  }

  private async releaseUnstartedClaimOnShutdown(row: ClaimedDeliveryRow): Promise<boolean> {
    const released = await prisma.$executeRaw`
      UPDATE "notification_deliveries"
      SET
        "status" = 'PENDING'::"NotificationDeliveryStatus",
        "attempts" = GREATEST(0, "attempts" - 1),
        "lockedAt" = NULL,
        "leaseExpiresAt" = NULL,
        "workerToken" = NULL,
        "updatedAt" = clock_timestamp()
      WHERE "id" = ${row.id}::uuid
        AND "status" = 'PROCESSING'::"NotificationDeliveryStatus"
        AND "workerToken" = ${row.workerToken}::uuid
        AND "attempts" = ${row.attempts}
        AND "lockedAt" = ${row.lockedAtText}::timestamptz
    `;
    return Number(released) > 0;
  }

  public async processPendingBatch(
    options: NotificationWorkerBatchOptions = {}
  ): Promise<NotificationWorkerBatchResult> {
    const emptyResult: NotificationWorkerBatchResult = {
      claimed: 0,
      delivered: 0,
      retryScheduled: 0,
      failedPermanent: 0,
      deadLettered: 0,
      staleLeaseIgnored: 0,
      uncertainOutcomes: 0,
      releasedOnShutdown: 0,
    };

    if (this.isShuttingDown) {
      return emptyResult;
    }

    const batchPromise = (async () => {
      const claimed = await this.claimBatch(
        options.batchSize ?? 20,
        options.leaseDurationMs ?? 30_000
      );
      const result: NotificationWorkerBatchResult = {
        ...emptyResult,
        claimed: claimed.length,
      };

      for (let i = 0; i < claimed.length; i += 1) {
        const row = claimed[i];
        if (this.isShuttingDown) {
          const released = await this.releaseUnstartedClaimOnShutdown(row);
          if (released) {
            result.releasedOnShutdown += 1;
          }
          continue;
        }

        const execResult = await this.executeClaimedDeliveryDetailed(row, options);
        if (execResult.uncertainOutcome) {
          result.uncertainOutcomes += 1;
        }
        if (execResult.outcome === NotificationAttemptOutcome.DELIVERED) result.delivered += 1;
        else if (execResult.outcome === NotificationAttemptOutcome.RETRY_SCHEDULED)
          result.retryScheduled += 1;
        else if (execResult.outcome === NotificationAttemptOutcome.FAILED)
          result.failedPermanent += 1;
        else if (execResult.outcome === NotificationAttemptOutcome.DEAD_LETTERED)
          result.deadLettered += 1;
        else if (execResult.outcome === NotificationAttemptOutcome.STALE_LEASE_IGNORED)
          result.staleLeaseIgnored += 1;
        else if (execResult.outcome === NotificationAttemptOutcome.DELIVERY_UNCERTAIN) {
          if (execResult.nextStatus === NotificationDeliveryStatus.DEAD_LETTERED) {
            result.deadLettered += 1;
          } else {
            result.retryScheduled += 1;
          }
        }
      }

      return result;
    })();

    this.activeBatchPromise = batchPromise;
    try {
      return await batchPromise;
    } finally {
      if (this.activeBatchPromise === batchPromise) {
        this.activeBatchPromise = null;
      }
    }
  }

  public async executeClaimedDelivery(
    claimed: ClaimedDeliveryRow,
    options: NotificationWorkerBatchOptions = {}
  ): Promise<NotificationAttemptOutcome> {
    const detailed = await this.executeClaimedDeliveryDetailed(claimed, options);
    return detailed.outcome;
  }

  private async executeClaimedDeliveryDetailed(
    claimed: ClaimedDeliveryRow,
    options: NotificationWorkerBatchOptions = {}
  ): Promise<{
    outcome: NotificationAttemptOutcome;
    nextStatus: NotificationDeliveryStatus;
    uncertainOutcome: boolean;
  }> {
    const startedAt = Date.now();

    // Pre-dispatch lease validity guard: if lease expired or was already fenced/stolen, do not invoke external adapter
    const activeLeaseRows = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT nd."id"
      FROM "notification_deliveries" nd
      WHERE nd."id" = ${claimed.id}::uuid
        AND nd."status" = 'PROCESSING'::"NotificationDeliveryStatus"
        AND nd."workerToken" = ${claimed.workerToken}::uuid
        AND nd."attempts" = ${claimed.attempts}
        AND nd."lockedAt" = ${claimed.lockedAtText}::timestamptz
        AND (nd."leaseExpiresAt" IS NULL OR nd."leaseExpiresAt" > clock_timestamp())
    `;

    if (activeLeaseRows.length === 0) {
      await prisma.notificationDeliveryAttempt.create({
        data: {
          deliveryId: claimed.id,
          attemptNumber: claimed.attempts,
          workerToken: claimed.workerToken,
          channel: claimed.channel,
          provider: claimed.provider,
          outcome: NotificationAttemptOutcome.STALE_LEASE_IGNORED,
          uncertainOutcome: false,
          errorCode: "STALE_LEASE_IGNORED",
          errorMessage: "Worker lease expired or was reclaimed prior to dispatch execution",
          durationMs: Math.max(0, Date.now() - startedAt),
          attemptedAt: new Date(),
        },
      });
      return {
        outcome: NotificationAttemptOutcome.STALE_LEASE_IGNORED,
        nextStatus: NotificationDeliveryStatus.PROCESSING,
        uncertainOutcome: false,
      };
    }

    const recipient = await prisma.user.findUnique({
      where: { id: claimed.recipientUserId },
      select: {
        email: true,
        phone: true,
        deletedAt: true,
      },
    });
    const activeDeviceCount =
      claimed.channel === NotificationChannel.PUSH
        ? await prisma.notificationDevice.count({
            where: { userId: claimed.recipientUserId, isActive: true, revokedAt: null },
          })
        : 0;

    const snap = extractSnapshotStrings(claimed.payloadSnapshot);
    const adapter = getNotificationAdapter(claimed.channel);

    let successExtId: string | null = null;
    let successProvider = claimed.provider;
    let errCode: string | null = null;
    let errMessage: string | null = null;
    let isRetryable = true;
    let isUncertainOutcome = false;

    try {
      if (!recipient || recipient.deletedAt) {
        throw new NotificationDeliveryAdapterError(
          "RECIPIENT_ACCOUNT_DELETED",
          "Recipient account is deleted or missing",
          false,
          false
        );
      }

      const res = await adapter.deliver({
        deliveryId: claimed.id,
        notificationId: claimed.notificationId,
        recipientUserId: claimed.recipientUserId,
        channel: claimed.channel,
        idempotencyKey: claimed.idempotencyKey,
        attemptNumber: claimed.attempts,
        title: snap.title,
        body: snap.body,
        emailSubject: snap.emailSubject,
        emailBodyHtml: snap.emailBodyHtml,
        smsBody: snap.smsBody,
        pushTitle: snap.pushTitle,
        pushBody: snap.pushBody,
        deepLink: snap.deepLink,
        recipientEmail: recipient.email,
        recipientPhone: recipient.phone,
        activeDeviceCount,
        ...(claimed.channel === NotificationChannel.PUSH
          ? {
              resolvePushTargets: () =>
                notificationDeviceService.resolveActivePushTargetsForDelivery(
                  claimed.recipientUserId
                ),
            }
          : {}),
      });

      successExtId = res.externalMessageId;
      successProvider = res.provider;
    } catch (err) {
      errCode = sanitizeErrorCode(err);
      errMessage = sanitizeErrorMessage(err);
      if (err instanceof NotificationDeliveryAdapterError) {
        isRetryable = err.retryable;
        isUncertainOutcome = err.uncertainOutcome;
      } else if (err instanceof AppError) {
        isRetryable = !PERMANENT_CRYPTO_ERROR_CODES.has(err.code);
        isUncertainOutcome = false;
      } else {
        isRetryable = true;
        isUncertainOutcome = false;
      }
    }

    const durationMs = Math.max(0, Date.now() - startedAt);
    const now = new Date();

    let nextStatus: NotificationDeliveryStatus;
    let attemptOutcome: NotificationAttemptOutcome;
    let nextAttemptAt: Date | null = null;
    let deadLetteredAt: Date | null = null;
    let deliveredAt: Date | null = null;
    let persistedUncertainFlag = false;

    if (successExtId) {
      nextStatus = NotificationDeliveryStatus.DELIVERED;
      attemptOutcome = NotificationAttemptOutcome.DELIVERED;
      deliveredAt = now;
      persistedUncertainFlag = false;
    } else if (isUncertainOutcome) {
      // Provider timeout/uncertain transmission outcome must NEVER be marked as guaranteed failure (FAILED).
      persistedUncertainFlag = true;
      attemptOutcome = NotificationAttemptOutcome.DELIVERY_UNCERTAIN;
      if (
        !isRetryable ||
        claimed.attempts >= claimed.maxAttempts ||
        now.getTime() >= new Date(claimed.maxRetryUntil).getTime()
      ) {
        nextStatus = NotificationDeliveryStatus.DEAD_LETTERED;
        deadLetteredAt = now;
      } else {
        const backoffMs = computeNotificationBackoffMs({
          attemptNumber: claimed.attempts,
          baseBackoffMs: options.baseBackoffMs,
          maxBackoffMs: options.maxBackoffMs,
          jitterRatio: options.jitterRatio,
        });
        nextStatus = NotificationDeliveryStatus.RETRY_SCHEDULED;
        nextAttemptAt = new Date(now.getTime() + backoffMs);
      }
    } else if (!isRetryable) {
      nextStatus = NotificationDeliveryStatus.FAILED;
      attemptOutcome = NotificationAttemptOutcome.FAILED;
    } else if (
      claimed.attempts >= claimed.maxAttempts ||
      now.getTime() >= new Date(claimed.maxRetryUntil).getTime()
    ) {
      nextStatus = NotificationDeliveryStatus.DEAD_LETTERED;
      attemptOutcome = NotificationAttemptOutcome.DEAD_LETTERED;
      deadLetteredAt = now;
    } else {
      const backoffMs = computeNotificationBackoffMs({
        attemptNumber: claimed.attempts,
        baseBackoffMs: options.baseBackoffMs,
        maxBackoffMs: options.maxBackoffMs,
        jitterRatio: options.jitterRatio,
      });
      nextStatus = NotificationDeliveryStatus.RETRY_SCHEDULED;
      attemptOutcome = NotificationAttemptOutcome.RETRY_SCHEDULED;
      nextAttemptAt = new Date(now.getTime() + backoffMs);
    }

    // Fence final state transition strictly on id + PROCESSING + workerToken + attempts + lockedAt
    const recordedOutcome = await prisma.$transaction(async (tx) => {
      const updatedRows = await tx.$executeRaw`
        UPDATE "notification_deliveries"
        SET
          "status" = ${nextStatus}::"NotificationDeliveryStatus",
          "provider" = ${successProvider},
          "uncertainOutcome" = ${persistedUncertainFlag},
          "lockedAt" = NULL,
          "leaseExpiresAt" = NULL,
          "workerToken" = NULL,
          "nextAttemptAt" = COALESCE(${nextAttemptAt}::timestamptz, "nextAttemptAt"),
          "lastErrorCode" = ${errCode},
          "lastErrorMessage" = ${errMessage},
          "lastErrorAt" = CASE WHEN ${errCode !== null} THEN ${now}::timestamptz ELSE "lastErrorAt" END,
          "externalMessageId" = COALESCE(${successExtId}, "externalMessageId"),
          "deliveredAt" = COALESCE(${deliveredAt}::timestamptz, "deliveredAt"),
          "deadLetteredAt" = COALESCE(${deadLetteredAt}::timestamptz, "deadLetteredAt"),
          "updatedAt" = clock_timestamp()
        WHERE "id" = ${claimed.id}::uuid
          AND "status" = 'PROCESSING'::"NotificationDeliveryStatus"
          AND "workerToken" = ${claimed.workerToken}::uuid
          AND "attempts" = ${claimed.attempts}
          AND "lockedAt" = ${claimed.lockedAtText}::timestamptz
      `;

      const finalOutcome =
        updatedRows === 0
          ? NotificationAttemptOutcome.STALE_LEASE_IGNORED
          : attemptOutcome;

      const finalAttemptUncertain =
        finalOutcome === NotificationAttemptOutcome.STALE_LEASE_IGNORED
          ? false
          : persistedUncertainFlag;

      await tx.notificationDeliveryAttempt.create({
        data: {
          deliveryId: claimed.id,
          attemptNumber: claimed.attempts,
          workerToken: claimed.workerToken,
          channel: claimed.channel,
          provider: successProvider,
          outcome: finalOutcome,
          uncertainOutcome: finalAttemptUncertain,
          errorCode:
            finalOutcome === NotificationAttemptOutcome.STALE_LEASE_IGNORED
              ? "STALE_LEASE_IGNORED"
              : errCode,
          errorMessage:
            finalOutcome === NotificationAttemptOutcome.STALE_LEASE_IGNORED
              ? "Worker lease expired and was reclaimed before completion could commit"
              : errMessage,
          externalMessageId: successExtId,
          durationMs,
          attemptedAt: now,
        },
      });

      if (finalOutcome === NotificationAttemptOutcome.STALE_LEASE_IGNORED) {
        logger.warn(
          {
            deliveryId: claimed.id,
            workerToken: claimed.workerToken,
            attempts: claimed.attempts,
          },
          "[NotificationWorker] Stale lease fenced cleanly without overwriting newer claim"
        );
      }

      return finalOutcome;
    });

    return {
      outcome: recordedOutcome,
      nextStatus,
      uncertainOutcome:
        recordedOutcome === NotificationAttemptOutcome.STALE_LEASE_IGNORED
          ? false
          : persistedUncertainFlag,
    };
  }

  public startBackgroundLoop(intervalMs = 5_000): void {
    this.isShuttingDown = false;
    if (env.NODE_ENV === "test") {
      return;
    }
    if (this.pollTimer) {
      return;
    }
    this.pollTimer = setInterval(() => {
      if (this.isTickRunning || this.isShuttingDown) return;
      this.isTickRunning = true;
      this.processPendingBatch()
        .catch((err) => {
          logger.error({ err }, "[NotificationWorker] Error in background poll tick");
        })
        .finally(() => {
          this.isTickRunning = false;
        });
    }, intervalMs);
    this.pollTimer.unref?.();
    logger.info({ intervalMs }, "[NotificationWorker] Durable outbox worker started");
  }

  public async stopBackgroundLoop(timeoutMs = 5_000): Promise<{ drained: boolean }> {
    this.isShuttingDown = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
      logger.info("[NotificationWorker] Durable outbox worker timer stopped");
    }

    if (!this.activeBatchPromise) {
      return { drained: true };
    }

    let timeoutHandle: NodeJS.Timeout | undefined;
    try {
      const raceRes = await Promise.race([
        this.activeBatchPromise.then(() => "DRAINED" as const),
        new Promise<"TIMEOUT">((resolve) => {
          timeoutHandle = setTimeout(() => resolve("TIMEOUT"), timeoutMs);
          timeoutHandle.unref?.();
        }),
      ]);
      return { drained: raceRes === "DRAINED" };
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }
}

export const notificationWorkerService = new NotificationWorkerService();
