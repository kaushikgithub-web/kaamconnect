import crypto from "crypto";
import {
  CommissionStatus,
  Currency,
  FinancialAdjustmentDirection,
  LedgerAccountType,
  LedgerEntryDirection,
  LedgerEventType,
  PaymentStatus,
  Prisma,
  RefundStatus,
  SettlementStatus,
  WebhookProcessingStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { executeFinancialIdempotentOperation } from "../utils/financial-idempotency";
import {
  bpsToPercentString,
  calculateCommissionSplit,
  percentToBps,
} from "../utils/money";
import { AdminActorContext, PaginationQuery } from "./admin-directory.service";
import { RequestMeta } from "./admin-auth.service";
import { appendAdminAuditLog } from "./admin-audit.service";
import { financialLedgerService } from "./financial-ledger.service";

const CAPTURED_LIKE_PAYMENT_STATUSES: PaymentStatus[] = [
  PaymentStatus.CAPTURED,
  PaymentStatus.PAID,
  PaymentStatus.PARTIALLY_REFUNDED,
  PaymentStatus.REFUNDED,
];

function generateAdjustmentReference(): string {
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `ADJ-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

export class FinancialReconciliationService {
  // ==========================================
  // Admin Payments & Commissions Inspection
  // ==========================================

  public async listAdminPayments(
    actor: AdminActorContext,
    query: PaginationQuery & {
      status?: PaymentStatus;
      bookingId?: string;
      customerId?: string;
    }
  ) {
    assertAdminPermission(actor, AdminPermission.PAYMENTS_READ);

    const where: Prisma.PaymentWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.bookingId ? { bookingId: query.bookingId } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.payment.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          booking: { select: { id: true, bookingReference: true, status: true } },
          customer: { select: { id: true, phone: true } },
        },
      }),
      prisma.payment.count({ where }),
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

  public async getAdminPaymentDetail(actor: AdminActorContext, paymentId: string) {
    assertAdminPermission(actor, AdminPermission.PAYMENTS_READ);

    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        booking: {
          select: {
            id: true,
            bookingReference: true,
            status: true,
            paymentStatus: true,
            settlementStatus: true,
            commissionRateBpsSnapshot: true,
          },
        },
        transactions: { orderBy: { createdAt: "asc" } },
        gatewayEvents: { orderBy: { createdAt: "desc" } },
        refunds: { orderBy: { createdAt: "desc" } },
        ledgerEntries: { orderBy: { createdAt: "asc" } },
      },
    });

    if (!payment) {
      throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
    }

    return payment;
  }

  public async listAdminCommissions(
    actor: AdminActorContext,
    query: PaginationQuery & {
      status?: CommissionStatus;
      providerId?: string;
      bookingId?: string;
    }
  ) {
    assertAdminPermission(actor, AdminPermission.COMMISSION_READ);

    const where: Prisma.CommissionWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.providerId ? { providerId: query.providerId } : {}),
      ...(query.bookingId ? { bookingId: query.bookingId } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.commission.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          booking: { select: { id: true, bookingReference: true, status: true } },
          provider: { select: { id: true, fullName: true } },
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

  /**
   * Updates forward-looking commission rate configuration for a ServiceCategory or Service.
   * Never mutates historical Booking.commissionRateBpsSnapshot or posted Commission records.
   */
  public async updateCommissionConfig(
    actor: AdminActorContext,
    input: {
      targetType: "CATEGORY" | "SERVICE";
      targetId: string;
      commissionRatePercent: number | string;
      reason: string;
    },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.COMMISSION_CONFIGURE);
    const bps = percentToBps(input.commissionRatePercent);
    const normalizedRate = bpsToPercentString(bps);

    return prisma.$transaction(async (tx) => {
      if (input.targetType === "CATEGORY") {
        await tx.$queryRaw`
          SELECT "id"
          FROM public."service_categories"
          WHERE "id" = ${input.targetId}::uuid
          FOR UPDATE
        `;
        const existing = await tx.serviceCategory.findUnique({
          where: { id: input.targetId },
          select: { id: true, slug: true, commissionRatePercent: true },
        });
        if (!existing) {
          throw new AppError("Service category not found.", 404, "CATEGORY_NOT_FOUND");
        }

        const updated = await tx.serviceCategory.update({
          where: { id: input.targetId },
          data: { commissionRatePercent: normalizedRate },
          select: { id: true, slug: true, commissionRatePercent: true, updatedAt: true },
        });

        await appendAdminAuditLog(
          {
            adminUserId: actor.userId,
            actorRole: actor.role,
            actionType: "ADMIN_COMMISSION_CONFIG_UPDATED",
            targetEntityType: "SERVICE_CATEGORY",
            targetEntityId: input.targetId,
            description: `Updated category ${existing.slug} commission rate from ${existing.commissionRatePercent.toFixed(2)}% to ${normalizedRate}%`,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            diffSnapshot: {
              before: { commissionRatePercent: existing.commissionRatePercent.toFixed(2) },
              after: { commissionRatePercent: normalizedRate },
            },
            metadata: { reason: input.reason },
          },
          tx
        );

        return updated;
      }

      await tx.$queryRaw`
        SELECT "id"
        FROM public."services"
        WHERE "id" = ${input.targetId}::uuid
        FOR UPDATE
      `;
      const existing = await tx.service.findUnique({
        where: { id: input.targetId },
        select: { id: true, slug: true, customCommissionRatePercent: true },
      });
      if (!existing) {
        throw new AppError("Service not found.", 404, "SERVICE_NOT_FOUND");
      }

      const updated = await tx.service.update({
        where: { id: input.targetId },
        data: { customCommissionRatePercent: normalizedRate },
        select: { id: true, slug: true, customCommissionRatePercent: true, updatedAt: true },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_COMMISSION_CONFIG_UPDATED",
          targetEntityType: "SERVICE",
          targetEntityId: input.targetId,
          description: `Updated service ${existing.slug} commission override to ${normalizedRate}%`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: {
              customCommissionRatePercent: existing.customCommissionRatePercent?.toFixed(2) ?? null,
            },
            after: { customCommissionRatePercent: normalizedRate },
          },
          metadata: { reason: input.reason },
        },
        tx
      );

      return updated;
    });
  }

  // ==========================================
  // Read-Only Financial Reconciliation Engine
  // ==========================================

  public async runReadOnlyReconciliation(
    actor: AdminActorContext,
    filter?: { bookingId?: string; providerId?: string }
  ) {
    assertAdminPermission(actor, AdminPermission.PAYMENTS_RECONCILE);

    const paymentWhere: Prisma.PaymentWhereInput = {
      ...(filter?.bookingId ? { bookingId: filter.bookingId } : {}),
    };
    const commissionWhere: Prisma.CommissionWhereInput = {
      ...(filter?.bookingId ? { bookingId: filter.bookingId } : {}),
      ...(filter?.providerId ? { providerId: filter.providerId } : {}),
    };
    const settlementWhere: Prisma.SettlementWhereInput = {
      ...(filter?.providerId ? { providerId: filter.providerId } : {}),
    };

    const [payments, gatewayEvents, commissions, refunds, ledgerEntries, settlements] =
      await Promise.all([
        prisma.payment.findMany({
          where: paymentWhere,
          select: {
            id: true,
            paymentReference: true,
            bookingId: true,
            status: true,
            amountPaise: true,
            capturedAmountPaise: true,
            refundedAmountPaise: true,
          },
        }),
        prisma.paymentGatewayEvent.findMany({
          where: filter?.bookingId ? { payment: { bookingId: filter.bookingId } } : undefined,
          select: {
            id: true,
            gatewayProvider: true,
            eventId: true,
            eventType: true,
            paymentId: true,
            processingStatus: true,
            errorMessage: true,
            createdAt: true,
          },
        }),
        prisma.commission.findMany({
          where: commissionWhere,
          select: {
            id: true,
            bookingId: true,
            providerId: true,
            grossAmountPaise: true,
            commissionRateBps: true,
            commissionAmountPaise: true,
            platformFeePaise: true,
            taxAmountPaise: true,
            netProviderEarningsPaise: true,
          },
        }),
        prisma.refund.findMany({
          where: filter?.bookingId ? { bookingId: filter.bookingId } : undefined,
          select: {
            id: true,
            refundReference: true,
            paymentId: true,
            amountPaise: true,
            status: true,
          },
        }),
        prisma.financialLedgerEntry.findMany({
          where: {
            ...(filter?.bookingId ? { bookingId: filter.bookingId } : {}),
            ...(filter?.providerId ? { providerId: filter.providerId } : {}),
          },
          select: {
            id: true,
            journalBatchId: true,
            eventType: true,
            accountType: true,
            direction: true,
            amountPaise: true,
            providerId: true,
            paymentId: true,
            settlementId: true,
          },
        }),
        prisma.settlement.findMany({
          where: settlementWhere,
          select: {
            id: true,
            settlementReference: true,
            providerId: true,
            amountPaise: true,
            status: true,
            payoutTransactionId: true,
          },
        }),
      ]);

    const eventsByPayment = new Map<string, number>();
    const anomalousGatewayEvents: Array<{
      id: string;
      eventId: string;
      eventType: string;
      processingStatus: WebhookProcessingStatus;
      errorMessage: string | null;
    }> = [];

    for (const ev of gatewayEvents) {
      if (ev.paymentId && ev.processingStatus === WebhookProcessingStatus.PROCESSED) {
        eventsByPayment.set(ev.paymentId, (eventsByPayment.get(ev.paymentId) ?? 0) + 1);
      }
      if (
        ev.processingStatus === WebhookProcessingStatus.DUPLICATE ||
        ev.processingStatus === WebhookProcessingStatus.FAILED ||
        ev.processingStatus === WebhookProcessingStatus.IGNORED_OUT_OF_ORDER
      ) {
        anomalousGatewayEvents.push({
          id: ev.id,
          eventId: ev.eventId,
          eventType: ev.eventType,
          processingStatus: ev.processingStatus,
          errorMessage: ev.errorMessage,
        });
      }
    }

    const captureLedgerByPayment = new Set<string>();
    const batchImbalance = new Map<string, number>();
    const settlementClearingBySettlement = new Map<string, number>();
    const settlementPayoutBySettlement = new Map<string, number>();
    const settlementPaidEntryCountBySettlement = new Map<string, number>();
    const providerLedgerCheck = new Map<
      string,
      {
        capturedOrAdjustedCredits: number;
        refundOrAdjustmentDebits: number;
        accountBucketsNet: number;
      }
    >();

    for (const e of ledgerEntries) {
      const signed = e.direction === LedgerEntryDirection.CREDIT ? e.amountPaise : -e.amountPaise;
      batchImbalance.set(e.journalBatchId, (batchImbalance.get(e.journalBatchId) ?? 0) + signed);

      if (e.paymentId && e.eventType === LedgerEventType.PAYMENT_CAPTURE) {
        captureLedgerByPayment.add(e.paymentId);
      }

      if (e.settlementId && e.accountType === LedgerAccountType.SETTLEMENT_CLEARING) {
        settlementClearingBySettlement.set(
          e.settlementId,
          (settlementClearingBySettlement.get(e.settlementId) ?? 0) + signed
        );
      }
      if (e.settlementId && e.accountType === LedgerAccountType.SETTLEMENT_PAYOUT) {
        settlementPayoutBySettlement.set(
          e.settlementId,
          (settlementPayoutBySettlement.get(e.settlementId) ?? 0) + signed
        );
      }
      if (e.settlementId && e.eventType === LedgerEventType.SETTLEMENT_PAID) {
        settlementPaidEntryCountBySettlement.set(
          e.settlementId,
          (settlementPaidEntryCountBySettlement.get(e.settlementId) ?? 0) + 1
        );
      }

      if (e.providerId) {
        const entry = providerLedgerCheck.get(e.providerId) ?? {
          capturedOrAdjustedCredits: 0,
          refundOrAdjustmentDebits: 0,
          accountBucketsNet: 0,
        };

        if (
          e.accountType === LedgerAccountType.PROVIDER_PENDING ||
          e.accountType === LedgerAccountType.PROVIDER_PAYABLE ||
          e.accountType === LedgerAccountType.PROVIDER_DISPUTE_HOLD ||
          e.accountType === LedgerAccountType.SETTLEMENT_CLEARING ||
          e.accountType === LedgerAccountType.SETTLEMENT_PAYOUT
        ) {
          entry.accountBucketsNet += signed;
        }

        if (
          (e.eventType === LedgerEventType.PAYMENT_CAPTURE ||
            e.eventType === LedgerEventType.FINANCIAL_ADJUSTMENT ||
            e.eventType === LedgerEventType.PROVIDER_ASSIGNED_ESCROW) &&
          e.direction === LedgerEntryDirection.CREDIT &&
          (e.accountType === LedgerAccountType.PROVIDER_PENDING ||
            e.accountType === LedgerAccountType.PROVIDER_PAYABLE ||
            e.accountType === LedgerAccountType.PROVIDER_DISPUTE_HOLD)
        ) {
          if (e.eventType !== LedgerEventType.PROVIDER_ASSIGNED_ESCROW) {
            entry.capturedOrAdjustedCredits += e.amountPaise;
          }
        }

        if (
          (e.eventType === LedgerEventType.REFUND_REVERSAL ||
            e.eventType === LedgerEventType.FINANCIAL_ADJUSTMENT) &&
          e.direction === LedgerEntryDirection.DEBIT &&
          (e.accountType === LedgerAccountType.PROVIDER_PENDING ||
            e.accountType === LedgerAccountType.PROVIDER_PAYABLE ||
            e.accountType === LedgerAccountType.PROVIDER_DISPUTE_HOLD)
        ) {
          entry.refundOrAdjustmentDebits += e.amountPaise;
        }

        providerLedgerCheck.set(e.providerId, entry);
      }
    }

    const paymentsWithoutGatewayEvents = payments
      .filter(
        (p) =>
          (CAPTURED_LIKE_PAYMENT_STATUSES.includes(p.status) ||
            p.status === PaymentStatus.AUTHORIZED) &&
          (eventsByPayment.get(p.id) ?? 0) === 0
      )
      .map((p) => ({
        paymentId: p.id,
        paymentReference: p.paymentReference,
        status: p.status,
      }));

    const capturedPaymentsWithoutLedgerPosting = payments
      .filter(
        (p) =>
          CAPTURED_LIKE_PAYMENT_STATUSES.includes(p.status) && !captureLedgerByPayment.has(p.id)
      )
      .map((p) => ({
        paymentId: p.id,
        paymentReference: p.paymentReference,
        capturedAmountPaise: p.capturedAmountPaise,
      }));

    const commissionCalculationMismatches: Array<{
      commissionId: string;
      bookingId: string;
      reason: string;
    }> = [];

    for (const c of commissions) {
      const sumComponents =
        c.commissionAmountPaise +
        c.netProviderEarningsPaise +
        c.platformFeePaise +
        c.taxAmountPaise;
      if (sumComponents !== c.grossAmountPaise) {
        commissionCalculationMismatches.push({
          commissionId: c.id,
          bookingId: c.bookingId,
          reason: `Conservation mismatch: components=${sumComponents} vs gross=${c.grossAmountPaise}`,
        });
        continue;
      }

      const expected = calculateCommissionSplit({
        capturedAmountPaise: c.grossAmountPaise,
        platformFeePaise: c.platformFeePaise,
        taxAmountPaise: c.taxAmountPaise,
        commissionRateBps: c.commissionRateBps,
      });
      if (
        expected.commissionAmountPaise !== c.commissionAmountPaise ||
        expected.netProviderEarningsPaise !== c.netProviderEarningsPaise
      ) {
        commissionCalculationMismatches.push({
          commissionId: c.id,
          bookingId: c.bookingId,
          reason: `Recalculated split (${expected.commissionAmountPaise}/${expected.netProviderEarningsPaise}) differs from stored (${c.commissionAmountPaise}/${c.netProviderEarningsPaise})`,
        });
      }
    }

    const processedRefundsByPayment = new Map<string, number>();
    for (const r of refunds) {
      if (r.status === RefundStatus.PROCESSED) {
        processedRefundsByPayment.set(
          r.paymentId,
          (processedRefundsByPayment.get(r.paymentId) ?? 0) + r.amountPaise
        );
      }
    }

    const refundMismatches: Array<{
      paymentId: string;
      paymentReference: string;
      capturedAmountPaise: number;
      recordedRefundedPaise: number;
      processedRefundSumPaise: number;
    }> = [];

    for (const p of payments) {
      const sumProcessed = processedRefundsByPayment.get(p.id) ?? 0;
      if (sumProcessed > p.capturedAmountPaise || sumProcessed !== p.refundedAmountPaise) {
        refundMismatches.push({
          paymentId: p.id,
          paymentReference: p.paymentReference,
          capturedAmountPaise: p.capturedAmountPaise,
          recordedRefundedPaise: p.refundedAmountPaise,
          processedRefundSumPaise: sumProcessed,
        });
      }
    }

    const providerPayableDiscrepancies: Array<{
      providerId: string;
      expectedNetPaise: number;
      actualLedgerBucketNetPaise: number;
    }> = [];

    for (const [provId, stats] of providerLedgerCheck.entries()) {
      const expected = stats.capturedOrAdjustedCredits - stats.refundOrAdjustmentDebits;
      if (expected !== stats.accountBucketsNet) {
        providerPayableDiscrepancies.push({
          providerId: provId,
          expectedNetPaise: expected,
          actualLedgerBucketNetPaise: stats.accountBucketsNet,
        });
      }
    }

    const settlementMismatches: Array<{
      settlementId: string;
      settlementReference: string;
      status: SettlementStatus;
      reason: string;
    }> = [];

    for (const s of settlements) {
      const clearingNet = settlementClearingBySettlement.get(s.id) ?? 0;
      const payoutNet = settlementPayoutBySettlement.get(s.id) ?? 0;
      const paidEntries = settlementPaidEntryCountBySettlement.get(s.id) ?? 0;

      const expectsActiveReservation =
        s.status === SettlementStatus.REQUESTED ||
        s.status === SettlementStatus.APPROVED ||
        s.status === SettlementStatus.PROCESSING ||
        s.status === SettlementStatus.FAILED;

      if (expectsActiveReservation) {
        if (clearingNet !== s.amountPaise) {
          settlementMismatches.push({
            settlementId: s.id,
            settlementReference: s.settlementReference,
            status: s.status,
            reason: `Expected SETTLEMENT_CLEARING=${s.amountPaise}, found ${clearingNet}`,
          });
        }
        if (payoutNet !== 0 || paidEntries !== 0) {
          settlementMismatches.push({
            settlementId: s.id,
            settlementReference: s.settlementReference,
            status: s.status,
            reason: `Unpaid settlement has unexpected SETTLEMENT_PAID finalization (payoutNet=${payoutNet}, entries=${paidEntries})`,
          });
        }
      } else if (s.status === SettlementStatus.SETTLED) {
        if (!s.payoutTransactionId) {
          settlementMismatches.push({
            settlementId: s.id,
            settlementReference: s.settlementReference,
            status: s.status,
            reason: "SETTLED settlement lacks verified external payoutTransactionId",
          });
        }
        if (clearingNet !== 0) {
          settlementMismatches.push({
            settlementId: s.id,
            settlementReference: s.settlementReference,
            status: s.status,
            reason: `SETTLED settlement must clear SETTLEMENT_CLEARING to 0, found ${clearingNet}`,
          });
        }
        if (payoutNet !== s.amountPaise) {
          settlementMismatches.push({
            settlementId: s.id,
            settlementReference: s.settlementReference,
            status: s.status,
            reason: `Expected SETTLEMENT_PAYOUT=${s.amountPaise}, found ${payoutNet}`,
          });
        }
        if (paidEntries !== 2) {
          settlementMismatches.push({
            settlementId: s.id,
            settlementReference: s.settlementReference,
            status: s.status,
            reason: `Expected exactly 2 SETTLEMENT_PAID ledger entries (1 balanced batch), found ${paidEntries}`,
          });
        }
      } else if (
        s.status === SettlementStatus.REJECTED ||
        s.status === SettlementStatus.CANCELLED
      ) {
        if (clearingNet !== 0 || payoutNet !== 0 || paidEntries !== 0) {
          settlementMismatches.push({
            settlementId: s.id,
            settlementReference: s.settlementReference,
            status: s.status,
            reason: `Rejected/cancelled settlement has non-zero clearing/payout state (clearing=${clearingNet}, payout=${payoutNet}, paidEntries=${paidEntries})`,
          });
        }
      }
    }

    const unbalancedLedgerBatches: Array<{ journalBatchId: string; netImbalancePaise: number }> = [];
    for (const [batchId, net] of batchImbalance.entries()) {
      if (net !== 0) {
        unbalancedLedgerBatches.push({ journalBatchId: batchId, netImbalancePaise: net });
      }
    }

    const totalDiscrepancies =
      paymentsWithoutGatewayEvents.length +
      anomalousGatewayEvents.length +
      capturedPaymentsWithoutLedgerPosting.length +
      commissionCalculationMismatches.length +
      refundMismatches.length +
      providerPayableDiscrepancies.length +
      settlementMismatches.length +
      unbalancedLedgerBatches.length;

    return {
      readOnly: true,
      checkedAt: new Date().toISOString(),
      isClean: totalDiscrepancies === 0,
      totalDiscrepancies,
      summary: {
        paymentsChecked: payments.length,
        gatewayEventsChecked: gatewayEvents.length,
        commissionsChecked: commissions.length,
        refundsChecked: refunds.length,
        settlementsChecked: settlements.length,
        ledgerEntriesChecked: ledgerEntries.length,
      },
      discrepancies: {
        paymentsWithoutGatewayEvents,
        anomalousGatewayEvents,
        capturedPaymentsWithoutLedgerPosting,
        commissionCalculationMismatches,
        refundMismatches,
        providerPayableDiscrepancies,
        settlementMismatches,
        unbalancedLedgerBatches,
      },
    };
  }

  // ==========================================
  // Compensating Financial Adjustments
  // ==========================================

  public async listFinancialAdjustments(
    actor: AdminActorContext,
    query: PaginationQuery & { providerId?: string; bookingId?: string }
  ) {
    assertAdminPermission(actor, AdminPermission.FINANCE_LEDGERS_READ);

    const where: Prisma.FinancialAdjustmentWhereInput = {
      ...(query.providerId ? { providerId: query.providerId } : {}),
      ...(query.bookingId ? { bookingId: query.bookingId } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.financialAdjustment.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.financialAdjustment.count({ where }),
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

  public async createFinancialAdjustment(
    actor: AdminActorContext,
    input: {
      direction: FinancialAdjustmentDirection;
      amountPaise: number;
      providerId?: string;
      bookingId?: string;
      paymentId?: string;
      settlementId?: string;
      reason: string;
      idempotencyKey: string;
    },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.FINANCIAL_ADJUSTMENTS_CREATE);

    if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
      throw new AppError("Adjustment amountPaise must be a positive integer.", 400, "INVALID_AMOUNT");
    }

    return prisma.$transaction(async (tx) => {
      return executeFinancialIdempotentOperation(tx, {
        scope: "FINANCIAL_ADJUSTMENT_CREATE",
        actorUserId: actor.userId,
        idempotencyKey: input.idempotencyKey,
        requestPayloadForHash: {
          direction: input.direction,
          amountPaise: input.amountPaise,
          providerId: input.providerId ?? null,
          bookingId: input.bookingId ?? null,
          paymentId: input.paymentId ?? null,
          settlementId: input.settlementId ?? null,
          reason: input.reason,
        },
        resourceType: "FINANCIAL_ADJUSTMENT",
        successStatusCode: 201,
        run: async () => {
          if (input.providerId) {
            const prov = await tx.$queryRaw<Array<{ id: string }>>`
              SELECT "id" FROM public."provider_profiles" WHERE "id" = ${input.providerId}::uuid FOR UPDATE
            `;
            if (!prov || prov.length === 0) {
              throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
            }
          }

          const adjustmentReference = generateAdjustmentReference();
          const adjustment = await tx.financialAdjustment.create({
            data: {
              adjustmentReference,
              direction: input.direction,
              amountPaise: input.amountPaise,
              currency: Currency.INR,
              providerId: input.providerId ?? null,
              bookingId: input.bookingId ?? null,
              paymentId: input.paymentId ?? null,
              settlementId: input.settlementId ?? null,
              reason: input.reason,
              idempotencyKey: input.idempotencyKey,
              createdByAdminId: actor.userId,
            },
          });

          await financialLedgerService.postFinancialAdjustment(tx, {
            adjustmentId: adjustment.id,
            adjustmentReference: adjustment.adjustmentReference,
            direction: input.direction,
            amountPaise: input.amountPaise,
            providerId: input.providerId,
            bookingId: input.bookingId,
            paymentId: input.paymentId,
            settlementId: input.settlementId,
            reason: input.reason,
            actorUserId: actor.userId,
          });

          await appendAdminAuditLog(
            {
              adminUserId: actor.userId,
              actorRole: actor.role,
              actionType: "ADMIN_FINANCIAL_ADJUSTMENT_CREATED",
              targetEntityType: "FINANCIAL_ADJUSTMENT",
              targetEntityId: adjustment.id,
              description: `Created compensating financial adjustment ${adjustmentReference} (${input.direction} ${input.amountPaise} paise)`,
              ipAddress: meta.ipAddress,
              userAgent: meta.userAgent,
              diffSnapshot: {
                after: {
                  direction: input.direction,
                  amountPaise: input.amountPaise,
                  providerId: input.providerId ?? null,
                },
              },
              metadata: { reason: input.reason },
            },
            tx
          );

          return {
            resourceId: adjustment.id,
            body: adjustment,
          };
        },
      });
    });
  }
}

export const financialReconciliationService = new FinancialReconciliationService();
