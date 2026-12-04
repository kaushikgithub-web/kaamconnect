import crypto from "crypto";
import { CommissionStatus, Currency, Prisma, SettlementStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { executeFinancialIdempotentOperation } from "../utils/financial-idempotency";
import { paiseToDecimalString } from "../utils/money";
import { AdminActorContext, PaginationQuery } from "./admin-directory.service";
import { RequestMeta } from "./admin-auth.service";
import { appendAdminAuditLog } from "./admin-audit.service";
import { financialLedgerService } from "./financial-ledger.service";
import { notificationPublisherService } from "./notifications";

export const SETTLEMENT_TRANSITION_MATRIX: Record<SettlementStatus, ReadonlySet<SettlementStatus>> = {
  [SettlementStatus.UNSETTLED]: new Set([]),
  [SettlementStatus.READY_FOR_SETTLEMENT]: new Set([]),
  [SettlementStatus.ON_HOLD]: new Set([]),
  [SettlementStatus.REQUESTED]: new Set([
    SettlementStatus.APPROVED,
    SettlementStatus.REJECTED,
    SettlementStatus.CANCELLED,
  ]),
  [SettlementStatus.APPROVED]: new Set([
    SettlementStatus.PROCESSING,
    SettlementStatus.SETTLED,
    SettlementStatus.FAILED,
    SettlementStatus.REJECTED,
  ]),
  [SettlementStatus.PROCESSING]: new Set([
    SettlementStatus.SETTLED,
    SettlementStatus.FAILED,
  ]),
  [SettlementStatus.FAILED]: new Set([
    SettlementStatus.PROCESSING,
    SettlementStatus.SETTLED,
    SettlementStatus.REJECTED,
  ]),
  [SettlementStatus.SETTLED]: new Set([]),
  [SettlementStatus.REJECTED]: new Set([]),
  [SettlementStatus.CANCELLED]: new Set([]),
};

export function assertSettlementTransitionAllowed(
  fromStatus: SettlementStatus,
  toStatus: SettlementStatus
): void {
  const allowed = SETTLEMENT_TRANSITION_MATRIX[fromStatus];
  if (!allowed || !allowed.has(toStatus)) {
    throw new AppError(
      `Invalid settlement state transition from ${fromStatus} to ${toStatus}.`,
      409,
      "INVALID_SETTLEMENT_TRANSITION",
      true,
      { fromStatus, toStatus }
    );
  }
}

function generateSettlementReference(): string {
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `STL-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

function isUniqueConstraintError(err: unknown): boolean {
  return Boolean(err) && typeof err === "object" && (err as { code?: string }).code === "P2002";
}

export class SettlementService {
  // ==========================================
  // Provider Financial & Settlement Views
  // ==========================================

  public async getProviderEarningsSummary(providerId: string) {
    return financialLedgerService.getProviderBalanceSummary(prisma, providerId);
  }

  public async listProviderEarnings(
    providerId: string,
    query: PaginationQuery & { status?: CommissionStatus }
  ) {
    const where: Prisma.CommissionWhereInput = {
      providerId,
      ...(query.status ? { status: query.status } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.commission.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          bookingId: true,
          settlementId: true,
          currency: true,
          grossAmount: true,
          grossAmountPaise: true,
          commissionRate: true,
          commissionRateBps: true,
          commissionAmount: true,
          commissionAmountPaise: true,
          netProviderEarnings: true,
          netProviderEarningsPaise: true,
          status: true,
          eligibleAt: true,
          eligibilityHoldReason: true,
          calculatedAt: true,
          booking: {
            select: {
              id: true,
              bookingReference: true,
              status: true,
              serviceNameSnapshotEn: true,
              completedAt: true,
            },
          },
        },
      }),
      prisma.commission.count({ where }),
    ]);

    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  public async listProviderSettlements(
    providerId: string,
    query: PaginationQuery & { status?: SettlementStatus }
  ) {
    const where: Prisma.SettlementWhereInput = {
      providerId,
      ...(query.status ? { status: query.status } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.settlement.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          settlementReference: true,
          currency: true,
          totalAmount: true,
          amountPaise: true,
          status: true,
          payoutMethod: true,
          payoutUpiId: true,
          payoutTransactionId: true,
          approvedAt: true,
          rejectedAt: true,
          rejectionReason: true,
          settledAt: true,
          failedAt: true,
          failureReason: true,
          retryCount: true,
          createdAt: true,
        },
      }),
      prisma.settlement.count({ where }),
    ]);

    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  public async getProviderSettlement(providerId: string, settlementId: string) {
    const settlement = await prisma.settlement.findUnique({
      where: { id: settlementId },
      select: {
        id: true,
        settlementReference: true,
        providerId: true,
        currency: true,
        totalAmount: true,
        amountPaise: true,
        status: true,
        payoutMethod: true,
        payoutUpiId: true,
        payoutTransactionId: true,
        approvedAt: true,
        rejectedAt: true,
        rejectionReason: true,
        settledAt: true,
        failedAt: true,
        failureReason: true,
        retryCount: true,
        createdAt: true,
      },
    });

    if (!settlement) {
      throw new AppError("Settlement not found.", 404, "SETTLEMENT_NOT_FOUND");
    }
    if (settlement.providerId !== providerId) {
      throw new AppError("Access denied to this settlement record.", 403, "FORBIDDEN");
    }
    return settlement;
  }

  /**
   * Provider submits a settlement request. Locks the ProviderProfile row to serialize
   * concurrent balance checks and immediately reserves funds in the immutable ledger.
   */
  public async requestSettlement(
    providerUserId: string,
    providerId: string,
    input: {
      amountPaise?: number;
      payoutMethod: "UPI" | "BANK_TRANSFER_REF";
      payoutUpiId?: string;
      idempotencyKey: string;
    }
  ) {
    return prisma.$transaction(async (tx) => {
      return executeFinancialIdempotentOperation(tx, {
        scope: "PROVIDER_SETTLEMENT_REQUEST",
        actorUserId: providerUserId,
        idempotencyKey: input.idempotencyKey,
        requestPayloadForHash: {
          providerId,
          amountPaise: input.amountPaise ?? null,
          payoutMethod: input.payoutMethod,
          payoutUpiId: input.payoutUpiId ?? null,
        },
        resourceType: "SETTLEMENT",
        successStatusCode: 201,
        run: async () => {
          // Lock provider profile row to prevent concurrent settlement double-spend
          const lockedProviders = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id" FROM public."provider_profiles" WHERE "id" = ${providerId}::uuid FOR UPDATE
          `;
          if (!lockedProviders || lockedProviders.length === 0) {
            throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
          }

          const summary = await financialLedgerService.getProviderBalanceSummary(tx, providerId);
          const requestedPaise = input.amountPaise ?? summary.availableSettlementBalancePaise;

          if (!Number.isInteger(requestedPaise) || requestedPaise <= 0) {
            throw new AppError(
              "Requested settlement amount must be a positive integer (or available balance is zero).",
              400,
              "INVALID_SETTLEMENT_AMOUNT"
            );
          }

          if (requestedPaise > summary.availableSettlementBalancePaise) {
            throw new AppError(
              `Requested settlement (${requestedPaise} paise) exceeds available balance (${summary.availableSettlementBalancePaise} paise).`,
              409,
              "INSUFFICIENT_SETTLEMENT_BALANCE"
            );
          }

          const eligibleCommissionCount = await tx.commission.count({
            where: { providerId, status: CommissionStatus.ELIGIBLE_FOR_SETTLEMENT },
          });

          const settlementReference = generateSettlementReference();
          const settlement = await tx.settlement.create({
            data: {
              settlementReference,
              providerId,
              currency: Currency.INR,
              totalAmount: paiseToDecimalString(requestedPaise),
              amountPaise: requestedPaise,
              commissionCount: Math.max(1, eligibleCommissionCount),
              status: SettlementStatus.REQUESTED,
              payoutMethod: input.payoutMethod,
              payoutUpiId: input.payoutUpiId ?? null,
              idempotencyKey: input.idempotencyKey,
              requestedByUserId: providerUserId,
              metadata: {
                availableBalanceAtRequestPaise: summary.availableSettlementBalancePaise,
              },
            },
          });

          await financialLedgerService.postSettlementReservation(tx, {
            settlementId: settlement.id,
            settlementReference: settlement.settlementReference,
            providerId,
            amountPaise: requestedPaise,
            actorUserId: providerUserId,
          });

          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: providerUserId,
            templateKey: "PROVIDER_SETTLEMENT_REQUESTED",
            idempotencyKey: `settlement:${settlement.id}:requested:provider`,
            deepLink: `/provider/settlements/${settlement.id}`,
            variables: {
              settlementCode: settlement.settlementReference,
              amountInr: paiseToDecimalString(requestedPaise),
            },
          });

          await notificationPublisherService.publishForAdminsInTx(tx, {
            templateKey: "ADMIN_SETTLEMENT_REQUESTED",
            requiredAdminPermission: "SETTLEMENTS_READ",
            idempotencyKey: `settlement:${settlement.id}:requested:admin`,
            deepLink: `/admin/settlements/${settlement.id}`,
            variables: {
              settlementCode: settlement.settlementReference,
              amountInr: paiseToDecimalString(requestedPaise),
            },
          });

          return {
            resourceId: settlement.id,
            body: settlement,
          };
        },
      });
    });
  }

  // ==========================================
  // Admin Settlement Queue & Processing
  // ==========================================

  public async listAdminSettlements(
    actor: AdminActorContext,
    query: PaginationQuery & { status?: SettlementStatus; providerId?: string }
  ) {
    assertAdminPermission(actor, AdminPermission.SETTLEMENTS_READ);

    const where: Prisma.SettlementWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.providerId ? { providerId: query.providerId } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.settlement.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          provider: { select: { id: true, fullName: true, tradeCategory: true } },
        },
      }),
      prisma.settlement.count({ where }),
    ]);

    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  public async getAdminSettlement(actor: AdminActorContext, settlementId: string) {
    assertAdminPermission(actor, AdminPermission.SETTLEMENTS_READ);

    const settlement = await prisma.settlement.findUnique({
      where: { id: settlementId },
      include: {
        provider: { select: { id: true, fullName: true, tradeCategory: true, verificationStatus: true } },
        ledgerEntries: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            eventType: true,
            accountType: true,
            direction: true,
            amountPaise: true,
            description: true,
            createdAt: true,
          },
        },
      },
    });
    if (!settlement) {
      throw new AppError("Settlement not found.", 404, "SETTLEMENT_NOT_FOUND");
    }

    const providerBalance = await financialLedgerService.getProviderBalanceSummary(
      prisma,
      settlement.providerId
    );

    return {
      settlement,
      providerBalance,
    };
  }

  private async assertSettlementNotBlockedByDisputeHolds(
    tx: Prisma.TransactionClient,
    providerId: string,
    settlementAmountPaise: number,
    actionLabel: string
  ): Promise<void> {
    const blockState = await financialLedgerService.getSettlementDisputeBlockState(tx, providerId);
    if (settlementAmountPaise > blockState.unencumberedReservedPaise) {
      throw new AppError(
        `Cannot ${actionLabel} settlement (${settlementAmountPaise} paise): only ${Math.max(0, blockState.unencumberedReservedPaise)} paise of reserved balance is unencumbered due to active disputes or pending refunds (${blockState.activeReasons.join(", ") || "balance deficit"}).`,
        409,
        "SETTLEMENT_DISPUTE_HOLD_ACTIVE",
        true,
        {
          settlementAmountPaise,
          unencumberedReservedPaise: blockState.unencumberedReservedPaise,
          reservedEncumbrancePaise: blockState.reservedEncumbrancePaise,
          activeReasons: blockState.activeReasons,
        }
      );
    }
  }

  public async approveSettlement(
    actor: AdminActorContext,
    settlementId: string,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.SETTLEMENTS_APPROVE);

    return prisma.$transaction(async (tx) => {
      const metaRow = await tx.settlement.findUnique({
        where: { id: settlementId },
        select: { id: true, providerId: true },
      });
      if (!metaRow) {
        throw new AppError("Settlement not found.", 404, "SETTLEMENT_NOT_FOUND");
      }

      // Canonical lock order: ProviderProfile -> Settlement
      await tx.$queryRaw`
        SELECT "id" FROM public."provider_profiles" WHERE "id" = ${metaRow.providerId}::uuid FOR UPDATE
      `;
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          settlementReference: string;
          providerId: string;
          status: SettlementStatus;
          amountPaise: number;
        }>
      >`
        SELECT "id", "settlementReference", "providerId", "status", "amountPaise"
        FROM public."settlements"
        WHERE "id" = ${settlementId}::uuid
        FOR UPDATE
      `;

      const settlement = locked[0];
      assertSettlementTransitionAllowed(settlement.status, SettlementStatus.APPROVED);

      await this.assertSettlementNotBlockedByDisputeHolds(
        tx,
        settlement.providerId,
        settlement.amountPaise,
        "approve"
      );

      const updated = await tx.settlement.update({
        where: { id: settlementId },
        data: {
          status: SettlementStatus.APPROVED,
          approvedByAdminId: actor.userId,
          approvedAt: new Date(),
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_SETTLEMENT_APPROVED",
          targetEntityType: "SETTLEMENT",
          targetEntityId: settlementId,
          description: `Approved settlement ${settlement.settlementReference} (${settlement.amountPaise} paise)`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { status: settlement.status },
            after: { status: SettlementStatus.APPROVED },
          },
          metadata: { reason },
        },
        tx
      );

      const appSettProv = await tx.providerProfile.findUnique({
        where: { id: metaRow.providerId },
        select: { userId: true },
      });
      if (appSettProv) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: appSettProv.userId,
          templateKey: "PROVIDER_SETTLEMENT_APPROVED",
          idempotencyKey: `settlement:${settlementId}:approved:provider`,
          deepLink: `/provider/settlements/${settlementId}`,
          variables: {
            settlementCode: settlement.settlementReference,
            amountInr: paiseToDecimalString(settlement.amountPaise),
          },
        });
      }

      return updated;
    });
  }

  public async rejectSettlement(
    actor: AdminActorContext,
    settlementId: string,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.SETTLEMENTS_APPROVE);

    return prisma.$transaction(async (tx) => {
      const metaRow = await tx.settlement.findUnique({
        where: { id: settlementId },
        select: { id: true, providerId: true },
      });
      if (!metaRow) {
        throw new AppError("Settlement not found.", 404, "SETTLEMENT_NOT_FOUND");
      }

      // Canonical lock order: ProviderProfile -> Settlement
      await tx.$queryRaw`
        SELECT "id" FROM public."provider_profiles" WHERE "id" = ${metaRow.providerId}::uuid FOR UPDATE
      `;
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          settlementReference: string;
          providerId: string;
          status: SettlementStatus;
          amountPaise: number;
        }>
      >`
        SELECT "id", "settlementReference", "providerId", "status", "amountPaise"
        FROM public."settlements"
        WHERE "id" = ${settlementId}::uuid
        FOR UPDATE
      `;
      const settlement = locked[0];
      assertSettlementTransitionAllowed(settlement.status, SettlementStatus.REJECTED);

      const updated = await tx.settlement.update({
        where: { id: settlementId },
        data: {
          status: SettlementStatus.REJECTED,
          rejectedByAdminId: actor.userId,
          rejectedAt: new Date(),
          rejectionReason: reason,
        },
      });

      await financialLedgerService.postSettlementRelease(tx, {
        settlementId: settlement.id,
        settlementReference: settlement.settlementReference,
        providerId: settlement.providerId,
        amountPaise: settlement.amountPaise,
        actorUserId: actor.userId,
        reason,
      });

      // Immediately move any exposed dispute/refund share of the released funds into PROVIDER_DISPUTE_HOLD
      await financialLedgerService.syncProviderDisputeHolds(tx, settlement.providerId);

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_SETTLEMENT_REJECTED",
          targetEntityType: "SETTLEMENT",
          targetEntityId: settlementId,
          description: `Rejected settlement ${settlement.settlementReference}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { status: settlement.status },
            after: { status: SettlementStatus.REJECTED },
          },
          metadata: { reason },
        },
        tx
      );

      const rejSettProv = await tx.providerProfile.findUnique({
        where: { id: settlement.providerId },
        select: { userId: true },
      });
      if (rejSettProv) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: rejSettProv.userId,
          templateKey: "PROVIDER_SETTLEMENT_REJECTED",
          idempotencyKey: `settlement:${settlementId}:rejected:provider`,
          deepLink: `/provider/settlements/${settlementId}`,
          variables: {
            settlementCode: settlement.settlementReference,
            reason,
          },
        });
      }

      return updated;
    });
  }

  /**
   * Marks an APPROVED or previously FAILED settlement as SETTLED using a verified external transfer ref.
   * Requires SETTLEMENTS_PROCESS.
   * Atomically clears SETTLEMENT_CLEARING -> SETTLEMENT_PAYOUT via immutable ledger batch + audit log.
   * Supports idempotent repeat calls with the same transfer reference / idempotencyKey while rejecting conflicts.
   */
  public async markSettlementPaid(
    actor: AdminActorContext,
    settlementId: string,
    input: { externalTransferRef: string; reason: string; idempotencyKey?: string },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.SETTLEMENTS_PROCESS);

    const runCore = async (tx: Prisma.TransactionClient) => {
      const metaRow = await tx.settlement.findUnique({
        where: { id: settlementId },
        select: { id: true, providerId: true },
      });
      if (!metaRow) {
        throw new AppError("Settlement not found.", 404, "SETTLEMENT_NOT_FOUND");
      }

      // Canonical lock order: ProviderProfile -> Settlement
      await tx.$queryRaw`
        SELECT "id" FROM public."provider_profiles" WHERE "id" = ${metaRow.providerId}::uuid FOR UPDATE
      `;
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          settlementReference: string;
          providerId: string;
          status: SettlementStatus;
          amountPaise: number;
          payoutTransactionId: string | null;
          retryCount: number;
        }>
      >`
        SELECT "id", "settlementReference", "providerId", "status", "amountPaise", "payoutTransactionId", "retryCount"
        FROM public."settlements"
        WHERE "id" = ${settlementId}::uuid
        FOR UPDATE
      `;
      const settlement = locked[0];

      if (settlement.status === SettlementStatus.SETTLED) {
        if (settlement.payoutTransactionId === input.externalTransferRef) {
          const existing = await tx.settlement.findUniqueOrThrow({ where: { id: settlementId } });
          return { resourceId: existing.id, body: existing };
        }
        throw new AppError(
          `Settlement has already been marked paid with a different transfer reference (${settlement.payoutTransactionId}).`,
          409,
          "CONFLICTING_SETTLEMENT_FINALIZATION"
        );
      }

      if (settlement.status === SettlementStatus.REQUESTED) {
        throw new AppError(
          "Settlement must be approved before marking as paid.",
          409,
          "SETTLEMENT_NOT_APPROVED"
        );
      }
      assertSettlementTransitionAllowed(settlement.status, SettlementStatus.SETTLED);

      await this.assertSettlementNotBlockedByDisputeHolds(
        tx,
        settlement.providerId,
        settlement.amountPaise,
        "mark-paid"
      );

      let updated;
      try {
        updated = await tx.settlement.update({
          where: { id: settlementId },
          data: {
            status: SettlementStatus.SETTLED,
            payoutTransactionId: input.externalTransferRef,
            processedByAdminId: actor.userId,
            settledAt: new Date(),
            failedAt: null,
            failureReason: null,
            retryCount:
              settlement.status === SettlementStatus.FAILED
                ? settlement.retryCount + 1
                : settlement.retryCount,
            metadata: {
              externalTransferRecorded: true,
              externalTransferRef: input.externalTransferRef,
              automatedGatewayPayoutExecuted: false,
              reason: input.reason,
            },
          },
        });
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          throw new AppError(
            `External transfer reference '${input.externalTransferRef}' has already been used on another settlement.`,
            409,
            "DUPLICATE_TRANSFER_REFERENCE"
          );
        }
        throw err;
      }

      await financialLedgerService.postSettlementPaid(tx, {
        settlementId: settlement.id,
        settlementReference: settlement.settlementReference,
        providerId: settlement.providerId,
        amountPaise: settlement.amountPaise,
        externalTransferRef: input.externalTransferRef,
        actorUserId: actor.userId,
      });

      // Link eligible commissions covered by settled payouts when provider balance is settled cleanly
      const summary = await financialLedgerService.getProviderBalanceSummary(
        tx,
        settlement.providerId
      );
      if (summary.availableSettlementBalancePaise === 0 && summary.reservedForSettlementPaise === 0) {
        const eligibleComms = await tx.commission.findMany({
          where: {
            providerId: settlement.providerId,
            status: CommissionStatus.ELIGIBLE_FOR_SETTLEMENT,
          },
          select: { id: true, bookingId: true },
        });
        if (eligibleComms.length > 0) {
          await tx.commission.updateMany({
            where: { id: { in: eligibleComms.map((c) => c.id) } },
            data: { status: CommissionStatus.SETTLED, settlementId: settlement.id },
          });
          await tx.booking.updateMany({
            where: { id: { in: eligibleComms.map((c) => c.bookingId) } },
            data: { settlementStatus: SettlementStatus.SETTLED },
          });
        }
      }

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_SETTLEMENT_MARKED_PAID",
          targetEntityType: "SETTLEMENT",
          targetEntityId: settlementId,
          description: `Marked settlement ${settlement.settlementReference} as paid (ref: ${input.externalTransferRef})`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { status: settlement.status },
            after: {
              status: SettlementStatus.SETTLED,
              payoutTransactionId: input.externalTransferRef,
            },
          },
          metadata: {
            externalTransferRef: input.externalTransferRef,
            reason: input.reason,
            automatedGatewayPayoutExecuted: false,
          },
        },
        tx
      );

      const paidSettProv = await tx.providerProfile.findUnique({
        where: { id: settlement.providerId },
        select: { userId: true },
      });
      if (paidSettProv) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: paidSettProv.userId,
          templateKey: "PROVIDER_SETTLEMENT_PAID",
          idempotencyKey: `settlement:${settlement.id}:paid:provider`,
          deepLink: `/provider/settlements/${settlement.id}`,
          variables: {
            settlementCode: settlement.settlementReference,
            amountInr: paiseToDecimalString(settlement.amountPaise),
            transferRef: input.externalTransferRef,
          },
        });
      }

      return { resourceId: updated.id, body: updated };
    };

    return prisma.$transaction(async (tx) => {
      if (input.idempotencyKey) {
        const idemRes = await executeFinancialIdempotentOperation(tx, {
          scope: "ADMIN_SETTLEMENT_MARK_PAID",
          actorUserId: actor.userId,
          idempotencyKey: input.idempotencyKey,
          requestPayloadForHash: {
            settlementId,
            externalTransferRef: input.externalTransferRef,
          },
          resourceType: "SETTLEMENT",
          successStatusCode: 200,
          run: () => runCore(tx),
        });
        return idemRes.body;
      }

      const res = await runCore(tx);
      return res.body;
    });
  }

  public async markSettlementFailed(
    actor: AdminActorContext,
    settlementId: string,
    input: { failureReason: string },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.SETTLEMENTS_PROCESS);

    return prisma.$transaction(async (tx) => {
      const metaRow = await tx.settlement.findUnique({
        where: { id: settlementId },
        select: { id: true, providerId: true },
      });
      if (!metaRow) {
        throw new AppError("Settlement not found.", 404, "SETTLEMENT_NOT_FOUND");
      }

      // Canonical lock order: ProviderProfile -> Settlement
      await tx.$queryRaw`
        SELECT "id" FROM public."provider_profiles" WHERE "id" = ${metaRow.providerId}::uuid FOR UPDATE
      `;
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          settlementReference: string;
          status: SettlementStatus;
          retryCount: number;
        }>
      >`
        SELECT "id", "settlementReference", "status", "retryCount"
        FROM public."settlements"
        WHERE "id" = ${settlementId}::uuid
        FOR UPDATE
      `;

      const settlement = locked[0];
      assertSettlementTransitionAllowed(settlement.status, SettlementStatus.FAILED);

      const updated = await tx.settlement.update({
        where: { id: settlementId },
        data: {
          status: SettlementStatus.FAILED,
          processedByAdminId: actor.userId,
          failedAt: new Date(),
          failureReason: input.failureReason,
          retryCount:
            settlement.status === SettlementStatus.FAILED
              ? settlement.retryCount + 1
              : settlement.retryCount,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_SETTLEMENT_FAILED",
          targetEntityType: "SETTLEMENT",
          targetEntityId: settlementId,
          description: `Recorded settlement failure for ${settlement.settlementReference}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { status: settlement.status },
            after: { status: SettlementStatus.FAILED },
          },
          metadata: { failureReason: input.failureReason },
        },
        tx
      );

      const failSettProv = await tx.providerProfile.findUnique({
        where: { id: metaRow.providerId },
        select: { userId: true },
      });
      if (failSettProv) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: failSettProv.userId,
          templateKey: "PROVIDER_SETTLEMENT_FAILED",
          idempotencyKey: `settlement:${settlementId}:failed:${updated.retryCount}:provider`,
          deepLink: `/provider/settlements/${settlementId}`,
          variables: {
            settlementCode: settlement.settlementReference,
            reason: input.failureReason,
          },
        });
      }

      await notificationPublisherService.publishForAdminsInTx(tx, {
        templateKey: "ADMIN_SETTLEMENT_FAILED",
        requiredAdminPermission: "SETTLEMENTS_PROCESS",
        idempotencyKey: `settlement:${settlementId}:failed:${updated.retryCount}:admin`,
        deepLink: `/admin/settlements/${settlementId}`,
        variables: {
          settlementCode: settlement.settlementReference,
          amountInr: paiseToDecimalString(updated.amountPaise),
          reason: input.failureReason,
        },
      });

      return updated;
    });
  }
}

export const settlementService = new SettlementService();
