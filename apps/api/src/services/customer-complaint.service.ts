import crypto from "crypto";
import {
  BookingStatus,
  ComplaintCategory,
  ComplaintStatus,
  ComplaintVisibility,
  DocumentIngestionStatus,
  Prisma,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { AppError } from "../types";
import {
  ACTIVE_COMPLAINT_STATUSES,
  getAllowedVisibilitiesForActor,
  recordComplaintActivity,
  TERMINAL_COMPLAINT_STATUSES,
} from "./complaint-lifecycle.service";
import { financialLedgerService } from "./financial-ledger.service";
import { notificationPublisherService } from "./notifications";

const COMPLAINT_ELIGIBLE_BOOKING_STATUSES: ReadonlySet<BookingStatus> = new Set([
  BookingStatus.WORK_COMPLETED,
  BookingStatus.CUSTOMER_CONFIRMED,
]);

function isUniqueConstraintError(err: unknown): boolean {
  return (
    Boolean(err) &&
    typeof err === "object" &&
    (err as { code?: string }).code === "P2002"
  );
}

export class CustomerComplaintService {
  public async createComplaint(
    customerUserId: string,
    bookingId: string,
    input: { category: ComplaintCategory; description: string }
  ) {
    try {
      return await prisma.$transaction(async (tx) => {
        const bookingMeta = await tx.booking.findUnique({
          where: { id: bookingId },
          select: { id: true, providerId: true },
        });
        if (!bookingMeta) {
          throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
        }

        // Canonical lock order: ProviderProfile -> Booking (matches settlement paths)
        if (bookingMeta.providerId) {
          await tx.$queryRaw`
            SELECT "id" FROM public."provider_profiles" WHERE "id" = ${bookingMeta.providerId}::uuid FOR UPDATE
          `;
        }

        const lockedBookings = await tx.$queryRaw<
          Array<{
            id: string;
            customerId: string;
            providerId: string | null;
            status: BookingStatus;
            completedAt: Date | null;
            updatedAt: Date;
          }>
        >`
          SELECT "id", "customerId", "providerId", "status", "completedAt", "updatedAt"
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

        if (!COMPLAINT_ELIGIBLE_BOOKING_STATUSES.has(booking.status)) {
          throw new AppError(
            `Complaints can only be raised on completed bookings (current status: ${booking.status}).`,
            409,
            "BOOKING_NOT_ELIGIBLE_FOR_COMPLAINT"
          );
        }

        const referenceDate = booking.completedAt ?? booking.updatedAt;
        const windowMs = env.COMPLAINT_SUBMISSION_WINDOW_DAYS * 24 * 60 * 60 * 1000;
        if (Date.now() - referenceDate.getTime() > windowMs) {
          throw new AppError(
            `Complaint submission window (${env.COMPLAINT_SUBMISSION_WINDOW_DAYS} days) has expired for this booking.`,
            409,
            "COMPLAINT_WINDOW_EXPIRED"
          );
        }

        const existingActive = await tx.complaint.findFirst({
          where: {
            bookingId,
            status: { in: Array.from(ACTIVE_COMPLAINT_STATUSES) },
          },
          select: { id: true },
        });

        if (existingActive) {
          throw new AppError(
            "An active complaint already exists for this booking.",
            409,
            "ACTIVE_COMPLAINT_EXISTS"
          );
        }

        const ticketId = `KC-CMP-${Date.now().toString(36).toUpperCase()}-${crypto
          .randomBytes(2)
          .toString("hex")
          .toUpperCase()}`;

        const complaint = await tx.complaint.create({
          data: {
            ticketId,
            bookingId,
            customerId: customerUserId,
            providerId: booking.providerId,
            category: input.category,
            status: ComplaintStatus.SUBMITTED,
            description: input.description,
          },
          select: {
            id: true,
            ticketId: true,
            bookingId: true,
            providerId: true,
            category: true,
            severity: true,
            status: true,
            description: true,
            createdAt: true,
          },
        });

        await recordComplaintActivity(tx, {
          complaintId: complaint.id,
          actorUserId: customerUserId,
          actorType: "CUSTOMER",
          actionType: "COMPLAINT_CREATED",
          visibility: ComplaintVisibility.PUBLIC_CASE,
          message: `Customer raised complaint (${input.category})`,
          metadata: { ticketId: complaint.ticketId, category: input.category },
        });

        await financialLedgerService.onDisputeOpened(tx, bookingId, complaint.ticketId);

        const compBooking = await tx.booking.findUnique({
          where: { id: bookingId },
          select: { bookingReference: true, provider: { select: { userId: true } } },
        });
        if (compBooking) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: customerUserId,
            templateKey: "COMPLAINT_OPENED",
            bookingId,
            idempotencyKey: `complaint:${complaint.id}:opened:customer`,
            deepLink: `/bookings/${bookingId}/complaints/${complaint.id}`,
            variables: {
              complaintCode: complaint.ticketId,
              bookingCode: compBooking.bookingReference,
            },
          });
          if (compBooking.provider?.userId) {
            await notificationPublisherService.publishInTx(tx, {
              recipientUserId: compBooking.provider.userId,
              templateKey: "PROVIDER_COMPLAINT_FILED",
              bookingId,
              idempotencyKey: `complaint:${complaint.id}:opened:provider`,
              deepLink: `/provider/complaints/${complaint.id}`,
              variables: {
                complaintCode: complaint.ticketId,
                bookingCode: compBooking.bookingReference,
              },
            });
          }
          await notificationPublisherService.publishForAdminsInTx(tx, {
            templateKey: "ADMIN_COMPLAINT_CREATED",
            requiredAdminPermission: "COMPLAINTS_READ",
            bookingId,
            idempotencyKey: `complaint:${complaint.id}:opened:admin`,
            deepLink: `/admin/complaints/${complaint.id}`,
            variables: {
              complaintCode: complaint.ticketId,
              bookingCode: compBooking.bookingReference,
              complaintCategory: String(input.category),
            },
          });
        }

        return complaint;
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AppError(
          "An active complaint already exists for this booking.",
          409,
          "ACTIVE_COMPLAINT_EXISTS"
        );
      }
      throw err;
    }
  }

  public async listComplaints(
    customerUserId: string,
    query: { page: number; limit: number; status?: ComplaintStatus }
  ) {
    const where: Prisma.ComplaintWhereInput = {
      customerId: customerUserId,
      ...(query.status ? { status: query.status } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.complaint.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          ticketId: true,
          bookingId: true,
          category: true,
          severity: true,
          status: true,
          resolvedAt: true,
          closedAt: true,
          createdAt: true,
          updatedAt: true,
          booking: {
            select: { bookingReference: true, serviceNameSnapshotEn: true },
          },
        },
      }),
      prisma.complaint.count({ where }),
    ]);

    return { items, total, page: query.page, limit: query.limit };
  }

  public async getComplaint(customerUserId: string, complaintId: string) {
    const complaint = await prisma.complaint.findUnique({
      where: { id: complaintId },
      select: {
        id: true,
        ticketId: true,
        bookingId: true,
        customerId: true,
        providerId: true,
        category: true,
        severity: true,
        status: true,
        description: true,
        resolutionNotes: true,
        resolvedAt: true,
        closedAt: true,
        reopenedBookingAt: true,
        createdAt: true,
        updatedAt: true,
        booking: {
          select: {
            id: true,
            bookingReference: true,
            status: true,
            serviceNameSnapshotEn: true,
          },
        },
        evidence: {
          where: { deletedAt: null, ingestionStatus: DocumentIngestionStatus.CLEAN },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            uploaderRole: true,
            mimeType: true,
            caption: true,
            createdAt: true,
          },
        },
        resolutions: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            resolutionType: true,
            decisionSummary: true,
            previousStatus: true,
            newStatus: true,
            createdAt: true,
          },
        },
      },
    });

    if (!complaint) {
      throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
    }

    if (complaint.customerId !== customerUserId) {
      throw new AppError("Access denied to this complaint.", 403, "FORBIDDEN");
    }

    return complaint;
  }

  public async getTimeline(customerUserId: string, complaintId: string) {
    const complaint = await prisma.complaint.findUnique({
      where: { id: complaintId },
      select: { id: true, customerId: true },
    });

    if (!complaint) {
      throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
    }

    if (complaint.customerId !== customerUserId) {
      throw new AppError("Access denied to this complaint.", 403, "FORBIDDEN");
    }

    return prisma.complaintActivity.findMany({
      where: {
        complaintId,
        visibility: { in: getAllowedVisibilitiesForActor("CUSTOMER") },
      },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        actorType: true,
        actionType: true,
        visibility: true,
        message: true,
        metadata: true,
        createdAt: true,
      },
    });
  }

  public async addResponse(
    customerUserId: string,
    complaintId: string,
    message: string
  ) {
    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; customerId: string; status: ComplaintStatus }>
      >`
        SELECT "id", "customerId", "status"
        FROM public."complaints"
        WHERE "id" = ${complaintId}::uuid
        FOR UPDATE
      `;

      if (!locked || locked.length === 0) {
        throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
      }

      const complaint = locked[0];
      if (complaint.customerId !== customerUserId) {
        throw new AppError("Access denied to this complaint.", 403, "FORBIDDEN");
      }

      if (TERMINAL_COMPLAINT_STATUSES.has(complaint.status)) {
        throw new AppError(
          `Cannot add information when complaint is in status ${complaint.status}.`,
          409,
          "COMPLAINT_CLOSED_OR_RESOLVED"
        );
      }

      const nextStatus =
        complaint.status === ComplaintStatus.AWAITING_CUSTOMER_INFORMATION
          ? ComplaintStatus.UNDER_REVIEW
          : complaint.status;

      const updated = await tx.complaint.update({
        where: { id: complaintId },
        data: { status: nextStatus },
        select: { id: true, status: true, updatedAt: true },
      });

      const activity = await recordComplaintActivity(tx, {
        complaintId,
        actorUserId: customerUserId,
        actorType: "CUSTOMER",
        actionType:
          complaint.status === ComplaintStatus.AWAITING_CUSTOMER_INFORMATION
            ? "CUSTOMER_INFORMATION_RESPONDED"
            : "CUSTOMER_INFORMATION_ADDED",
        visibility: ComplaintVisibility.PUBLIC_CASE,
        message,
      });

      return { complaint: updated, activity };
    });
  }
}

export const customerComplaintService = new CustomerComplaintService();
