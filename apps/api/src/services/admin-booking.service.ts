import {
  AssignmentStatus,
  BookingStatus,
  ComplaintStatus,
  ComplaintVisibility,
  Prisma,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { AdminActorContext, PaginationQuery } from "./admin-directory.service";
import { RequestMeta } from "./admin-auth.service";
import { appendAdminAuditLog } from "./admin-audit.service";
import { financialLedgerService } from "./financial-ledger.service";
import {
  DispatchEligibilityContext,
  evaluateDispatchEligibility,
} from "./dispatch-eligibility.service";
import { maskPhoneNumber } from "../utils/admin-validation";
import { notificationPublisherService } from "./notifications";

const INITIAL_ASSIGNABLE_STATUSES: ReadonlySet<BookingStatus> = new Set([
  BookingStatus.REQUESTED,
  BookingStatus.UNDER_REVIEW,
  BookingStatus.PROVIDER_ASSIGNMENT_PENDING,
  BookingStatus.PROVIDER_REJECTED,
]);

const REASSIGNABLE_STATUSES: ReadonlySet<BookingStatus> = new Set([
  BookingStatus.PROVIDER_ASSIGNED,
  BookingStatus.PROVIDER_REJECTED,
]);

export interface AssignProviderInput {
  providerId: string;
  isReassignment?: boolean;
  reason?: string;
  expectedStatus?: BookingStatus;
}

export class AdminBookingService {
  public async listBookings(
    actor: AdminActorContext,
    query: PaginationQuery & {
      status?: BookingStatus;
      cityHubId?: string;
      serviceAreaId?: string;
      serviceId?: string;
      assigned?: boolean;
      providerId?: string;
      customerId?: string;
      createdFrom?: Date;
      createdTo?: Date;
      scheduledFrom?: Date;
      scheduledTo?: Date;
      search?: string;
      sortBy?: "createdAt" | "scheduledDate" | "totalAmount" | "status";
      sortOrder?: "asc" | "desc";
    }
  ) {
    assertAdminPermission(actor, AdminPermission.BOOKINGS_READ);

    const searchValue = query.search?.trim();
    const where: Prisma.BookingWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.cityHubId ? { cityHubId: query.cityHubId } : {}),
      ...(query.serviceAreaId ? { serviceAreaId: query.serviceAreaId } : {}),
      ...(query.serviceId ? { serviceId: query.serviceId } : {}),
      ...(query.providerId ? { providerId: query.providerId } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.assigned !== undefined
        ? query.assigned
          ? { providerId: { not: null } }
          : { providerId: null }
        : {}),
      ...(query.createdFrom || query.createdTo
        ? {
            createdAt: {
              ...(query.createdFrom ? { gte: query.createdFrom } : {}),
              ...(query.createdTo ? { lte: query.createdTo } : {}),
            },
          }
        : {}),
      ...(query.scheduledFrom || query.scheduledTo
        ? {
            scheduledDate: {
              ...(query.scheduledFrom ? { gte: query.scheduledFrom } : {}),
              ...(query.scheduledTo ? { lte: query.scheduledTo } : {}),
            },
          }
        : {}),
      ...(searchValue
        ? {
            OR: [
              { bookingReference: { contains: searchValue, mode: "insensitive" } },
              { serviceNameSnapshotEn: { contains: searchValue, mode: "insensitive" } },
              { customerPhone: { contains: searchValue } },
            ],
          }
        : {}),
    };

    const sortField = query.sortBy ?? "createdAt";
    const sortDir = query.sortOrder ?? "desc";

    const [rows, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        orderBy: [{ [sortField]: sortDir }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          bookingReference: true,
          status: true,
          assignmentStatus: true,
          paymentStatus: true,
          serviceId: true,
          serviceNameSnapshotEn: true,
          pricingTypeSnapshot: true,
          scheduledDate: true,
          scheduledTimeSlot: true,
          totalAmount: true,
          isEmergency: true,
          customerId: true,
          customerPhone: true,
          providerId: true,
          cityHubId: true,
          serviceAreaId: true,
          dispatchedAt: true,
          createdAt: true,
          customer: {
            select: {
              id: true,
              customerProfile: { select: { fullName: true } },
            },
          },
          provider: {
            select: {
              id: true,
              fullName: true,
              verificationStatus: true,
              isSuspended: true,
            },
          },
          cityHub: { select: { id: true, slug: true, nameEn: true } },
          serviceArea: { select: { id: true, localityNameEn: true, pincode: true } },
        },
      }),
      prisma.booking.count({ where }),
    ]);

    const items = rows.map((row) => ({
      id: row.id,
      bookingReference: row.bookingReference,
      status: row.status,
      assignmentStatus: row.assignmentStatus,
      paymentStatus: row.paymentStatus,
      serviceId: row.serviceId,
      serviceNameSnapshotEn: row.serviceNameSnapshotEn,
      pricingTypeSnapshot: row.pricingTypeSnapshot,
      scheduledDate: row.scheduledDate,
      scheduledTimeSlot: row.scheduledTimeSlot,
      totalAmount: row.totalAmount,
      isEmergency: row.isEmergency,
      customer: {
        id: row.customer.id,
        fullName: row.customer.customerProfile?.fullName ?? null,
        phoneMasked: maskPhoneNumber(row.customerPhone),
      },
      provider: row.provider,
      cityHub: row.cityHub,
      serviceArea: row.serviceArea,
      dispatchedAt: row.dispatchedAt,
      createdAt: row.createdAt,
    }));

    return { items, total, page: query.page, limit: query.limit };
  }

  public async getBookingById(actor: AdminActorContext, bookingId: string) {
    assertAdminPermission(actor, AdminPermission.BOOKINGS_READ);

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        bookingReference: true,
        status: true,
        paymentStatus: true,
        assignmentStatus: true,
        quotationStatus: true,
        settlementStatus: true,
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
        addressLatitude: true,
        addressLongitude: true,
        baseAmount: true,
        materialCharges: true,
        platformFee: true,
        discountAmount: true,
        taxAmount: true,
        totalAmount: true,
        customerNotes: true,
        customerPhone: true,
        alternatePhone: true,
        isEmergency: true,
        dispatchedAt: true,
        startedAt: true,
        completedAt: true,
        cancelledAt: true,
        createdAt: true,
        updatedAt: true,
        customer: {
          select: {
            id: true,
            status: true,
            customerProfile: { select: { fullName: true } },
          },
        },
        provider: {
          select: {
            id: true,
            fullName: true,
            tradeCategory: true,
            verificationStatus: true,
            availability: true,
            isSuspended: true,
          },
        },
        cityHub: { select: { id: true, slug: true, nameEn: true, isActive: true } },
        serviceArea: { select: { id: true, localityNameEn: true, pincode: true, isActive: true } },
        assignments: {
          orderBy: { offeredAt: "desc" },
          select: {
            id: true,
            providerId: true,
            assignmentMethod: true,
            status: true,
            responseTimeoutSeconds: true,
            offeredAt: true,
            respondedAt: true,
            rejectionReason: true,
            createdAt: true,
            provider: {
              select: { id: true, fullName: true, tradeCategory: true },
            },
          },
        },
        quotations: {
          orderBy: { revisionNumber: "desc" },
          select: {
            id: true,
            quotationNumber: true,
            revisionNumber: true,
            status: true,
            laborCharges: true,
            materialCharges: true,
            otherCharges: true,
            totalAmount: true,
            submittedAt: true,
            decisionAt: true,
          },
        },
        statusHistory: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            actorUserId: true,
            fromStatus: true,
            toStatus: true,
            reasonNote: true,
            metadata: true,
            createdAt: true,
          },
        },
        cancellation: {
          select: {
            id: true,
            cancelledByRole: true,
            reason: true,
            detailedNotes: true,
            cancellationFee: true,
            refundStatus: true,
            cancelledAt: true,
          },
        },
      },
    });

    if (!booking) {
      throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    }

    return {
      id: booking.id,
      bookingReference: booking.bookingReference,
      status: booking.status,
      paymentStatus: booking.paymentStatus,
      assignmentStatus: booking.assignmentStatus,
      quotationStatus: booking.quotationStatus,
      settlementStatus: booking.settlementStatus,
      isEmergency: booking.isEmergency,
      scheduledDate: booking.scheduledDate,
      scheduledTimeSlot: booking.scheduledTimeSlot,
      customer: {
        id: booking.customer.id,
        status: booking.customer.status,
        fullName: booking.customer.customerProfile?.fullName ?? null,
        phoneMasked: maskPhoneNumber(booking.customerPhone),
        alternatePhoneMasked: maskPhoneNumber(booking.alternatePhone),
      },
      provider: booking.provider,
      cityHub: booking.cityHub,
      serviceArea: booking.serviceArea,
      serviceSnapshot: {
        serviceId: booking.serviceId,
        nameEn: booking.serviceNameSnapshotEn,
        nameHi: booking.serviceNameSnapshotHi,
        pricingType: booking.pricingTypeSnapshot,
        unit: booking.unitSnapshot,
        baseAmount: booking.baseAmount,
        materialCharges: booking.materialCharges,
        platformFee: booking.platformFee,
        discountAmount: booking.discountAmount,
        taxAmount: booking.taxAmount,
        totalAmount: booking.totalAmount,
      },
      addressSnapshot: {
        houseNo: booking.addressHouseNo,
        street: booking.addressStreet,
        area: booking.addressArea,
        landmark: booking.addressLandmark,
        city: booking.addressCity,
        state: booking.addressState,
        pincode: booking.addressPincode,
        latitude: booking.addressLatitude,
        longitude: booking.addressLongitude,
      },
      customerNotes: booking.customerNotes,
      assignments: booking.assignments,
      quotations: booking.quotations,
      timeline: booking.statusHistory,
      cancellation: booking.cancellation,
      dispatchedAt: booking.dispatchedAt,
      startedAt: booking.startedAt,
      completedAt: booking.completedAt,
      cancelledAt: booking.cancelledAt,
      createdAt: booking.createdAt,
      updatedAt: booking.updatedAt,
    };
  }

  /**
   * Manual Provider Assignment & Reassignment.
   * Uses row-level lock (`FOR UPDATE`) on `bookings`, validates state machine,
   * revalidates centralized dispatch eligibility inside the transaction,
   * preserves assignment history, and appends a transactional audit log.
   */
  public async assignProvider(
    actor: AdminActorContext,
    bookingId: string,
    input: AssignProviderInput,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.BOOKINGS_ASSIGN);

    return prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<
        Array<{
          id: string;
          bookingReference: string;
          customerId: string;
          status: BookingStatus;
          assignmentStatus: AssignmentStatus;
          providerId: string | null;
          serviceId: string;
          serviceNameSnapshotEn: string;
          addressCity: string;
          cityHubId: string;
          serviceAreaId: string | null;
        }>
      >`
        SELECT
          "id",
          "bookingReference",
          "customerId",
          "status",
          "assignmentStatus",
          "providerId",
          "serviceId",
          "serviceNameSnapshotEn",
          "addressCity",
          "cityHubId",
          "serviceAreaId"
        FROM public."bookings"
        WHERE "id" = ${bookingId}::uuid
        FOR UPDATE
      `;

      if (!lockedRows || lockedRows.length === 0) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }

      const booking = lockedRows[0];

      if (input.expectedStatus && booking.status !== input.expectedStatus) {
        throw new AppError(
          `Booking status changed concurrently (expected ${input.expectedStatus}, found ${booking.status}).`,
          409,
          "BOOKING_STATE_CONFLICT"
        );
      }

      if (!booking.serviceAreaId) {
        throw new AppError(
          "Booking does not have a resolved serviceAreaId for dispatch.",
          409,
          "BOOKING_MISSING_SERVICE_AREA"
        );
      }

      const hasActiveAssignment = Boolean(
        booking.providerId && booking.assignmentStatus === AssignmentStatus.ASSIGNED
      );

      if (hasActiveAssignment) {
        if (!input.isReassignment) {
          throw new AppError(
            "Booking is already assigned. Explicit reassignment with an administrative reason is required.",
            409,
            "BOOKING_ALREADY_ASSIGNED"
          );
        }

        assertAdminPermission(actor, AdminPermission.BOOKINGS_REASSIGN);

        if (!REASSIGNABLE_STATUSES.has(booking.status)) {
          throw new AppError(
            `Booking in status ${booking.status} cannot be reassigned.`,
            409,
            "BOOKING_NOT_REASSIGNABLE"
          );
        }

        if (!input.reason || input.reason.trim().length < 10) {
          throw new AppError(
            "Reassignment requires an administrative reason of at least 10 characters.",
            400,
            "REASSIGNMENT_REASON_REQUIRED"
          );
        }

        if (booking.providerId === input.providerId) {
          throw new AppError(
            "Replacement provider must differ from the currently assigned provider.",
            409,
            "SAME_PROVIDER_REASSIGNMENT"
          );
        }
      } else {
        if (input.isReassignment) {
          assertAdminPermission(actor, AdminPermission.BOOKINGS_REASSIGN);
        }
        if (!INITIAL_ASSIGNABLE_STATUSES.has(booking.status)) {
          throw new AppError(
            `Booking in status ${booking.status} is not eligible for assignment.`,
            409,
            "BOOKING_NOT_ASSIGNABLE"
          );
        }
      }

      const [cityHub, serviceArea, provider] = await Promise.all([
        tx.cityHub.findUnique({
          where: { id: booking.cityHubId },
          select: { id: true, isActive: true },
        }),
        tx.serviceArea.findUnique({
          where: { id: booking.serviceAreaId },
          select: { id: true, cityHubId: true, isActive: true },
        }),
        tx.providerProfile.findUnique({
          where: { id: input.providerId },
          select: {
            id: true,
            userId: true,
            fullName: true,
            verificationStatus: true,
            isSuspended: true,
            deactivatedAt: true,
            integrityRestrictedUntil: true,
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
                    id: true,
                    cityHubId: true,
                    isActive: true,
                    cityHub: { select: { isActive: true } },
                  },
                },
              },
            },
          },
        }),
      ]);

      if (!provider) {
        throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
      }

      if (provider.user.deletedAt) {
        throw new AppError(
          "Deleted provider account cannot be assigned.",
          409,
          "PROVIDER_ACCOUNT_DELETED"
        );
      }

      const isSameCityHubAndActive = Boolean(
        cityHub?.isActive &&
          serviceArea?.isActive &&
          serviceArea.cityHubId === booking.cityHubId
      );

      const approvedServiceAreaIds = provider.serviceAreas
        .filter(
          (sa) =>
            sa.serviceArea.isActive &&
            sa.serviceArea.cityHub.isActive &&
            sa.serviceArea.cityHubId === booking.cityHubId
        )
        .map((sa) => sa.serviceAreaId);

      const eligibilityContext: DispatchEligibilityContext = {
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

      const evaluation = evaluateDispatchEligibility(eligibilityContext, {
        serviceId: booking.serviceId,
        serviceAreaId: booking.serviceAreaId,
        isCityHubActive: isSameCityHubAndActive,
      });

      if (!evaluation.eligible) {
        throw new AppError(
          "Provider is not eligible for dispatch on this booking.",
          409,
          "PROVIDER_NOT_DISPATCH_ELIGIBLE",
          true,
          { failedConditions: evaluation.failedConditions }
        );
      }

      const now = new Date();
      const reasonText = input.reason?.trim() || "Manual admin assignment";

      const activeReopenedComplaint =
        booking.status === BookingStatus.PROVIDER_ASSIGNMENT_PENDING
          ? await tx.complaint.findFirst({
              where: {
                bookingId,
                status: ComplaintStatus.REOPEN_WORK_REQUESTED,
                reopenedBookingAt: { not: null },
              },
              select: { id: true, ticketId: true },
            })
          : null;

      if (hasActiveAssignment) {
        await tx.providerAssignment.updateMany({
          where: {
            bookingId,
            status: AssignmentStatus.ASSIGNED,
          },
          data: {
            status: AssignmentStatus.CANCELLED,
            respondedAt: now,
            rejectionReason: `Reassigned by admin: ${reasonText.slice(0, 220)}`,
          },
        });
      }

      const assignment = await tx.providerAssignment.create({
        data: {
          bookingId,
          providerId: provider.id,
          assignmentMethod: activeReopenedComplaint ? "CORRECTIVE_ADMIN" : "MANUAL_ADMIN",
          status: AssignmentStatus.ASSIGNED,
          offeredAt: now,
        },
        select: {
          id: true,
          bookingId: true,
          providerId: true,
          assignmentMethod: true,
          status: true,
          offeredAt: true,
        },
      });

      const updatedBooking = await tx.booking.update({
        where: { id: bookingId },
        data: {
          providerId: provider.id,
          assignmentStatus: AssignmentStatus.ASSIGNED,
          status: BookingStatus.PROVIDER_ASSIGNED,
          dispatchedAt: now,
        },
        select: {
          id: true,
          bookingReference: true,
          status: true,
          assignmentStatus: true,
          providerId: true,
          dispatchedAt: true,
        },
      });

      await financialLedgerService.onProviderAssignedToPaidBooking(tx, bookingId, provider.id);

      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          actorUserId: actor.userId,
          fromStatus: booking.status,
          toStatus: BookingStatus.PROVIDER_ASSIGNED,
          reasonNote: reasonText,
          metadata: {
            assignmentId: assignment.id,
            providerId: provider.id,
            previousProviderId: booking.providerId,
            isReassignment: hasActiveAssignment,
            ...(activeReopenedComplaint
              ? {
                  isCorrectiveWork: true,
                  complaintId: activeReopenedComplaint.id,
                }
              : {}),
          },
        },
      });

      if (activeReopenedComplaint) {
        await tx.complaintActivity.create({
          data: {
            complaintId: activeReopenedComplaint.id,
            actorUserId: actor.userId,
            actorType: "ADMIN",
            actionType: "CORRECTIVE_PROVIDER_ASSIGNED",
            visibility: ComplaintVisibility.PUBLIC_CASE,
            message: `Assigned provider for corrective work on booking ${booking.bookingReference}`,
            metadata: {
              assignmentId: assignment.id,
              providerId: provider.id,
            },
          },
        });
      }

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: hasActiveAssignment
            ? "ADMIN_BOOKING_PROVIDER_REASSIGNED"
            : "ADMIN_BOOKING_PROVIDER_ASSIGNED",
          targetEntityType: "BOOKING",
          targetEntityId: bookingId,
          description: hasActiveAssignment
            ? `Reassigned booking ${booking.bookingReference} from ${booking.providerId} to ${provider.id}`
            : `Assigned provider ${provider.id} to booking ${booking.bookingReference}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: {
              status: booking.status,
              assignmentStatus: booking.assignmentStatus,
              providerId: booking.providerId,
            },
            after: {
              status: updatedBooking.status,
              assignmentStatus: updatedBooking.assignmentStatus,
              providerId: updatedBooking.providerId,
              assignmentId: assignment.id,
            },
          },
          metadata: { reason: reasonText, isReassignment: hasActiveAssignment },
        },
        tx
      );

      await notificationPublisherService.publishInTx(tx, {
        recipientUserId: booking.customerId,
        templateKey: "BOOKING_PROVIDER_ASSIGNED",
        bookingId,
        idempotencyKey: `booking:${bookingId}:assign:${assignment.id}:customer`,
        deepLink: `/bookings/${bookingId}`,
        variables: {
          bookingCode: booking.bookingReference,
          providerName: provider.fullName,
          serviceName: booking.serviceNameSnapshotEn,
        },
      });

      await notificationPublisherService.publishInTx(tx, {
        recipientUserId: provider.userId,
        templateKey: "PROVIDER_JOB_ASSIGNED",
        bookingId,
        idempotencyKey: `booking:${bookingId}:assign:${assignment.id}:provider`,
        deepLink: `/provider/bookings/${bookingId}`,
        variables: {
          bookingCode: booking.bookingReference,
          serviceName: booking.serviceNameSnapshotEn,
          city: booking.addressCity,
        },
      });

      if (hasActiveAssignment && booking.providerId && booking.providerId !== provider.id) {
        const previousProvider = await tx.providerProfile.findUnique({
          where: { id: booking.providerId },
          select: { userId: true },
        });
        if (previousProvider?.userId) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: previousProvider.userId,
            templateKey: "PROVIDER_JOB_CANCELLED",
            bookingId,
            idempotencyKey: `booking:${bookingId}:reassigned_away:${assignment.id}:provider`,
            deepLink: `/provider/bookings/${bookingId}`,
            variables: {
              bookingCode: booking.bookingReference,
              reason: `Reassigned by operations: ${reasonText}`,
            },
          });
        }
      }

      return {
        booking: updatedBooking,
        assignment,
        isReassignment: hasActiveAssignment,
      };
    });
  }
}

export const adminBookingService = new AdminBookingService();
