import crypto from "crypto";
import { InvitationStatus, OutboxStatus, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { getEmailProvider } from "./email";
import { logger } from "../config/logger";
import {
  decryptOutboxInvitationToken,
  encryptOutboxInvitationToken,
} from "../utils/outbox-crypto";

export interface DispatchInvitationOutboxResult {
  delivered: boolean;
  deliveryStatus: "DELIVERED" | "FAILED" | "SKIPPED_DUPLICATE";
  attempts: number;
  error?: string;
}

function sanitizeErrorMessage(err: unknown, rawToken?: string): string {
  let raw = err instanceof Error ? err.message : String(err || "Unknown email delivery error");
  if (rawToken) {
    raw = raw.split(rawToken).join("[REDACTED]");
  }
  return raw.slice(0, 500);
}

function buildInvitationUrl(rawToken: string): string {
  const baseUrl = (env.ADMIN_FRONTEND_URL || env.FRONTEND_URL).replace(/\/$/, "");
  return `${baseUrl}/admin/accept-invitation?token=${encodeURIComponent(rawToken)}`;
}

export class AdminInvitationOutboxService {
  /**
   * Enqueues a durable outbox record atomically inside the caller's Prisma transaction.
   * Encrypts rawToken with AES-256-GCM bound to (outboxId, invitationId) via AAD.
   */
  public async enqueueInTx(
    tx: Prisma.TransactionClient,
    params: { invitationId: string; recipientEmail: string; rawToken: string; maxAttempts?: number }
  ) {
    const outboxId = crypto.randomUUID();
    const sealed = encryptOutboxInvitationToken({
      rawToken: params.rawToken,
      outboxId,
      invitationId: params.invitationId,
    });

    return tx.adminInvitationOutbox.create({
      data: {
        id: outboxId,
        invitationId: params.invitationId,
        recipientEmail: params.recipientEmail,
        idempotencyKey: `admin-invite:${params.invitationId}`,
        encryptedToken: sealed.encryptedToken,
        tokenIv: sealed.tokenIv,
        tokenAuthTag: sealed.tokenAuthTag,
        tokenKeyVersion: sealed.tokenKeyVersion,
        status: OutboxStatus.PENDING,
        attempts: 0,
        maxAttempts: params.maxAttempts ?? 3,
      },
    });
  }

  /**
   * Marks an outbox item permanently FAILED (guarded by lease ownership if provided),
   * scrubs encrypted token material, and revokes a staged replacement invitation (if any).
   */
  private async markPermanentFailure(params: {
    outboxId: string;
    invitationId: string;
    replacesInvitationId: string | null;
    error: string;
    expectedAttempts?: number;
    expectedLockedAtText?: string;
  }): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      const updatedCount =
        params.expectedAttempts !== undefined && params.expectedLockedAtText !== undefined
          ? await tx.$executeRaw`
              UPDATE public."admin_invitation_outbox"
              SET "status" = 'FAILED'::public."OutboxStatus",
                  "leaseExpiresAt" = NULL,
                  "nextRetryAt" = NULL,
                  "lastError" = ${params.error},
                  "encryptedToken" = NULL,
                  "tokenIv" = NULL,
                  "tokenAuthTag" = NULL,
                  "tokenKeyVersion" = NULL,
                  "updatedAt" = pg_catalog.clock_timestamp()
              WHERE "id" = ${params.outboxId}::uuid
                AND "status" = 'PROCESSING'::public."OutboxStatus"
                AND "attempts" = ${params.expectedAttempts}
                AND "lockedAt" = ${params.expectedLockedAtText}::timestamptz(6)
            `
          : await tx.$executeRaw`
              UPDATE public."admin_invitation_outbox"
              SET "status" = 'FAILED'::public."OutboxStatus",
                  "leaseExpiresAt" = NULL,
                  "nextRetryAt" = NULL,
                  "lastError" = ${params.error},
                  "encryptedToken" = NULL,
                  "tokenIv" = NULL,
                  "tokenAuthTag" = NULL,
                  "tokenKeyVersion" = NULL,
                  "updatedAt" = pg_catalog.clock_timestamp()
              WHERE "id" = ${params.outboxId}::uuid
            `;

      if (updatedCount === 0) {
        return false;
      }

      if (params.replacesInvitationId) {
        await tx.$executeRaw`
          UPDATE public."admin_invitations"
          SET "status" = 'REVOKED'::public."InvitationStatus",
              "isRevoked" = true,
              "isActive" = false,
              "revokedAt" = pg_catalog.clock_timestamp()
          WHERE "id" = ${params.invitationId}::uuid
            AND "status" = 'PENDING'::public."InvitationStatus"
        `;
      }

      return true;
    });
  }

  /**
   * Finalizes an in-flight PROCESSING claim as DELIVERED only if this worker still owns the lease
   * (matching status = PROCESSING, attempts, and lockedAt).
   */
  public async finalizeDeliveredWithLeaseCheck(params: {
    outboxId: string;
    invitationId: string;
    replacesInvitationId: string | null;
    expectedAttempts: number;
    expectedLockedAtText: string;
  }): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      const updatedCount = await tx.$executeRaw`
        UPDATE public."admin_invitation_outbox"
        SET "status" = 'DELIVERED'::public."OutboxStatus",
            "deliveredAt" = pg_catalog.clock_timestamp(),
            "leaseExpiresAt" = NULL,
            "nextRetryAt" = NULL,
            "lastError" = NULL,
            "encryptedToken" = NULL,
            "tokenIv" = NULL,
            "tokenAuthTag" = NULL,
            "tokenKeyVersion" = NULL,
            "updatedAt" = pg_catalog.clock_timestamp()
        WHERE "id" = ${params.outboxId}::uuid
          AND "status" = 'PROCESSING'::public."OutboxStatus"
          AND "attempts" = ${params.expectedAttempts}
          AND "lockedAt" = ${params.expectedLockedAtText}::timestamptz(6)
      `;

      if (updatedCount === 0) {
        return false;
      }

      if (params.replacesInvitationId) {
        const oldRows = await tx.$queryRaw<
          Array<{ id: string; status: string; isRevoked: boolean }>
        >`
          SELECT "id", "status"::text AS status, "isRevoked"
          FROM public."admin_invitations"
          WHERE "id" = ${params.replacesInvitationId}::uuid
          FOR UPDATE
        `;
        const oldInv = oldRows[0];

        if (oldInv && oldInv.status === "PENDING" && !oldInv.isRevoked) {
          await tx.$executeRaw`
            UPDATE public."admin_invitations"
            SET "status" = 'REVOKED'::public."InvitationStatus",
                "isRevoked" = true,
                "revokedAt" = pg_catalog.clock_timestamp()
            WHERE "id" = ${oldInv.id}::uuid
              AND "status" = 'PENDING'::public."InvitationStatus"
          `;
          await tx.$executeRaw`
            UPDATE public."admin_invitations"
            SET "isActive" = true
            WHERE "id" = ${params.invitationId}::uuid
          `;
        } else {
          await tx.$executeRaw`
            UPDATE public."admin_invitations"
            SET "status" = 'REVOKED'::public."InvitationStatus",
                "isRevoked" = true,
                "isActive" = false,
                "revokedAt" = pg_catalog.clock_timestamp()
            WHERE "id" = ${params.invitationId}::uuid
              AND "status" = 'PENDING'::public."InvitationStatus"
          `;
        }
      }

      return true;
    });
  }

  /**
   * Dispatches an outbox item by ID using durable encrypted payload, atomic lease claiming,
   * bounded retries, and atomic replacement activation on delivery.
   */
  public async dispatchById(outboxId: string): Promise<DispatchInvitationOutboxResult> {
    let lastError = "Email delivery failed";

    for (let cycle = 0; cycle < 3; cycle++) {
      const claimedRows = await prisma.$queryRaw<
        Array<{
          id: string;
          invitationId: string;
          recipientEmail: string;
          idempotencyKey: string;
          encryptedToken: string | null;
          tokenIv: string | null;
          tokenAuthTag: string | null;
          tokenKeyVersion: string | null;
          attempts: number;
          maxAttempts: number;
          lockedAtText: string;
        }>
      >`
        UPDATE public."admin_invitation_outbox"
        SET "status" = 'PROCESSING'::public."OutboxStatus",
            "attempts" = "attempts" + 1,
            "lockedAt" = pg_catalog.clock_timestamp(),
            "leaseExpiresAt" = pg_catalog.clock_timestamp() + interval '30 seconds',
            "updatedAt" = pg_catalog.clock_timestamp()
        WHERE "id" = ${outboxId}::uuid
          AND "attempts" < "maxAttempts"
          AND (
            ("status" = 'PENDING'::public."OutboxStatus" AND ("nextRetryAt" IS NULL OR "nextRetryAt" <= pg_catalog.clock_timestamp()))
            OR ("status" = 'PROCESSING'::public."OutboxStatus" AND "leaseExpiresAt" <= pg_catalog.clock_timestamp())
          )
        RETURNING "id", "invitationId", "recipientEmail", "idempotencyKey",
                  "encryptedToken", "tokenIv", "tokenAuthTag", "tokenKeyVersion",
                  "attempts", "maxAttempts", "lockedAt"::text AS "lockedAtText"
      `;

      const claimed = claimedRows[0];
      if (!claimed) {
        const existing = await prisma.adminInvitationOutbox.findUnique({
          where: { id: outboxId },
          select: { status: true, attempts: true, lastError: true },
        });
        if (existing?.status === OutboxStatus.DELIVERED) {
          return {
            delivered: true,
            deliveryStatus: "SKIPPED_DUPLICATE",
            attempts: existing.attempts,
          };
        }
        return {
          delivered: false,
          deliveryStatus: existing?.status === OutboxStatus.FAILED ? "FAILED" : "SKIPPED_DUPLICATE",
          attempts: existing?.attempts ?? 0,
          error: existing?.lastError ?? undefined,
        };
      }

      const invitation = await prisma.adminInvitation.findUnique({
        where: { id: claimed.invitationId },
        select: {
          id: true,
          email: true,
          fullName: true,
          assignedRole: true,
          department: true,
          expiresAt: true,
          status: true,
          isRevoked: true,
          replacesInvitationId: true,
        },
      });

      if (!invitation || invitation.status !== InvitationStatus.PENDING || invitation.isRevoked) {
        const msg = "Associated invitation is no longer pending";
        await this.markPermanentFailure({
          outboxId: claimed.id,
          invitationId: claimed.invitationId,
          replacesInvitationId: invitation?.replacesInvitationId ?? null,
          error: msg,
          expectedAttempts: claimed.attempts,
          expectedLockedAtText: claimed.lockedAtText,
        });
        return { delivered: false, deliveryStatus: "FAILED", attempts: claimed.attempts, error: msg };
      }

      // Decrypt token only inside authorized dispatcher; fail closed on crypto errors
      let rawToken: string;
      try {
        rawToken = decryptOutboxInvitationToken({
          encryptedToken: claimed.encryptedToken,
          tokenIv: claimed.tokenIv,
          tokenAuthTag: claimed.tokenAuthTag,
          tokenKeyVersion: claimed.tokenKeyVersion,
          outboxId: claimed.id,
          invitationId: claimed.invitationId,
        });
      } catch (cryptoErr) {
        const msg = sanitizeErrorMessage(cryptoErr);
        await this.markPermanentFailure({
          outboxId: claimed.id,
          invitationId: claimed.invitationId,
          replacesInvitationId: invitation.replacesInvitationId,
          error: msg,
          expectedAttempts: claimed.attempts,
          expectedLockedAtText: claimed.lockedAtText,
        });
        return { delivered: false, deliveryStatus: "FAILED", attempts: claimed.attempts, error: msg };
      }

      try {
        // Enforce 10s email delivery timeout (strictly below 30s lease duration)
        const res = await Promise.race([
          getEmailProvider().sendAdminInvitation({
            email: invitation.email,
            fullName: invitation.fullName,
            assignedRole: invitation.assignedRole,
            department: invitation.department,
            invitationToken: rawToken,
            invitationUrl: buildInvitationUrl(rawToken),
            expiresAt: invitation.expiresAt,
            idempotencyKey: claimed.idempotencyKey,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Email provider request timed out (10s)")), 10_000)
          ),
        ]);

        if (res?.success) {
          const finalized = await this.finalizeDeliveredWithLeaseCheck({
            outboxId: claimed.id,
            invitationId: invitation.id,
            replacesInvitationId: invitation.replacesInvitationId,
            expectedAttempts: claimed.attempts,
            expectedLockedAtText: claimed.lockedAtText,
          });

          if (!finalized) {
            return {
              delivered: false,
              deliveryStatus: "SKIPPED_DUPLICATE",
              attempts: claimed.attempts,
              error: "Lease lost to another worker before finalization",
            };
          }

          return {
            delivered: true,
            deliveryStatus: "DELIVERED",
            attempts: claimed.attempts,
          };
        }

        lastError = sanitizeErrorMessage(res?.error || "Email provider returned failure", rawToken);
      } catch (err) {
        lastError = sanitizeErrorMessage(err, rawToken);
      }

      const exhausted = claimed.attempts >= claimed.maxAttempts;
      if (exhausted) {
        await this.markPermanentFailure({
          outboxId: claimed.id,
          invitationId: claimed.invitationId,
          replacesInvitationId: invitation.replacesInvitationId,
          error: lastError,
          expectedAttempts: claimed.attempts,
          expectedLockedAtText: claimed.lockedAtText,
        });

        logger.warn(
          { outboxId: claimed.id, attempts: claimed.attempts, status: "FAILED" },
          "Admin invitation email delivery permanently failed"
        );

        return {
          delivered: false,
          deliveryStatus: "FAILED",
          attempts: claimed.attempts,
          error: lastError,
        };
      }

      await prisma.$executeRaw`
        UPDATE public."admin_invitation_outbox"
        SET "status" = 'PENDING'::public."OutboxStatus",
            "leaseExpiresAt" = NULL,
            "lastError" = ${lastError},
            "nextRetryAt" = pg_catalog.clock_timestamp() + interval '50 milliseconds',
            "updatedAt" = pg_catalog.clock_timestamp()
        WHERE "id" = ${claimed.id}::uuid
          AND "status" = 'PROCESSING'::public."OutboxStatus"
          AND "attempts" = ${claimed.attempts}
          AND "lockedAt" = ${claimed.lockedAtText}::timestamptz(6)
      `;

      logger.warn(
        { outboxId: claimed.id, attempt: claimed.attempts, maxAttempts: claimed.maxAttempts },
        "Admin invitation email delivery attempt failed; scheduled retry"
      );

      await new Promise((resolve) => setTimeout(resolve, 60));
    }

    return {
      delivered: false,
      deliveryStatus: "FAILED",
      attempts: 3,
      error: lastError,
    };
  }

  /**
   * Recovers and dispatches pending or abandoned (lease-expired) outbox items after process restart.
   */
  public async recoverAndDispatchPending(limit = 10): Promise<DispatchInvitationOutboxResult[]> {
    const candidates = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM public."admin_invitation_outbox"
      WHERE "attempts" < "maxAttempts"
        AND (
          ("status" = 'PENDING'::public."OutboxStatus" AND ("nextRetryAt" IS NULL OR "nextRetryAt" <= pg_catalog.clock_timestamp()))
          OR ("status" = 'PROCESSING'::public."OutboxStatus" AND "leaseExpiresAt" <= pg_catalog.clock_timestamp())
        )
      ORDER BY "createdAt" ASC
      LIMIT ${limit}
    `;

    const results: DispatchInvitationOutboxResult[] = [];
    for (const row of candidates) {
      results.push(await this.dispatchById(row.id));
    }
    return results;
  }
}

export const adminInvitationOutboxService = new AdminInvitationOutboxService();
