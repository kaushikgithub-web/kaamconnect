import crypto from "crypto";
import {
  AssignmentStatus,
  BookingStatus,
  CancellationActor,
  CancellationReasonCode,
  CompletionRequestStatus,
  DocumentIngestionStatus,
  PricingModel,
  QuotationStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { logger } from "../config/logger";
import { AppError } from "../types";
import { executeBookingTransition } from "./booking-lifecycle.service";
import { financialLedgerService } from "./financial-ledger.service";
import { pricingSnapshotService } from "./pricing-snapshot.service";
import { integritySignalService } from "./integrity-signal.service";
import { executeFinancialIdempotentOperation } from "../utils/financial-idempotency";
import { paiseToDecimalString } from "../utils/money";
import {
  generateCompletionOtp,
  hashCompletionOtp,
  verifyCompletionOtpHash,
} from "../utils/completion-otp";
import { getCompletionOtpDeliveryProvider } from "./sms/completion-otp-delivery";
import { notificationPublisherService } from "./notifications";

function generateBookingReference(): string {
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `KC-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

function hashPlaceholderOtp(): string {
  return crypto.randomBytes(32).toString("hex");
}

export interface CreateCustomerBookingInput {
  serviceId: string;
  addressId: string;
  scheduledDate: Date;
  scheduledTimeSlot: string;
  customerNotes?: string;
  isEmergency?: boolean;
  alternatePhone?: string;
  idempotencyKey?: string;
}

export interface StructuredCancelBookingInput {
  reasonCode?: CancellationReasonCode;
  explanation?: string;
  reason?: string;
  detailedNotes?: string;
}

export class CustomerBookingService {
  /**
   * Creates a customer booking with server-calculated pricing and an immutable BookingPricingSnapshot.
   * Never trusts client-submitted pricing, tax, fee, or commission amounts.
   */
  public async createBooking(
    customerUserId: string,
    input: CreateCustomerBookingInput
  ) {
    return prisma.$transaction(async (tx) => {
      const executeCreate = async () => {
        const [customer, address, terms] = await Promise.all([
          tx.user.findUnique({
            where: { id: customerUserId },
            select: { id: true, phone: true, status: true, deletedAt: true },
          }),
          tx.address.findUnique({
            where: { id: input.addressId },
            include: {
              serviceArea: {
                include: { cityHub: true },
              },
            },
          }),
          pricingSnapshotService.resolveServicePricingTerms(input.serviceId, tx),
        ]);

        if (!customer || customer.deletedAt) {
          throw new AppError("Customer account not found.", 404, "CUSTOMER_NOT_FOUND");
        }
        if (!customer.phone) {
          throw new AppError(
            "Verified customer phone number is required to create a booking.",
            400,
            "CUSTOMER_PHONE_REQUIRED"
          );
        }

        if (!address || address.userId !== customerUserId) {
          throw new AppError(
            "Selected address not found or unauthorized.",
            403,
            "FORBIDDEN_ADDRESS"
          );
        }

        let cityHubId: string;
        let serviceAreaId: string | null = address.serviceAreaId;
        if (address.serviceArea) {
          if (!address.serviceArea.isActive || !address.serviceArea.cityHub.isActive) {
            throw new AppError(
              "Selected service locality or city hub is currently inactive.",
              409,
              "SERVICE_AREA_INACTIVE"
            );
          }
          cityHubId = address.serviceArea.cityHubId;
        } else {
          const areaByPin = await tx.serviceArea.findFirst({
            where: { pincode: address.pincode, isActive: true, cityHub: { isActive: true } },
            select: { id: true, cityHubId: true },
          });
          if (areaByPin) {
            serviceAreaId = areaByPin.id;
            cityHubId = areaByPin.cityHubId;
          } else {
            const defaultHub = await tx.cityHub.findFirst({
              where: { isActive: true },
              orderBy: { createdAt: "asc" },
              select: { id: true },
            });
            if (!defaultHub) {
              throw new AppError("No active service hub available.", 409, "CITY_HUB_INACTIVE");
            }
            cityHubId = defaultHub.id;
          }
        }

        const initialBasePaise =
          terms.pricingModel === PricingModel.FIXED_PRICE
            ? terms.baseAmountPaise
            : terms.inspectionFeePaise;
        const initialTotalPaise = terms.estimatedInitialPayablePaise;

        const booking = await tx.booking.create({
          data: {
            bookingReference: generateBookingReference(),
            customerId: customerUserId,
            serviceId: terms.serviceId,
            cityHubId,
            serviceAreaId,
            status: BookingStatus.REQUESTED,
            pricingTypeSnapshot: terms.cataloguePricingType,
            pricingModelSnapshot: terms.pricingModel,
            serviceNameSnapshotEn: terms.nameEn,
            serviceNameSnapshotHi: terms.nameHi,
            unitSnapshot: terms.unit,
            scheduledDate: input.scheduledDate,
            scheduledTimeSlot: input.scheduledTimeSlot,
            addressHouseNo: address.houseNo,
            addressStreet: address.street,
            addressArea: address.area,
            addressLandmark: address.landmark,
            addressCity: address.city,
            addressState: address.state,
            addressPincode: address.pincode,
            addressLatitude: address.latitude,
            addressLongitude: address.longitude,
            currency: terms.currency,
            baseAmount: paiseToDecimalString(initialBasePaise),
            platformFee: paiseToDecimalString(terms.platformFeePaise),
            taxAmount: paiseToDecimalString(terms.taxAmountPaise),
            totalAmount: paiseToDecimalString(initialTotalPaise),
            totalAmountPaise: initialTotalPaise,
            commissionRateBpsSnapshot: terms.commissionRateBps,
            customerNotes: input.customerNotes ?? null,
            customerPhone: customer.phone,
            alternatePhone: input.alternatePhone ?? null,
            startOtpHash: hashPlaceholderOtp(),
            endOtpHash: hashPlaceholderOtp(),
            isEmergency: input.isEmergency ?? false,
          },
        });

        const snapshot = await pricingSnapshotService.createImmutableBookingSnapshot(
          tx,
          booking.id,
          terms,
          0
        );

        await tx.bookingStatusHistory.create({
          data: {
            bookingId: booking.id,
            actorUserId: customerUserId,
            fromStatus: null,
            toStatus: BookingStatus.REQUESTED,
            reasonNote: `Customer created ${terms.pricingModel} booking`,
            metadata: {
              pricingModel: terms.pricingModel,
              serviceVersion: terms.serviceVersion,
              snapshotId: snapshot.id,
              estimatedInitialPayablePaise: initialTotalPaise,
            },
          },
        });

        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: customerUserId,
          templateKey: "BOOKING_CREATED",
          bookingId: booking.id,
          idempotencyKey: `booking:${booking.id}:CUSTOMER:BOOKING_CREATED`,
          deepLink: `/bookings/${booking.id}`,
          variables: {
            bookingCode: booking.bookingReference,
            serviceName: terms.nameEn,
            city: address.city,
          },
        });

        return {
          resourceId: booking.id,
          body: {
            id: booking.id,
            bookingReference: booking.bookingReference,
            status: booking.status,
            pricingModel: snapshot.pricingModel,
            currency: booking.currency,
            totalAmountPaise: booking.totalAmountPaise,
            totalAmount: booking.totalAmount.toFixed(2),
            pricingSnapshot: {
              id: snapshot.id,
              pricingModel: snapshot.pricingModel,
              serviceVersion: snapshot.serviceVersion,
              baseAmountPaise: snapshot.baseAmountPaise,
              inspectionFeePaise: snapshot.inspectionFeePaise,
              inspectionFeeRefundable: snapshot.inspectionFeeRefundable,
              inspectionFeePolicy: snapshot.inspectionFeePolicy,
              cancellationPolicySummary: snapshot.cancellationPolicySummary,
              platformFeePaise: snapshot.platformFeePaise,
              taxAmountPaise: snapshot.taxAmountPaise,
              inclusionsSnapshot: snapshot.inclusionsSnapshot,
              exclusionsSnapshot: snapshot.exclusionsSnapshot,
              createdAt: snapshot.createdAt,
            },
            scheduledDate: booking.scheduledDate,
            scheduledTimeSlot: booking.scheduledTimeSlot,
            createdAt: booking.createdAt,
          },
        };
      };

      if (input.idempotencyKey) {
        const res = await executeFinancialIdempotentOperation(tx, {
          scope: "CUSTOMER_BOOKING_CREATE",
          actorUserId: customerUserId,
          idempotencyKey: input.idempotencyKey,
          requestPayloadForHash: {
            serviceId: input.serviceId,
            addressId: input.addressId,
            scheduledDate: input.scheduledDate.toISOString(),
            scheduledTimeSlot: input.scheduledTimeSlot,
            isEmergency: Boolean(input.isEmergency),
          },
          resourceType: "BOOKING",
          successStatusCode: 201,
          run: executeCreate,
        });
        return res.body;
      }

      const outcome = await executeCreate();
      return outcome.body;
    });
  }

  public async getBooking(customerUserId: string, bookingId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        bookingReference: true,
        customerId: true,
        status: true,
        assignmentStatus: true,
        paymentStatus: true,
        serviceId: true,
        serviceNameSnapshotEn: true,
        serviceNameSnapshotHi: true,
        pricingTypeSnapshot: true,
        pricingModelSnapshot: true,
        unitSnapshot: true,
        scheduledDate: true,
        scheduledTimeSlot: true,
        addressHouseNo: true,
        addressStreet: true,
        addressArea: true,
        addressLandmark: true,
        addressCity: true,
        addressState: true,
        addressPincode: true,
        baseAmount: true,
        materialCharges: true,
        platformFee: true,
        discountAmount: true,
        taxAmount: true,
        totalAmount: true,
        isEmergency: true,
        isEndOtpVerified: true,
        dispatchedAt: true,
        startedAt: true,
        completedAt: true,
        cancelledAt: true,
        createdAt: true,
        provider: {
          select: {
            id: true,
            fullName: true,
            tradeCategory: true,
            rating: true,
            avatarUrl: true,
          },
        },
        completionRequests: {
          orderBy: { requestedAt: "desc" },
          take: 1,
          select: {
            id: true,
            status: true,
            summary: true,
            workNotes: true,
            evidencePhotoIds: true,
            requestedAt: true,
            confirmedAt: true,
          },
        },
        completionChallenges: {
          where: { consumedAt: null, isInvalidated: false },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: {
            id: true,
            expiresAt: true,
            attempts: true,
            maxAttempts: true,
            resendCount: true,
            maxResends: true,
            lastSentAt: true,
          },
        },
        photos: {
          where: {
            deletedAt: null,
            ingestionStatus: DocumentIngestionStatus.CLEAN,
          },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            stage: true,
            mimeType: true,
            caption: true,
            createdAt: true,
          },
        },
        cancellation: {
          select: {
            id: true,
            cancelledByRole: true,
            reasonCode: true,
            reason: true,
            explanation: true,
            cancelledAt: true,
          },
        },
        pricingSnapshot: {
          select: {
            id: true,
            pricingModel: true,
            serviceVersion: true,
            baseAmountPaise: true,
            inspectionFeePaise: true,
            inspectionFeeRefundable: true,
            inspectionFeePolicy: true,
            cancellationPolicySummary: true,
            inclusionsSnapshot: true,
            exclusionsSnapshot: true,
            platformFeePaise: true,
            taxAmountPaise: true,
            createdAt: true,
          },
        },
        quotations: {
          orderBy: [{ quotationScope: "asc" }, { revisionNumber: "desc" }],
          select: {
            id: true,
            quotationNumber: true,
            quotationScope: true,
            revisionNumber: true,
            status: true,
            totalAmountPaise: true,
            approvedTotalPaise: true,
            expiresAt: true,
            submittedAt: true,
            approvedAt: true,
          },
        },
      },
    });

    if (!booking) {
      throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    }

    if (booking.customerId !== customerUserId) {
      throw new AppError("Access denied to this booking.", 403, "FORBIDDEN");
    }

    return {
      id: booking.id,
      bookingReference: booking.bookingReference,
      status: booking.status,
      assignmentStatus: booking.assignmentStatus,
      paymentStatus: booking.paymentStatus,
      isEndOtpVerified: booking.isEndOtpVerified,
      serviceSnapshot: {
        serviceId: booking.serviceId,
        nameEn: booking.serviceNameSnapshotEn,
        nameHi: booking.serviceNameSnapshotHi,
        pricingType: booking.pricingTypeSnapshot,
        pricingModel: booking.pricingModelSnapshot,
        unit: booking.unitSnapshot,
        baseAmount: booking.baseAmount,
        materialCharges: booking.materialCharges,
        platformFee: booking.platformFee,
        discountAmount: booking.discountAmount,
        taxAmount: booking.taxAmount,
        totalAmount: booking.totalAmount,
      },
      pricingModel: booking.pricingModelSnapshot,
      pricingSnapshot: booking.pricingSnapshot,
      quotations: booking.quotations,
      scheduledDate: booking.scheduledDate,
      scheduledTimeSlot: booking.scheduledTimeSlot,
      addressSnapshot: {
        houseNo: booking.addressHouseNo,
        street: booking.addressStreet,
        area: booking.addressArea,
        landmark: booking.addressLandmark,
        city: booking.addressCity,
        state: booking.addressState,
        pincode: booking.addressPincode,
      },
      provider: booking.provider,
      latestCompletionRequest: booking.completionRequests[0] ?? null,
      activeCompletionChallenge: booking.completionChallenges[0] ?? null,
      evidencePhotos: booking.photos,
      cancellation: booking.cancellation,
      dispatchedAt: booking.dispatchedAt,
      startedAt: booking.startedAt,
      completedAt: booking.completedAt,
      cancelledAt: booking.cancelledAt,
      createdAt: booking.createdAt,
    };
  }

  public async getTimeline(customerUserId: string, bookingId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, customerId: true },
    });

    if (!booking) {
      throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    }

    if (booking.customerId !== customerUserId) {
      throw new AppError("Access denied to this booking timeline.", 403, "FORBIDDEN");
    }

    return prisma.bookingStatusHistory.findMany({
      where: { bookingId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        fromStatus: true,
        toStatus: true,
        reasonNote: true,
        metadata: true,
        createdAt: true,
      },
    });
  }

  /**
   * Customer requests (or resends) a completion OTP challenge.
   * Enforces ownership, COMPLETION_REQUESTED state, resend cooldown, and maxResends.
   */
  public async requestCompletionOtp(customerUserId: string, bookingId: string) {
    const result = await prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<
        Array<{
          id: string;
          customerId: string;
          status: BookingStatus;
          customerPhone: string;
        }>
      >`
        SELECT "id", "customerId", "status", "customerPhone"
        FROM public."bookings"
        WHERE "id" = ${bookingId}::uuid
        FOR UPDATE
      `;

      if (!lockedRows || lockedRows.length === 0) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }

      const booking = lockedRows[0];
      if (booking.customerId !== customerUserId) {
        throw new AppError("Access denied to this booking.", 403, "FORBIDDEN");
      }

      if (booking.status !== BookingStatus.COMPLETION_REQUESTED) {
        throw new AppError(
          `Completion OTP can only be requested when booking is in COMPLETION_REQUESTED status (current: ${booking.status}).`,
          409,
          "INVALID_BOOKING_STATUS"
        );
      }

      const completionRequest = await tx.bookingCompletionRequest.findFirst({
        where: {
          bookingId,
          status: CompletionRequestStatus.PENDING_CUSTOMER_CONFIRMATION,
        },
        select: { id: true },
      });

      if (!completionRequest) {
        throw new AppError(
          "No pending completion request found for this booking.",
          409,
          "COMPLETION_REQUEST_NOT_FOUND"
        );
      }

      const activeChallenge = await tx.bookingCompletionChallenge.findFirst({
        where: {
          bookingId,
          consumedAt: null,
          isInvalidated: false,
        },
      });

      const now = new Date();
      const cooldownMs = env.COMPLETION_OTP_RESEND_COOLDOWN_SECONDS * 1000;

      if (activeChallenge) {
        if (activeChallenge.lastSentAt.getTime() + cooldownMs > now.getTime()) {
          throw new AppError(
            "Please wait before requesting another completion OTP.",
            429,
            "OTP_RESEND_COOLDOWN"
          );
        }

        if (activeChallenge.resendCount >= activeChallenge.maxResends) {
          throw new AppError(
            "Maximum completion OTP resend limit reached.",
            429,
            "OTP_RESEND_LIMIT_EXCEEDED"
          );
        }

        await tx.bookingCompletionChallenge.update({
          where: { id: activeChallenge.id },
          data: { isInvalidated: true },
        });
      }

      const priorCount = await tx.bookingCompletionChallenge.count({
        where: { completionRequestId: completionRequest.id },
      });

      const nextResendCount = activeChallenge
        ? activeChallenge.resendCount + 1
        : priorCount;

      if (nextResendCount > env.COMPLETION_OTP_MAX_RESENDS) {
        throw new AppError(
          "Maximum completion OTP resend limit reached.",
          429,
          "OTP_RESEND_LIMIT_EXCEEDED"
        );
      }

      const challengeId = crypto.randomUUID();
      const otp = generateCompletionOtp();
      const otpHash = hashCompletionOtp(otp, bookingId, challengeId);
      const expiresAt = new Date(
        now.getTime() + env.COMPLETION_OTP_EXPIRES_IN_MINUTES * 60 * 1000
      );

      const challenge = await tx.bookingCompletionChallenge.create({
        data: {
          id: challengeId,
          bookingId,
          completionRequestId: completionRequest.id,
          customerId: customerUserId,
          otpHash,
          expiresAt,
          resendCount: nextResendCount,
          maxAttempts: env.COMPLETION_OTP_MAX_ATTEMPTS,
          maxResends: env.COMPLETION_OTP_MAX_RESENDS,
          lastSentAt: now,
        },
        select: {
          id: true,
          expiresAt: true,
          maxAttempts: true,
          resendCount: true,
          maxResends: true,
        },
      });

      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          actorUserId: customerUserId,
          fromStatus: BookingStatus.COMPLETION_REQUESTED,
          toStatus: BookingStatus.COMPLETION_REQUESTED,
          reasonNote: "Customer requested completion OTP",
          metadata: {
            event: "COMPLETION_OTP_RESENT",
            challengeId: challenge.id,
            resendCount: nextResendCount,
          },
        },
      });

      return {
        challenge,
        customerPhone: booking.customerPhone,
        otp,
      };
    });

    let delivered = false;
    try {
      const deliveryRes = await getCompletionOtpDeliveryProvider().sendCompletionOtp({
        bookingId,
        challengeId: result.challenge.id,
        phone: result.customerPhone,
        otp: result.otp,
      });
      delivered = deliveryRes.success;
    } catch (err) {
      logger.warn(
        {
          bookingId,
          challengeId: result.challenge.id,
          err: err instanceof Error ? err.message : "Unknown delivery error",
        },
        "[CompletionOtp] Post-commit resend delivery failed; customer can retry resend."
      );
    }

    return {
      challengeId: result.challenge.id,
      expiresAt: result.challenge.expiresAt,
      maxAttempts: result.challenge.maxAttempts,
      resendCount: result.challenge.resendCount,
      maxResends: result.challenge.maxResends,
      otpDelivery: { delivered },
    };
  }

  /**
   * Customer confirms job completion with the 6-digit OTP.
   * Persists failed attempt counts even when rejecting invalid/expired OTPs
   * by returning structured failure from the transaction and throwing outside.
   */
  public async confirmCompletion(
    customerUserId: string,
    bookingId: string,
    otp: string
  ) {
    type ConfirmTxResult =
      | {
        ok: true;
        booking: unknown;
        completionRequestId: string;
        confirmedAt: Date;
      }
      | {
        ok: false;
        reason: "INVALID_OR_EXPIRED" | "MAX_ATTEMPTS_EXCEEDED";
      };

    const txResult = await prisma.$transaction<ConfirmTxResult>(async (tx) => {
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
        throw new AppError("Access denied to this booking.", 403, "FORBIDDEN");
      }

      if (booking.status !== BookingStatus.COMPLETION_REQUESTED) {
        throw new AppError(
          `Booking cannot be confirmed in status ${booking.status}.`,
          409,
          "INVALID_BOOKING_STATUS"
        );
      }

      const lockedChallenges = await tx.$queryRaw<
        Array<{
          id: string;
          completionRequestId: string;
          otpHash: string;
          expiresAt: Date;
          attempts: number;
          maxAttempts: number;
        }>
      >`
        SELECT "id", "completionRequestId", "otpHash", "expiresAt", "attempts", "maxAttempts"
        FROM public."booking_completion_challenges"
        WHERE "bookingId" = ${bookingId}::uuid
          AND "consumedAt" IS NULL
          AND "isInvalidated" = false
        FOR UPDATE
      `;

      if (!lockedChallenges || lockedChallenges.length === 0) {
        return { ok: false, reason: "INVALID_OR_EXPIRED" };
      }

      const challenge = lockedChallenges[0];
      const now = new Date();

      if (challenge.expiresAt <= now) {
        await tx.bookingCompletionChallenge.update({
          where: { id: challenge.id },
          data: { isInvalidated: true },
        });
        await tx.bookingStatusHistory.create({
          data: {
            bookingId,
            actorUserId: customerUserId,
            fromStatus: BookingStatus.COMPLETION_REQUESTED,
            toStatus: BookingStatus.COMPLETION_REQUESTED,
            reasonNote: "Completion OTP verification failed (expired)",
            metadata: { event: "COMPLETION_OTP_EXPIRED", challengeId: challenge.id },
          },
        });
        return { ok: false, reason: "INVALID_OR_EXPIRED" };
      }

      if (challenge.attempts >= challenge.maxAttempts) {
        await tx.bookingCompletionChallenge.update({
          where: { id: challenge.id },
          data: { isInvalidated: true },
        });
        return { ok: false, reason: "MAX_ATTEMPTS_EXCEEDED" };
      }

      const isValid = verifyCompletionOtpHash(
        otp,
        bookingId,
        challenge.id,
        challenge.otpHash
      );

      if (!isValid) {
        const nextAttempts = challenge.attempts + 1;
        const exhausted = nextAttempts >= challenge.maxAttempts;

        await tx.bookingCompletionChallenge.update({
          where: { id: challenge.id },
          data: {
            attempts: nextAttempts,
            ...(exhausted ? { isInvalidated: true } : {}),
          },
        });

        await tx.bookingStatusHistory.create({
          data: {
            bookingId,
            actorUserId: customerUserId,
            fromStatus: BookingStatus.COMPLETION_REQUESTED,
            toStatus: BookingStatus.COMPLETION_REQUESTED,
            reasonNote: "Completion OTP verification failed",
            metadata: {
              event: "COMPLETION_OTP_FAILED",
              challengeId: challenge.id,
              attempts: nextAttempts,
              exhausted,
            },
          },
        });

        return {
          ok: false,
          reason: exhausted ? "MAX_ATTEMPTS_EXCEEDED" : "INVALID_OR_EXPIRED",
        };
      }

      // Valid OTP: atomically consume challenge, confirm completion request, and complete booking
      await tx.bookingCompletionChallenge.update({
        where: { id: challenge.id },
        data: { consumedAt: now },
      });

      await tx.bookingCompletionRequest.update({
        where: { id: challenge.completionRequestId },
        data: {
          status: CompletionRequestStatus.CONFIRMED,
          confirmedAt: now,
          confirmedByUserId: customerUserId,
        },
      });

      const transition = await executeBookingTransition(tx, {
        bookingId,
        action: "CUSTOMER_CONFIRM_COMPLETION",
        actorUserId: customerUserId,
        actorType: "CUSTOMER",
        reasonNote: "Customer confirmed job completion via OTP",
        metadata: {
          challengeId: challenge.id,
          completionRequestId: challenge.completionRequestId,
        },
        bookingUpdateData: {
          completedAt: now,
          isEndOtpVerified: true,
        },
      });

      await financialLedgerService.onBookingCompletedAndConfirmed(tx, bookingId);

      const bookingDetails = await tx.booking.findUnique({
        where: { id: bookingId },
        select: {
          bookingReference: true,
          serviceNameSnapshotEn: true,
          provider: { select: { userId: true } },
        },
      });
      if (bookingDetails) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: customerUserId,
          templateKey: "BOOKING_COMPLETED_CONFIRMED",
          bookingId,
          idempotencyKey: `booking:${bookingId}:completion:${challenge.completionRequestId}:CUSTOMER:BOOKING_COMPLETED_CONFIRMED`,
          deepLink: `/bookings/${bookingId}`,
          variables: {
            bookingCode: bookingDetails.bookingReference,
            serviceName: bookingDetails.serviceNameSnapshotEn,
          },
        });
        if (bookingDetails.provider?.userId) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: bookingDetails.provider.userId,
            templateKey: "PROVIDER_JOB_COMPLETED_CONFIRMED",
            bookingId,
            idempotencyKey: `booking:${bookingId}:completion:${challenge.completionRequestId}:PROVIDER:BOOKING_COMPLETED_CONFIRMED`,
            deepLink: `/provider/bookings/${bookingId}`,
            variables: {
              bookingCode: bookingDetails.bookingReference,
              serviceName: bookingDetails.serviceNameSnapshotEn,
            },
          });
        }
      }

      return {
        ok: true,
        booking: transition.booking,
        completionRequestId: challenge.completionRequestId,
        confirmedAt: now,
      };
    });

    if (!txResult.ok) {
      if (txResult.reason === "MAX_ATTEMPTS_EXCEEDED") {
        throw new AppError(
          "Maximum OTP verification attempts exceeded. Please request a new completion OTP.",
          429,
          "OTP_MAX_ATTEMPTS_EXCEEDED"
        );
      }
      throw new AppError(
        "Invalid or expired completion OTP.",
        400,
        "COMPLETION_OTP_INVALID"
      );
    }

    return {
      booking: txResult.booking,
      completionRequestId: txResult.completionRequestId,
      confirmedAt: txResult.confirmedAt,
    };
  }

  /**
   * Customer cancels an eligible booking prior to work start.
   * Captures full cancellation intelligence snapshot and evaluates internal integrity signals.
   * Blocks cancellation once WORK_STARTED, COMPLETION_REQUESTED, WORK_COMPLETED, or CANCELLED.
   */
  public async cancelBooking(
    customerUserId: string,
    bookingId: string,
    reasonOrInput: string | StructuredCancelBookingInput,
    detailedNotes?: string
  ) {
    const normalized: StructuredCancelBookingInput =
      typeof reasonOrInput === "string"
        ? {
          reasonCode: CancellationReasonCode.OTHER,
          reason: reasonOrInput,
          explanation: detailedNotes,
          detailedNotes,
        }
        : {
          reasonCode: reasonOrInput.reasonCode ?? CancellationReasonCode.OTHER,
          reason:
            reasonOrInput.reason ??
            reasonOrInput.explanation ??
            (reasonOrInput.reasonCode ?? CancellationReasonCode.OTHER).replace(/_/g, " "),
          explanation: reasonOrInput.explanation ?? reasonOrInput.detailedNotes,
          detailedNotes: reasonOrInput.detailedNotes ?? reasonOrInput.explanation,
        };

    const effectiveReason = (normalized.reason ?? "Customer cancelled").slice(0, 255);
    const effectiveExplanation = normalized.explanation ?? normalized.detailedNotes ?? null;

    return prisma.$transaction(async (tx) => {
      // Lock booking row FIRST so cancellation intelligence reflects post-lock state
      const lockedBookings = await tx.$queryRaw<
        Array<{ id: string; customerId: string }>
      >`
        SELECT "id", "customerId"
        FROM public."bookings"
        WHERE "id" = ${bookingId}::uuid
        FOR UPDATE
      `;

      if (!lockedBookings || lockedBookings.length === 0) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }

      if (lockedBookings[0].customerId !== customerUserId) {
        throw new AppError("Access denied to this booking.", 403, "FORBIDDEN");
      }

      const bookingMeta = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        select: {
          id: true,
          customerId: true,
          providerId: true,
          status: true,
          assignmentStatus: true,
          arrivalRecordedAt: true,
          inspectionRecordedAt: true,
          startedAt: true,
          pricingSnapshot: { select: { id: true } },
          quotations: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { id: true, status: true },
          },
        },
      });

      const now = new Date();
      const transition = await executeBookingTransition(tx, {
        bookingId,
        action: "CUSTOMER_CANCEL",
        actorUserId: customerUserId,
        actorType: "CUSTOMER",
        reasonNote: effectiveReason,
        metadata: {
          cancelledByRole: CancellationActor.CUSTOMER,
          reasonCode: normalized.reasonCode ?? CancellationReasonCode.OTHER,
        },
        bookingUpdateData: {
          cancelledAt: now,
          assignmentStatus: AssignmentStatus.CANCELLED,
        },
      });

      await tx.providerAssignment.updateMany({
        where: {
          bookingId,
          status: { in: [AssignmentStatus.ASSIGNED, AssignmentStatus.ACCEPTED] },
        },
        data: {
          status: AssignmentStatus.CANCELLED,
          respondedAt: now,
          rejectionReason: "Cancelled by customer",
        },
      });

      const latestQuotation = bookingMeta.quotations[0] ?? null;
      const arrivalOrInspectionRecorded = Boolean(
        bookingMeta.arrivalRecordedAt ||
        bookingMeta.inspectionRecordedAt ||
        bookingMeta.status === BookingStatus.ON_THE_WAY ||
        bookingMeta.status === BookingStatus.QUOTATION_PENDING ||
        bookingMeta.status === BookingStatus.QUOTATION_SUBMITTED ||
        bookingMeta.status === BookingStatus.QUOTATION_APPROVED
      );
      const providerAccepted = Boolean(
        bookingMeta.assignmentStatus === AssignmentStatus.ACCEPTED ||
        arrivalOrInspectionRecorded ||
        bookingMeta.status === BookingStatus.PROVIDER_ACCEPTED
      );

      const cancellation = await tx.bookingCancellation.create({
        data: {
          bookingId,
          cancelledByUserId: customerUserId,
          cancelledByRole: CancellationActor.CUSTOMER,
          reasonCode: normalized.reasonCode ?? CancellationReasonCode.OTHER,
          reason: effectiveReason,
          detailedNotes: effectiveExplanation,
          explanation: effectiveExplanation,
          bookingStatusAtCancellation: bookingMeta.status,
          assignmentStatusAtCancellation: bookingMeta.assignmentStatus,
          providerIdAtCancellation: bookingMeta.providerId,
          providerAccepted,
          arrivalOrInspectionRecorded,
          quotationSubmitted: Boolean(latestQuotation),
          quotationStatusSnapshot: (latestQuotation?.status ?? null) as QuotationStatus | null,
          workStarted: Boolean(bookingMeta.startedAt),
          pricingSnapshotId: bookingMeta.pricingSnapshot?.id ?? null,
          latestQuotationId: latestQuotation?.id ?? null,
          inspectionFeePolicyDisclosed: Boolean(bookingMeta.pricingSnapshot),
          cancelledAt: now,
        },
        select: {
          id: true,
          bookingId: true,
          cancelledByRole: true,
          reasonCode: true,
          reason: true,
          explanation: true,
          bookingStatusAtCancellation: true,
          assignmentStatusAtCancellation: true,
          providerAccepted: true,
          arrivalOrInspectionRecorded: true,
          quotationSubmitted: true,
          quotationStatusSnapshot: true,
          workStarted: true,
          cancelledAt: true,
        },
      });

      await integritySignalService.evaluateCancellationSignals(tx, {
        cancellationId: cancellation.id,
        bookingId,
        customerId: customerUserId,
        providerId: bookingMeta.providerId,
        cancelledByRole: CancellationActor.CUSTOMER,
        reasonCode: cancellation.reasonCode,
        bookingStatusAtCancellation: bookingMeta.status,
        arrivalOrInspectionRecorded,
        quotationSubmitted: Boolean(latestQuotation),
      });

      const bookingRef = await tx.booking.findUnique({
        where: { id: bookingId },
        select: { bookingReference: true, provider: { select: { userId: true } } },
      });
      if (bookingRef) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: customerUserId,
          templateKey: "BOOKING_CANCELLED",
          bookingId,
          idempotencyKey: `booking:${bookingId}:cancel:${cancellation.id}:customer`,
          deepLink: `/bookings/${bookingId}`,
          variables: {
            bookingCode: bookingRef.bookingReference,
            reason: effectiveReason,
          },
        });
        if (bookingRef.provider?.userId) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: bookingRef.provider.userId,
            templateKey: "PROVIDER_JOB_CANCELLED",
            bookingId,
            idempotencyKey: `booking:${bookingId}:cancel:${cancellation.id}:provider`,
            deepLink: `/provider/bookings/${bookingId}`,
            variables: {
              bookingCode: bookingRef.bookingReference,
              reason: effectiveReason,
            },
          });
        }
      }

      return {
        booking: transition.booking,
        cancellation,
      };
    });
  }
}

export const customerBookingService = new CustomerBookingService();
