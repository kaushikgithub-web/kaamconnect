import { QuotationScope } from "@prisma/client";
import { env } from "../config/env";
import { logger } from "../config/logger";
import { prisma } from "../lib/prisma";
import { quotationService } from "./quotation.service";

export const DEFAULT_QUOTATION_EXPIRY_BATCH_SIZE = 25;
export const MAX_QUOTATION_EXPIRY_BATCH_SIZE = 50;
export const DEFAULT_QUOTATION_EXPIRY_INTERVAL_MS = 30_000;

export interface QuotationExpiryBatchOptions {
  batchSize?: number;
}

export interface QuotationExpiryBatchResult {
  claimed: number;
  expiredCount: number;
  failedCount: number;
  stoppedOnShutdown: boolean;
  expiredQuotationIds: string[];
}

interface ClaimedExpiredQuotationRow {
  quotationId: string;
  bookingId: string;
  revisionNumber: number;
  quotationScope: QuotationScope;
  customerUserId: string;
  dbNow: Date;
}

type SingleExpiryOutcome =
  | { kind: "NONE" }
  | { kind: "EXPIRED"; quotationId: string }
  | { kind: "SKIPPED"; quotationId: string }
  | { kind: "FAILED"; quotationId: string };

/**
 * Periodically claims expired pending quotations using PostgreSQL clock_timestamp()
 * and transitions each record inside an isolated transaction while enforcing canonical
 * booking -> quotation lock ordering and graceful shutdown draining.
 */
export class QuotationExpirySchedulerService {
  private pollTimer: NodeJS.Timeout | null = null;
  private isTickRunning = false;
  private isShuttingDown = false;
  private activeBatches = new Set<Promise<QuotationExpiryBatchResult>>();

  public isSchedulerShuttingDown(): boolean {
    return this.isShuttingDown;
  }

  public resetLifecycleForRestart(): void {
    this.isShuttingDown = false;
  }

  public async processExpiredBatch(
    options?: QuotationExpiryBatchOptions
  ): Promise<QuotationExpiryBatchResult> {
    if (this.isShuttingDown) {
      return {
        claimed: 0,
        expiredCount: 0,
        failedCount: 0,
        stoppedOnShutdown: true,
        expiredQuotationIds: [],
      };
    }

    const batchPromise = this.runExpiredBatchInternal(options);
    this.activeBatches.add(batchPromise);
    try {
      return await batchPromise;
    } finally {
      this.activeBatches.delete(batchPromise);
    }
  }

  private async runExpiredBatchInternal(
    options?: QuotationExpiryBatchOptions
  ): Promise<QuotationExpiryBatchResult> {
    const rawBatchSize = options?.batchSize ?? DEFAULT_QUOTATION_EXPIRY_BATCH_SIZE;
    const safeBatchSize = Math.max(
      1,
      Math.min(MAX_QUOTATION_EXPIRY_BATCH_SIZE, Math.trunc(rawBatchSize))
    );

    let claimed = 0;
    let expiredCount = 0;
    let failedCount = 0;
    let stoppedOnShutdown = false;
    const expiredQuotationIds: string[] = [];
    const excludedIds: string[] = [];

    for (let i = 0; i < safeBatchSize; i += 1) {
      if (this.isShuttingDown) {
        stoppedOnShutdown = true;
        break;
      }

      const outcome = await this.expireNextEligibleQuotation(excludedIds);
      if (outcome.kind === "NONE") {
        break;
      }

      claimed += 1;
      if (outcome.kind === "EXPIRED") {
        expiredCount += 1;
        expiredQuotationIds.push(outcome.quotationId);
      } else if (outcome.kind === "FAILED") {
        failedCount += 1;
        excludedIds.push(outcome.quotationId);
      } else {
        excludedIds.push(outcome.quotationId);
      }

      if (this.isShuttingDown) {
        stoppedOnShutdown = true;
        break;
      }
    }

    return {
      claimed,
      expiredCount,
      failedCount,
      stoppedOnShutdown,
      expiredQuotationIds,
    };
  }

