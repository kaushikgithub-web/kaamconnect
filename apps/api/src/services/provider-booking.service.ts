import crypto from "crypto";
import {
  AssignmentStatus,
  BookingStatus,
  CancellationActor,
  CancellationReasonCode,
  CompletionRequestStatus,
  DocumentIngestionStatus,
  PricingModel,
  Prisma,
  QuotationScope,
  QuotationStatus,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { logger } from "../config/logger";
import { AppError } from "../types";
import { maskPhoneNumber } from "../utils/admin-validation";
import {
  DispatchEligibilityContext,
  evaluateDispatchEligibility,
} from "./dispatch-eligibility.service";
import { executeBookingTransition } from "./booking-lifecycle.service";
import { generateCompletionOtp, hashCompletionOtp } from "../utils/completion-otp";
import { getCompletionOtpDeliveryProvider } from "./sms/completion-otp-delivery";
import { pricingSnapshotService } from "./pricing-snapshot.service";
import { integritySignalService } from "./integrity-signal.service";
import { conductPolicyService } from "./conduct-policy.service";
import { notificationPublisherService } from "./notifications";

export class ProviderBookingService {
  private async assertProviderOperational(providerId: string) {
    const provider = await prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: {
        id: true,
        userId: true,
        verificationStatus: true,
        isSuspended: true,
        integrityRestrictedUntil: true,
        deactivatedAt: true,
        availability: true,
        emergencyPhone: true,
        user: { select: { status: true, deletedAt: true } },
        services: {
          where: { isActive: true, service: { isActive: true } },
          select: { serviceId: true },
        },
        serviceAreas: {
          select: {
            serviceAreaId: true,
            serviceArea: {
              select: {
                isActive: true,
                cityHubId: true,
                cityHub: { select: { isActive: true } },
              },
            },
          },
        },
      },
    });

    if (!provider || provider.user.deletedAt || provider.user.status !== UserStatus.ACTIVE) {
      throw new AppError("Active provider account is required.", 403, "ACCOUNT_INACTIVE");
    }

    if (provider.isSuspended || provider.deactivatedAt) {
      throw new AppError(
        "Suspended or deactivated provider cannot perform job lifecycle actions.",
        403,
        "PROVIDER_SUSPENDED_OR_DEACTIVATED"
      );
    }

    if (provider.verificationStatus !== VerificationStatus.VERIFIED) {
      throw new AppError(
        "Only verified providers can perform job lifecycle actions.",
        403,
        "PROVIDER_NOT_VERIFIED"
      );
    }

    return provider;
  }

  public async listAssignedBookings(
    providerId: string,
    query: { page: number; limit: number; status?: BookingStatus }
  ) {
    const where: Prisma.BookingWhereInput = {
      OR: [
        { providerId },
        { assignments: { some: { providerId } } },
      ],
      ...(query.status ? { status: query.status } : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        orderBy: [{ scheduledDate: "asc" }, { createdAt: "desc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          bookingReference: true,
          status: true,
          assignmentStatus: true,
          providerId: true,
          serviceId: true,
          serviceNameSnapshotEn: true,
          pricingTypeSnapshot: true,
          unitSnapshot: true,
          scheduledDate: true,
          scheduledTimeSlot: true,
          addressArea: true,
          addressCity: true,
          addressPincode: true,
          baseAmount: true,
          totalAmount: true,
          isEmergency: true,
          dispatchedAt: true,
          startedAt: true,
          completedAt: true,
          createdAt: true,
          assignments: {
            where: { providerId },
            orderBy: { offeredAt: "desc" },
            take: 1,
            select: {
              id: true,
              status: true,
              offeredAt: true,
              respondedAt: true,
              responseTimeoutSeconds: true,
            },
          },
        },
      }),
      prisma.booking.count({ where }),
    ]);

    return { items: rows, total, page: query.page, limit: query.limit };
  }

  public async getAssignedBooking(providerId: string, bookingId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        bookingReference: true,
        status: true,
        assignmentStatus: true,
        providerId: true,
        serviceId: true,
        serviceNameSnapshotEn: true,
        serviceNameSnapshotHi: true,
        pricingTypeSnapshot: true,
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
        totalAmount: true,
        customerNotes: true,
        customerPhone: true,
        isEmergency: true,
        dispatchedAt: true,
        startedAt: true,
        completedAt: true,
        cancelledAt: true,
        createdAt: true,
        customer: {
          select: {
            customerProfile: { select: { fullName: true } },
          },
        },
        assignments: {
          where: { providerId },
          orderBy: { offeredAt: "desc" },
          select: {
            id: true,
            status: true,
            assignmentMethod: true,
            offeredAt: true,
            respondedAt: true,
            rejectionReason: true,
            responseTimeoutSeconds: true,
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
        photos: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            stage: true,
            mimeType: true,
            ingestionStatus: true,
            caption: true,
            createdAt: true,
          },
        },
      },
    });

    if (!booking) {
      throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    }

    const hasAssignment = booking.providerId === providerId || booking.assignments.length > 0;
    if (!hasAssignment) {
      throw new AppError("Access denied to this booking.", 403, "FORBIDDEN");
    }

    return {
      id: booking.id,
      bookingReference: booking.bookingReference,
      status: booking.status,
      assignmentStatus: booking.assignmentStatus,
      isCurrentAssignee: booking.providerId === providerId,
      serviceSnapshot: {
        serviceId: booking.serviceId,
        nameEn: booking.serviceNameSnapshotEn,
        nameHi: booking.serviceNameSnapshotHi,
        pricingType: booking.pricingTypeSnapshot,
        unit: booking.unitSnapshot,
        baseAmount: booking.baseAmount,
        materialCharges: booking.materialCharges,
        totalAmount: booking.totalAmount,
      },
      scheduledDate: booking.scheduledDate,
      scheduledTimeSlot: booking.scheduledTimeSlot,
      address: {
        houseNo: booking.addressHouseNo,
        street: booking.addressStreet,
        area: booking.addressArea,
        landmark: booking.addressLandmark,
        city: booking.addressCity,
        state: booking.addressState,
        pincode: booking.addressPincode,
      },
      customer: {
        fullName: booking.customer.customerProfile?.fullName ?? null,
        phoneMasked: maskPhoneNumber(booking.customerPhone),
      },
      customerNotes: booking.customerNotes,
      isEmergency: booking.isEmergency,
      assignments: booking.assignments,
      latestCompletionRequest:
        booking.providerId === providerId ? booking.completionRequests[0] ?? null : null,
      evidencePhotos: booking.providerId === providerId ? booking.photos : [],
      dispatchedAt: booking.dispatchedAt,
      startedAt: booking.startedAt,
      completedAt: booking.completedAt,
      cancelledAt: booking.cancelledAt,
      createdAt: booking.createdAt,
    };
  }

  public async getTimeline(providerId: string, bookingId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        providerId: true,
        assignments: { where: { providerId }, select: { id: true } },
      },
    });

    if (!booking) {
      throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    }

    if (booking.providerId !== providerId && booking.assignments.length === 0) {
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

  public async acceptAssignment(
    providerId: string,
    providerUserId: string,
    bookingId: string,
    expectedStatus?: BookingStatus
  ) {
    const provider = await this.assertProviderOperational(providerId);

    return prisma.$transaction(async (tx) => {
      await conductPolicyService.assertProviderConductCompliant(tx, providerId);

      const bookingMeta = await tx.booking.findUnique({
        where: { id: bookingId },
        select: {
          id: true,
          providerId: true,
          serviceId: true,
          cityHubId: true,
          serviceAreaId: true,
          cityHub: { select: { isActive: true } },
          serviceArea: { select: { isActive: true, cityHubId: true } },
        },
      });

      if (!bookingMeta) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }

      if (bookingMeta.providerId !== providerId) {
        throw new AppError(
          "This booking is not currently assigned to you.",
          403,
          "FORBIDDEN"
        );
      }

      const approvedServiceAreaIds = provider.serviceAreas
        .filter(
          (sa) =>
            sa.serviceArea.isActive &&
            sa.serviceArea.cityHub.isActive &&
            sa.serviceArea.cityHubId === bookingMeta.cityHubId
        )
        .map((sa) => sa.serviceAreaId);

      const context: DispatchEligibilityContext = {
        providerId: provider.id,
        verificationStatus: provider.verificationStatus,
        isSuspended: provider.isSuspended,
        deactivatedAt: provider.deactivatedAt,
        integrityRestrictedUntil: provider.integrityRestrictedUntil,
        userStatus: provider.user.status,
        availability: provider.availability,
        emergencyPhone: provider.emergencyPhone,
        approvedServiceIds: provider.services.map((s) => s.serviceId),
        approvedServiceAreaIds,
      };

      const eligibility = evaluateDispatchEligibility(context, {
        serviceId: bookingMeta.serviceId,
        serviceAreaId: bookingMeta.serviceAreaId ?? "",
        isCityHubActive: Boolean(
          bookingMeta.cityHub.isActive && bookingMeta.serviceArea?.isActive
        ),
      });

      if (!eligibility.eligible) {
        throw new AppError(
          "Provider no longer meets dispatch eligibility requirements to accept this booking.",
          409,
          "PROVIDER_NOT_DISPATCH_ELIGIBLE",
          true,
          { failedConditions: eligibility.failedConditions }
        );
      }

      const assignment = await tx.providerAssignment.findFirst({
        where: {
          bookingId,
          providerId,
          status: AssignmentStatus.ASSIGNED,
        },
        orderBy: { offeredAt: "desc" },
      });

      if (!assignment) {
        throw new AppError(
          "No pending assignment found for this provider.",
          409,
          "ASSIGNMENT_NOT_PENDING"
        );
      }

      const now = new Date();
      if (
        assignment.responseTimeoutSeconds > 0 &&
        assignment.offeredAt.getTime() + assignment.responseTimeoutSeconds * 1000 < now.getTime()
      ) {
        await tx.providerAssignment.update({
          where: { id: assignment.id },
          data: { status: AssignmentStatus.EXPIRED, respondedAt: now },
        });
        throw new AppError("Assignment offer has expired.", 409, "ASSIGNMENT_EXPIRED");
      }

      const transition = await executeBookingTransition(tx, {
        bookingId,
        action: "PROVIDER_ACCEPT",
        actorUserId: providerUserId,
        actorType: "PROVIDER",
        expectedStatus,
        reasonNote: "Provider accepted assignment",
        metadata: { assignmentId: assignment.id, providerId },
        bookingUpdateData: {
          assignmentStatus: AssignmentStatus.ACCEPTED,
        },
      });

      const updatedAssignment = await tx.providerAssignment.update({
        where: { id: assignment.id },
        data: {
          status: AssignmentStatus.ACCEPTED,
          respondedAt: now,
        },
        select: {
          id: true,
          status: true,
          respondedAt: true,
        },
      });

      const bookingDetails = await tx.booking.findUnique({
        where: { id: bookingId },
        select: {
          customerId: true,
          bookingReference: true,
          provider: { select: { fullName: true } },
        },
      });
      if (bookingDetails) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: bookingDetails.customerId,
          templateKey: "BOOKING_PROVIDER_ACCEPTED",
          bookingId,
          idempotencyKey: `booking:${bookingId}:accept:${updatedAssignment.id}:customer`,
          deepLink: `/bookings/${bookingId}`,
          variables: {
            bookingCode: bookingDetails.bookingReference,
            providerName: bookingDetails.provider?.fullName || "Partner",
          },
        });
      }

      return {
        booking: transition.booking,
        assignment: updatedAssignment,
      };
    });
  }

  public async rejectAssignment(
    providerId: string,
    providerUserId: string,
    bookingId: string,
    reason: string,
    expectedStatus?: BookingStatus
  ) {
    await this.assertProviderOperational(providerId);

    return prisma.$transaction(async (tx) => {
      const bookingMeta = await tx.booking.findUnique({
        where: { id: bookingId },
        select: { id: true, providerId: true },
      });

      if (!bookingMeta) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }

      if (bookingMeta.providerId !== providerId) {
        throw new AppError(
          "This booking is not currently assigned to you.",
          403,
          "FORBIDDEN"
        );
      }

      const assignment = await tx.providerAssignment.findFirst({
        where: {
          bookingId,
          providerId,
          status: AssignmentStatus.ASSIGNED,
        },
        orderBy: { offeredAt: "desc" },
      });

      if (!assignment) {
        throw new AppError(
          "No pending assignment found to reject.",
          409,
          "ASSIGNMENT_NOT_PENDING"
        );
      }

      const transition = await executeBookingTransition(tx, {
        bookingId,
        action: "PROVIDER_REJECT",
        actorUserId: providerUserId,
        actorType: "PROVIDER",
        expectedStatus,
        reasonNote: reason,
        metadata: { assignmentId: assignment.id, providerId },
        bookingUpdateData: {
          provider: { disconnect: true },
          assignmentStatus: AssignmentStatus.REJECTED,
        },
      });

      const now = new Date();
      const updatedAssignment = await tx.providerAssignment.update({
        where: { id: assignment.id },
        data: {
          status: AssignmentStatus.REJECTED,
          respondedAt: now,
          rejectionReason: reason.slice(0, 255),
        },
        select: {
          id: true,
          status: true,
          respondedAt: true,
          rejectionReason: true,
        },
      });

      return {
        booking: transition.booking,
        assignment: updatedAssignment,
      };
    });
  }

  public async markOnTheWay(
    providerId: string,
    providerUserId: string,
    bookingId: string,
    note?: string,
    expectedStatus?: BookingStatus
  ) {
    await this.assertProviderOperational(providerId);

    return prisma.$transaction(async (tx) => {
      await conductPolicyService.assertProviderConductCompliant(tx, providerId);

      const bookingMeta = await tx.booking.findUnique({
        where: { id: bookingId },
        select: {
          id: true,
          providerId: true,
          assignmentStatus: true,
          arrivalRecordedAt: true,
        },
      });

      if (!bookingMeta) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      if (bookingMeta.providerId !== providerId) {
        throw new AppError("Access denied to this booking.", 403, "FORBIDDEN");
      }
      if (bookingMeta.assignmentStatus !== AssignmentStatus.ACCEPTED) {
        throw new AppError("Assignment must be accepted first.", 409, "ASSIGNMENT_NOT_ACCEPTED");
      }

      const now = new Date();
      const transition = await executeBookingTransition(tx, {
        bookingId,
        action: "PROVIDER_TRAVEL",
        actorUserId: providerUserId,
        actorType: "PROVIDER",
        expectedStatus,
        reasonNote: note ?? "Provider is on the way",
        metadata: { providerId },
        bookingUpdateData: {
          arrivalRecordedAt: bookingMeta.arrivalRecordedAt ?? now,
        },
      });

      const bookingDetails = await tx.booking.findUnique({
        where: { id: bookingId },
        select: {
          customerId: true,
          bookingReference: true,
          provider: { select: { fullName: true } },
        },
      });
      if (bookingDetails) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: bookingDetails.customerId,
          templateKey: "BOOKING_PROVIDER_EN_ROUTE",
          bookingId,
          idempotencyKey: `booking:${bookingId}:enroute:${transition.history.id}:customer`,
          deepLink: `/bookings/${bookingId}`,
          variables: {
            bookingCode: bookingDetails.bookingReference,
            providerName: bookingDetails.provider?.fullName || "Partner",
          },
        });
      }

      return { booking: transition.booking, history: transition.history };
    });
  }

  public async startWork(
    providerId: string,
    providerUserId: string,
    bookingId: string,
    note?: string,
    expectedStatus?: BookingStatus
  ) {
    await this.assertProviderOperational(providerId);

    return prisma.$transaction(async (tx) => {
      await conductPolicyService.assertProviderConductCompliant(tx, providerId);

      const bookingMeta = await tx.booking.findUnique({
        where: { id: bookingId },
        select: {
          id: true,
          providerId: true,
          assignmentStatus: true,
          status: true,
          pricingTypeSnapshot: true,
          pricingModelSnapshot: true,
        },
      });

      if (!bookingMeta) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      if (bookingMeta.providerId !== providerId) {
        throw new AppError("Access denied to this booking.", 403, "FORBIDDEN");
      }
      if (bookingMeta.assignmentStatus !== AssignmentStatus.ACCEPTED) {
        throw new AppError("Assignment must be accepted before starting work.", 409, "ASSIGNMENT_NOT_ACCEPTED");
      }

      const effectiveModel =
        bookingMeta.pricingModelSnapshot ??
        (bookingMeta.pricingTypeSnapshot === "QUOTE"
          ? PricingModel.INSPECTION_QUOTE
          : PricingModel.FIXED_PRICE);

      if (effectiveModel === PricingModel.INSPECTION_QUOTE) {
        if (bookingMeta.status !== BookingStatus.QUOTATION_APPROVED) {
          throw new AppError(
            "Inspection-based paid work can only start after customer approval of the exact primary quotation version.",
            409,
            "QUOTATION_APPROVAL_REQUIRED"
          );
        }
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
            "Approved primary quotation record not found for this booking.",
            409,
            "QUOTATION_APPROVAL_REQUIRED"
          );
        }
      }

      const now = new Date();
      const transition = await executeBookingTransition(tx, {
        bookingId,
        action: "PROVIDER_START_WORK",
        actorUserId: providerUserId,
        actorType: "PROVIDER",
        expectedStatus,
        reasonNote: note ?? "Provider started work",
        metadata: { providerId },
        bookingUpdateData: { startedAt: now },
      });

      const bookingDetails = await tx.booking.findUnique({
        where: { id: bookingId },
        select: {
          customerId: true,
          bookingReference: true,
          serviceNameSnapshotEn: true,
        },
      });
      if (bookingDetails) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: bookingDetails.customerId,
          templateKey: "BOOKING_WORK_STARTED",
          bookingId,
          idempotencyKey: `booking:${bookingId}:work_started:${transition.history.id}:customer`,
          deepLink: `/bookings/${bookingId}`,
          variables: {
            bookingCode: bookingDetails.bookingReference,
            serviceName: bookingDetails.serviceNameSnapshotEn,
          },
        });
      }

      return { booking: transition.booking, history: transition.history };
    });
  }

  public async recordProgress(
    providerId: string,
    providerUserId: string,
    bookingId: string,
    description: string
  ) {
    await this.assertProviderOperational(providerId);

    return prisma.$transaction(async (tx) => {
      const bookingMeta = await tx.booking.findUnique({
        where: { id: bookingId },
        select: { id: true, providerId: true },
      });

      if (!bookingMeta) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      if (bookingMeta.providerId !== providerId) {
        throw new AppError("Access denied to this booking.", 403, "FORBIDDEN");
      }

      const transition = await executeBookingTransition(tx, {
        bookingId,
        action: "PROVIDER_PROGRESS",
        actorUserId: providerUserId,
        actorType: "PROVIDER",
        reasonNote: description,
        metadata: { providerId, progressUpdate: true },
      });

      return { booking: transition.booking, history: transition.history };
    });
  }

  /**
   * Provider submits completion evidence & requests customer OTP confirmation.
   * Atomically creates BookingCompletionRequest + initial single-use BookingCompletionChallenge,
   * transitions booking to COMPLETION_REQUESTED, and delivers OTP post-commit.
   */
  public async requestCompletion(
    providerId: string,
    providerUserId: string,
    bookingId: string,
    input: {
      summary: string;
      workNotes?: string;
      quotationId?: string;
      evidencePhotoIds: string[];
      expectedStatus?: BookingStatus;
    }
  ) {
    await this.assertProviderOperational(providerId);

    const uniquePhotoIds = Array.from(new Set(input.evidencePhotoIds));
    if (uniquePhotoIds.length === 0) {
      throw new AppError(
        "At least one scanned CLEAN evidence photo is required to request completion.",
        400,
        "COMPLETION_EVIDENCE_REQUIRED"
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        select: {
          id: true,
          status: true,
          providerId: true,
          customerId: true,
          customerPhone: true,
        },
      });

      if (!booking) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }

      if (booking.providerId !== providerId) {
        throw new AppError("Access denied to this booking.", 403, "FORBIDDEN");
      }

      if (booking.status !== BookingStatus.WORK_STARTED) {
        throw new AppError(
          `Cannot request completion when booking is in status ${booking.status}.`,
          409,
          "INVALID_BOOKING_TRANSITION"
        );
      }

      const existingPending = await tx.bookingCompletionRequest.findFirst({
        where: {
          bookingId,
          status: CompletionRequestStatus.PENDING_CUSTOMER_CONFIRMATION,
        },
        select: { id: true },
      });

      if (existingPending) {
        throw new AppError(
          "A completion request is already pending customer confirmation for this booking.",
          409,
          "DUPLICATE_COMPLETION_REQUEST"
        );
      }

      const photos = await tx.bookingPhoto.findMany({
        where: {
          id: { in: uniquePhotoIds },
          bookingId,
          uploadedByUserId: providerUserId,
          deletedAt: null,
        },
        select: { id: true, ingestionStatus: true },
      });

      if (photos.length !== uniquePhotoIds.length) {
        throw new AppError(
          "One or more evidence photos do not exist or do not belong to this booking.",
          403,
          "INVALID_EVIDENCE_OWNERSHIP"
        );
      }

      const uncleaned = photos.filter((p) => p.ingestionStatus !== DocumentIngestionStatus.CLEAN);
      if (uncleaned.length > 0) {
        throw new AppError(
          "All completion evidence photos must pass malware scanning (CLEAN) before submission.",
          409,
          "EVIDENCE_NOT_CLEAN"
        );
      }

      const pendingQuotes = await tx.quotation.findMany({
        where: {
          bookingId,
          status: {
            in: [QuotationStatus.PENDING_APPROVAL, QuotationStatus.CLARIFICATION_REQUESTED],
          },
        },
        select: { id: true, quotationScope: true, revisionNumber: true },
      });
      if (pendingQuotes.length > 0) {
        throw new AppError(
          "Cannot request completion while a quotation or additional-work request is awaiting customer approval.",
          409,
          "PENDING_QUOTATION_REQUIRES_DECISION"
        );
      }

      if (input.quotationId) {
        const quotation = await tx.quotation.findFirst({
          where: { id: input.quotationId, bookingId },
          select: { id: true, status: true, quotationScope: true },
        });
        if (!quotation) {
          throw new AppError(
            "Referenced quotation does not belong to this booking.",
            400,
            "INVALID_QUOTATION_REFERENCE"
          );
        }
        if (quotation.status !== QuotationStatus.APPROVED) {
          throw new AppError(
            `Referenced quotation is in status ${quotation.status} and has not been approved by customer.`,
            409,
            "QUOTATION_NOT_APPROVED"
          );
        }
      }

      const reconciled = await pricingSnapshotService.computeReconciledBookingTotals(tx, bookingId);
      if (
        reconciled.booking.totalAmountPaise !== null &&
        reconciled.booking.totalAmountPaise !== reconciled.finalPayableTotalPaise
      ) {
        await integritySignalService.recordInvoiceDiscrepancySignal(tx, {
          bookingId,
          providerId,
          customerId: booking.customerId,
          expectedTotalPaise: reconciled.finalPayableTotalPaise,
          observedTotalPaise: reconciled.booking.totalAmountPaise,
        });
      }

      const transition = await executeBookingTransition(tx, {
        bookingId,
        action: "PROVIDER_REQUEST_COMPLETION",
        actorUserId: providerUserId,
        actorType: "PROVIDER",
        expectedStatus: input.expectedStatus,
        reasonNote: input.summary,
        metadata: {
          providerId,
          evidencePhotoCount: uniquePhotoIds.length,
        },
      });

      const completionRequest = await tx.bookingCompletionRequest.create({
        data: {
          bookingId,
          providerId,
          quotationId: input.quotationId ?? null,
          status: CompletionRequestStatus.PENDING_CUSTOMER_CONFIRMATION,
          summary: input.summary,
          workNotes: input.workNotes ?? null,
          evidencePhotoIds: uniquePhotoIds,
        },
        select: {
          id: true,
          bookingId: true,
          status: true,
          summary: true,
          workNotes: true,
          evidencePhotoIds: true,
          requestedAt: true,
        },
      });

      const challengeId = crypto.randomUUID();
      const otp = generateCompletionOtp();
      const otpHash = hashCompletionOtp(otp, bookingId, challengeId);
      const expiresAt = new Date(
        Date.now() + env.COMPLETION_OTP_EXPIRES_IN_MINUTES * 60 * 1000
      );

      const challenge = await tx.bookingCompletionChallenge.create({
        data: {
          id: challengeId,
          bookingId,
          completionRequestId: completionRequest.id,
          customerId: booking.customerId,
          otpHash,
          expiresAt,
          maxAttempts: env.COMPLETION_OTP_MAX_ATTEMPTS,
          maxResends: env.COMPLETION_OTP_MAX_RESENDS,
        },
        select: {
          id: true,
          expiresAt: true,
          maxAttempts: true,
          maxResends: true,
        },
      });

      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          actorUserId: providerUserId,
          fromStatus: BookingStatus.COMPLETION_REQUESTED,
          toStatus: BookingStatus.COMPLETION_REQUESTED,
          reasonNote: "Completion OTP challenge issued for customer confirmation",
          metadata: {
            event: "COMPLETION_OTP_ISSUED",
            challengeId: challenge.id,
            expiresAt: challenge.expiresAt.toISOString(),
          },
        },
      });

      const bookingMetaForNotif = await tx.booking.findUnique({
        where: { id: bookingId },
        select: { bookingReference: true, serviceNameSnapshotEn: true },
      });
      if (bookingMetaForNotif) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: booking.customerId,
          templateKey: "BOOKING_COMPLETION_REQUESTED",
          bookingId,
          idempotencyKey: `booking:${bookingId}:completion_requested:${completionRequest.id}:customer`,
          deepLink: `/bookings/${bookingId}/complete`,
          variables: {
            bookingCode: bookingMetaForNotif.bookingReference,
            serviceName: bookingMetaForNotif.serviceNameSnapshotEn,
          },
        });
      }

      return {
        booking: transition.booking,
        completionRequest,
        challenge,
        customerPhone: booking.customerPhone,
        otp,
      };
    });

    // External delivery happens strictly AFTER database transaction commit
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
        "[CompletionOtp] Post-commit OTP delivery failed; customer can recover via resend."
      );
    }

    return {
      booking: result.booking,
      completionRequest: result.completionRequest,
      otpChallenge: {
        id: result.challenge.id,
        expiresAt: result.challenge.expiresAt,
        maxAttempts: result.challenge.maxAttempts,
        maxResends: result.challenge.maxResends,
      },
      otpDelivery: { delivered },
    };
  }

  /**
   * Assigned provider cancels an accepted booking prior to work start with structured reason code.
   */
  public async cancelBooking(
    providerId: string,
    providerUserId: string,
    bookingId: string,
    input: {
      reasonCode: CancellationReasonCode;
      explanation?: string;
      reason?: string;
    }
  ) {
    await this.assertProviderOperational(providerId);

    const effectiveReason = (
      input.reason ??
      input.explanation ??
      input.reasonCode.replace(/_/g, " ")
    ).slice(0, 255);

    return prisma.$transaction(async (tx) => {
      // Lock booking row FIRST so cancellation intelligence reflects post-lock state
      const lockedBookings = await tx.$queryRaw<
        Array<{ id: string; providerId: string | null }>
      >`
        SELECT "id", "providerId"
        FROM public."bookings"
        WHERE "id" = ${bookingId}::uuid
        FOR UPDATE
      `;

      if (!lockedBookings || lockedBookings.length === 0) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      if (lockedBookings[0].providerId !== providerId) {
        throw new AppError("Access denied to cancel this booking.", 403, "FORBIDDEN");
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
        action: "PROVIDER_CANCEL",
        actorUserId: providerUserId,
        actorType: "PROVIDER",
        reasonNote: effectiveReason,
        metadata: {
          providerId,
          cancelledByRole: CancellationActor.PROVIDER,
          reasonCode: input.reasonCode,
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
          rejectionReason: effectiveReason,
        },
      });

      const latestQuotation = bookingMeta.quotations[0] ?? null;
      const arrivalOrInspectionRecorded = Boolean(
        bookingMeta.arrivalRecordedAt ||
        bookingMeta.inspectionRecordedAt ||
        bookingMeta.status === BookingStatus.ON_THE_WAY ||
        bookingMeta.status === BookingStatus.QUOTATION_PENDING ||
        bookingMeta.status === BookingStatus.QUOTATION_SUBMITTED
      );

      const cancellation = await tx.bookingCancellation.create({
        data: {
          bookingId,
          cancelledByUserId: providerUserId,
          cancelledByRole: CancellationActor.PROVIDER,
          reasonCode: input.reasonCode,
          reason: effectiveReason,
          detailedNotes: input.explanation ?? null,
          explanation: input.explanation ?? null,
          bookingStatusAtCancellation: bookingMeta.status,
          assignmentStatusAtCancellation: bookingMeta.assignmentStatus,
          providerIdAtCancellation: providerId,
          providerAccepted: true,
          arrivalOrInspectionRecorded,
          quotationSubmitted: Boolean(latestQuotation),
          quotationStatusSnapshot: (latestQuotation?.status ?? null) as QuotationStatus | null,
          workStarted: Boolean(bookingMeta.startedAt),
          pricingSnapshotId: bookingMeta.pricingSnapshot?.id ?? null,
          latestQuotationId: latestQuotation?.id ?? null,
          inspectionFeePolicyDisclosed: Boolean(bookingMeta.pricingSnapshot),
          cancelledAt: now,
        },
      });

      await integritySignalService.evaluateCancellationSignals(tx, {
        cancellationId: cancellation.id,
        bookingId,
        customerId: bookingMeta.customerId,
        providerId,
        cancelledByRole: CancellationActor.PROVIDER,
        reasonCode: cancellation.reasonCode,
        bookingStatusAtCancellation: bookingMeta.status,
        arrivalOrInspectionRecorded,
        quotationSubmitted: Boolean(latestQuotation),
      });

      const cancelledRef = await tx.booking.findUnique({
        where: { id: bookingId },
        select: { bookingReference: true },
      });
      if (cancelledRef) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: bookingMeta.customerId,
          templateKey: "BOOKING_CANCELLED",
          bookingId,
          idempotencyKey: `booking:${bookingId}:cancel:${cancellation.id}:customer`,
          deepLink: `/bookings/${bookingId}`,
          variables: {
            bookingCode: cancelledRef.bookingReference,
            reason: effectiveReason,
          },
        });
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: providerUserId,
          templateKey: "PROVIDER_JOB_CANCELLED",
          bookingId,
          idempotencyKey: `booking:${bookingId}:cancel:${cancellation.id}:provider`,
          deepLink: `/provider/bookings/${bookingId}`,
          variables: {
            bookingCode: cancelledRef.bookingReference,
            reason: effectiveReason,
          },
        });
      }

      return {
        booking: transition.booking,
        cancellation,
      };
    });
  }
}

export const providerBookingService = new ProviderBookingService();
