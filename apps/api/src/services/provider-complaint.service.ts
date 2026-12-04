import {
  ComplaintStatus,
  ComplaintVisibility,
  DocumentIngestionStatus,
  Prisma,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import {
  getAllowedVisibilitiesForActor,
  recordComplaintActivity,
  TERMINAL_COMPLAINT_STATUSES,
} from "./complaint-lifecycle.service";
import { notificationPublisherService } from "./notifications";

export class ProviderComplaintService {
  public async listComplaints(
    providerId: string,
    query: { page: number; limit: number; status?: ComplaintStatus }
  ) {
    const where: Prisma.ComplaintWhereInput = {
      providerId,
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

  public async getComplaint(providerId: string, complaintId: string) {
    const complaint = await prisma.complaint.findUnique({
      where: { id: complaintId },
      select: {
        id: true,
        ticketId: true,
        bookingId: true,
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

    if (complaint.providerId !== providerId) {
      throw new AppError("Access denied to this complaint.", 403, "FORBIDDEN");
    }

    return complaint;
  }

  public async getTimeline(providerId: string, complaintId: string) {
    const complaint = await prisma.complaint.findUnique({
      where: { id: complaintId },
      select: { id: true, providerId: true },
    });

    if (!complaint) {
      throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
    }

    if (complaint.providerId !== providerId) {
      throw new AppError("Access denied to this complaint.", 403, "FORBIDDEN");
    }

    return prisma.complaintActivity.findMany({
      where: {
        complaintId,
        visibility: { in: getAllowedVisibilitiesForActor("PROVIDER") },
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

  public async submitResponse(
    providerId: string,
    providerUserId: string,
    complaintId: string,
    message: string
  ) {
    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; providerId: string | null; status: ComplaintStatus }>
      >`
        SELECT "id", "providerId", "status"
        FROM public."complaints"
        WHERE "id" = ${complaintId}::uuid
        FOR UPDATE
      `;

      if (!locked || locked.length === 0) {
        throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
      }

      const complaint = locked[0];
      if (complaint.providerId !== providerId) {
        throw new AppError("Access denied to this complaint.", 403, "FORBIDDEN");
      }

      if (TERMINAL_COMPLAINT_STATUSES.has(complaint.status)) {
        throw new AppError(
          `Cannot submit response when complaint is in status ${complaint.status}.`,
          409,
          "COMPLAINT_CLOSED_OR_RESOLVED"
        );
      }

      const nextStatus =
        complaint.status === ComplaintStatus.AWAITING_PROVIDER_RESPONSE
          ? ComplaintStatus.UNDER_REVIEW
          : complaint.status;

      const updated = await tx.complaint.update({
        where: { id: complaintId },
        data: { status: nextStatus },
        select: { id: true, status: true, updatedAt: true },
      });

      const activity = await recordComplaintActivity(tx, {
        complaintId,
        actorUserId: providerUserId,
        actorType: "PROVIDER",
        actionType: "PROVIDER_RESPONSE_SUBMITTED",
        visibility: ComplaintVisibility.PUBLIC_CASE,
        message,
        metadata: { providerId },
      });

      const compMeta = await tx.complaint.findUnique({
        where: { id: complaintId },
        select: { ticketId: true, bookingId: true, booking: { select: { bookingReference: true } } },
      });
      if (compMeta) {
        await notificationPublisherService.publishForAdminsInTx(tx, {
          templateKey: "ADMIN_COMPLAINT_PROVIDER_RESPONDED",
          requiredAdminPermission: "COMPLAINTS_READ",
          bookingId: compMeta.bookingId,
          idempotencyKey: `complaint:${complaintId}:provider_resp:${activity.id}:admin`,
          deepLink: `/admin/complaints/${complaintId}`,
          variables: {
            complaintCode: compMeta.ticketId,
            bookingCode: compMeta.booking.bookingReference,
          },
        });
      }

      return { complaint: updated, activity };
    });
  }
}

export const providerComplaintService = new ProviderComplaintService();