  private async expireNextEligibleQuotation(
    excludedIds: string[]
  ): Promise<SingleExpiryOutcome> {
    let claimedQuotationId: string | null = null;

    try {
      return await prisma.$transaction(async (tx) => {
        // Canonical lock order matches quotation.service.ts: lock bookings BEFORE quotations.
        const rows =
          excludedIds.length > 0
            ? await tx.$queryRaw<ClaimedExpiredQuotationRow[]>`
                SELECT
                  q."id" AS "quotationId",
                  q."bookingId" AS "bookingId",
                  q."revisionNumber" AS "revisionNumber",
                  q."quotationScope" AS "quotationScope",
                  b."customerId" AS "customerUserId",
                  clock_timestamp() AS "dbNow"
                FROM "bookings" b
                INNER JOIN "quotations" q ON q."bookingId" = b."id"
                WHERE q."status" IN (
                  'PENDING_APPROVAL'::"QuotationStatus",
                  'CLARIFICATION_REQUESTED'::"QuotationStatus"
                )
                  AND q."expiresAt" IS NOT NULL
                  AND q."expiresAt" <= clock_timestamp()
                  AND NOT (q."id" = ANY(${excludedIds}::uuid[]))
                ORDER BY q."expiresAt" ASC, q."createdAt" ASC
                LIMIT 1
                FOR UPDATE OF b, q SKIP LOCKED
              `
            : await tx.$queryRaw<ClaimedExpiredQuotationRow[]>`
                SELECT
                  q."id" AS "quotationId",
                  q."bookingId" AS "bookingId",
                  q."revisionNumber" AS "revisionNumber",
                  q."quotationScope" AS "quotationScope",
                  b."customerId" AS "customerUserId",
                  clock_timestamp() AS "dbNow"
                FROM "bookings" b
                INNER JOIN "quotations" q ON q."bookingId" = b."id"
                WHERE q."status" IN (
                  'PENDING_APPROVAL'::"QuotationStatus",
                  'CLARIFICATION_REQUESTED'::"QuotationStatus"
                )
                  AND q."expiresAt" IS NOT NULL
                  AND q."expiresAt" <= clock_timestamp()
                ORDER BY q."expiresAt" ASC, q."createdAt" ASC
                LIMIT 1
                FOR UPDATE OF b, q SKIP LOCKED
              `;

        const candidate = rows[0];
        if (!candidate) {
          return { kind: "NONE" as const };
        }

        claimedQuotationId = candidate.quotationId;

        const transitioned = await quotationService.expireQuotationInTx(tx, {
          quotationId: candidate.quotationId,
          bookingId: candidate.bookingId,
          revisionNumber: candidate.revisionNumber,
          quotationScope: candidate.quotationScope,
          customerUserId: candidate.customerUserId,
          actorUserId: null,
          reasonOrNote: "Quotation validity expired automatically after deadline.",
          now: candidate.dbNow,
        });

        return transitioned
          ? { kind: "EXPIRED" as const, quotationId: candidate.quotationId }
          : { kind: "SKIPPED" as const, quotationId: candidate.quotationId };
      });
    } catch (err) {
      logger.error(
        { err, quotationId: claimedQuotationId },
        "[QuotationExpiryScheduler] Failed expiring quotation candidate; isolated transaction rolled back"
      );
      if (claimedQuotationId) {
        return { kind: "FAILED" as const, quotationId: claimedQuotationId };
      }
      throw err;
    }
  }

  public startBackgroundLoop(intervalMs = DEFAULT_QUOTATION_EXPIRY_INTERVAL_MS): void {
    this.isShuttingDown = false;
    if (env.NODE_ENV === "test") {
      return;
    }
    if (this.pollTimer) {
      return;
    }

    const safeIntervalMs = Math.max(5_000, Math.min(300_000, Math.trunc(intervalMs)));
    this.pollTimer = setInterval(() => {
      if (this.isTickRunning || this.isShuttingDown) {
        return;
      }
      this.isTickRunning = true;
      this.processExpiredBatch()
        .catch((err) => {
          logger.error({ err }, "[QuotationExpiryScheduler] Error in background expiry tick");
        })
        .finally(() => {
          this.isTickRunning = false;
        });
    }, safeIntervalMs);
    this.pollTimer.unref?.();
    logger.info(
      { intervalMs: safeIntervalMs },
      "[QuotationExpiryScheduler] Quotation expiry scheduler started"
    );
  }

  public async stopBackgroundLoop(timeoutMs = 5_000): Promise<{ drained: boolean }> {
    this.isShuttingDown = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
      logger.info("[QuotationExpiryScheduler] Quotation expiry scheduler timer stopped");
    }

    if (this.activeBatches.size === 0) {
      return { drained: true };
    }

    let timeoutHandle: NodeJS.Timeout | undefined;
    try {
      const raceRes = await Promise.race([
        Promise.allSettled([...this.activeBatches]).then(() => "DRAINED" as const),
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

export const quotationExpirySchedulerService = new QuotationExpirySchedulerService();
