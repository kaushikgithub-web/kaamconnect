import crypto from "crypto";
import {
  AssignmentStatus,
  BookingStatus,
  Currency,
  PaymentStatus,
  PricingModel,
  Prisma,
  QuotationDecisionType,
  QuotationItemType,
  QuotationScope,
  QuotationStatus,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { AdminActorContext, PaginationQuery } from "./admin-directory.service";
import { executeBookingTransition } from "./booking-lifecycle.service";
import {
  decimalToPaise,
  divideRoundHalfEven,
  paiseToDecimalString,
} from "../utils/money";
import {
  pricingSnapshotService,
  resolvePricingModel,
} from "./pricing-snapshot.service";
import { integritySignalService } from "./integrity-signal.service";
import { conductPolicyService } from "./conduct-policy.service";
import { notificationPublisherService } from "./notifications";

export interface QuotationLineItemInput {
  itemType: QuotationItemType;
  itemDescription: string;
  quantity: string | number;
  unit: string;
  unitPricePaise: number;
  taxAmountPaise?: number;
  discountAmountPaise?: number;
  warrantyTerms?: string;
}

export interface ComputedQuotationTotals {
  laborChargesPaise: number;
  materialChargesPaise: number;
  transportChargesPaise: number;
  otherChargesPaise: number;
  subtotalPaise: number;
  taxTotalPaise: number;
  discountTotalPaise: number;
  totalAmountPaise: number;
  computedItems: Array<{
    itemType: QuotationItemType;
    legacyItemType: string;
    itemDescription: string;
    quantityStr: string;
    unit: string;
    unitPricePaise: number;
    taxAmountPaise: number;
    discountAmountPaise: number;
    lineTotalPaise: number;
    warrantyTerms: string | null;
  }>;
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    Boolean(err) &&
    typeof err === "object" &&
    (err as { code?: string }).code === "P2002"
  );
}

function toLegacyItemType(t: QuotationItemType): string {
  switch (t) {
    case QuotationItemType.LABOUR:
      return "LABOR";
    case QuotationItemType.MATERIAL:
      return "MATERIAL";
    case QuotationItemType.TRANSPORT:
      return "TRANSPORT";
    case QuotationItemType.EQUIPMENT:
      return "EQUIPMENT";
    case QuotationItemType.DISCOUNT:
      return "DISCOUNT";
    case QuotationItemType.TAX:
      return "TAX";
    default:
      return "OTHER";
  }
}

export function computeQuotationBreakdown(
  items: QuotationLineItemInput[]
): ComputedQuotationTotals {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError(
      "Quotation must contain at least one itemised line item.",
      400,
      "EMPTY_QUOTATION_ITEMS"
    );
  }

  let laborChargesPaise = 0;
  let materialChargesPaise = 0;
  let transportChargesPaise = 0;
  let otherChargesPaise = 0;
  let subtotalPaise = 0;
  let taxTotalPaise = 0;
  let discountTotalPaise = 0;

  const computedItems: ComputedQuotationTotals["computedItems"] = [];

  for (const item of items) {
    if (!Number.isInteger(item.unitPricePaise) || item.unitPricePaise <= 0) {
      throw new AppError(
        `Invalid unitPricePaise for '${item.itemDescription}': must be a positive integer.`,
        400,
        "INVALID_LINE_ITEM_PRICE"
      );
    }

    const qtyX100 = decimalToPaise(item.quantity);
    if (qtyX100 <= 0) {
      throw new AppError(
        `Invalid quantity for '${item.itemDescription}': must be positive.`,
        400,
        "INVALID_LINE_ITEM_QUANTITY"
      );
    }

    const lineTax = item.taxAmountPaise ?? 0;
    const lineDiscount = item.discountAmountPaise ?? 0;
    if (
      !Number.isInteger(lineTax) ||
      lineTax < 0 ||
      !Number.isInteger(lineDiscount) ||
      lineDiscount < 0
    ) {
      throw new AppError(
        "Line item taxAmountPaise and discountAmountPaise must be non-negative integers.",
        400,
        "INVALID_LINE_ITEM_ADJUSTMENTS"
      );
    }

    const baseLinePaise = divideRoundHalfEven(
      BigInt(item.unitPricePaise) * BigInt(qtyX100),
      100n
    );

    if (item.itemType === QuotationItemType.DISCOUNT) {
      if (lineTax > 0 || lineDiscount > 0) {
        throw new AppError(
          "DISCOUNT line items cannot also carry taxAmountPaise or discountAmountPaise.",
          400,
          "INVALID_DISCOUNT_LINE_ITEM"
        );
      }
      discountTotalPaise += baseLinePaise;
      computedItems.push({
        itemType: item.itemType,
        legacyItemType: toLegacyItemType(item.itemType),
        itemDescription: item.itemDescription,
        quantityStr: paiseToDecimalString(qtyX100),
        unit: item.unit,
        unitPricePaise: item.unitPricePaise,
        taxAmountPaise: 0,
        discountAmountPaise: baseLinePaise,
        lineTotalPaise: baseLinePaise,
        warrantyTerms: item.warrantyTerms ?? null,
      });
      continue;
    }

    if (item.itemType === QuotationItemType.TAX) {
      if (lineDiscount > 0) {
        throw new AppError(
          "TAX line items cannot carry discountAmountPaise.",
          400,
          "INVALID_TAX_LINE_ITEM"
        );
      }
      const taxAmount = baseLinePaise + lineTax;
      taxTotalPaise += taxAmount;
      computedItems.push({
        itemType: item.itemType,
        legacyItemType: toLegacyItemType(item.itemType),
        itemDescription: item.itemDescription,
        quantityStr: paiseToDecimalString(qtyX100),
        unit: item.unit,
        unitPricePaise: item.unitPricePaise,
        taxAmountPaise: taxAmount,
        discountAmountPaise: 0,
        lineTotalPaise: taxAmount,
        warrantyTerms: item.warrantyTerms ?? null,
      });
      continue;
    }

    if (lineDiscount > baseLinePaise) {
      throw new AppError(
        `Line discount cannot exceed base amount for '${item.itemDescription}'.`,
        400,
        "LINE_DISCOUNT_EXCEEDS_BASE"
      );
    }

    const netLinePaise = baseLinePaise + lineTax - lineDiscount;
    subtotalPaise += baseLinePaise;
    taxTotalPaise += lineTax;
    discountTotalPaise += lineDiscount;

    if (item.itemType === QuotationItemType.LABOUR) {
      laborChargesPaise += baseLinePaise;
    } else if (item.itemType === QuotationItemType.MATERIAL) {
      materialChargesPaise += baseLinePaise;
    } else if (item.itemType === QuotationItemType.TRANSPORT) {
      transportChargesPaise += baseLinePaise;
      otherChargesPaise += baseLinePaise;
    } else {
      otherChargesPaise += baseLinePaise;
    }

    computedItems.push({
      itemType: item.itemType,
      legacyItemType: toLegacyItemType(item.itemType),
      itemDescription: item.itemDescription,
      quantityStr: paiseToDecimalString(qtyX100),
      unit: item.unit,
      unitPricePaise: item.unitPricePaise,
      taxAmountPaise: lineTax,
      discountAmountPaise: lineDiscount,
      lineTotalPaise: netLinePaise,
      warrantyTerms: item.warrantyTerms ?? null,
    });
  }

  const totalAmountPaise = subtotalPaise + taxTotalPaise - discountTotalPaise;
  if (totalAmountPaise <= 0) {
    throw new AppError(
      "Quotation totalAmountPaise must be greater than zero after discounts.",
      400,
      "INVALID_QUOTATION_TOTAL"
    );
  }

  return {
    laborChargesPaise,
    materialChargesPaise,
    transportChargesPaise,
    otherChargesPaise,
    subtotalPaise,
    taxTotalPaise,
    discountTotalPaise,
    totalAmountPaise,
    computedItems,
  };
}

