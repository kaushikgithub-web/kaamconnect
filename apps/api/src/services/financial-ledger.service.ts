import crypto from "crypto";
import {
  BookingStatus,
  CommissionStatus,
  ComplaintStatus,
  Currency,
  FinancialAdjustmentDirection,
  LedgerAccountType,
  LedgerEntryDirection,
  LedgerEventType,
  PricingModel,
  Prisma,
  QuotationScope,
  QuotationStatus,
  RefundStatus,
  RefundType,
  SettlementStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import {
  bpsToPercentString,
  calculateCommissionSplit,
  calculateRefundReversalSplit,
  decimalToPaise,
  paiseToDecimalString,
  percentToBps,
} from "../utils/money";
import { notificationPublisherService } from "./notifications";

const ACTIVE_COMPLAINT_STATUSES: ComplaintStatus[] = [
  ComplaintStatus.SUBMITTED,
  ComplaintStatus.UNDER_REVIEW,
  ComplaintStatus.AWAITING_PROVIDER_RESPONSE,
  ComplaintStatus.AWAITING_CUSTOMER_INFORMATION,
  ComplaintStatus.INVESTIGATING,
  ComplaintStatus.RESOLUTION_PROPOSED,
  ComplaintStatus.REOPEN_WORK_REQUESTED,
];

const ACTIVE_REFUND_HOLD_STATUSES: RefundStatus[] = [
  RefundStatus.REQUESTED,
  RefundStatus.PENDING,
  RefundStatus.APPROVED,
  RefundStatus.PROCESSING,
  RefundStatus.FAILED,
];

const COMPLETED_BOOKING_STATUSES = new Set<BookingStatus>([
  BookingStatus.WORK_COMPLETED,
  BookingStatus.CUSTOMER_CONFIRMED,
  BookingStatus.PAID,
  BookingStatus.SETTLEMENT_PENDING,
]);

export interface LedgerPostingLine {
  accountType: LedgerAccountType;
  direction: LedgerEntryDirection;
  amountPaise: number;
  currency?: Currency;
  providerId?: string | null;
  bookingId?: string | null;
  paymentId?: string | null;
  refundId?: string | null;
  settlementId?: string | null;
  adjustmentId?: string | null;
  idempotencyKey: string;
  postedByUserId?: string | null;
  description: string;
  metadata?: Prisma.InputJsonObject;
}

export interface ProviderBalanceSummary {
  providerId: string;
  currency: Currency;
  grossEarnedPaise: number;
  pendingEarningsPaise: number;
  disputeHoldPaise: number;
  netPayableBalancePaise: number;
  availableSettlementBalancePaise: number;
  negativeBalanceDebtPaise: number;
  reservedForSettlementPaise: number;
  paidSettlementsPaise: number;
  refundDeductionsPaise: number;
}

export interface BookingFinancialSnapshot {
  bookingId: string;
  quotationId: string | null;
  currency: Currency;
  payableAmountPaise: number;
  platformFeePaise: number;
  taxAmountPaise: number;
  discountAmountPaise: number;
  commissionRateBps: number;
  isInspectionFeeDeposit?: boolean;
  inspectionFeePaise?: number;
  capturedAtSnapshot: string;
}

export class FinancialLedgerService {
  /**
   * Resolves and locks in the immutable booking financial snapshot (payable amount + commission rate bps).
   * Once `Booking.commissionRateBpsSnapshot` is recorded, subsequent catalogue commission changes never
   * alter historical bookings.
   */
  public async resolveOrCaptureBookingFinancialSnapshot(
    tx: Prisma.TransactionClient,
    bookingId: string
  ): Promise<BookingFinancialSnapshot> {
    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      include: {
        pricingSnapshot: true,
        service: {
          include: {
            category: {
              select: { commissionRatePercent: true },
            },
          },
        },
        quotations: {
          orderBy: { revisionNumber: "desc" },
          select: {
            id: true,
            quotationScope: true,
            status: true,
            taxTotalPaise: true,
            totalAmount: true,
            totalAmountPaise: true,
            approvedTotalPaise: true,
          },
        },
      },
    });

    if (!booking) {
      throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    }

    const pendingPrimary = booking.quotations.find(
      (q) =>
        q.quotationScope === QuotationScope.PRIMARY &&
        (q.status === QuotationStatus.PENDING_APPROVAL ||
          q.status === QuotationStatus.CLARIFICATION_REQUESTED)
    );
    if (
      (booking.status === BookingStatus.QUOTATION_PENDING ||
        booking.status === BookingStatus.QUOTATION_SUBMITTED) &&
      pendingPrimary
    ) {
      throw new AppError(
        "Booking has a pending quotation awaiting customer approval before payment.",
        409,
        "QUOTATION_APPROVAL_REQUIRED"
      );
    }

    const approvedPrimary = booking.quotations.find(
      (q) =>
        q.quotationScope === QuotationScope.PRIMARY &&
        q.status === QuotationStatus.APPROVED
    );
    const approvedAdditional = booking.quotations.filter(
      (q) =>
        q.quotationScope === QuotationScope.ADDITIONAL_WORK &&
        q.status === QuotationStatus.APPROVED
    );
    const additionalWorkPaise = approvedAdditional.reduce(
      (sum, q) =>
        sum +
        (q.approvedTotalPaise ??
          (q.totalAmountPaise > 0 ? q.totalAmountPaise : decimalToPaise(q.totalAmount))),
      0
    );

    const effectivePricingModel =
      booking.pricingSnapshot?.pricingModel ?? booking.pricingModelSnapshot;

    let payableAmountPaise: number;
    if (approvedPrimary || approvedAdditional.length > 0) {
      if (effectivePricingModel === PricingModel.INSPECTION_QUOTE) {
        const primaryPaise = approvedPrimary
          ? (approvedPrimary.approvedTotalPaise ??
            (approvedPrimary.totalAmountPaise > 0
              ? approvedPrimary.totalAmountPaise
              : decimalToPaise(approvedPrimary.totalAmount)))
          : (booking.pricingSnapshot?.inspectionFeePaise ?? 0);
        payableAmountPaise = primaryPaise + additionalWorkPaise;
      } else if (approvedPrimary) {
        // Legacy test compatibility where a FIXED booking used a PRIMARY quotation without pricingSnapshot
        const primaryPaise =
          approvedPrimary.approvedTotalPaise ??
          (approvedPrimary.totalAmountPaise > 0
            ? approvedPrimary.totalAmountPaise
            : decimalToPaise(approvedPrimary.totalAmount));
        payableAmountPaise = primaryPaise + additionalWorkPaise;
      } else {
        const snapBase =
          booking.pricingSnapshot?.baseAmountPaise ?? decimalToPaise(booking.baseAmount);
        const snapFee =
          booking.pricingSnapshot?.platformFeePaise ?? decimalToPaise(booking.platformFee);
        const snapTax =
          booking.pricingSnapshot?.taxAmountPaise ?? decimalToPaise(booking.taxAmount);
        const discountPaise = decimalToPaise(booking.discountAmount);
        payableAmountPaise =
          Math.max(0, snapBase + snapFee + snapTax - discountPaise) + additionalWorkPaise;
      }
    } else {
      payableAmountPaise = booking.totalAmountPaise ?? decimalToPaise(booking.totalAmount);
    }

    if (payableAmountPaise <= 0) {
      throw new AppError(
        "Booking payable amount must be greater than zero.",
        409,
        "INVALID_PAYABLE_AMOUNT"
      );
    }

    const rawFeePaise =
      booking.pricingSnapshot?.platformFeePaise ?? decimalToPaise(booking.platformFee);
    const rawTaxPaise =
      booking.pricingSnapshot?.taxAmountPaise ?? decimalToPaise(booking.taxAmount);
    const discountAmountPaise = decimalToPaise(booking.discountAmount);
    const additionalWorkTaxPaise = approvedAdditional.reduce(
      (sum, q) => sum + (q.taxTotalPaise ?? 0),
      0
    );
    const primaryTaxPaise = approvedPrimary ? approvedPrimary.taxTotalPaise ?? 0 : rawTaxPaise;
    const combinedTaxPaise = primaryTaxPaise + additionalWorkTaxPaise;

    const isInspectionFeeDeposit =
      effectivePricingModel === PricingModel.INSPECTION_QUOTE &&
      !approvedPrimary &&
      approvedAdditional.length === 0;
    const inspectionFeePaise = isInspectionFeeDeposit
      ? booking.pricingSnapshot?.inspectionFeePaise ?? 0
      : 0;

    const platformFeePaise =
      !approvedPrimary && rawFeePaise <= payableAmountPaise ? rawFeePaise : 0;
    const taxAmountPaise =
      platformFeePaise + combinedTaxPaise <= payableAmountPaise ? combinedTaxPaise : 0;

    let commissionRateBps =
      booking.commissionRateBpsSnapshot ??
      booking.pricingSnapshot?.commissionRateBpsSnapshot;
    if (commissionRateBps === null || commissionRateBps === undefined) {
      const effectiveRate =
        booking.service.customCommissionRatePercent ?? booking.service.category.commissionRatePercent;
      commissionRateBps = percentToBps(effectiveRate);

      await tx.booking.update({
        where: { id: bookingId },
        data: {
          totalAmountPaise: payableAmountPaise,
          commissionRateBpsSnapshot: commissionRateBps,
        },
      });
    } else if (booking.totalAmountPaise === null || booking.totalAmountPaise !== payableAmountPaise) {
      await tx.booking.update({
        where: { id: bookingId },
        data: {
          totalAmountPaise: payableAmountPaise,
          totalAmount: paiseToDecimalString(payableAmountPaise),
        },
      });
    }

    return {
      bookingId: booking.id,
      quotationId: approvedPrimary?.id ?? approvedAdditional[0]?.id ?? null,
      currency: booking.currency,
      payableAmountPaise,
      platformFeePaise,
      taxAmountPaise,
      discountAmountPaise,
      commissionRateBps,
      isInspectionFeeDeposit,
      inspectionFeePaise,
      capturedAtSnapshot: new Date().toISOString(),
    };
  }

  /**
   * Posts a strictly balanced double-entry journal batch into `financial_ledger_entries`.
   * PostgreSQL enforces immutability and deferred per-batch Debit==Credit balance at commit.
   */
  public async postBalancedJournalBatch(
    tx: Prisma.TransactionClient,
    eventType: LedgerEventType,
    lines: LedgerPostingLine[]
  ): Promise<string> {
    const nonZeroLines = lines.filter((l) => l.amountPaise > 0);
    if (nonZeroLines.length === 0) {
      return "";
    }

    let debitTotal = 0;
    let creditTotal = 0;
    for (const line of nonZeroLines) {
      if (!Number.isInteger(line.amountPaise) || line.amountPaise <= 0) {
        throw new AppError("Ledger line amountPaise must be a positive integer.", 500, "INVALID_LEDGER_AMOUNT");
      }
      if (line.direction === LedgerEntryDirection.DEBIT) {
        debitTotal += line.amountPaise;
      } else {
        creditTotal += line.amountPaise;
      }
    }

    if (debitTotal !== creditTotal) {
      throw new AppError(
        `Unbalanced ledger batch (${eventType}): debits=${debitTotal}, credits=${creditTotal}.`,
        500,
        "UNBALANCED_LEDGER_BATCH"
      );
    }

    const journalBatchId = crypto.randomUUID();
    await tx.financialLedgerEntry.createMany({
      data: nonZeroLines.map((line) => ({
        journalBatchId,
        eventType,
        accountType: line.accountType,
        direction: line.direction,
        amountPaise: line.amountPaise,
        currency: line.currency ?? Currency.INR,
        providerId: line.providerId ?? null,
        bookingId: line.bookingId ?? null,
        paymentId: line.paymentId ?? null,
        refundId: line.refundId ?? null,
        settlementId: line.settlementId ?? null,
        adjustmentId: line.adjustmentId ?? null,
        idempotencyKey: line.idempotencyKey,
        postedByUserId: line.postedByUserId ?? null,
        description: line.description,
        metadata: line.metadata,
      })),
    });

    return journalBatchId;
  }

  private async hasBookingDisputeOrRefundHold(
    tx: Prisma.TransactionClient,
    bookingId: string
  ): Promise<{ held: boolean; reason: string | null }> {
    const [activeComplaint, activeRefund] = await Promise.all([
      tx.complaint.findFirst({
        where: { bookingId, status: { in: ACTIVE_COMPLAINT_STATUSES } },
        select: { id: true, ticketId: true },
      }),
      tx.refund.findFirst({
        where: { bookingId, status: { in: ACTIVE_REFUND_HOLD_STATUSES } },
        select: { id: true, refundReference: true },
      }),
    ]);

    if (activeComplaint) {
      return { held: true, reason: `Active complaint ${activeComplaint.ticketId}` };
    }
    if (activeRefund) {
      return { held: true, reason: `Pending refund ${activeRefund.refundReference}` };
    }
    return { held: false, reason: null };
  }

  private async getBookingAccountBalance(
    tx: Prisma.TransactionClient,
    bookingId: string,
    accountType: LedgerAccountType,
    providerId?: string | null
  ): Promise<number> {
    const entries = await tx.financialLedgerEntry.findMany({
      where: {
        bookingId,
        accountType,
        ...(providerId !== undefined ? { providerId } : {}),
      },
      select: { direction: true, amountPaise: true },
    });

    let net = 0;
    for (const e of entries) {
      net += e.direction === LedgerEntryDirection.CREDIT ? e.amountPaise : -e.amountPaise;
    }
    return net;
  }

  /**
   * Called atomically inside payment capture transaction.
   * Creates immutable Commission snapshot (when provider is assigned) and balanced ledger postings.
   */
  public async onPaymentCaptured(tx: Prisma.TransactionClient, paymentId: string): Promise<void> {
    const existingPosting = await tx.financialLedgerEntry.findUnique({
      where: { idempotencyKey: `pay_cap:${paymentId}:gc` },
      select: { id: true },
    });
    if (existingPosting) {
      return; // Idempotent guard against duplicate posting
    }

    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      include: {
        booking: {
          select: {
            id: true,
            bookingReference: true,
            providerId: true,
            status: true,
            isEndOtpVerified: true,
            platformFee: true,
            taxAmount: true,
            discountAmount: true,
            commissionRateBpsSnapshot: true,
            currency: true,
          },
        },
      },
    });

    if (!payment) {
      throw new AppError("Payment not found for ledger posting.", 404, "PAYMENT_NOT_FOUND");
    }

    const snapshot = (payment.financialSnapshot as Partial<BookingFinancialSnapshot> | null) ?? {};
    const freshSnapshot =
      snapshot.commissionRateBps !== undefined
        ? snapshot
        : await this.resolveOrCaptureBookingFinancialSnapshot(tx, payment.bookingId);

    const commissionRateBps = freshSnapshot.commissionRateBps ?? 1000;
    const rawPlatformFeePaise = freshSnapshot.platformFeePaise ?? 0;
    const taxAmountPaise = freshSnapshot.taxAmountPaise ?? 0;
    const discountAmountPaise = freshSnapshot.discountAmountPaise ?? 0;
    // Inspection fees are never treated as service earnings or commission-bearing work unless an explicit policy applies
    const platformFeePaise = freshSnapshot.isInspectionFeeDeposit
      ? rawPlatformFeePaise + (freshSnapshot.inspectionFeePaise ?? 0)
      : rawPlatformFeePaise;

    const effectiveTaxPaise = taxAmountPaise <= payment.capturedAmountPaise ? taxAmountPaise : 0;
    const effectiveFeePaise =
      platformFeePaise + effectiveTaxPaise <= payment.capturedAmountPaise ? platformFeePaise : 0;

    let split = calculateCommissionSplit({
      capturedAmountPaise: payment.capturedAmountPaise,
      platformFeePaise: effectiveFeePaise,
      taxAmountPaise: effectiveTaxPaise,
      commissionRateBps,
    });

    const booking = payment.booking;
    const holdState = await this.hasBookingDisputeOrRefundHold(tx, booking.id);
    const isCompletedConfirmed =
      Boolean(booking.providerId) &&
      booking.isEndOtpVerified &&
      COMPLETED_BOOKING_STATUSES.has(booking.status);

    let targetProviderAccount: LedgerAccountType = LedgerAccountType.PROVIDER_PENDING;
    let commissionStatus: CommissionStatus = CommissionStatus.PENDING;
    let eligibleAt: Date | null = null;
    let nextBookingSettlementStatus: SettlementStatus = SettlementStatus.UNSETTLED;

    if (isCompletedConfirmed) {
      if (holdState.held) {
        targetProviderAccount = LedgerAccountType.PROVIDER_DISPUTE_HOLD;
        commissionStatus = CommissionStatus.PENDING;
        nextBookingSettlementStatus = SettlementStatus.ON_HOLD;
      } else {
        targetProviderAccount = LedgerAccountType.PROVIDER_PAYABLE;
        commissionStatus = CommissionStatus.ELIGIBLE_FOR_SETTLEMENT;
        eligibleAt = new Date();
        nextBookingSettlementStatus = SettlementStatus.READY_FOR_SETTLEMENT;
      }
    }

    if (booking.providerId && split.commissionBasePaise > 0) {
      const existingCommission = await tx.commission.findUnique({
        where: { bookingId: booking.id },
      });

      if (!existingCommission) {
        await tx.commission.create({
          data: {
            bookingId: booking.id,
            providerId: booking.providerId,
            paymentId: payment.id,
            quotationId: payment.quotationId,
            currency: payment.currency,
            grossAmount: paiseToDecimalString(split.grossAmountPaise),
            grossAmountPaise: split.grossAmountPaise,
            commissionRate: bpsToPercentString(split.commissionRateBps),
            commissionRateBps: split.commissionRateBps,
            commissionAmount: paiseToDecimalString(split.commissionAmountPaise),
            commissionAmountPaise: split.commissionAmountPaise,
            platformFee: paiseToDecimalString(split.platformFeePaise),
            platformFeePaise: split.platformFeePaise,
            taxAmountPaise: split.taxAmountPaise,
            discountAmountPaise,
            netProviderEarnings: paiseToDecimalString(split.netProviderEarningsPaise),
            netProviderEarningsPaise: split.netProviderEarningsPaise,
            roundingPolicy: split.roundingPolicy,
            status: commissionStatus,
            eligibleAt,
            eligibilityHoldReason: holdState.reason,
          },
        });
      } else if (existingCommission.status !== CommissionStatus.SETTLED) {
        // Compute cumulative split so incremental captures conserve total and avoid rounding drift
        const nextGross = existingCommission.grossAmountPaise + split.grossAmountPaise;
        const nextFee = existingCommission.platformFeePaise + split.platformFeePaise;
        const nextTax = existingCommission.taxAmountPaise + split.taxAmountPaise;
        const cumulative = calculateCommissionSplit({
          capturedAmountPaise: nextGross,
          platformFeePaise: nextFee,
          taxAmountPaise: nextTax,
          commissionRateBps: existingCommission.commissionRateBps,
        });
        const deltaComm = cumulative.commissionAmountPaise - existingCommission.commissionAmountPaise;
        const deltaProv =
          cumulative.netProviderEarningsPaise - existingCommission.netProviderEarningsPaise;

        if (deltaComm >= 0 && deltaProv >= 0) {
          split = {
            ...split,
            commissionAmountPaise: deltaComm,
            netProviderEarningsPaise: deltaProv,
          };
        }

        const nextComm = existingCommission.commissionAmountPaise + split.commissionAmountPaise;
        const nextNetProv =
          existingCommission.netProviderEarningsPaise + split.netProviderEarningsPaise;

        await tx.commission.update({
          where: { id: existingCommission.id },
          data: {
            quotationId: payment.quotationId ?? existingCommission.quotationId,
            grossAmount: paiseToDecimalString(nextGross),
            grossAmountPaise: nextGross,
            commissionAmount: paiseToDecimalString(nextComm),
            commissionAmountPaise: nextComm,
            platformFee: paiseToDecimalString(nextFee),
            platformFeePaise: nextFee,
            taxAmountPaise: nextTax,
            netProviderEarnings: paiseToDecimalString(nextNetProv),
            netProviderEarningsPaise: nextNetProv,
            ...(isCompletedConfirmed && !holdState.held
              ? {
                  status: CommissionStatus.ELIGIBLE_FOR_SETTLEMENT,
                  eligibleAt: existingCommission.eligibleAt ?? new Date(),
                  eligibilityHoldReason: null,
                }
              : {}),
          },
        });
      }

      await tx.booking.update({
        where: { id: booking.id },
        data: { settlementStatus: nextBookingSettlementStatus },
      });
    }

    const lines: LedgerPostingLine[] = [
      {
        accountType: LedgerAccountType.GATEWAY_CLEARING,
        direction: LedgerEntryDirection.DEBIT,
        amountPaise: split.grossAmountPaise,
        currency: payment.currency,
        bookingId: booking.id,
        paymentId: payment.id,
        idempotencyKey: `pay_cap:${payment.id}:gc`,
        description: `Payment captured for booking ${booking.bookingReference}`,
      },
    ];

    if (split.commissionAmountPaise > 0) {
      lines.push({
        accountType: LedgerAccountType.PLATFORM_COMMISSION,
        direction: LedgerEntryDirection.CREDIT,
        amountPaise: split.commissionAmountPaise,
        currency: payment.currency,
        providerId: booking.providerId,
        bookingId: booking.id,
        paymentId: payment.id,
        idempotencyKey: `pay_cap:${payment.id}:pc`,
        description: `Platform commission (${bpsToPercentString(split.commissionRateBps)}%) for ${booking.bookingReference}`,
      });
    }

    if (split.platformFeePaise > 0) {
      lines.push({
        accountType: LedgerAccountType.PLATFORM_FEE,
        direction: LedgerEntryDirection.CREDIT,
        amountPaise: split.platformFeePaise,
        currency: payment.currency,
        bookingId: booking.id,
        paymentId: payment.id,
        idempotencyKey: `pay_cap:${payment.id}:pf`,
        description: `Platform fee component for ${booking.bookingReference}`,
      });
    }

    if (split.taxAmountPaise > 0) {
      lines.push({
        accountType: LedgerAccountType.TAX_PAYABLE,
        direction: LedgerEntryDirection.CREDIT,
        amountPaise: split.taxAmountPaise,
        currency: payment.currency,
        bookingId: booking.id,
        paymentId: payment.id,
        idempotencyKey: `pay_cap:${payment.id}:tx`,
        description: `Tax component for ${booking.bookingReference}`,
      });
    }

    if (split.netProviderEarningsPaise > 0) {
      lines.push({
        accountType: targetProviderAccount,
        direction: LedgerEntryDirection.CREDIT,
        amountPaise: split.netProviderEarningsPaise,
        currency: payment.currency,
        providerId: booking.providerId,
        bookingId: booking.id,
        paymentId: payment.id,
        idempotencyKey: `pay_cap:${payment.id}:prov`,
        description: `Provider earnings for ${booking.bookingReference}`,
      });
    }

    await this.postBalancedJournalBatch(tx, LedgerEventType.PAYMENT_CAPTURE, lines);
  }

  /**
   * Links pre-assignment captured payment escrow to the newly assigned provider and creates Commission if absent.
   */
  public async onProviderAssignedToPaidBooking(
    tx: Prisma.TransactionClient,
    bookingId: string,
    providerId: string
  ): Promise<void> {
    const unassignedPending = await this.getBookingAccountBalance(
      tx,
      bookingId,
      LedgerAccountType.PROVIDER_PENDING,
      null
    );
    if (unassignedPending <= 0) {
      return;
    }

    const payment = await tx.payment.findFirst({
      where: { bookingId, capturedAmountPaise: { gt: 0 } },
      orderBy: { capturedAt: "desc" },
    });
    if (!payment) {
      return;
    }

    const snapshot = await this.resolveOrCaptureBookingFinancialSnapshot(tx, bookingId);
    const split = calculateCommissionSplit({
      capturedAmountPaise: payment.capturedAmountPaise,
      platformFeePaise:
        snapshot.platformFeePaise + snapshot.taxAmountPaise <= payment.capturedAmountPaise
          ? snapshot.platformFeePaise
          : 0,
      taxAmountPaise:
        snapshot.platformFeePaise + snapshot.taxAmountPaise <= payment.capturedAmountPaise
          ? snapshot.taxAmountPaise
          : 0,
      commissionRateBps: snapshot.commissionRateBps,
    });

    await tx.commission.upsert({
      where: { bookingId },
      create: {
        bookingId,
        providerId,
        paymentId: payment.id,
        quotationId: payment.quotationId,
        currency: payment.currency,
        grossAmount: paiseToDecimalString(split.grossAmountPaise),
        grossAmountPaise: split.grossAmountPaise,
        commissionRate: bpsToPercentString(split.commissionRateBps),
        commissionRateBps: split.commissionRateBps,
        commissionAmount: paiseToDecimalString(split.commissionAmountPaise),
        commissionAmountPaise: split.commissionAmountPaise,
        platformFee: paiseToDecimalString(split.platformFeePaise),
        platformFeePaise: split.platformFeePaise,
        taxAmountPaise: split.taxAmountPaise,
        discountAmountPaise: snapshot.discountAmountPaise,
        netProviderEarnings: paiseToDecimalString(split.netProviderEarningsPaise),
        netProviderEarningsPaise: split.netProviderEarningsPaise,
        roundingPolicy: split.roundingPolicy,
        status: CommissionStatus.PENDING,
      },
      update: {},
    });

    const uniqueSuffix = crypto.randomUUID().slice(0, 8);
    await this.postBalancedJournalBatch(tx, LedgerEventType.PROVIDER_ASSIGNED_ESCROW, [
      {
        accountType: LedgerAccountType.PROVIDER_PENDING,
        direction: LedgerEntryDirection.DEBIT,
        amountPaise: unassignedPending,
        providerId: null,
        bookingId,
        paymentId: payment.id,
        idempotencyKey: `assign_esc:${bookingId}:${providerId}:${uniqueSuffix}:dr`,
        description: "Transfer unassigned booking escrow to assigned provider pending balance",
      },
      {
        accountType: LedgerAccountType.PROVIDER_PENDING,
        direction: LedgerEntryDirection.CREDIT,
        amountPaise: unassignedPending,
        providerId,
        bookingId,
        paymentId: payment.id,
        idempotencyKey: `assign_esc:${bookingId}:${providerId}:${uniqueSuffix}:cr`,
        description: "Provider pending earnings assigned from booking escrow",
      },
    ]);
  }

  /**
   * Promotes pending earnings to eligible PROVIDER_PAYABLE (or PROVIDER_DISPUTE_HOLD if a hold exists)
   * when customer confirms completion via OTP.
   */
  public async onBookingCompletedAndConfirmed(
    tx: Prisma.TransactionClient,
    bookingId: string
  ): Promise<void> {
    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, providerId: true, status: true, isEndOtpVerified: true },
    });
    if (!booking?.providerId || !booking.isEndOtpVerified || !COMPLETED_BOOKING_STATUSES.has(booking.status)) {
      return;
    }

    await this.onProviderAssignedToPaidBooking(tx, bookingId, booking.providerId);

    const pendingPaise = await this.getBookingAccountBalance(
      tx,
      bookingId,
      LedgerAccountType.PROVIDER_PENDING,
      booking.providerId
    );
    if (pendingPaise <= 0) {
      return;
    }

    const holdState = await this.hasBookingDisputeOrRefundHold(tx, bookingId);
    const targetAccount = holdState.held
      ? LedgerAccountType.PROVIDER_DISPUTE_HOLD
      : LedgerAccountType.PROVIDER_PAYABLE;

    const batchTag = crypto.randomUUID().slice(0, 8);
    await this.postBalancedJournalBatch(
      tx,
      holdState.held ? LedgerEventType.DISPUTE_HOLD_PLACED : LedgerEventType.EARNINGS_ELIGIBLE,
      [
        {
          accountType: LedgerAccountType.PROVIDER_PENDING,
          direction: LedgerEntryDirection.DEBIT,
          amountPaise: pendingPaise,
          providerId: booking.providerId,
          bookingId,
          idempotencyKey: `elig:${bookingId}:${batchTag}:dr`,
          description: "Release pending booking earnings upon customer OTP completion",
        },
        {
          accountType: targetAccount,
          direction: LedgerEntryDirection.CREDIT,
          amountPaise: pendingPaise,
          providerId: booking.providerId,
          bookingId,
          idempotencyKey: `elig:${bookingId}:${batchTag}:cr`,
          description: holdState.held
            ? `Earnings held due to ${holdState.reason}`
            : "Booking earnings eligible for provider settlement",
        },
      ]
    );

    await tx.commission.updateMany({
      where: { bookingId, status: CommissionStatus.PENDING },
      data: holdState.held
        ? { eligibilityHoldReason: holdState.reason }
        : {
            status: CommissionStatus.ELIGIBLE_FOR_SETTLEMENT,
            eligibleAt: new Date(),
            eligibilityHoldReason: null,
          },
    });

    await tx.booking.update({
      where: { id: bookingId },
      data: {
        settlementStatus: holdState.held
          ? SettlementStatus.ON_HOLD
          : SettlementStatus.READY_FOR_SETTLEMENT,
      },
    });

    const ledgerBookingInfo = await tx.booking.findUnique({
      where: { id: bookingId },
      select: { bookingReference: true, provider: { select: { userId: true } } },
    });
    if (ledgerBookingInfo?.provider?.userId) {
      if (holdState.held) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: ledgerBookingInfo.provider.userId,
          templateKey: "PROVIDER_DISPUTE_HOLD_PLACED",
          bookingId,
          idempotencyKey: `ledger:${bookingId}:hold_open:${batchTag}:provider`,
          deepLink: `/provider/earnings`,
          variables: {
            bookingCode: ledgerBookingInfo.bookingReference,
            reason: holdState.reason || "Active complaint or pending refund",
          },
        });
      } else {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: ledgerBookingInfo.provider.userId,
          templateKey: "PROVIDER_EARNINGS_PAYABLE",
          bookingId,
          idempotencyKey: `ledger:${bookingId}:earnings_payable:${batchTag}:provider`,
          deepLink: `/provider/earnings`,
          variables: {
            bookingCode: ledgerBookingInfo.bookingReference,
            netPayoutInr: paiseToDecimalString(pendingPaise),
          },
        });
      }
    }
  }

  /**
   * Computes exact provider-earnings dispute/refund exposure for a single completed booking.
   * - Active unresolved complaint or FULL pending refund -> full remaining earned balance (out of PENDING).
   * - Partial pending refund(s) without active complaint -> exact provider reversal share only,
   *   never freezing unrelated provider balances.
   */
  public async computeBookingDisputeExposurePaise(
    tx: Prisma.TransactionClient,
    bookingId: string
  ): Promise<{ held: boolean; exposurePaise: number; reason: string | null }> {
    const [activeComplaint, pendingRefunds, commission, booking] = await Promise.all([
      tx.complaint.findFirst({
        where: { bookingId, status: { in: ACTIVE_COMPLAINT_STATUSES } },
        select: { id: true, ticketId: true },
      }),
      tx.refund.findMany({
        where: { bookingId, status: { in: ACTIVE_REFUND_HOLD_STATUSES } },
        select: {
          id: true,
          refundReference: true,
          paymentId: true,
          amountPaise: true,
          refundType: true,
        },
      }),
      tx.commission.findUnique({
        where: { bookingId },
        select: {
          grossAmountPaise: true,
          commissionAmountPaise: true,
          platformFeePaise: true,
          taxAmountPaise: true,
          netProviderEarningsPaise: true,
        },
      }),
      tx.booking.findUnique({
        where: { id: bookingId },
        select: { status: true, isEndOtpVerified: true },
      }),
    ]);

    if (!activeComplaint && pendingRefunds.length === 0) {
      return { held: false, exposurePaise: 0, reason: null };
    }

    const reason = activeComplaint
      ? `Active complaint ${activeComplaint.ticketId}`
      : `Pending refund ${pendingRefunds[0].refundReference}`;

    if (
      !commission ||
      !booking?.isEndOtpVerified ||
      !COMPLETED_BOOKING_STATUSES.has(booking.status)
    ) {
      return { held: true, exposurePaise: 0, reason };
    }

    const pendingEscrow = await this.getBookingAccountBalance(
      tx,
      bookingId,
      LedgerAccountType.PROVIDER_PENDING
    );
    if (pendingEscrow > 0) {
      // Still locked in PROVIDER_PENDING (already non-withdrawable)
      return { held: true, exposurePaise: 0, reason };
    }

    const captureEntries = await tx.financialLedgerEntry.findMany({
      where: { bookingId, eventType: LedgerEventType.PAYMENT_CAPTURE },
      select: { accountType: true, direction: true, amountPaise: true },
    });
    const refundReversals = await tx.financialLedgerEntry.findMany({
      where: { bookingId, eventType: LedgerEventType.REFUND_REVERSAL },
      select: { accountType: true, direction: true, amountPaise: true },
    });

    let origComm = 0;
    let origFee = 0;
    let origTax = 0;
    let origProv = 0;
    for (const e of captureEntries) {
      if (e.direction !== LedgerEntryDirection.CREDIT) continue;
      if (e.accountType === LedgerAccountType.PLATFORM_COMMISSION) origComm += e.amountPaise;
      else if (e.accountType === LedgerAccountType.PLATFORM_FEE) origFee += e.amountPaise;
      else if (e.accountType === LedgerAccountType.TAX_PAYABLE) origTax += e.amountPaise;
      else if (
        e.accountType === LedgerAccountType.PROVIDER_PENDING ||
        e.accountType === LedgerAccountType.PROVIDER_PAYABLE ||
        e.accountType === LedgerAccountType.PROVIDER_DISPUTE_HOLD
      ) {
        origProv += e.amountPaise;
      }
    }

    let revComm = 0;
    let revFee = 0;
    let revTax = 0;
    let revProv = 0;
    for (const e of refundReversals) {
      if (e.direction !== LedgerEntryDirection.DEBIT) continue;
      if (e.accountType === LedgerAccountType.PLATFORM_COMMISSION) revComm += e.amountPaise;
      else if (e.accountType === LedgerAccountType.PLATFORM_FEE) revFee += e.amountPaise;
      else if (e.accountType === LedgerAccountType.TAX_PAYABLE) revTax += e.amountPaise;
      else if (
        e.accountType === LedgerAccountType.PROVIDER_PENDING ||
        e.accountType === LedgerAccountType.PROVIDER_PAYABLE ||
        e.accountType === LedgerAccountType.PROVIDER_DISPUTE_HOLD
      ) {
        revProv += e.amountPaise;
      }
    }

    const remComm = Math.max(0, origComm - revComm);
    const remFee = Math.max(0, origFee - revFee);
    const remTax = Math.max(0, origTax - revTax);
    const remProv = Math.max(0, origProv - revProv);
    const remCaptured = remComm + remFee + remTax + remProv;

    if (remProv <= 0) {
      return { held: true, exposurePaise: 0, reason };
    }

    if (activeComplaint || pendingRefunds.some((r) => r.refundType === RefundType.FULL)) {
      return { held: true, exposurePaise: remProv, reason };
    }

    const pendingRefundSum = Math.min(
      remCaptured,
      pendingRefunds.reduce((sum, r) => sum + r.amountPaise, 0)
    );
    if (pendingRefundSum <= 0 || remCaptured <= 0) {
      return { held: true, exposurePaise: 0, reason };
    }

    const split = calculateRefundReversalSplit({
      refundAmountPaise: pendingRefundSum,
      remainingCapturedPaise: remCaptured,
      remainingCommissionPaise: remComm,
      remainingProviderPaise: remProv,
      remainingPlatformFeePaise: remFee,
      remainingTaxPaise: remTax,
    });

    return {
      held: true,
      exposurePaise: Math.min(remProv, split.providerDeductionPaise),
      reason,
    };
  }

  /**
   * Computes total active dispute/refund exposure and unencumbered reserved balance for a provider.
   * Considers PROVIDER_PAYABLE, PROVIDER_DISPUTE_HOLD, and SETTLEMENT_CLEARING without double-holding.
   */
  public async getSettlementDisputeBlockState(
    tx: Prisma.TransactionClient,
    providerId: string
  ): Promise<{
    requiredDisputeHoldTotalPaise: number;
    currentlyHeldPaise: number;
    currentlyPayablePaise: number;
    inFlightReservedPaise: number;
    reservedEncumbrancePaise: number;
    unencumberedReservedPaise: number;
    activeReasons: string[];
  }> {
    const [activeComplaints, activeRefunds, entries] = await Promise.all([
      tx.complaint.findMany({
        where: { providerId, status: { in: ACTIVE_COMPLAINT_STATUSES } },
        select: { bookingId: true },
      }),
      tx.refund.findMany({
        where: {
          booking: { providerId },
          status: { in: ACTIVE_REFUND_HOLD_STATUSES },
        },
        select: { bookingId: true },
      }),
      tx.financialLedgerEntry.findMany({
        where: {
          providerId,
          accountType: {
            in: [
              LedgerAccountType.PROVIDER_PAYABLE,
              LedgerAccountType.PROVIDER_DISPUTE_HOLD,
              LedgerAccountType.SETTLEMENT_CLEARING,
            ],
          },
        },
        select: { accountType: true, direction: true, amountPaise: true },
      }),
    ]);

    const affectedBookingIds = new Set<string>();
    for (const c of activeComplaints) affectedBookingIds.add(c.bookingId);
    for (const r of activeRefunds) affectedBookingIds.add(r.bookingId);

    let requiredDisputeHoldTotalPaise = 0;
    const activeReasons: string[] = [];
    for (const bId of affectedBookingIds) {
      const exp = await this.computeBookingDisputeExposurePaise(tx, bId);
      if (exp.exposurePaise > 0) {
        requiredDisputeHoldTotalPaise += exp.exposurePaise;
        if (exp.reason) activeReasons.push(exp.reason);
      }
    }

    let currentlyPayablePaise = 0;
    let currentlyHeldPaise = 0;
    let inFlightReservedPaise = 0;
    for (const e of entries) {
      const signed = e.direction === LedgerEntryDirection.CREDIT ? e.amountPaise : -e.amountPaise;
      if (e.accountType === LedgerAccountType.PROVIDER_PAYABLE) currentlyPayablePaise += signed;
      else if (e.accountType === LedgerAccountType.PROVIDER_DISPUTE_HOLD) currentlyHeldPaise += signed;
      else if (e.accountType === LedgerAccountType.SETTLEMENT_CLEARING) inFlightReservedPaise += signed;
    }

    const unheldExposurePaise = Math.max(0, requiredDisputeHoldTotalPaise - currentlyHeldPaise);
    const payableCoveredPaise = Math.max(0, currentlyPayablePaise);
    const negativePayableDebtPaise = Math.max(0, -currentlyPayablePaise);
    const reservedEncumbrancePaise =
      Math.max(0, unheldExposurePaise - payableCoveredPaise) + negativePayableDebtPaise;
    const unencumberedReservedPaise = inFlightReservedPaise - reservedEncumbrancePaise;

    return {
      requiredDisputeHoldTotalPaise,
      currentlyHeldPaise,
      currentlyPayablePaise,
      inFlightReservedPaise,
      reservedEncumbrancePaise,
      unencumberedReservedPaise,
      activeReasons,
    };
  }

  /**
   * Synchronizes PROVIDER_DISPUTE_HOLD for a disputed/pending-refund booking against PROVIDER_PAYABLE
   * without ever double-holding amounts already in PROVIDER_DISPUTE_HOLD or reserved in SETTLEMENT_CLEARING.
   */
  public async syncBookingDisputeHold(
    tx: Prisma.TransactionClient,
    bookingId: string,
    reasonTag?: string
  ): Promise<void> {
    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, providerId: true },
    });
    if (!booking?.providerId) {
      return;
    }

    const exposure = await this.computeBookingDisputeExposurePaise(tx, bookingId);
    const [currentBookingHold, totalProviderPayable] = await Promise.all([
      this.getBookingAccountBalance(
        tx,
        bookingId,
        LedgerAccountType.PROVIDER_DISPUTE_HOLD,
        booking.providerId
      ),
      this.getProviderAccountNet(tx, booking.providerId, LedgerAccountType.PROVIDER_PAYABLE),
    ]);

    const delta = exposure.exposurePaise - Math.max(0, currentBookingHold);
    if (delta > 0) {
      const moveFromPayable = Math.min(delta, Math.max(0, totalProviderPayable));
      if (moveFromPayable > 0) {
        const tag = crypto.randomUUID().slice(0, 8);
        const label = reasonTag || exposure.reason || "Dispute hold";
        await this.postBalancedJournalBatch(tx, LedgerEventType.DISPUTE_HOLD_PLACED, [
          {
            accountType: LedgerAccountType.PROVIDER_PAYABLE,
            direction: LedgerEntryDirection.DEBIT,
            amountPaise: moveFromPayable,
            providerId: booking.providerId,
            bookingId,
            idempotencyKey: `hold_open:${bookingId}:${tag}:dr`,
            description: `Dispute hold placed (${label})`.slice(0, 255),
          },
          {
            accountType: LedgerAccountType.PROVIDER_DISPUTE_HOLD,
            direction: LedgerEntryDirection.CREDIT,
            amountPaise: moveFromPayable,
            providerId: booking.providerId,
            bookingId,
            idempotencyKey: `hold_open:${bookingId}:${tag}:cr`,
            description: `Dispute hold active (${label})`.slice(0, 255),
          },
        ]);
        const holdBook = await tx.booking.findUnique({
          where: { id: bookingId },
          select: { bookingReference: true, provider: { select: { userId: true } } },
        });
        if (holdBook?.provider?.userId) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: holdBook.provider.userId,
            templateKey: "PROVIDER_DISPUTE_HOLD_PLACED",
            bookingId,
            idempotencyKey: `ledger:${bookingId}:hold_sync_open:${tag}:provider`,
            deepLink: `/provider/earnings`,
            variables: {
              bookingCode: holdBook.bookingReference,
              reason: label,
            },
          });
        }
      }
    } else if (delta < 0) {
      const releaseAmount = Math.min(-delta, Math.max(0, currentBookingHold));
      if (releaseAmount > 0) {
        const tag = crypto.randomUUID().slice(0, 8);
        await this.postBalancedJournalBatch(tx, LedgerEventType.DISPUTE_HOLD_RELEASED, [
          {
            accountType: LedgerAccountType.PROVIDER_DISPUTE_HOLD,
            direction: LedgerEntryDirection.DEBIT,
            amountPaise: releaseAmount,
            providerId: booking.providerId,
            bookingId,
            idempotencyKey: `hold_rel:${bookingId}:${tag}:dr`,
            description: "Release excess or resolved dispute hold",
          },
          {
            accountType: LedgerAccountType.PROVIDER_PAYABLE,
            direction: LedgerEntryDirection.CREDIT,
            amountPaise: releaseAmount,
            providerId: booking.providerId,
            bookingId,
            idempotencyKey: `hold_rel:${bookingId}:${tag}:cr`,
            description: "Dispute hold released to provider payable balance",
          },
        ]);
        const relBook = await tx.booking.findUnique({
          where: { id: bookingId },
          select: { bookingReference: true, provider: { select: { userId: true } } },
        });
        if (relBook?.provider?.userId) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: relBook.provider.userId,
            templateKey: "PROVIDER_DISPUTE_HOLD_RELEASED",
            bookingId,
            idempotencyKey: `ledger:${bookingId}:hold_sync_rel:${tag}:provider`,
            deepLink: `/provider/earnings`,
            variables: {
              bookingCode: relBook.bookingReference,
            },
          });
        }
      }
    }

    if (exposure.held) {
      await tx.commission.updateMany({
        where: {
          bookingId,
          status: { in: [CommissionStatus.PENDING, CommissionStatus.ELIGIBLE_FOR_SETTLEMENT] },
        },
        data: {
          status: CommissionStatus.PENDING,
          eligibilityHoldReason: exposure.reason ?? reasonTag ?? "Active dispute or pending refund",
        },
      });
      await tx.booking.updateMany({
        where: { id: bookingId, settlementStatus: SettlementStatus.READY_FOR_SETTLEMENT },
        data: { settlementStatus: SettlementStatus.ON_HOLD },
      });
    }
  }

  /**
   * Synchronizes holds for all currently active disputed/pending-refund bookings of a provider
   * (e.g. after a settlement rejection releases funds back into PROVIDER_PAYABLE).
   */
  public async syncProviderDisputeHolds(
    tx: Prisma.TransactionClient,
    providerId: string
  ): Promise<void> {
    const [activeComplaints, activeRefunds] = await Promise.all([
      tx.complaint.findMany({
        where: { providerId, status: { in: ACTIVE_COMPLAINT_STATUSES } },
        select: { bookingId: true },
      }),
      tx.refund.findMany({
        where: { booking: { providerId }, status: { in: ACTIVE_REFUND_HOLD_STATUSES } },
        select: { bookingId: true },
      }),
    ]);

    const bookingIds = new Set<string>();
    for (const c of activeComplaints) bookingIds.add(c.bookingId);
    for (const r of activeRefunds) bookingIds.add(r.bookingId);

    for (const bookingId of bookingIds) {
      await this.syncBookingDisputeHold(tx, bookingId);
    }
  }

  /**
   * Moves any unreserved eligible earnings exposure for the disputed booking into PROVIDER_DISPUTE_HOLD.
   */
  public async onDisputeOpened(
    tx: Prisma.TransactionClient,
    bookingId: string,
    complaintTicketId: string
  ): Promise<void> {
    await this.syncBookingDisputeHold(tx, bookingId, complaintTicketId);
  }

  /**
   * Releases PROVIDER_DISPUTE_HOLD back to PROVIDER_PAYABLE when complaint/refund holds clear.
   */
  public async onDisputeResolved(tx: Prisma.TransactionClient, bookingId: string): Promise<void> {
    await this.syncBookingDisputeHold(tx, bookingId);

    const holdState = await this.hasBookingDisputeOrRefundHold(tx, bookingId);
    if (holdState.held) {
      return;
    }

    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, providerId: true, status: true, isEndOtpVerified: true },
    });
    if (!booking?.providerId || !booking.isEndOtpVerified || !COMPLETED_BOOKING_STATUSES.has(booking.status)) {
      return;
    }

    const updatedComm = await tx.commission.updateMany({
      where: { bookingId, status: CommissionStatus.PENDING },
      data: {
        status: CommissionStatus.ELIGIBLE_FOR_SETTLEMENT,
        eligibleAt: new Date(),
        eligibilityHoldReason: null,
      },
    });

    if (updatedComm.count > 0) {
      await tx.booking.updateMany({
        where: { id: bookingId, settlementStatus: SettlementStatus.ON_HOLD },
        data: { settlementStatus: SettlementStatus.READY_FOR_SETTLEMENT },
      });
    }
  }

  /**
   * Posts immutable compensating reversal entries for an executed refund.
   */
  public async postRefundReversal(
    tx: Prisma.TransactionClient,
    params: { refundId: string; actorUserId: string }
  ): Promise<void> {
    const existing = await tx.financialLedgerEntry.findUnique({
      where: { idempotencyKey: `ref_rev:${params.refundId}:gc` },
      select: { id: true },
    });
    if (existing) {
      return;
    }

    const refund = await tx.refund.findUnique({
      where: { id: params.refundId },
      include: {
        payment: {
          include: {
            booking: { select: { id: true, bookingReference: true, providerId: true } },
          },
        },
      },
    });
    if (!refund) {
      throw new AppError("Refund not found for ledger reversal.", 404, "REFUND_NOT_FOUND");
    }

    const payment = refund.payment;
    const captureEntries = await tx.financialLedgerEntry.findMany({
      where: { paymentId: payment.id, eventType: LedgerEventType.PAYMENT_CAPTURE },
      select: { accountType: true, direction: true, amountPaise: true },
    });

    const priorReversals = await tx.financialLedgerEntry.findMany({
      where: { paymentId: payment.id, eventType: LedgerEventType.REFUND_REVERSAL },
      select: { accountType: true, direction: true, amountPaise: true },
    });

    let origCommission = 0;
    let origFee = 0;
    let origTax = 0;
    let origProvider = 0;

    for (const e of captureEntries) {
      if (e.direction !== LedgerEntryDirection.CREDIT) continue;
      if (e.accountType === LedgerAccountType.PLATFORM_COMMISSION) origCommission += e.amountPaise;
      else if (e.accountType === LedgerAccountType.PLATFORM_FEE) origFee += e.amountPaise;
      else if (e.accountType === LedgerAccountType.TAX_PAYABLE) origTax += e.amountPaise;
      else if (
        e.accountType === LedgerAccountType.PROVIDER_PENDING ||
        e.accountType === LedgerAccountType.PROVIDER_PAYABLE ||
        e.accountType === LedgerAccountType.PROVIDER_DISPUTE_HOLD
      ) {
        origProvider += e.amountPaise;
      }
    }

    let revCommission = 0;
    let revFee = 0;
    let revTax = 0;
    let revProvider = 0;

    for (const e of priorReversals) {
      if (e.direction !== LedgerEntryDirection.DEBIT) continue;
      if (e.accountType === LedgerAccountType.PLATFORM_COMMISSION) revCommission += e.amountPaise;
      else if (e.accountType === LedgerAccountType.PLATFORM_FEE) revFee += e.amountPaise;
      else if (e.accountType === LedgerAccountType.TAX_PAYABLE) revTax += e.amountPaise;
      else if (
        e.accountType === LedgerAccountType.PROVIDER_PENDING ||
        e.accountType === LedgerAccountType.PROVIDER_PAYABLE ||
        e.accountType === LedgerAccountType.PROVIDER_DISPUTE_HOLD
      ) {
        revProvider += e.amountPaise;
      }
    }

    const remCommission = origCommission - revCommission;
    const remFee = origFee - revFee;
    const remTax = origTax - revTax;
    const remProvider = origProvider - revProvider;
    const remainingCapturedPaise = remCommission + remFee + remTax + remProvider;

    const split = calculateRefundReversalSplit({
      refundAmountPaise: refund.amountPaise,
      remainingCapturedPaise,
      remainingCommissionPaise: remCommission,
      remainingProviderPaise: remProvider,
      remainingPlatformFeePaise: remFee,
      remainingTaxPaise: remTax,
    });

    const booking = payment.booking;
    const lines: LedgerPostingLine[] = [
      {
        accountType: LedgerAccountType.GATEWAY_CLEARING,
        direction: LedgerEntryDirection.CREDIT,
        amountPaise: refund.amountPaise,
        currency: refund.currency,
        bookingId: booking.id,
        paymentId: payment.id,
        refundId: refund.id,
        postedByUserId: params.actorUserId,
        idempotencyKey: `ref_rev:${refund.id}:gc`,
        description: `Refund ${refund.refundReference} processed for ${booking.bookingReference}`,
      },
    ];

    if (split.commissionReversalPaise > 0) {
      lines.push({
        accountType: LedgerAccountType.PLATFORM_COMMISSION,
        direction: LedgerEntryDirection.DEBIT,
        amountPaise: split.commissionReversalPaise,
        currency: refund.currency,
        providerId: booking.providerId,
        bookingId: booking.id,
        paymentId: payment.id,
        refundId: refund.id,
        postedByUserId: params.actorUserId,
        idempotencyKey: `ref_rev:${refund.id}:pc`,
        description: `Commission reversal for refund ${refund.refundReference}`,
      });
    }

    if (split.platformFeeReversalPaise > 0) {
      lines.push({
        accountType: LedgerAccountType.PLATFORM_FEE,
        direction: LedgerEntryDirection.DEBIT,
        amountPaise: split.platformFeeReversalPaise,
        currency: refund.currency,
        bookingId: booking.id,
        paymentId: payment.id,
        refundId: refund.id,
        postedByUserId: params.actorUserId,
        idempotencyKey: `ref_rev:${refund.id}:pf`,
        description: `Platform fee reversal for refund ${refund.refundReference}`,
      });
    }

    if (split.taxReversalPaise > 0) {
      lines.push({
        accountType: LedgerAccountType.TAX_PAYABLE,
        direction: LedgerEntryDirection.DEBIT,
        amountPaise: split.taxReversalPaise,
        currency: refund.currency,
        bookingId: booking.id,
        paymentId: payment.id,
        refundId: refund.id,
        postedByUserId: params.actorUserId,
        idempotencyKey: `ref_rev:${refund.id}:tx`,
        description: `Tax reversal for refund ${refund.refundReference}`,
      });
    }

    if (split.providerDeductionPaise > 0) {
      // Deduct deterministically from booking's pending -> hold -> provider payable
      const pendingBal = Math.max(
        0,
        await this.getBookingAccountBalance(tx, booking.id, LedgerAccountType.PROVIDER_PENDING)
      );
      const holdBal = Math.max(
        0,
        await this.getBookingAccountBalance(tx, booking.id, LedgerAccountType.PROVIDER_DISPUTE_HOLD)
      );

      let remainingToDeduct = split.providerDeductionPaise;
      const fromPending = Math.min(remainingToDeduct, pendingBal);
      remainingToDeduct -= fromPending;

      const fromHold = Math.min(remainingToDeduct, holdBal);
      remainingToDeduct -= fromHold;

      const fromPayable = remainingToDeduct;

      if (fromPending > 0) {
        lines.push({
          accountType: LedgerAccountType.PROVIDER_PENDING,
          direction: LedgerEntryDirection.DEBIT,
          amountPaise: fromPending,
          currency: refund.currency,
          providerId: booking.providerId,
          bookingId: booking.id,
          paymentId: payment.id,
          refundId: refund.id,
          postedByUserId: params.actorUserId,
          idempotencyKey: `ref_rev:${refund.id}:prov_pend`,
          description: `Pending earnings deduction for refund ${refund.refundReference}`,
        });
      }
      if (fromHold > 0) {
        lines.push({
          accountType: LedgerAccountType.PROVIDER_DISPUTE_HOLD,
          direction: LedgerEntryDirection.DEBIT,
          amountPaise: fromHold,
          currency: refund.currency,
          providerId: booking.providerId,
          bookingId: booking.id,
          paymentId: payment.id,
          refundId: refund.id,
          postedByUserId: params.actorUserId,
          idempotencyKey: `ref_rev:${refund.id}:prov_hold`,
          description: `Dispute hold deduction for refund ${refund.refundReference}`,
        });
      }
      if (fromPayable > 0) {
        lines.push({
          accountType: LedgerAccountType.PROVIDER_PAYABLE,
          direction: LedgerEntryDirection.DEBIT,
          amountPaise: fromPayable,
          currency: refund.currency,
          providerId: booking.providerId,
          bookingId: booking.id,
          paymentId: payment.id,
          refundId: refund.id,
          postedByUserId: params.actorUserId,
          idempotencyKey: `ref_rev:${refund.id}:prov_pay`,
          description: `Payable balance deduction for refund ${refund.refundReference}`,
        });
      }
    }

    await this.postBalancedJournalBatch(tx, LedgerEventType.REFUND_REVERSAL, lines);

    const bookingPayments = await tx.payment.findMany({
      where: { bookingId: booking.id, capturedAmountPaise: { gt: 0 } },
      select: { capturedAmountPaise: true, refundedAmountPaise: true },
    });
    const bookingRemainingCaptured = bookingPayments.reduce(
      (sum, p) => sum + Math.max(0, p.capturedAmountPaise - p.refundedAmountPaise),
      0
    );

    if (bookingPayments.length > 0 && bookingRemainingCaptured === 0) {
      await tx.commission.updateMany({
        where: { bookingId: booking.id },
        data: { status: CommissionStatus.REFUNDED },
      });
    }
  }

  /**
   * Reserves requested settlement amount atomically from PROVIDER_PAYABLE -> SETTLEMENT_CLEARING.
   */
  public async postSettlementReservation(
    tx: Prisma.TransactionClient,
    params: {
      settlementId: string;
      settlementReference: string;
      providerId: string;
      amountPaise: number;
      actorUserId: string;
    }
  ): Promise<void> {
    await this.postBalancedJournalBatch(tx, LedgerEventType.SETTLEMENT_RESERVED, [
      {
        accountType: LedgerAccountType.PROVIDER_PAYABLE,
        direction: LedgerEntryDirection.DEBIT,
        amountPaise: params.amountPaise,
        currency: Currency.INR,
        providerId: params.providerId,
        settlementId: params.settlementId,
        postedByUserId: params.actorUserId,
        idempotencyKey: `settle_res:${params.settlementId}:dr`,
        description: `Balance reserved for settlement ${params.settlementReference}`,
      },
      {
        accountType: LedgerAccountType.SETTLEMENT_CLEARING,
        direction: LedgerEntryDirection.CREDIT,
        amountPaise: params.amountPaise,
        currency: Currency.INR,
        providerId: params.providerId,
        settlementId: params.settlementId,
        postedByUserId: params.actorUserId,
        idempotencyKey: `settle_res:${params.settlementId}:cr`,
        description: `Settlement clearing reservation for ${params.settlementReference}`,
      },
    ]);
  }

  /**
   * Finalizes a paid settlement atomically: clears SETTLEMENT_CLEARING -> SETTLEMENT_PAYOUT.
   * Idempotent via unique idempotencyKeys on the finalization entries.
   */
  public async postSettlementPaid(
    tx: Prisma.TransactionClient,
    params: {
      settlementId: string;
      settlementReference: string;
      providerId: string;
      amountPaise: number;
      externalTransferRef: string;
      actorUserId: string;
    }
  ): Promise<void> {
    const existing = await tx.financialLedgerEntry.findUnique({
      where: { idempotencyKey: `settle_paid:${params.settlementId}:dr` },
      select: { id: true },
    });
    if (existing) {
      return;
    }

    await this.postBalancedJournalBatch(tx, LedgerEventType.SETTLEMENT_PAID, [
      {
        accountType: LedgerAccountType.SETTLEMENT_CLEARING,
        direction: LedgerEntryDirection.DEBIT,
        amountPaise: params.amountPaise,
        currency: Currency.INR,
        providerId: params.providerId,
        settlementId: params.settlementId,
        postedByUserId: params.actorUserId,
        idempotencyKey: `settle_paid:${params.settlementId}:dr`,
        description: `Clear settlement reservation ${params.settlementReference} upon payout`.slice(0, 255),
        metadata: { externalTransferRef: params.externalTransferRef },
      },
      {
        accountType: LedgerAccountType.SETTLEMENT_PAYOUT,
        direction: LedgerEntryDirection.CREDIT,
        amountPaise: params.amountPaise,
        currency: Currency.INR,
        providerId: params.providerId,
        settlementId: params.settlementId,
        postedByUserId: params.actorUserId,
        idempotencyKey: `settle_paid:${params.settlementId}:cr`,
        description: `Externally verified payout ${params.settlementReference} (${params.externalTransferRef})`.slice(
          0,
          255
        ),
        metadata: { externalTransferRef: params.externalTransferRef },
      },
    ]);
  }

  /**
   * Releases a rejected or cancelled settlement reservation back to PROVIDER_PAYABLE via immutable reversal.
   */
  public async postSettlementRelease(
    tx: Prisma.TransactionClient,
    params: {
      settlementId: string;
      settlementReference: string;
      providerId: string;
      amountPaise: number;
      actorUserId: string;
      reason: string;
    }
  ): Promise<void> {
    await this.postBalancedJournalBatch(tx, LedgerEventType.SETTLEMENT_RELEASED, [
      {
        accountType: LedgerAccountType.SETTLEMENT_CLEARING,
        direction: LedgerEntryDirection.DEBIT,
        amountPaise: params.amountPaise,
        currency: Currency.INR,
        providerId: params.providerId,
        settlementId: params.settlementId,
        postedByUserId: params.actorUserId,
        idempotencyKey: `settle_rel:${params.settlementId}:dr`,
        description: `Release settlement reservation ${params.settlementReference}: ${params.reason}`.slice(0, 255),
      },
      {
        accountType: LedgerAccountType.PROVIDER_PAYABLE,
        direction: LedgerEntryDirection.CREDIT,
        amountPaise: params.amountPaise,
        currency: Currency.INR,
        providerId: params.providerId,
        settlementId: params.settlementId,
        postedByUserId: params.actorUserId,
        idempotencyKey: `settle_rel:${params.settlementId}:cr`,
        description: `Restored balance from rejected settlement ${params.settlementReference}`,
      },
    ]);
  }

  private async getProviderAccountNet(
    tx: Prisma.TransactionClient | typeof prisma,
    providerId: string,
    accountType: LedgerAccountType
  ): Promise<number> {
    const rows = await tx.financialLedgerEntry.findMany({
      where: { providerId, accountType },
      select: { direction: true, amountPaise: true },
    });
    let net = 0;
    for (const r of rows) {
      net += r.direction === LedgerEntryDirection.CREDIT ? r.amountPaise : -r.amountPaise;
    }
    return net;
  }

  /**
   * Computes exact provider financial summary strictly from immutable ledger entries and settlements.
   */
  public async getProviderBalanceSummary(
    client: Prisma.TransactionClient | typeof prisma,
    providerId: string
  ): Promise<ProviderBalanceSummary> {
    const entries = await client.financialLedgerEntry.findMany({
      where: { providerId },
      select: { accountType: true, direction: true, eventType: true, amountPaise: true },
    });

    let grossEarnedPaise = 0;
    let pendingEarningsPaise = 0;
    let disputeHoldPaise = 0;
    let netPayableBalancePaise = 0;
    let reservedForSettlementPaise = 0;
    let paidSettlementsPaise = 0;
    let refundDeductionsPaise = 0;

    for (const e of entries) {
      const signed = e.direction === LedgerEntryDirection.CREDIT ? e.amountPaise : -e.amountPaise;
      if (e.accountType === LedgerAccountType.PROVIDER_PENDING) {
        pendingEarningsPaise += signed;
      } else if (e.accountType === LedgerAccountType.PROVIDER_DISPUTE_HOLD) {
        disputeHoldPaise += signed;
      } else if (e.accountType === LedgerAccountType.PROVIDER_PAYABLE) {
        netPayableBalancePaise += signed;
      } else if (e.accountType === LedgerAccountType.SETTLEMENT_CLEARING) {
        reservedForSettlementPaise += signed;
      } else if (e.accountType === LedgerAccountType.SETTLEMENT_PAYOUT) {
        paidSettlementsPaise += signed;
      }

      if (
        e.eventType === LedgerEventType.PAYMENT_CAPTURE &&
        e.direction === LedgerEntryDirection.CREDIT &&
        (e.accountType === LedgerAccountType.PROVIDER_PENDING ||
          e.accountType === LedgerAccountType.PROVIDER_PAYABLE ||
          e.accountType === LedgerAccountType.PROVIDER_DISPUTE_HOLD)
      ) {
        grossEarnedPaise += e.amountPaise;
      }

      if (
        e.eventType === LedgerEventType.REFUND_REVERSAL &&
        e.direction === LedgerEntryDirection.DEBIT &&
        (e.accountType === LedgerAccountType.PROVIDER_PENDING ||
          e.accountType === LedgerAccountType.PROVIDER_PAYABLE ||
          e.accountType === LedgerAccountType.PROVIDER_DISPUTE_HOLD)
      ) {
        refundDeductionsPaise += e.amountPaise;
      }
    }

    const availableSettlementBalancePaise = Math.max(0, netPayableBalancePaise);
    const negativeBalanceDebtPaise = netPayableBalancePaise < 0 ? Math.abs(netPayableBalancePaise) : 0;

    return {
      providerId,
      currency: Currency.INR,
      grossEarnedPaise,
      pendingEarningsPaise,
      disputeHoldPaise,
      netPayableBalancePaise,
      availableSettlementBalancePaise,
      negativeBalanceDebtPaise,
      reservedForSettlementPaise,
      paidSettlementsPaise,
      refundDeductionsPaise,
    };
  }

  /**
   * Creates an immutable compensating FinancialAdjustment + balanced ledger batch.
   */
  public async postFinancialAdjustment(
    tx: Prisma.TransactionClient,
    params: {
      adjustmentId: string;
      adjustmentReference: string;
      direction: FinancialAdjustmentDirection;
      amountPaise: number;
      providerId?: string | null;
      bookingId?: string | null;
      paymentId?: string | null;
      settlementId?: string | null;
      reason: string;
      actorUserId: string;
    }
  ): Promise<void> {
    let drAccount: LedgerAccountType;
    let crAccount: LedgerAccountType;

    switch (params.direction) {
      case FinancialAdjustmentDirection.CREDIT_PROVIDER:
        if (!params.providerId) {
          throw new AppError("providerId is required for CREDIT_PROVIDER adjustment.", 400, "VALIDATION_ERROR");
        }
        drAccount = LedgerAccountType.FINANCIAL_ADJUSTMENT;
        crAccount = LedgerAccountType.PROVIDER_PAYABLE;
        break;
      case FinancialAdjustmentDirection.DEBIT_PROVIDER:
        if (!params.providerId) {
          throw new AppError("providerId is required for DEBIT_PROVIDER adjustment.", 400, "VALIDATION_ERROR");
        }
        drAccount = LedgerAccountType.PROVIDER_PAYABLE;
        crAccount = LedgerAccountType.FINANCIAL_ADJUSTMENT;
        break;
      case FinancialAdjustmentDirection.CREDIT_PLATFORM:
        drAccount = LedgerAccountType.FINANCIAL_ADJUSTMENT;
        crAccount = LedgerAccountType.PLATFORM_COMMISSION;
        break;
      case FinancialAdjustmentDirection.DEBIT_PLATFORM:
        drAccount = LedgerAccountType.PLATFORM_COMMISSION;
        crAccount = LedgerAccountType.FINANCIAL_ADJUSTMENT;
        break;
    }

    const desc = `Adjustment ${params.adjustmentReference}: ${params.reason}`.slice(0, 255);
    await this.postBalancedJournalBatch(tx, LedgerEventType.FINANCIAL_ADJUSTMENT, [
      {
        accountType: drAccount,
        direction: LedgerEntryDirection.DEBIT,
        amountPaise: params.amountPaise,
        currency: Currency.INR,
        providerId: params.providerId ?? null,
        bookingId: params.bookingId ?? null,
        paymentId: params.paymentId ?? null,
        settlementId: params.settlementId ?? null,
        adjustmentId: params.adjustmentId,
        postedByUserId: params.actorUserId,
        idempotencyKey: `adj:${params.adjustmentId}:dr`,
        description: desc,
      },
      {
        accountType: crAccount,
        direction: LedgerEntryDirection.CREDIT,
        amountPaise: params.amountPaise,
        currency: Currency.INR,
        providerId: params.providerId ?? null,
        bookingId: params.bookingId ?? null,
        paymentId: params.paymentId ?? null,
        settlementId: params.settlementId ?? null,
        adjustmentId: params.adjustmentId,
        postedByUserId: params.actorUserId,
        idempotencyKey: `adj:${params.adjustmentId}:cr`,
        description: desc,
      },
    ]);
  }
}

export const financialLedgerService = new FinancialLedgerService();
