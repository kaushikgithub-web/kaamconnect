import {
  BookingStatus,
  Currency,
  PricingModel,
  PricingType,
  Prisma,
  QuotationScope,
  QuotationStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { AdminActorContext } from "./admin-directory.service";
import {
  decimalToPaise,
  divideRoundHalfEven,
  paiseToDecimalString,
  percentToBps,
} from "../utils/money";

export function resolvePricingModel(cataloguePricingType: PricingType): PricingModel {
  if (cataloguePricingType === PricingType.QUOTE) {
    return PricingModel.INSPECTION_QUOTE;
  }
  return PricingModel.FIXED_PRICE;
}

export function buildCancellationPolicySummary(input: {
  pricingModel: PricingModel;
  inspectionFeePaise: number;
  inspectionFeeRefundable: boolean;
  customInspectionPolicy?: string | null;
}): string {
  if (input.pricingModel === PricingModel.FIXED_PRICE) {
    return (
      "Free cancellation prior to work start. Any additional work outside the original fixed scope requires customer approval on-platform before execution. Never pay cash or cancel at a partner's request to bypass KaamConnect."
    );
  }

  const feeText = paiseToDecimalString(input.inspectionFeePaise);
  const refundClause = input.inspectionFeeRefundable
    ? "The inspection fee is refundable if you reject the submitted quotation or if the partner fails to complete the inspection."
    : "The inspection fee covers the partner's on-site assessment visit and is non-refundable once inspection is completed.";
  const custom = input.customInspectionPolicy ? ` ${input.customInspectionPolicy}` : "";
  return `Inspection visit booking (inspection fee INR ${feeText}). Work starts only after you approve an itemised quotation version. ${refundClause}${custom}`;
}

export interface ComputedServicePricingTerms {
  serviceId: string;
  serviceSlug: string;
  serviceVersion: number;
  nameEn: string;
  nameHi: string | null;
  cataloguePricingType: PricingType;
  pricingModel: PricingModel;
  unit: string;
  estimatedDuration: string;
  currency: Currency;
  baseAmountPaise: number;
  inspectionFeePaise: number;
  inspectionFeeRefundable: boolean;
  inspectionFeePolicy: string | null;
  platformFeePaise: number;
  taxRateBps: number;
  taxAmountPaise: number;
  commissionRateBps: number;
  estimatedInitialPayablePaise: number;
  includedItems: Prisma.JsonValue;
  excludedItems: Prisma.JsonValue;
  additionalChargesInfoEn: string | null;
  additionalChargesInfoHi: string | null;
  cancellationPolicySummary: string;
}

export class PricingSnapshotService {
  /**
   * Computes authoritative server-side pricing terms from catalogue definitions using integer paise.
   */
  public async resolveServicePricingTerms(
    serviceId: string,
    txClient?: Prisma.TransactionClient
  ): Promise<ComputedServicePricingTerms> {
    if (txClient) {
      const lockedSvc = await txClient.$queryRaw<
        Array<{ id: string; categoryId: string }>
      >`
        SELECT "id", "categoryId"
        FROM public."services"
        WHERE "id" = ${serviceId}::uuid
        FOR SHARE
      `;
      if (lockedSvc && lockedSvc.length > 0) {
        await txClient.$queryRaw`
          SELECT "id"
          FROM public."service_categories"
          WHERE "id" = ${lockedSvc[0].categoryId}::uuid
          FOR SHARE
        `;
      }
    }

    const db = txClient ?? prisma;
    const service = await db.service.findUnique({
      where: { id: serviceId },
      include: {
        category: {
          select: {
            id: true,
            isActive: true,
            commissionRatePercent: true,
            platformFee: true,
          },
        },
      },
    });

    if (!service || !service.isActive || !service.category.isActive) {
      throw new AppError(
        "Requested service is unavailable or inactive.",
        404,
        "SERVICE_NOT_AVAILABLE"
      );
    }

    const pricingModel = resolvePricingModel(service.pricingType);
    const catalogueBasePaise = decimalToPaise(service.price);
    const inspectionFeePaise = service.inspectionPrice
      ? decimalToPaise(service.inspectionPrice)
      : 0;
    const baseAmountPaise =
      pricingModel === PricingModel.FIXED_PRICE ? catalogueBasePaise : 0;
    const platformFeePaise = service.category.platformFee
      ? decimalToPaise(service.category.platformFee)
      : 0;
    const commissionRateBps = percentToBps(
      service.customCommissionRatePercent ?? service.category.commissionRatePercent
    );

    const initialTaxBase =
      pricingModel === PricingModel.FIXED_PRICE ? baseAmountPaise : inspectionFeePaise;
    const taxAmountPaise = divideRoundHalfEven(
      BigInt(initialTaxBase) * BigInt(service.taxRateBps),
      10000n
    );
    const estimatedInitialPayablePaise = initialTaxBase + platformFeePaise + taxAmountPaise;

    const cancellationPolicySummary = buildCancellationPolicySummary({
      pricingModel,
      inspectionFeePaise,
      inspectionFeeRefundable: service.inspectionFeeRefundable,
      customInspectionPolicy: service.inspectionFeePolicy,
    });

    return {
      serviceId: service.id,
      serviceSlug: service.slug,
      serviceVersion: service.version,
      nameEn: service.nameEn,
      nameHi: service.nameHi,
      cataloguePricingType: service.pricingType,
      pricingModel,
      unit: service.unit,
      estimatedDuration: service.estimatedDuration,
      currency: Currency.INR,
      baseAmountPaise,
      inspectionFeePaise,
      inspectionFeeRefundable: service.inspectionFeeRefundable,
      inspectionFeePolicy: service.inspectionFeePolicy,
      platformFeePaise,
      taxRateBps: service.taxRateBps,
      taxAmountPaise,
      commissionRateBps,
      estimatedInitialPayablePaise,
      includedItems: service.includedItems,
      excludedItems: service.excludedItems ?? [],
      additionalChargesInfoEn: service.additionalChargesInfoEn,
      additionalChargesInfoHi: service.additionalChargesInfoHi,
      cancellationPolicySummary,
    };
  }

  /**
   * Public/customer-safe pricing terms projection (omits internal commission rate).
   */
  public async getPublicOrCustomerServicePricing(serviceId: string) {
    const terms = await this.resolveServicePricingTerms(serviceId);
    return {
      serviceId: terms.serviceId,
      serviceSlug: terms.serviceSlug,
      serviceVersion: terms.serviceVersion,
      nameEn: terms.nameEn,
      nameHi: terms.nameHi,
      pricingModel: terms.pricingModel,
      cataloguePricingType: terms.cataloguePricingType,
      unit: terms.unit,
      estimatedDuration: terms.estimatedDuration,
      currency: terms.currency,
      baseAmountPaise: terms.baseAmountPaise,
      baseAmount: paiseToDecimalString(terms.baseAmountPaise),
      inspectionFeePaise: terms.inspectionFeePaise,
      inspectionFee: paiseToDecimalString(terms.inspectionFeePaise),
      inspectionFeeRefundable: terms.inspectionFeeRefundable,
      inspectionFeePolicy: terms.inspectionFeePolicy,
      platformFeePaise: terms.platformFeePaise,
      platformFee: paiseToDecimalString(terms.platformFeePaise),
      taxRateBps: terms.taxRateBps,
      taxAmountPaise: terms.taxAmountPaise,
      estimatedInitialPayablePaise: terms.estimatedInitialPayablePaise,
      estimatedInitialPayable: paiseToDecimalString(terms.estimatedInitialPayablePaise),
      includedItems: terms.includedItems,
      excludedItems: terms.excludedItems,
      additionalChargesInfoEn: terms.additionalChargesInfoEn,
      additionalChargesInfoHi: terms.additionalChargesInfoHi,
      cancellationPolicySummary: terms.cancellationPolicySummary,
    };
  }

  /**
   * Creates the append-only immutable BookingPricingSnapshot record at booking creation.
   */
  public async createImmutableBookingSnapshot(
    tx: Prisma.TransactionClient,
    bookingId: string,
    terms: ComputedServicePricingTerms,
    discountAmountPaise = 0
  ) {
    const customerVisibleTerms = {
      pricingModel: terms.pricingModel,
      serviceVersion: terms.serviceVersion,
      currency: terms.currency,
      baseAmountPaise: terms.baseAmountPaise,
      inspectionFeePaise: terms.inspectionFeePaise,
      inspectionFeeRefundable: terms.inspectionFeeRefundable,
      inspectionFeePolicy: terms.inspectionFeePolicy,
      platformFeePaise: terms.platformFeePaise,
      taxRateBps: terms.taxRateBps,
      taxAmountPaise: terms.taxAmountPaise,
      discountAmountPaise,
      includedItems: terms.includedItems,
      excludedItems: terms.excludedItems,
      additionalChargesInfoEn: terms.additionalChargesInfoEn,
      additionalChargesInfoHi: terms.additionalChargesInfoHi,
      cancellationPolicySummary: terms.cancellationPolicySummary,
    };

    return tx.bookingPricingSnapshot.create({
      data: {
        bookingId,
        pricingModel: terms.pricingModel,
        cataloguePricingType: terms.cataloguePricingType,
        serviceId: terms.serviceId,
        serviceVersion: terms.serviceVersion,
        serviceSlugSnapshot: terms.serviceSlug,
        serviceNameEnSnapshot: terms.nameEn,
        serviceNameHiSnapshot: terms.nameHi,
        baseAmountPaise: terms.baseAmountPaise,
        currency: terms.currency,
        inspectionFeePaise: terms.inspectionFeePaise,
        inspectionFeeRefundable: terms.inspectionFeeRefundable,
        inspectionFeePolicy: terms.inspectionFeePolicy,
        cancellationPolicySummary: terms.cancellationPolicySummary,
        inclusionsSnapshot: (terms.includedItems ?? []) as Prisma.InputJsonValue,
        exclusionsSnapshot: (terms.excludedItems ?? []) as Prisma.InputJsonValue,
        platformFeePaise: terms.platformFeePaise,
        taxRateBpsSnapshot: terms.taxRateBps,
        taxAmountPaise: terms.taxAmountPaise,
        commissionRateBpsSnapshot: terms.commissionRateBps,
        customerVisibleTerms: customerVisibleTerms as Prisma.InputJsonValue,
      },
    });
  }

  /**
   * Authoritative booking payable reconciliation in integer paise.
   */
  public async computeReconciledBookingTotals(
    tx: Prisma.TransactionClient | typeof prisma,
    bookingId: string
  ) {
    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      include: {
        pricingSnapshot: true,
        quotations: {
          orderBy: [{ quotationScope: "asc" }, { revisionNumber: "asc" }],
          include: {
            items: { orderBy: { createdAt: "asc" } },
            decisions: { orderBy: { decidedAt: "asc" } },
          },
        },
        payments: {
          select: {
            id: true,
            status: true,
            amountPaise: true,
            capturedAmountPaise: true,
            refundedAmountPaise: true,
          },
        },
      },
    });

    if (!booking) {
      throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    }

    const pricingModel =
      booking.pricingSnapshot?.pricingModel ??
      booking.pricingModelSnapshot ??
      resolvePricingModel(booking.pricingTypeSnapshot);

    const snapshotBasePaise =
      booking.pricingSnapshot?.baseAmountPaise ?? decimalToPaise(booking.baseAmount);
    const snapshotInspectionFeePaise = booking.pricingSnapshot?.inspectionFeePaise ?? 0;
    const snapshotPlatformFeePaise =
      booking.pricingSnapshot?.platformFeePaise ?? decimalToPaise(booking.platformFee);
    const snapshotTaxPaise =
      booking.pricingSnapshot?.taxAmountPaise ?? decimalToPaise(booking.taxAmount);
    const discountPaise = decimalToPaise(booking.discountAmount);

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

    const additionalWorkTotalPaise = approvedAdditional.reduce(
      (sum, q) => sum + (q.approvedTotalPaise ?? q.totalAmountPaise),
      0
    );

    let originalAgreedAmountPaise: number;
    let initialPlatformFeePaise = 0;
    let initialTaxAmountPaise = 0;
    let initialDiscountAmountPaise = 0;

    if (pricingModel === PricingModel.INSPECTION_QUOTE) {
      if (approvedPrimary) {
        originalAgreedAmountPaise =
          approvedPrimary.approvedTotalPaise ?? approvedPrimary.totalAmountPaise;
      } else {
        originalAgreedAmountPaise = snapshotInspectionFeePaise;
        initialPlatformFeePaise = snapshotPlatformFeePaise;
        initialTaxAmountPaise = snapshotTaxPaise;
        initialDiscountAmountPaise = discountPaise;
      }
    } else {
      originalAgreedAmountPaise = snapshotBasePaise;
      initialPlatformFeePaise = snapshotPlatformFeePaise;
      initialTaxAmountPaise = snapshotTaxPaise;
      initialDiscountAmountPaise = discountPaise;
    }

    const originalNetTotalPaise = Math.max(
      0,
      originalAgreedAmountPaise +
        initialPlatformFeePaise +
        initialTaxAmountPaise -
        initialDiscountAmountPaise
    );

    const finalPayableTotalPaise = originalNetTotalPaise + additionalWorkTotalPaise;

    const totalCapturedPaise = booking.payments.reduce(
      (sum, p) => sum + p.capturedAmountPaise,
      0
    );
    const totalRefundedPaise = booking.payments.reduce(
      (sum, p) => sum + p.refundedAmountPaise,
      0
    );
    const netCapturedPaise = Math.max(0, totalCapturedPaise - totalRefundedPaise);
    const remainingPayablePaise = Math.max(0, finalPayableTotalPaise - netCapturedPaise);

    return {
      booking,
      pricingModel,
      originalAgreedAmountPaise,
      initialPlatformFeePaise,
      initialTaxAmountPaise,
      initialDiscountAmountPaise,
      originalNetTotalPaise,
      approvedPrimaryQuotation: approvedPrimary ?? null,
      approvedAdditionalQuotations: approvedAdditional,
      additionalWorkTotalPaise,
      finalPayableTotalPaise,
      totalCapturedPaise,
      totalRefundedPaise,
      netCapturedPaise,
      remainingPayablePaise,
      isReconciled:
        booking.status === BookingStatus.CANCELLED ||
        booking.totalAmountPaise === null ||
        booking.totalAmountPaise === finalPayableTotalPaise,
    };
  }

  /**
   * Returns customer/provider/admin invoice breakdown and immutable pricing history.
   */
  public async getBookingInvoiceForActor(
    actor:
      | { role: "CUSTOMER"; userId: string }
      | { role: "PROVIDER"; providerId: string }
      | { role: "ADMIN"; adminActor: AdminActorContext },
    bookingId: string
  ) {
    if (actor.role === "ADMIN") {
      assertAdminPermission(actor.adminActor, AdminPermission.PRICING_READ);
    }

    const reconciled = await this.computeReconciledBookingTotals(prisma, bookingId);
    const b = reconciled.booking;

    if (actor.role === "CUSTOMER" && b.customerId !== actor.userId) {
      throw new AppError("Access denied to this booking invoice.", 403, "FORBIDDEN");
    }
    if (actor.role === "PROVIDER" && b.providerId !== actor.providerId) {
      throw new AppError(
        "Only the currently assigned provider can view this booking invoice.",
        403,
        "FORBIDDEN"
      );
    }

    return {
      bookingId: b.id,
      bookingReference: b.bookingReference,
      status: b.status,
      currency: b.currency,
      pricingModel: reconciled.pricingModel,
      pricingSnapshot: b.pricingSnapshot
        ? {
            id: b.pricingSnapshot.id,
            pricingModel: b.pricingSnapshot.pricingModel,
            serviceId: b.pricingSnapshot.serviceId,
            serviceVersion: b.pricingSnapshot.serviceVersion,
            serviceNameEn: b.pricingSnapshot.serviceNameEnSnapshot,
            serviceNameHi: b.pricingSnapshot.serviceNameHiSnapshot,
            baseAmountPaise: b.pricingSnapshot.baseAmountPaise,
            inspectionFeePaise: b.pricingSnapshot.inspectionFeePaise,
            inspectionFeeRefundable: b.pricingSnapshot.inspectionFeeRefundable,
            inspectionFeePolicy: b.pricingSnapshot.inspectionFeePolicy,
            cancellationPolicySummary: b.pricingSnapshot.cancellationPolicySummary,
            inclusionsSnapshot: b.pricingSnapshot.inclusionsSnapshot,
            exclusionsSnapshot: b.pricingSnapshot.exclusionsSnapshot,
            platformFeePaise: b.pricingSnapshot.platformFeePaise,
            taxRateBpsSnapshot: b.pricingSnapshot.taxRateBpsSnapshot,
            taxAmountPaise: b.pricingSnapshot.taxAmountPaise,
            ...(actor.role === "ADMIN"
              ? { commissionRateBpsSnapshot: b.pricingSnapshot.commissionRateBpsSnapshot }
              : {}),
            createdAt: b.pricingSnapshot.createdAt,
          }
        : null,
      primaryQuotation: reconciled.approvedPrimaryQuotation
        ? {
            id: reconciled.approvedPrimaryQuotation.id,
            quotationNumber: reconciled.approvedPrimaryQuotation.quotationNumber,
            revisionNumber: reconciled.approvedPrimaryQuotation.revisionNumber,
            approvedTotalPaise:
              reconciled.approvedPrimaryQuotation.approvedTotalPaise ??
              reconciled.approvedPrimaryQuotation.totalAmountPaise,
            approvedAt: reconciled.approvedPrimaryQuotation.approvedAt,
          }
        : null,
      additionalWorkQuotations: reconciled.approvedAdditionalQuotations.map((q) => ({
        id: q.id,
        quotationNumber: q.quotationNumber,
        revisionNumber: q.revisionNumber,
        approvedTotalPaise: q.approvedTotalPaise ?? q.totalAmountPaise,
        approvedAt: q.approvedAt,
        workStartedAt: q.workStartedAt,
        workCompletedAt: q.workCompletedAt,
      })),
      reconciliation: {
        originalNetTotalPaise: reconciled.originalNetTotalPaise,
        additionalWorkTotalPaise: reconciled.additionalWorkTotalPaise,
        finalPayableTotalPaise: reconciled.finalPayableTotalPaise,
        finalPayableTotal: paiseToDecimalString(reconciled.finalPayableTotalPaise),
        totalCapturedPaise: reconciled.totalCapturedPaise,
        totalRefundedPaise: reconciled.totalRefundedPaise,
        netCapturedPaise: reconciled.netCapturedPaise,
        remainingPayablePaise: reconciled.remainingPayablePaise,
        isReconciled: reconciled.isReconciled,
      },
    };
  }
}

export const pricingSnapshotService = new PricingSnapshotService();