function generateQuotationNumber(): string {
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `QT-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

export class QuotationService {
  private async assertProviderOperational(providerId: string) {
    const provider = await prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: {
        id: true,
        verificationStatus: true,
        isSuspended: true,
        deactivatedAt: true,
        user: { select: { status: true, deletedAt: true } },
      },
    });
    if (!provider || provider.user.deletedAt || provider.user.status !== UserStatus.ACTIVE) {
      throw new AppError("Active provider account is required.", 403, "ACCOUNT_INACTIVE");
    }
    if (provider.isSuspended || provider.deactivatedAt) {
      throw new AppError(
        "Suspended or deactivated provider cannot perform quotation actions.",
        403,
        "PROVIDER_SUSPENDED_OR_DEACTIVATED"
      );
    }
    if (provider.verificationStatus !== VerificationStatus.VERIFIED) {
      throw new AppError(
        "Only verified providers can perform quotation actions.",
        403,
        "PROVIDER_NOT_VERIFIED"
      );
    }
  }

  /**
   * Provider visits customer for an INSPECTION_QUOTE booking and records inspection outcome.
   */
  public async recordInspection(
    providerId: string,
    providerUserId: string,
    bookingId: string,
    input: { notes: string; expectedStatus?: BookingStatus }
  ) {
    await this.assertProviderOperational(providerId);

    return prisma.$transaction(async (tx) => {
      await conductPolicyService.assertProviderConductCompliant(tx, providerId);

      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          providerId: string | null;
          assignmentStatus: AssignmentStatus;
          status: BookingStatus;
          pricingTypeSnapshot: string;
          pricingModelSnapshot: PricingModel | null;
          arrivalRecordedAt: Date | null;
        }>
      >`
        SELECT "id", "providerId", "assignmentStatus", "status",
               "pricingTypeSnapshot"::text AS "pricingTypeSnapshot",
               "pricingModelSnapshot",
               "arrivalRecordedAt"
        FROM public."bookings"
        WHERE "id" = ${bookingId}::uuid
        FOR UPDATE
      `;

      if (!locked || locked.length === 0) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }

      const booking = locked[0];
      if (booking.providerId !== providerId) {
        throw new AppError(
          "Only the currently assigned provider can record inspection.",
          403,
          "FORBIDDEN"
        );
      }
      if (booking.assignmentStatus !== AssignmentStatus.ACCEPTED) {
        throw new AppError(
          "Assignment must be accepted before recording inspection.",
          409,
          "ASSIGNMENT_NOT_ACCEPTED"
        );
      }

      const effectiveModel =
        booking.pricingModelSnapshot ??
        (booking.pricingTypeSnapshot === "QUOTE"
          ? PricingModel.INSPECTION_QUOTE
          : PricingModel.FIXED_PRICE);

      if (effectiveModel !== PricingModel.INSPECTION_QUOTE) {
        throw new AppError(
          "Inspection recording applies only to INSPECTION_QUOTE bookings.",
          409,
          "NOT_INSPECTION_BOOKING"
        );
      }

      const now = new Date();
      const transition = await executeBookingTransition(tx, {
        bookingId,
        action: "PROVIDER_RECORD_INSPECTION",
        actorUserId: providerUserId,
        actorType: "PROVIDER",
        expectedStatus: input.expectedStatus,
        reasonNote: input.notes,
        metadata: { providerId, inspectionRecorded: true },
        bookingUpdateData: {
          arrivalRecordedAt: booking.arrivalRecordedAt ?? now,
          inspectionRecordedAt: now,
          inspectionNotes: input.notes,
        },
      });

      const bookingDetails = await tx.booking.findUnique({
        where: { id: bookingId },
        select: { customerId: true, bookingReference: true, serviceNameSnapshotEn: true },
      });
      if (bookingDetails) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: bookingDetails.customerId,
          templateKey: "QUOTATION_INSPECTION_RECORDED",
          bookingId,
          idempotencyKey: `booking:${bookingId}:inspection:${transition.history.id}:customer`,
          deepLink: `/bookings/${bookingId}/quotations`,
          variables: {
            bookingCode: bookingDetails.bookingReference,
            serviceName: bookingDetails.serviceNameSnapshotEn,
          },
        });
      }

      return {
        booking: transition.booking,
        inspectionRecordedAt: now,
        inspectionNotes: input.notes,
      };
    });
  }

  /**
   * Provider creates an initial PRIMARY quotation (inspection bookings) or ADDITIONAL_WORK quotation
   * (either FIXED_PRICE or INSPECTION_QUOTE bookings).
   */
  public async createQuotation(
    providerId: string,
    providerUserId: string,
    bookingId: string,
    input: {
      quotationScope: QuotationScope;
      items: QuotationLineItemInput[];
      validityHours?: number;
      notes?: string;
      warrantyTerms?: string;
    }
  ) {
    await this.assertProviderOperational(providerId);
    const totals = computeQuotationBreakdown(input.items);
    const validityHours = input.validityHours ?? 72;

    try {
      return await prisma.$transaction(async (tx) => {
        await conductPolicyService.assertProviderConductCompliant(tx, providerId);

        const locked = await tx.$queryRaw<
          Array<{
            id: string;
            customerId: string;
            providerId: string | null;
            assignmentStatus: AssignmentStatus;
            status: BookingStatus;
            pricingModelSnapshot: PricingModel | null;
            pricingTypeSnapshot: string;
            currency: Currency;
            inspectionRecordedAt: Date | null;
          }>
        >`
          SELECT "id", "customerId", "providerId", "assignmentStatus", "status",
                 "pricingModelSnapshot",
                 "pricingTypeSnapshot"::text AS "pricingTypeSnapshot",
                 "currency",
                 "inspectionRecordedAt"
          FROM public."bookings"
          WHERE "id" = ${bookingId}::uuid
          FOR UPDATE
        `;

        if (!locked || locked.length === 0) {
          throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
        }

        const booking = locked[0];
        if (booking.providerId !== providerId) {
          throw new AppError(
            "Only the currently assigned provider can submit quotations for this booking.",
            403,
            "FORBIDDEN"
          );
        }
        if (booking.assignmentStatus !== AssignmentStatus.ACCEPTED) {
          throw new AppError(
            "Provider must accept the booking before submitting a quotation.",
            409,
            "ASSIGNMENT_NOT_ACCEPTED"
          );
        }

        const pricingModel =
          booking.pricingModelSnapshot ??
          (booking.pricingTypeSnapshot === "QUOTE"
            ? PricingModel.INSPECTION_QUOTE
            : PricingModel.FIXED_PRICE);

        if (input.quotationScope === QuotationScope.PRIMARY) {
          if (pricingModel !== PricingModel.INSPECTION_QUOTE) {
            throw new AppError(
              "Primary quotation cannot replace a FIXED_PRICE booking snapshot. Submit an ADDITIONAL_WORK quotation instead.",
              409,
              "PRIMARY_QUOTATION_NOT_APPLICABLE_FOR_FIXED_PRICE"
            );
          }
          if (
            booking.status !== BookingStatus.QUOTATION_PENDING &&
            booking.status !== BookingStatus.QUOTATION_SUBMITTED
          ) {
            throw new AppError(
              `Primary quotation requires inspection outcome first (current booking status: ${booking.status}).`,
              409,
              "INSPECTION_REQUIRED_BEFORE_QUOTATION"
            );
          }

          const existingApprovedPrimary = await tx.quotation.findFirst({
            where: {
              bookingId,
              quotationScope: QuotationScope.PRIMARY,
              status: QuotationStatus.APPROVED,
            },
            select: { id: true },
          });
          if (existingApprovedPrimary) {
            throw new AppError(
              "Primary quotation is already approved for this booking.",
              409,
              "PRIMARY_QUOTATION_ALREADY_APPROVED"
            );
          }
        } else {
          // ADDITIONAL_WORK allowed on active post-acceptance / active-work bookings
          const allowedAdditionalStatuses = new Set<BookingStatus>([
            BookingStatus.PROVIDER_ACCEPTED,
            BookingStatus.ON_THE_WAY,
            BookingStatus.QUOTATION_APPROVED,
            BookingStatus.WORK_STARTED,
          ]);
          if (!allowedAdditionalStatuses.has(booking.status)) {
            throw new AppError(
              `Additional-work quotation cannot be submitted when booking is in status ${booking.status}.`,
              409,
              "INVALID_BOOKING_STATUS_FOR_ADDITIONAL_WORK"
            );
          }
          if (pricingModel === PricingModel.INSPECTION_QUOTE) {
            const approvedPrimary = await tx.quotation.findFirst({
              where: {
                bookingId,
                quotationScope: QuotationScope.PRIMARY,
                status: QuotationStatus.APPROVED,
              },
              select: { id: true },
            });
            if (!approvedPrimary) {
              throw new AppError(
                "Primary inspection quotation must be approved before submitting additional work.",
                409,
                "PRIMARY_QUOTATION_REQUIRED"
              );
            }
          }
        }

        const existingActivePending = await tx.quotation.findFirst({
          where: {
            bookingId,
            quotationScope: input.quotationScope,
            status: {
              in: [
                QuotationStatus.PENDING_APPROVAL,
                QuotationStatus.CLARIFICATION_REQUESTED,
              ],
            },
          },
          select: { id: true, revisionNumber: true },
        });
        if (existingActivePending) {
          throw new AppError(
            `An active ${input.quotationScope} quotation (v${existingActivePending.revisionNumber}) already exists; use revise instead.`,
            409,
            "ACTIVE_QUOTATION_EXISTS"
          );
        }

        const latestScopeQuote = await tx.quotation.findFirst({
          where: { bookingId, quotationScope: input.quotationScope },
          orderBy: { revisionNumber: "desc" },
          select: { id: true, revisionNumber: true },
        });
        const nextRevision = (latestScopeQuote?.revisionNumber ?? 0) + 1;
        const now = new Date();
        const expiresAt = new Date(now.getTime() + validityHours * 60 * 60 * 1000);

        const created = await tx.quotation.create({
          data: {
            quotationNumber: generateQuotationNumber(),
            bookingId,
            inspectorProviderId: providerId,
            createdByUserId: providerUserId,
            quotationScope: input.quotationScope,
            parentQuotationId: latestScopeQuote?.id ?? null,
            revisionNumber: nextRevision,
            revisionReason: nextRevision === 1 ? "Initial submission" : "Follow-up submission",
            status: QuotationStatus.PENDING_APPROVAL,
            currency: booking.currency,
            laborCharges: paiseToDecimalString(totals.laborChargesPaise),
            materialCharges: paiseToDecimalString(totals.materialChargesPaise),
            otherCharges: paiseToDecimalString(totals.otherChargesPaise),
            subtotalPaise: totals.subtotalPaise,
            taxTotalPaise: totals.taxTotalPaise,
            discountTotalPaise: totals.discountTotalPaise,
            transportChargesPaise: totals.transportChargesPaise,
            totalAmount: paiseToDecimalString(totals.totalAmountPaise),
            totalAmountPaise: totals.totalAmountPaise,
            validityHours,
            expiresAt,
            notes: input.notes ?? null,
            warrantyTerms: input.warrantyTerms ?? null,
            submittedAt: now,
            items: {
              create: totals.computedItems.map((it) => ({
                itemDescription: it.itemDescription,
                quantity: it.quantityStr,
                unit: it.unit,
                unitPrice: paiseToDecimalString(it.unitPricePaise),
                totalPrice: paiseToDecimalString(it.lineTotalPaise),
                itemType: it.legacyItemType,
                lineItemType: it.itemType,
                unitPricePaise: it.unitPricePaise,
                taxAmountPaise: it.taxAmountPaise,
                discountAmountPaise: it.discountAmountPaise,
                lineTotalPaise: it.lineTotalPaise,
                warrantyTerms: it.warrantyTerms,
              })),
            },
          },
          include: {
            items: { orderBy: { createdAt: "asc" } },
          },
        });

        if (input.quotationScope === QuotationScope.PRIMARY) {
          await executeBookingTransition(tx, {
            bookingId,
            action: "PROVIDER_SUBMIT_QUOTATION",
            actorUserId: providerUserId,
            actorType: "PROVIDER",
            reasonNote: `Submitted primary quotation ${created.quotationNumber} (v${created.revisionNumber})`,
            metadata: {
              quotationId: created.id,
              quotationScope: created.quotationScope,
              revisionNumber: created.revisionNumber,
              totalAmountPaise: created.totalAmountPaise,
            },
            bookingUpdateData: {
              quotationStatus: QuotationStatus.PENDING_APPROVAL,
            },
          });
        } else {
          await tx.bookingStatusHistory.create({
            data: {
              bookingId,
              actorUserId: providerUserId,
              fromStatus: booking.status,
              toStatus: booking.status,
              reasonNote: `Submitted additional-work quotation ${created.quotationNumber} (v${created.revisionNumber})`,
              metadata: {
                event: "ADDITIONAL_WORK_QUOTATION_SUBMITTED",
                quotationId: created.id,
                revisionNumber: created.revisionNumber,
                totalAmountPaise: created.totalAmountPaise,
              },
            },
          });
        }

        const quoteBookingRef = await tx.booking.findUnique({
          where: { id: bookingId },
          select: { customerId: true, bookingReference: true },
        });
        if (quoteBookingRef) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: quoteBookingRef.customerId,
            templateKey: "QUOTATION_SUBMITTED",
            bookingId,
            idempotencyKey: `quotation:${created.id}:submitted:customer`,
            deepLink: `/bookings/${bookingId}/quotations/${created.id}`,
            variables: {
              bookingCode: quoteBookingRef.bookingReference,
              quotationVersion: String(created.revisionNumber),
              totalAmountInr: paiseToDecimalString(created.totalAmountPaise),
            },
          });
        }

        return created;
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AppError(
          "Concurrent quotation submission conflict; please refresh quotation versions.",
          409,
          "QUOTATION_VERSION_CONFLICT"
        );
      }
      throw err;
    }
  }

  /**
   * Provider creates a revised immutable quotation version without overwriting earlier versions.
   */
  public async reviseQuotation(
    providerId: string,
    providerUserId: string,
    bookingId: string,
    quotationId: string,
    input: {
      revisionReason: string;
      items: QuotationLineItemInput[];
      validityHours?: number;
      notes?: string;
      warrantyTerms?: string;
    }
  ) {
    await this.assertProviderOperational(providerId);
    const totals = computeQuotationBreakdown(input.items);

    try {
      return await prisma.$transaction(async (tx) => {
        await conductPolicyService.assertProviderConductCompliant(tx, providerId);

        const lockedBookings = await tx.$queryRaw<
          Array<{
            id: string;
            customerId: string;
            providerId: string | null;
            assignmentStatus: AssignmentStatus;
            status: BookingStatus;
            currency: Currency;
          }>
        >`
          SELECT "id", "customerId", "providerId", "assignmentStatus", "status", "currency"
          FROM public."bookings"
          WHERE "id" = ${bookingId}::uuid
          FOR UPDATE
        `;

        if (!lockedBookings || lockedBookings.length === 0) {
          throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
        }

        const booking = lockedBookings[0];
        if (booking.providerId !== providerId) {
          throw new AppError("Access denied to revise this quotation.", 403, "FORBIDDEN");
        }
        if (booking.assignmentStatus !== AssignmentStatus.ACCEPTED) {
          throw new AppError("Assignment is not currently active.", 409, "ASSIGNMENT_NOT_ACCEPTED");
        }

        if (
          booking.status === BookingStatus.CANCELLED ||
          booking.status === BookingStatus.WORK_COMPLETED ||
          booking.status === BookingStatus.CUSTOMER_CONFIRMED ||
          booking.status === BookingStatus.COMPLETION_REQUESTED
        ) {
          throw new AppError(
            `Cannot revise quotation when booking is in status ${booking.status}.`,
            409,
            "BOOKING_NOT_REVISABLE"
          );
        }

        const lockedQuotes = await tx.$queryRaw<
          Array<{
            id: string;
            bookingId: string;
            quotationScope: QuotationScope;
            revisionNumber: number;
            status: QuotationStatus;
            validityHours: number;
            totalAmountPaise: number;
          }>
        >`
          SELECT "id", "bookingId", "quotationScope", "revisionNumber", "status", "validityHours", "totalAmountPaise"
          FROM public."quotations"
          WHERE "id" = ${quotationId}::uuid
          FOR UPDATE
        `;

        if (!lockedQuotes || lockedQuotes.length === 0 || lockedQuotes[0].bookingId !== bookingId) {
          throw new AppError("Quotation not found for this booking.", 404, "QUOTATION_NOT_FOUND");
        }

        const prevQuote = lockedQuotes[0];
        if (
          prevQuote.status === QuotationStatus.APPROVED ||
          prevQuote.status === QuotationStatus.SUPERSEDED
        ) {
          throw new AppError(
            `Quotation v${prevQuote.revisionNumber} in status ${prevQuote.status} cannot be revised.`,
            409,
            "QUOTATION_CANNOT_BE_REVISED"
          );
        }

        const latestForScope = await tx.quotation.findFirst({
          where: { bookingId, quotationScope: prevQuote.quotationScope },
          orderBy: { revisionNumber: "desc" },
          select: { id: true, revisionNumber: true },
        });
        if (!latestForScope || latestForScope.id !== prevQuote.id) {
          throw new AppError(
            "Only the latest quotation version can be revised.",
            409,
            "STALE_QUOTATION_REVISION_TARGET"
          );
        }

        await tx.quotation.update({
          where: { id: prevQuote.id },
          data: { status: QuotationStatus.SUPERSEDED },
        });

        const now = new Date();
        await tx.quotationDecision.create({
          data: {
            quotationId: prevQuote.id,
            bookingId,
            quotationVersion: prevQuote.revisionNumber,
            quotationScope: prevQuote.quotationScope,
            decisionType: QuotationDecisionType.SUPERSEDED,
            actorUserId: providerUserId,
            actorRole: "PROVIDER",
            reasonOrNote: input.revisionReason,
            decidedAt: now,
          },
        });
        const validityHours = input.validityHours ?? prevQuote.validityHours ?? 72;
        const expiresAt = new Date(now.getTime() + validityHours * 60 * 60 * 1000);
        const nextRevision = prevQuote.revisionNumber + 1;

        const created = await tx.quotation.create({
          data: {
            quotationNumber: generateQuotationNumber(),
            bookingId,
            inspectorProviderId: providerId,
            createdByUserId: providerUserId,
            quotationScope: prevQuote.quotationScope,
            parentQuotationId: prevQuote.id,
            revisionNumber: nextRevision,
            revisionReason: input.revisionReason,
            status: QuotationStatus.PENDING_APPROVAL,
            currency: booking.currency,
            laborCharges: paiseToDecimalString(totals.laborChargesPaise),
            materialCharges: paiseToDecimalString(totals.materialChargesPaise),
            otherCharges: paiseToDecimalString(totals.otherChargesPaise),
            subtotalPaise: totals.subtotalPaise,
            taxTotalPaise: totals.taxTotalPaise,
            discountTotalPaise: totals.discountTotalPaise,
            transportChargesPaise: totals.transportChargesPaise,
            totalAmount: paiseToDecimalString(totals.totalAmountPaise),
            totalAmountPaise: totals.totalAmountPaise,
            validityHours,
            expiresAt,
            notes: input.notes ?? null,
            warrantyTerms: input.warrantyTerms ?? null,
            submittedAt: now,
            items: {
              create: totals.computedItems.map((it) => ({
                itemDescription: it.itemDescription,
                quantity: it.quantityStr,
                unit: it.unit,
                unitPrice: paiseToDecimalString(it.unitPricePaise),
                totalPrice: paiseToDecimalString(it.lineTotalPaise),
                itemType: it.legacyItemType,
                lineItemType: it.itemType,
                unitPricePaise: it.unitPricePaise,
                taxAmountPaise: it.taxAmountPaise,
                discountAmountPaise: it.discountAmountPaise,
                lineTotalPaise: it.lineTotalPaise,
                warrantyTerms: it.warrantyTerms,
              })),
            },
          },
          include: {
            items: { orderBy: { createdAt: "asc" } },
          },
        });

        if (prevQuote.quotationScope === QuotationScope.PRIMARY) {
          await executeBookingTransition(tx, {
            bookingId,
            action: "PROVIDER_SUBMIT_QUOTATION",
            actorUserId: providerUserId,
            actorType: "PROVIDER",
            reasonNote: `Revised primary quotation to v${nextRevision}: ${input.revisionReason}`,
            metadata: {
              previousQuotationId: prevQuote.id,
              newQuotationId: created.id,
              revisionNumber: nextRevision,
              totalAmountPaise: created.totalAmountPaise,
            },
            bookingUpdateData: {
              quotationStatus: QuotationStatus.PENDING_APPROVAL,
            },
          });
        } else {
          await tx.bookingStatusHistory.create({
            data: {
              bookingId,
              actorUserId: providerUserId,
              fromStatus: booking.status,
              toStatus: booking.status,
              reasonNote: `Revised additional-work quotation to v${nextRevision}: ${input.revisionReason}`,
              metadata: {
                event: "ADDITIONAL_WORK_QUOTATION_REVISED",
                previousQuotationId: prevQuote.id,
                newQuotationId: created.id,
                revisionNumber: nextRevision,
                totalAmountPaise: created.totalAmountPaise,
              },
            },
          });
        }

        await integritySignalService.evaluateQuotationRevisionSignal(tx, {
          bookingId,
          providerId,
          customerId: booking.customerId,
          quotationId: created.id,
          previousTotalPaise: prevQuote.totalAmountPaise,
          newTotalPaise: created.totalAmountPaise,
          revisionNumber: created.revisionNumber,
        });

        const quoteBookingRef = await tx.booking.findUnique({
          where: { id: bookingId },
          select: { customerId: true, bookingReference: true },
        });
        if (quoteBookingRef) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: quoteBookingRef.customerId,
            templateKey: "QUOTATION_REVISED",
            bookingId,
            idempotencyKey: `quotation:${created.id}:revised:customer`,
            deepLink: `/bookings/${bookingId}/quotations/${created.id}`,
            variables: {
              bookingCode: quoteBookingRef.bookingReference,
              quotationVersion: String(created.revisionNumber),
              totalAmountInr: paiseToDecimalString(created.totalAmountPaise),
            },
          });
        }

        return created;
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AppError(
          "Concurrent quotation revision conflict detected.",
          409,
          "QUOTATION_REVISION_CONFLICT"
        );
      }
      throw err;
    }
  }

  public async expireQuotationInTx(
    tx: Prisma.TransactionClient,
    params: {
      quotationId: string;
      bookingId: string;
      revisionNumber: number;
      quotationScope: QuotationScope;
      customerUserId: string;
      actorUserId?: string | null;
      reasonOrNote: string;
      now: Date;
    }
  ): Promise<boolean> {
    const transitioned = await tx.quotation.updateMany({
      where: {
        id: params.quotationId,
        status: {
          in: [QuotationStatus.PENDING_APPROVAL, QuotationStatus.CLARIFICATION_REQUESTED],
        },
      },
      data: { status: QuotationStatus.EXPIRED },
    });
    if (transitioned.count === 0) {
      return false;
    }

    await tx.quotationDecision.create({
      data: {
        quotationId: params.quotationId,
        bookingId: params.bookingId,
        quotationVersion: params.revisionNumber,
        quotationScope: params.quotationScope,
        decisionType: QuotationDecisionType.EXPIRED,
        actorUserId:
          params.actorUserId === undefined ? params.customerUserId : params.actorUserId,
        actorRole: "SYSTEM",
        reasonOrNote: params.reasonOrNote,
        idempotencyKey: `quotation:${params.quotationId}:v${params.revisionNumber}:decision:EXPIRED`,
        decidedAt: params.now,
      },
    });

    const expBookingInfo = await tx.booking.findUnique({
      where: { id: params.bookingId },
      select: { bookingReference: true, provider: { select: { userId: true } } },
    });
    if (expBookingInfo) {
      await notificationPublisherService.publishInTx(tx, {
        recipientUserId: params.customerUserId,
        templateKey: "QUOTATION_EXPIRED",
        bookingId: params.bookingId,
        idempotencyKey: `quotation:${params.quotationId}:v${params.revisionNumber}:expired:customer`,
        deepLink: `/bookings/${params.bookingId}/quotations/${params.quotationId}`,
        variables: {
          bookingCode: expBookingInfo.bookingReference,
          quotationVersion: String(params.revisionNumber),
        },
      });
      if (expBookingInfo.provider?.userId) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: expBookingInfo.provider.userId,
          templateKey: "PROVIDER_QUOTATION_EXPIRED",
          bookingId: params.bookingId,
          idempotencyKey: `quotation:${params.quotationId}:v${params.revisionNumber}:expired:provider`,
          deepLink: `/provider/bookings/${params.bookingId}`,
          variables: {
            bookingCode: expBookingInfo.bookingReference,
            quotationVersion: String(params.revisionNumber),
          },
        });
      }
    }

    return true;
  }

  private async recordQuotationExpiryInTx(
    tx: Prisma.TransactionClient,
    params: {
      quotationId: string;
      bookingId: string;
      revisionNumber: number;
      quotationScope: QuotationScope;
      customerUserId: string;
      reasonOrNote: string;
      now: Date;
    }
  ): Promise<void> {
    await this.expireQuotationInTx(tx, {
      ...params,
      actorUserId: params.customerUserId,
    });
  }

  /**
   * Customer approves an exact quotation version, bound to version, totalAmountPaise, currency, and bookingId.
   * Rejects stale versions, concurrent modifications, duplicate/replayed approvals (unless matching idempotencyKey),
   * cross-provider mismatches, expired quotes, and cancelled bookings.
   */
  public async approveQuotation(
    customerUserId: string,
    bookingId: string,
    quotationId: string,
    input: {
      expectedVersion: number;
      expectedTotalPaise: number;
      expectedCurrency: Currency;
      idempotencyKey?: string;
    }
  ) {
    try {
        const txResult = await prisma.$transaction(async (tx) => {
          const lockedBookings = await tx.$queryRaw<
            Array<{
              id: string;
              customerId: string;
              providerId: string | null;
              status: BookingStatus;
              currency: Currency;
            }>
          >`
          SELECT "id", "customerId", "providerId", "status", "currency"
          FROM public."bookings"
          WHERE "id" = ${bookingId}::uuid
          FOR UPDATE
        `;

          if (!lockedBookings || lockedBookings.length === 0) {
            throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
          }

          const booking = lockedBookings[0];
          if (booking.customerId !== customerUserId) {
            throw new AppError("Access denied to approve quotation for this booking.", 403, "FORBIDDEN");
          }

          if (
            booking.status === BookingStatus.CANCELLED ||
            booking.status === BookingStatus.REFUNDED ||
            booking.status === BookingStatus.WORK_COMPLETED ||
            booking.status === BookingStatus.CUSTOMER_CONFIRMED ||
            booking.status === BookingStatus.COMPLETION_REQUESTED
          ) {
            throw new AppError(
              `Quotation cannot be approved while booking is in status ${booking.status}.`,
              409,
              "BOOKING_NOT_APPROVABLE"
            );
          }

          const lockedQuotes = await tx.$queryRaw<
            Array<{
              id: string;
              bookingId: string;
              inspectorProviderId: string;
              quotationNumber: string;
              quotationScope: QuotationScope;
              revisionNumber: number;
              status: QuotationStatus;
              currency: Currency;
              totalAmountPaise: number;
              expiresAt: Date | null;
            }>
          >`
          SELECT "id", "bookingId", "inspectorProviderId", "quotationNumber", "quotationScope",
                 "revisionNumber", "status", "currency", "totalAmountPaise", "expiresAt"
          FROM public."quotations"
          WHERE "id" = ${quotationId}::uuid
          FOR UPDATE
        `;

          if (!lockedQuotes || lockedQuotes.length === 0 || lockedQuotes[0].bookingId !== bookingId) {
            throw new AppError("Quotation not found for this booking.", 404, "QUOTATION_NOT_FOUND");
          }

          const quote = lockedQuotes[0];

          if (booking.providerId && quote.inspectorProviderId !== booking.providerId) {
            throw new AppError(
              "Quotation does not belong to the currently assigned provider for this booking.",
              409,
              "QUOTATION_PROVIDER_MISMATCH"
            );
          }

          if (input.idempotencyKey) {
            const existingDecision = await tx.quotationDecision.findFirst({
              where: { quotationId: quote.id, idempotencyKey: input.idempotencyKey },
            });
            if (existingDecision) {
              if (
                existingDecision.actorUserId !== customerUserId ||
                existingDecision.decisionType !== QuotationDecisionType.ACCEPTED ||
                existingDecision.quotationVersion !== input.expectedVersion ||
                existingDecision.approvedAmountPaise !== input.expectedTotalPaise ||
                existingDecision.currency !== input.expectedCurrency
              ) {
                throw new AppError(
                  "Idempotency key has already been used for a different quotation decision.",
                  409,
                  "IDEMPOTENCY_KEY_CONFLICT"
                );
              }
              const existingQuotation = await tx.quotation.findUniqueOrThrow({
                where: { id: quote.id },
                include: {
                  items: { orderBy: { createdAt: "asc" } },
                  decisions: { orderBy: { decidedAt: "asc" } },
                },
              });
              const reconciled = await pricingSnapshotService.computeReconciledBookingTotals(
                tx,
                bookingId
              );
              return {
                expired: false as const,
                replayed: true,
                quotation: existingQuotation,
                decision: existingDecision,
                reconciliation: {
                  originalNetTotalPaise: reconciled.originalNetTotalPaise,
                  additionalWorkTotalPaise: reconciled.additionalWorkTotalPaise,
                  finalPayableTotalPaise: reconciled.finalPayableTotalPaise,
                },
              };
            }
          }

          if (quote.status === QuotationStatus.APPROVED) {
            throw new AppError(
              "This quotation version has already been approved; duplicate approval rejected.",
              409,
              "QUOTATION_ALREADY_APPROVED"
            );
          }

          if (quote.status === QuotationStatus.SUPERSEDED) {
            throw new AppError(
              "Stale quotation version has been superseded by a newer revision.",
              409,
              "STALE_QUOTATION_VERSION"
            );
          }

          if (quote.status === QuotationStatus.REJECTED) {
            throw new AppError(
              "Rejected quotation cannot be approved.",
              409,
              "QUOTATION_ALREADY_REJECTED"
            );
          }

          const now = new Date();
          if (
            quote.status === QuotationStatus.EXPIRED ||
            (quote.expiresAt && now.getTime() > quote.expiresAt.getTime())
          ) {
            if (quote.status !== QuotationStatus.EXPIRED) {
              await this.recordQuotationExpiryInTx(tx, {
                quotationId: quote.id,
                bookingId,
                revisionNumber: quote.revisionNumber,
                quotationScope: quote.quotationScope,
                customerUserId,
                reasonOrNote: "Quotation validity expired prior to approval attempt.",
                now,
              });
            }
            return { expired: true as const };
          }

          if (
            quote.status !== QuotationStatus.PENDING_APPROVAL &&
            quote.status !== QuotationStatus.CLARIFICATION_REQUESTED
          ) {
            throw new AppError(
              `Quotation in status ${quote.status} cannot be approved.`,
              409,
              "INVALID_QUOTATION_STATUS"
            );
          }

          if (quote.revisionNumber !== input.expectedVersion) {
            throw new AppError(
              `Expected quotation version ${input.expectedVersion}, found v${quote.revisionNumber}.`,
              409,
              "QUOTATION_VERSION_MISMATCH"
            );
          }

          if (quote.totalAmountPaise !== input.expectedTotalPaise) {
            throw new AppError(
              `Expected quotation total ${input.expectedTotalPaise} paise, found ${quote.totalAmountPaise} paise.`,
              409,
              "QUOTATION_AMOUNT_MISMATCH"
            );
          }

          if (quote.currency !== input.expectedCurrency || booking.currency !== input.expectedCurrency) {
            throw new AppError(
              "Quotation approval currency mismatch.",
              409,
              "QUOTATION_CURRENCY_MISMATCH"
            );
          }

          const decision = await tx.quotationDecision.create({
            data: {
              quotationId: quote.id,
              bookingId,
              quotationVersion: quote.revisionNumber,
              quotationScope: quote.quotationScope,
              decisionType: QuotationDecisionType.ACCEPTED,
              actorUserId: customerUserId,
              actorRole: "CUSTOMER",
              approvedAmountPaise: quote.totalAmountPaise,
              currency: quote.currency,
              reasonOrNote: `Customer approved ${quote.quotationScope} quotation v${quote.revisionNumber}`,
              idempotencyKey: input.idempotencyKey ?? null,
              decidedAt: now,
            },
          });

          const updatedQuotation = await tx.quotation.update({
            where: { id: quote.id },
            data: {
              status: QuotationStatus.APPROVED,
              customerDecision: QuotationDecisionType.APPROVED,
              decidedByUserId: customerUserId,
              decisionAt: now,
              approvedTotalPaise: quote.totalAmountPaise,
              approvedAt: now,
            },
            include: {
              items: { orderBy: { createdAt: "asc" } },
              decisions: { orderBy: { decidedAt: "asc" } },
            },
          });

          if (quote.quotationScope === QuotationScope.PRIMARY) {
            await executeBookingTransition(tx, {
              bookingId,
              action: "CUSTOMER_APPROVE_QUOTATION",
              actorUserId: customerUserId,
              actorType: "CUSTOMER",
              reasonNote: `Customer approved primary quotation ${quote.quotationNumber} v${quote.revisionNumber}`,
              metadata: {
                quotationId: quote.id,
                revisionNumber: quote.revisionNumber,
                approvedTotalPaise: quote.totalAmountPaise,
                currency: quote.currency,
              },
              bookingUpdateData: {
                quotationStatus: QuotationStatus.APPROVED,
              },
            });
          } else {
            await tx.bookingStatusHistory.create({
              data: {
                bookingId,
                actorUserId: customerUserId,
                fromStatus: booking.status,
                toStatus: booking.status,
                reasonNote: `Customer approved additional-work quotation ${quote.quotationNumber} v${quote.revisionNumber}`,
                metadata: {
                  event: "ADDITIONAL_WORK_QUOTATION_APPROVED",
                  quotationId: quote.id,
                  revisionNumber: quote.revisionNumber,
                  approvedTotalPaise: quote.totalAmountPaise,
                  currency: quote.currency,
                },
              },
            });
          }

          // Synchronize Booking.totalAmountPaise / totalAmount with authoritative reconciliation (without touching BookingPricingSnapshot)
          const reconciled = await pricingSnapshotService.computeReconciledBookingTotals(
            tx,
            bookingId
          );
          await tx.booking.update({
            where: { id: bookingId },
            data: {
              totalAmountPaise: reconciled.finalPayableTotalPaise,
              totalAmount: paiseToDecimalString(reconciled.finalPayableTotalPaise),
              ...(reconciled.remainingPayablePaise > 0 &&
                reconciled.booking.paymentStatus === PaymentStatus.PAID
                ? { paymentStatus: PaymentStatus.PENDING }
                : {}),
            },
          });

          const appBookingInfo = await tx.booking.findUnique({
            where: { id: bookingId },
            select: { bookingReference: true, provider: { select: { userId: true } } },
          });
          if (appBookingInfo) {
            await notificationPublisherService.publishInTx(tx, {
              recipientUserId: customerUserId,
              templateKey: "QUOTATION_APPROVED",
              bookingId,
              idempotencyKey: `quotation:${quote.id}:approved:customer`,
              deepLink: `/bookings/${bookingId}/quotations/${quote.id}`,
              variables: {
                bookingCode: appBookingInfo.bookingReference,
                quotationVersion: String(quote.revisionNumber),
                totalAmountInr: paiseToDecimalString(quote.totalAmountPaise),
              },
            });
            if (appBookingInfo.provider?.userId) {
              await notificationPublisherService.publishInTx(tx, {
                recipientUserId: appBookingInfo.provider.userId,
                templateKey: "PROVIDER_QUOTATION_APPROVED",
                bookingId,
                idempotencyKey: `quotation:${quote.id}:approved:provider`,
                deepLink: `/provider/bookings/${bookingId}`,
                variables: {
                  bookingCode: appBookingInfo.bookingReference,
                  quotationVersion: String(quote.revisionNumber),
                  totalAmountInr: paiseToDecimalString(quote.totalAmountPaise),
                },
              });
            }
          }

          return {
            expired: false as const,
            replayed: false,
            quotation: updatedQuotation,
            decision,
            reconciliation: {
              originalNetTotalPaise: reconciled.originalNetTotalPaise,
              additionalWorkTotalPaise: reconciled.additionalWorkTotalPaise,
              finalPayableTotalPaise: reconciled.finalPayableTotalPaise,
            },
          };
        });

        if (txResult.expired) {
          throw new AppError("Quotation has expired.", 409, "QUOTATION_EXPIRED");
        }

        return {
          quotation: txResult.quotation,
          decision: txResult.decision,
          replayed: txResult.replayed,
          reconciliation: txResult.reconciliation,
        };
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          throw new AppError(
            "Concurrent quotation approval conflict; primary quotation already approved.",
            409,
            "QUOTATION_APPROVAL_CONFLICT"
          );
        }
        throw err;
      }
    }

  public async rejectQuotation(
      customerUserId: string,
      bookingId: string,
      quotationId: string,
    input: { expectedVersion: number; reason: string; idempotencyKey?: string }
    ) {
      const txResult = await prisma.$transaction(async (tx) => {
        const lockedBookings = await tx.$queryRaw<
          Array<{ id: string; customerId: string; status: BookingStatus }>
        >`
        SELECT "id", "customerId", "status"
        FROM public."bookings"
        WHERE "id" = ${bookingId}::uuid
        FOR UPDATE
      `;

        if (!lockedBookings || lockedBookings.length === 0) {
          throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
        }
        const booking = lockedBookings[0];
        if (booking.customerId !== customerUserId) {
          throw new AppError("Access denied.", 403, "FORBIDDEN");
        }

        const lockedQuotes = await tx.$queryRaw<
          Array<{
            id: string;
            bookingId: string;
            quotationNumber: string;
            quotationScope: QuotationScope;
            revisionNumber: number;
            status: QuotationStatus;
            expiresAt: Date | null;
          }>
        >`
        SELECT "id", "bookingId", "quotationNumber", "quotationScope", "revisionNumber", "status", "expiresAt"
        FROM public."quotations"
        WHERE "id" = ${quotationId}::uuid
        FOR UPDATE
      `;

        if (!lockedQuotes || lockedQuotes.length === 0 || lockedQuotes[0].bookingId !== bookingId) {
          throw new AppError("Quotation not found for this booking.", 404, "QUOTATION_NOT_FOUND");
        }
        const quote = lockedQuotes[0];

        if (input.idempotencyKey) {
          const existingDecision = await tx.quotationDecision.findFirst({
            where: { quotationId: quote.id, idempotencyKey: input.idempotencyKey },
          });
          if (existingDecision) {
            if (
              existingDecision.actorUserId !== customerUserId ||
              existingDecision.decisionType !== QuotationDecisionType.REJECTED ||
              existingDecision.quotationVersion !== input.expectedVersion
            ) {
              throw new AppError(
                "Idempotency key has already been used for a different quotation decision.",
                409,
                "IDEMPOTENCY_KEY_CONFLICT"
              );
            }
            const existingQuotation = await tx.quotation.findUniqueOrThrow({
              where: { id: quote.id },
              include: { decisions: { orderBy: { decidedAt: "asc" } } },
            });
            return { expired: false as const, quotation: existingQuotation };
          }
        }

        if (quote.revisionNumber !== input.expectedVersion) {
          throw new AppError(
            "Stale quotation version cannot be rejected.",
            409,
            "QUOTATION_VERSION_MISMATCH"
          );
        }

        const now = new Date();
        if (
          quote.status === QuotationStatus.EXPIRED ||
          ((quote.status === QuotationStatus.PENDING_APPROVAL ||
            quote.status === QuotationStatus.CLARIFICATION_REQUESTED) &&
            quote.expiresAt &&
            now.getTime() > quote.expiresAt.getTime())
        ) {
          if (quote.status !== QuotationStatus.EXPIRED) {
            await this.recordQuotationExpiryInTx(tx, {
              quotationId: quote.id,
              bookingId,
              revisionNumber: quote.revisionNumber,
              quotationScope: quote.quotationScope,
              customerUserId,
              reasonOrNote: "Quotation validity expired prior to rejection attempt.",
              now,
            });
          }
          return { expired: true as const };
        }

        if (
          quote.status !== QuotationStatus.PENDING_APPROVAL &&
          quote.status !== QuotationStatus.CLARIFICATION_REQUESTED
        ) {
          throw new AppError(
            `Quotation in status ${quote.status} cannot be rejected.`,
            409,
            "INVALID_QUOTATION_STATUS"
          );
        }

        await tx.quotationDecision.create({
          data: {
            quotationId: quote.id,
            bookingId,
            quotationVersion: quote.revisionNumber,
            quotationScope: quote.quotationScope,
            decisionType: QuotationDecisionType.REJECTED,
            actorUserId: customerUserId,
            actorRole: "CUSTOMER",
            reasonOrNote: input.reason,
            idempotencyKey: input.idempotencyKey ?? null,
            decidedAt: now,
          },
        });

        const updated = await tx.quotation.update({
          where: { id: quote.id },
          data: {
            status: QuotationStatus.REJECTED,
            customerDecision: QuotationDecisionType.REJECTED,
            decidedByUserId: customerUserId,
            decisionAt: now,
            rejectionReason: input.reason.slice(0, 255),
          },
          include: { decisions: { orderBy: { decidedAt: "asc" } } },
        });

        if (
          quote.quotationScope === QuotationScope.PRIMARY &&
          booking.status === BookingStatus.QUOTATION_SUBMITTED
        ) {
          await executeBookingTransition(tx, {
            bookingId,
            action: "CUSTOMER_REJECT_QUOTATION",
            actorUserId: customerUserId,
            actorType: "CUSTOMER",
            reasonNote: input.reason,
            metadata: { quotationId: quote.id, revisionNumber: quote.revisionNumber },
            bookingUpdateData: { quotationStatus: QuotationStatus.REJECTED },
          });
        } else {
          await tx.bookingStatusHistory.create({
            data: {
              bookingId,
              actorUserId: customerUserId,
              fromStatus: booking.status,
              toStatus: booking.status,
              reasonNote: `Rejected ${quote.quotationScope} quotation v${quote.revisionNumber}: ${input.reason}`,
              metadata: {
                event: "QUOTATION_REJECTED",
                quotationId: quote.id,
                quotationScope: quote.quotationScope,
              },
            },
          });
        }

        const rejBookingInfo = await tx.booking.findUnique({
          where: { id: bookingId },
          select: { bookingReference: true, provider: { select: { userId: true } } },
        });
        if (rejBookingInfo) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: customerUserId,
            templateKey: "QUOTATION_REJECTED",
            bookingId,
            idempotencyKey: `quotation:${quote.id}:rejected:customer`,
            deepLink: `/bookings/${bookingId}/quotations/${quote.id}`,
            variables: {
              bookingCode: rejBookingInfo.bookingReference,
              quotationVersion: String(quote.revisionNumber),
            },
          });
          if (rejBookingInfo.provider?.userId) {
            await notificationPublisherService.publishInTx(tx, {
              recipientUserId: rejBookingInfo.provider.userId,
              templateKey: "PROVIDER_QUOTATION_REJECTED",
              bookingId,
              idempotencyKey: `quotation:${quote.id}:rejected:provider`,
              deepLink: `/provider/bookings/${bookingId}`,
              variables: {
                bookingCode: rejBookingInfo.bookingReference,
                quotationVersion: String(quote.revisionNumber),
              },
            });
          }
        }

        return { expired: false as const, quotation: updated };
      });

      if (txResult.expired) {
        throw new AppError("Quotation has expired.", 409, "QUOTATION_EXPIRED");
      }

      return txResult.quotation;
    }

  public async requestClarification(
      customerUserId: string,
      bookingId: string,
      quotationId: string,
    input: { expectedVersion: number; note: string; idempotencyKey?: string }
    ) {
        const txResult = await prisma.$transaction(async (tx) => {
          const lockedBookings = await tx.$queryRaw<
            Array<{ id: string; customerId: string; status: BookingStatus }>
          >`
        SELECT "id", "customerId", "status"
        FROM public."bookings"
        WHERE "id" = ${bookingId}::uuid
        FOR UPDATE
      `;
          if (!lockedBookings || lockedBookings.length === 0) {
            throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
          }
          const booking = lockedBookings[0];
          if (booking.customerId !== customerUserId) {
            throw new AppError("Access denied.", 403, "FORBIDDEN");
          }

          const lockedQuotes = await tx.$queryRaw <
          Array < {
            id: string;
            bookingId: string;
            quotationScope: QuotationScope;
            revisionNumber: number;
            status: QuotationStatus;
            expiresAt: Date | null;
          } >
      > `
        SELECT "id", "bookingId", "quotationScope", "revisionNumber", "status", "expiresAt"
        FROM public."quotations"
        WHERE "id" = ${quotationId}::uuid
        FOR UPDATE
      `;
          if (!lockedQuotes || lockedQuotes.length === 0 || lockedQuotes[0].bookingId !== bookingId) {
            throw new AppError("Quotation not found for this booking.", 404, "QUOTATION_NOT_FOUND");
          }
          const quote = lockedQuotes[0];

          if (input.idempotencyKey) {
            const existingDecision = await tx.quotationDecision.findFirst({
              where: { quotationId: quote.id, idempotencyKey: input.idempotencyKey },
            });
            if (existingDecision) {
              if (
                existingDecision.actorUserId !== customerUserId ||
                existingDecision.decisionType !== QuotationDecisionType.CLARIFICATION_REQUESTED ||
                existingDecision.quotationVersion !== input.expectedVersion
              ) {
                throw new AppError(
                  "Idempotency key has already been used for a different quotation decision.",
                  409,
                  "IDEMPOTENCY_KEY_CONFLICT"
                );
              }
              const existingQuotation = await tx.quotation.findUniqueOrThrow({
                where: { id: quote.id },
                include: { decisions: { orderBy: { decidedAt: "asc" } } },
              });
              return { expired: false as const, quotation: existingQuotation };
            }
          }

          if (quote.revisionNumber !== input.expectedVersion) {
            throw new AppError("Stale quotation version.", 409, "QUOTATION_VERSION_MISMATCH");
          }

          const now = new Date();
          if (
            quote.status === QuotationStatus.EXPIRED ||
            (quote.status === QuotationStatus.PENDING_APPROVAL &&
              quote.expiresAt &&
              now.getTime() > quote.expiresAt.getTime())
          ) {
            if (quote.status !== QuotationStatus.EXPIRED) {
              await this.recordQuotationExpiryInTx(tx, {
                quotationId: quote.id,
                bookingId,
                revisionNumber: quote.revisionNumber,
                quotationScope: quote.quotationScope,
                customerUserId,
                reasonOrNote: "Quotation validity expired prior to clarification request.",
                now,
              });
            }
            return { expired: true as const };
          }

          if (quote.status !== QuotationStatus.PENDING_APPROVAL) {
            throw new AppError(
              `Clarification can only be requested for PENDING_APPROVAL quotations (current: ${quote.status}).`,
              409,
              "INVALID_QUOTATION_STATUS"
            );
          }

          await tx.quotationDecision.create({
            data: {
              quotationId: quote.id,
              bookingId,
              quotationVersion: quote.revisionNumber,
              quotationScope: quote.quotationScope,
              decisionType: QuotationDecisionType.CLARIFICATION_REQUESTED,
              actorUserId: customerUserId,
              actorRole: "CUSTOMER",
              reasonOrNote: input.note,
              idempotencyKey: input.idempotencyKey ?? null,
              decidedAt: now,
            },
          });

          const updated = await tx.quotation.update({
            where: { id: quote.id },
            data: {
              status: QuotationStatus.CLARIFICATION_REQUESTED,
              customerDecision: QuotationDecisionType.CLARIFICATION_REQUESTED,
              decidedByUserId: customerUserId,
              clarificationNote: input.note,
              clarificationRequestedAt: now,
            },
            include: { decisions: { orderBy: { decidedAt: "asc" } } },
          });

          await tx.bookingStatusHistory.create({
            data: {
              bookingId,
              actorUserId: customerUserId,
              fromStatus: booking.status,
              toStatus: booking.status,
              reasonNote: `Customer requested clarification on quotation v${quote.revisionNumber}: ${input.note}`,
              metadata: { event: "QUOTATION_CLARIFICATION_REQUESTED", quotationId: quote.id },
            },
          });

          const clarBookingInfo = await tx.booking.findUnique({
            where: { id: bookingId },
            select: { bookingReference: true, provider: { select: { userId: true } } },
          });
          if (clarBookingInfo) {
            await notificationPublisherService.publishInTx(tx, {
              recipientUserId: customerUserId,
              templateKey: "QUOTATION_CLARIFICATION_REQUESTED",
              bookingId,
              idempotencyKey: `quotation:${quote.id}:clarification:customer`,
              deepLink: `/bookings/${bookingId}/quotations/${quote.id}`,
              variables: {
                bookingCode: clarBookingInfo.bookingReference,
                quotationVersion: String(quote.revisionNumber),
              },
            });
            if (clarBookingInfo.provider?.userId) {
              await notificationPublisherService.publishInTx(tx, {
                recipientUserId: clarBookingInfo.provider.userId,
                templateKey: "PROVIDER_QUOTATION_CLARIFICATION_REQUESTED",
                bookingId,
                idempotencyKey: `quotation:${quote.id}:clarification:provider`,
                deepLink: `/provider/bookings/${bookingId}`,
                variables: {
                  bookingCode: clarBookingInfo.bookingReference,
                  quotationVersion: String(quote.revisionNumber),
                },
              });
            }
          }

          return { expired: false as const, quotation: updated };
        });

        if (txResult.expired) {
          throw new AppError("Quotation has expired.", 409, "QUOTATION_EXPIRED");
        }

        return txResult.quotation;
      }

  /**
   * Provider records start or completion of an approved ADDITIONAL_WORK quotation.
   * Rejects unapproved/pending/rejected/superseded additional work with HTTP 409.
   */
  public async updateAdditionalWorkExecution(
        providerId: string,
        providerUserId: string,
        bookingId: string,
        quotationId: string,
        action: "START" | "COMPLETE"
      ) {
        await this.assertProviderOperational(providerId);

        return prisma.$transaction(async (tx) => {
          const lockedBookings = await tx.$queryRaw<
            Array<{ id: string; providerId: string | null; status: BookingStatus }>
          >`
        SELECT "id", "providerId", "status"
        FROM public."bookings"
        WHERE "id" = ${bookingId}::uuid
        FOR UPDATE
      `;
          if (!lockedBookings || lockedBookings.length === 0) {
            throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
          }
          const booking = lockedBookings[0];
          if (booking.providerId !== providerId) {
            throw new AppError("Access denied to this booking.", 403, "FORBIDDEN");
          }

          const lockedQuotes = await tx.$queryRaw<
            Array<{
              id: string;
              bookingId: string;
              quotationScope: QuotationScope;
              status: QuotationStatus;
              workStartedAt: Date | null;
              workCompletedAt: Date | null;
            }>
          >`
        SELECT "id", "bookingId", "quotationScope", "status", "workStartedAt", "workCompletedAt"
        FROM public."quotations"
        WHERE "id" = ${quotationId}::uuid
        FOR UPDATE
      `;

          if (!lockedQuotes || lockedQuotes.length === 0 || lockedQuotes[0].bookingId !== bookingId) {
            throw new AppError("Quotation not found for this booking.", 404, "QUOTATION_NOT_FOUND");
          }
          const quote = lockedQuotes[0];
          if (quote.quotationScope !== QuotationScope.ADDITIONAL_WORK) {
            throw new AppError(
              "This endpoint applies only to ADDITIONAL_WORK quotations.",
              409,
              "NOT_ADDITIONAL_WORK_QUOTATION"
            );
          }

          if (quote.status !== QuotationStatus.APPROVED) {
            throw new AppError(
              "Provider cannot start or complete unapproved additional work.",
              409,
              "ADDITIONAL_WORK_NOT_APPROVED"
            );
          }

          if (
            booking.status === BookingStatus.CANCELLED ||
            booking.status === BookingStatus.REFUNDED
          ) {
            throw new AppError(
              `Cannot ${action.toLowerCase()} additional work on cancelled booking.`,
              409,
              "BOOKING_CANCELLED"
            );
          }

          const now = new Date();
          if (action === "START") {
            if (quote.workStartedAt) {
              throw new AppError("Additional work has already started.", 409, "ALREADY_STARTED");
            }
            const updated = await tx.quotation.update({
              where: { id: quote.id },
              data: { workStartedAt: now },
            });
            await tx.bookingStatusHistory.create({
              data: {
                bookingId,
                actorUserId: providerUserId,
                fromStatus: booking.status,
                toStatus: booking.status,
                reasonNote: "Provider started approved additional work",
                metadata: { event: "ADDITIONAL_WORK_STARTED", quotationId: quote.id },
              },
            });
            return updated;
          }

          if (!quote.workStartedAt) {
            throw new AppError(
              "Additional work must be started before marking it completed.",
              409,
              "ADDITIONAL_WORK_NOT_STARTED"
            );
          }
          if (quote.workCompletedAt) {
            throw new AppError("Additional work is already completed.", 409, "ALREADY_COMPLETED");
          }
          const updated = await tx.quotation.update({
            where: { id: quote.id },
            data: { workCompletedAt: now },
          });
          await tx.bookingStatusHistory.create({
            data: {
              bookingId,
              actorUserId: providerUserId,
              fromStatus: booking.status,
              toStatus: booking.status,
              reasonNote: "Provider completed approved additional work",
              metadata: { event: "ADDITIONAL_WORK_COMPLETED", quotationId: quote.id },
            },
          });
          return updated;
        });
      }

  public async listQuotationsForCustomer(customerUserId: string, bookingId: string) {
        const booking = await prisma.booking.findUnique({
          where: { id: bookingId },
          select: { id: true, customerId: true, pricingModelSnapshot: true },
        });
        if(!booking) {
          throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
        }
    if(booking.customerId !== customerUserId) {
      throw new AppError("Access denied.", 403, "FORBIDDEN");
    }

    const quotations = await prisma.quotation.findMany({
      where: { bookingId },
      orderBy: [{ quotationScope: "asc" }, { revisionNumber: "desc" }],
      include: {
        items: { orderBy: { createdAt: "asc" } },
        decisions: { orderBy: { decidedAt: "asc" } },
      },
    });

    return {
      bookingId: booking.id,
      pricingModel: booking.pricingModelSnapshot,
      quotations,
    };
  }

  public async listQuotationsForProvider(providerId: string, bookingId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, providerId: true, pricingModelSnapshot: true },
    });
    if (!booking) {
      throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    }
    if (booking.providerId !== providerId) {
      throw new AppError(
        "Only the currently assigned provider can view booking quotations.",
        403,
        "FORBIDDEN"
      );
    }

    const quotations = await prisma.quotation.findMany({
      where: { bookingId },
      orderBy: [{ quotationScope: "asc" }, { revisionNumber: "desc" }],
      include: {
        items: { orderBy: { createdAt: "asc" } },
        decisions: { orderBy: { decidedAt: "asc" } },
      },
    });

    return {
      bookingId: booking.id,
      pricingModel: booking.pricingModelSnapshot,
      quotations,
    };
  }

  public async listAdminQuotations(
    actor: AdminActorContext,
    query: PaginationQuery & {
      bookingId?: string;
      status?: QuotationStatus;
      quotationScope?: QuotationScope;
      providerId?: string;
    }
  ) {
    assertAdminPermission(actor, AdminPermission.QUOTATIONS_READ);

    const where: Prisma.QuotationWhereInput = {
      ...(query.bookingId ? { bookingId: query.bookingId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.quotationScope ? { quotationScope: query.quotationScope } : {}),
      ...(query.providerId ? { inspectorProviderId: query.providerId } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.quotation.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          booking: {
            select: {
              id: true,
              bookingReference: true,
              status: true,
              pricingModelSnapshot: true,
            },
          },
          inspectorProvider: {
            select: { id: true, fullName: true },
          },
          items: { orderBy: { createdAt: "asc" } },
        },
      }),
      prisma.quotation.count({ where }),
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

  public async getAdminBookingPricingAndQuotations(
    actor: AdminActorContext,
    bookingId: string
  ) {
    assertAdminPermission(actor, AdminPermission.PRICING_READ);
    assertAdminPermission(actor, AdminPermission.QUOTATIONS_READ);

    const reconciled = await pricingSnapshotService.computeReconciledBookingTotals(
      prisma,
      bookingId
    );

    return {
      booking: {
        id: reconciled.booking.id,
        bookingReference: reconciled.booking.bookingReference,
        status: reconciled.booking.status,
        pricingModel:
          reconciled.booking.pricingModelSnapshot ??
          resolvePricingModel(reconciled.booking.pricingTypeSnapshot),
        commissionRateBpsSnapshot: reconciled.booking.commissionRateBpsSnapshot,
      },
      pricingSnapshot: reconciled.booking.pricingSnapshot,
      quotations: reconciled.booking.quotations,
      reconciliation: {
        originalNetTotalPaise: reconciled.originalNetTotalPaise,
        additionalWorkTotalPaise: reconciled.additionalWorkTotalPaise,
        finalPayableTotalPaise: reconciled.finalPayableTotalPaise,
        totalCapturedPaise: reconciled.totalCapturedPaise,
        totalRefundedPaise: reconciled.totalRefundedPaise,
        remainingPayablePaise: reconciled.remainingPayablePaise,
        isReconciled: reconciled.isReconciled,
      },
    };
  }
}

export const quotationService = new QuotationService();
