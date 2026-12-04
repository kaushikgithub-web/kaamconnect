import {
  AssignmentStatus,
  BookingStatus,
  ComplaintCategory,
  ComplaintResolutionType,
  ComplaintSeverity,
  ComplaintStatus,
  ComplaintVisibility,
  CompletionRequestStatus,
  Prisma,
  UserStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { AdminActorContext, PaginationQuery } from "./admin-directory.service";
import { RequestMeta } from "./admin-auth.service";
import { appendAdminAuditLog } from "./admin-audit.service";
import { executeBookingTransition } from "./booking-lifecycle.service";
import { financialLedgerService } from "./financial-ledger.service";
import { notificationPublisherService } from "./notifications";
import {
  ACTIVE_COMPLAINT_STATUSES,
  assertAdminComplaintTransition,
  recordComplaintActivity,
  TERMINAL_COMPLAINT_STATUSES,
} from "./complaint-lifecycle.service";

const RESOLUTION_DEFAULT_TARGET_STATUS: Record<ComplaintResolutionType, ComplaintStatus> = {
  [ComplaintResolutionType.EXPLANATION_PROVIDED]: ComplaintStatus.RESOLVED,
  [ComplaintResolutionType.PROVIDER_EXPLANATION_ACCEPTED]: ComplaintStatus.RESOLVED,
  [ComplaintResolutionType.ADDITIONAL_WORK_REQUESTED]: ComplaintStatus.REOPEN_WORK_REQUESTED,
  [ComplaintResolutionType.ADDITIONAL_INSPECTION_REQUIRED]: ComplaintStatus.INVESTIGATING,
  [ComplaintResolutionType.COMPLAINT_REJECTED]: ComplaintStatus.REJECTED,
  [ComplaintResolutionType.RESOLVED_AFTER_RESPONSE]: ComplaintStatus.RESOLVED,
  [ComplaintResolutionType.CLOSED_AFTER_INVESTIGATION]: ComplaintStatus.CLOSED,
};

const QUALIFYING_REOPEN_RESOLUTION_TYPES: ReadonlySet<ComplaintResolutionType> = new Set([
  ComplaintResolutionType.ADDITIONAL_WORK_REQUESTED,
  ComplaintResolutionType.ADDITIONAL_INSPECTION_REQUIRED,
]);

export class AdminComplaintService {
  public async listComplaints(
    actor: AdminActorContext,
    query: PaginationQuery & {
      status?: ComplaintStatus;
      category?: ComplaintCategory;
      severity?: ComplaintSeverity;
      bookingId?: string;
      providerId?: string;
      customerId?: string;
      assignedAdminId?: string;
      createdFrom?: Date;
      createdTo?: Date;
      search?: string;
      sortBy?: "createdAt" | "severity" | "status";
      sortOrder?: "asc" | "desc";
    }
  ) {
    assertAdminPermission(actor, AdminPermission.COMPLAINTS_READ);

    const where: Prisma.ComplaintWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.severity ? { severity: query.severity } : {}),
      ...(query.bookingId ? { bookingId: query.bookingId } : {}),
      ...(query.providerId ? { providerId: query.providerId } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.assignedAdminId ? { assignedAdminId: query.assignedAdminId } : {}),
      ...(query.createdFrom || query.createdTo
        ? {
          createdAt: {
            ...(query.createdFrom ? { gte: query.createdFrom } : {}),
            ...(query.createdTo ? { lte: query.createdTo } : {}),
          },
        }
        : {}),
      ...(query.search
        ? {
          OR: [
            { ticketId: { contains: query.search, mode: "insensitive" } },
            { description: { contains: query.search, mode: "insensitive" } },
          ],
        }
        : {}),
    };

    const sortField = query.sortBy ?? "createdAt";
    const sortDir = query.sortOrder ?? "desc";

    const [items, total] = await Promise.all([
      prisma.complaint.findMany({
        where,
        orderBy: [{ [sortField]: sortDir }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          ticketId: true,
          bookingId: true,
          customerId: true,
          providerId: true,
          assignedAdminId: true,
          category: true,
          severity: true,
          status: true,
          resolvedAt: true,
          closedAt: true,
          reopenedBookingAt: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.complaint.count({ where }),
    ]);

    return { items, total, page: query.page, limit: query.limit };
  }

  public async getComplaint(actor: AdminActorContext, complaintId: string) {
    assertAdminPermission(actor, AdminPermission.COMPLAINTS_READ);

    const complaint = await prisma.complaint.findUnique({
      where: { id: complaintId },
      select: {
        id: true,
        ticketId: true,
        bookingId: true,
        customerId: true,
        providerId: true,
        assignedAdminId: true,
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
            completedAt: true,
          },
        },
        evidence: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            uploaderRole: true,
            mimeType: true,
            fileSizeBytes: true,
            ingestionStatus: true,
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
            reason: true,
            decidedByAdminId: true,
            previousStatus: true,
            newStatus: true,
            evidenceIds: true,
            createdAt: true,
          },
        },
      },
    });

    if (!complaint) {
      throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
    }

    return complaint;
  }

  public async getTimeline(actor: AdminActorContext, complaintId: string) {
    assertAdminPermission(actor, AdminPermission.COMPLAINTS_READ);

    const exists = await prisma.complaint.findUnique({
      where: { id: complaintId },
      select: { id: true },
    });
    if (!exists) {
      throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
    }

    return prisma.complaintActivity.findMany({
      where: { complaintId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        actorUserId: true,
        actorType: true,
        actionType: true,
        visibility: true,
        message: true,
        metadata: true,
        createdAt: true,
      },
    });
  }

  public async assignInvestigator(
    actor: AdminActorContext,
    complaintId: string,
    assigneeAdminUserId: string,
    reason: string | undefined,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.COMPLAINTS_ASSIGN);

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; ticketId: string; status: ComplaintStatus; assignedAdminId: string | null }>
      >`
        SELECT "id", "ticketId", "status", "assignedAdminId"
        FROM public."complaints"
        WHERE "id" = ${complaintId}::uuid
        FOR UPDATE
      `;

      if (!locked || locked.length === 0) {
        throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
      }

      const complaint = locked[0];
      if (TERMINAL_COMPLAINT_STATUSES.has(complaint.status)) {
        throw new AppError(
          `Cannot assign investigator when complaint is in status ${complaint.status}.`,
          409,
          "COMPLAINT_CLOSED_OR_RESOLVED"
        );
      }

      const targetAdmin = await tx.adminProfile.findFirst({
        where: {
          userId: assigneeAdminUserId,
          user: { status: UserStatus.ACTIVE, deletedAt: null },
        },
        select: { userId: true, role: true },
      });

      if (!targetAdmin) {
        throw new AppError(
          "Target administrator not found or inactive.",
          404,
          "ADMIN_NOT_FOUND"
        );
      }

      const nextStatus =
        complaint.status === ComplaintStatus.SUBMITTED
          ? ComplaintStatus.UNDER_REVIEW
          : complaint.status;

      const updated = await tx.complaint.update({
        where: { id: complaintId },
        data: {
          assignedAdminId: assigneeAdminUserId,
          status: nextStatus,
        },
        select: {
          id: true,
          ticketId: true,
          assignedAdminId: true,
          status: true,
          updatedAt: true,
        },
      });

      await recordComplaintActivity(tx, {
        complaintId,
        actorUserId: actor.userId,
        actorType: "ADMIN",
        actionType: "ADMIN_ASSIGNED",
        visibility: ComplaintVisibility.ADMIN_ONLY,
        message: `Assigned investigator ${assigneeAdminUserId}${reason ? `: ${reason}` : ""}`,
        metadata: {
          previousAssignedAdminId: complaint.assignedAdminId,
          assignedAdminId: assigneeAdminUserId,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_COMPLAINT_ASSIGNED",
          targetEntityType: "COMPLAINT",
          targetEntityId: complaintId,
          description: `Assigned complaint ${complaint.ticketId} to admin ${assigneeAdminUserId}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { assignedAdminId: complaint.assignedAdminId, status: complaint.status },
            after: { assignedAdminId: assigneeAdminUserId, status: nextStatus },
          },
          metadata: reason ? { reason } : undefined,
        },
        tx
      );

      return updated;
    });
  }

  public async updatePriority(
    actor: AdminActorContext,
    complaintId: string,
    severity: ComplaintSeverity,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.COMPLAINTS_INVESTIGATE);

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; ticketId: string; severity: ComplaintSeverity; status: ComplaintStatus }>
      >`
        SELECT "id", "ticketId", "severity", "status"
        FROM public."complaints"
        WHERE "id" = ${complaintId}::uuid
        FOR UPDATE
      `;

      if (!locked || locked.length === 0) {
        throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
      }

      const complaint = locked[0];
      if (TERMINAL_COMPLAINT_STATUSES.has(complaint.status)) {
        throw new AppError(
          `Cannot change priority when complaint is in status ${complaint.status}.`,
          409,
          "COMPLAINT_CLOSED_OR_RESOLVED"
        );
      }

      const updated = await tx.complaint.update({
        where: { id: complaintId },
        data: { severity },
        select: { id: true, ticketId: true, severity: true, updatedAt: true },
      });

      await recordComplaintActivity(tx, {
        complaintId,
        actorUserId: actor.userId,
        actorType: "ADMIN",
        actionType: "PRIORITY_CHANGED",
        visibility: ComplaintVisibility.ADMIN_ONLY,
        message: `Changed priority from ${complaint.severity} to ${severity}: ${reason}`,
        metadata: { before: complaint.severity, after: severity },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_COMPLAINT_PRIORITY_UPDATED",
          targetEntityType: "COMPLAINT",
          targetEntityId: complaintId,
          description: `Updated complaint ${complaint.ticketId} severity to ${severity}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { severity: complaint.severity },
            after: { severity },
          },
          metadata: { reason },
        },
        tx
      );

      return updated;
    });
  }

  public async addInternalNote(
    actor: AdminActorContext,
    complaintId: string,
    note: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.COMPLAINTS_INVESTIGATE);

    return prisma.$transaction(async (tx) => {
      const complaint = await tx.complaint.findUnique({
        where: { id: complaintId },
        select: { id: true, ticketId: true },
      });
      if (!complaint) {
        throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
      }

      const activity = await recordComplaintActivity(tx, {
        complaintId,
        actorUserId: actor.userId,
        actorType: "ADMIN",
        actionType: "ADMIN_INTERNAL_NOTE",
        visibility: ComplaintVisibility.ADMIN_ONLY,
        message: note,
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_COMPLAINT_INTERNAL_NOTE_ADDED",
          targetEntityType: "COMPLAINT",
          targetEntityId: complaintId,
          description: `Added internal investigation note on complaint ${complaint.ticketId}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { activityId: activity.id },
        },
        tx
      );

      return activity;
    });
  }

  public async requestInformation(
    actor: AdminActorContext,
    complaintId: string,
    targetParty: "CUSTOMER" | "PROVIDER",
    promptMessage: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.COMPLAINTS_INVESTIGATE);

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; ticketId: string; status: ComplaintStatus; providerId: string | null }>
      >`
        SELECT "id", "ticketId", "status", "providerId"
        FROM public."complaints"
        WHERE "id" = ${complaintId}::uuid
        FOR UPDATE
      `;

      if (!locked || locked.length === 0) {
        throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
      }

      const complaint = locked[0];
      if (targetParty === "PROVIDER" && !complaint.providerId) {
        throw new AppError(
          "Complaint has no associated provider to request information from.",
          409,
          "NO_ASSOCIATED_PROVIDER"
        );
      }

      const targetStatus =
        targetParty === "CUSTOMER"
          ? ComplaintStatus.AWAITING_CUSTOMER_INFORMATION
          : ComplaintStatus.AWAITING_PROVIDER_RESPONSE;

      assertAdminComplaintTransition(complaint.status, targetStatus);

      const updated = await tx.complaint.update({
        where: { id: complaintId },
        data: { status: targetStatus },
        select: { id: true, ticketId: true, status: true, updatedAt: true },
      });

      const activity = await recordComplaintActivity(tx, {
        complaintId,
        actorUserId: actor.userId,
        actorType: "ADMIN",
        actionType:
          targetParty === "CUSTOMER"
            ? "INFORMATION_REQUESTED_CUSTOMER"
            : "INFORMATION_REQUESTED_PROVIDER",
        visibility:
          targetParty === "CUSTOMER"
            ? ComplaintVisibility.CUSTOMER_ONLY
            : ComplaintVisibility.PROVIDER_ONLY,
        message: promptMessage,
        metadata: { targetParty },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_COMPLAINT_INFO_REQUESTED",
          targetEntityType: "COMPLAINT",
          targetEntityId: complaintId,
          description: `Requested additional information from ${targetParty} on ${complaint.ticketId}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { status: complaint.status },
            after: { status: targetStatus },
          },
          metadata: { targetParty },
        },
        tx
      );

      const infoMeta = await tx.complaint.findUnique({
        where: { id: complaintId },
        select: {
          bookingId: true,
          customerId: true,
          booking: { select: { bookingReference: true, provider: { select: { userId: true } } } },
        },
      });
      if (infoMeta) {
        if (targetParty === "CUSTOMER") {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: infoMeta.customerId,
            templateKey: "COMPLAINT_INFO_REQUESTED",
            bookingId: infoMeta.bookingId,
            idempotencyKey: `complaint:${complaintId}:info:${activity.id}:customer`,
            deepLink: `/bookings/${infoMeta.bookingId}/complaints/${complaintId}`,
            variables: {
              complaintCode: complaint.ticketId,
              bookingCode: infoMeta.booking.bookingReference,
            },
          });
        } else if (infoMeta.booking.provider?.userId) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: infoMeta.booking.provider.userId,
            templateKey: "PROVIDER_COMPLAINT_INFO_REQUESTED",
            bookingId: infoMeta.bookingId,
            idempotencyKey: `complaint:${complaintId}:info:${activity.id}:provider`,
            deepLink: `/provider/complaints/${complaintId}`,
            variables: {
              complaintCode: complaint.ticketId,
              bookingCode: infoMeta.booking.bookingReference,
            },
          });
        }
      }

      return { complaint: updated, activity };
    });
  }

  public async recordResolution(
    actor: AdminActorContext,
    complaintId: string,
    input: {
      resolutionType: ComplaintResolutionType;
      decisionSummary: string;
      reason: string;
      targetStatus?: ComplaintStatus;
      expectedStatus?: ComplaintStatus;
      evidenceIds?: string[];
    },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.COMPLAINTS_RESOLVE);

    return prisma.$transaction(async (tx) => {
      const complaintMeta = await tx.complaint.findUnique({
        where: { id: complaintId },
        select: { id: true, booking: { select: { providerId: true } } },
      });
      if (!complaintMeta) {
        throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
      }
      if (complaintMeta.booking.providerId) {
        await tx.$queryRaw`
          SELECT "id" FROM public."provider_profiles" WHERE "id" = ${complaintMeta.booking.providerId}::uuid FOR UPDATE
        `;
      }

      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          ticketId: string;
          bookingId: string;
          status: ComplaintStatus;
          reopenedBookingAt: Date | null;
        }>
      >`
        SELECT "id", "ticketId", "bookingId", "status", "reopenedBookingAt"
        FROM public."complaints"
        WHERE "id" = ${complaintId}::uuid
        FOR UPDATE
      `;

      const complaint = locked[0];
      if (input.expectedStatus && complaint.status !== input.expectedStatus) {
        throw new AppError(
          `Stale complaint status: expected ${input.expectedStatus}, found ${complaint.status}.`,
          409,
          "STALE_COMPLAINT_STATUS"
        );
      }

      const nextStatus =
        input.targetStatus ?? RESOLUTION_DEFAULT_TARGET_STATUS[input.resolutionType];
      assertAdminComplaintTransition(complaint.status, nextStatus);

      let correctiveCompletionId: string | null = null;
      if (complaint.reopenedBookingAt && TERMINAL_COMPLAINT_STATUSES.has(nextStatus)) {
        const [booking, correctiveCompletion] = await Promise.all([
          tx.booking.findUnique({
            where: { id: complaint.bookingId },
            select: { status: true, isEndOtpVerified: true },
          }),
          tx.bookingCompletionRequest.findFirst({
            where: {
              bookingId: complaint.bookingId,
              status: CompletionRequestStatus.CONFIRMED,
              confirmedAt: { gt: complaint.reopenedBookingAt },
            },
            orderBy: { confirmedAt: "desc" },
            select: { id: true },
          }),
        ]);

        if (
          !booking ||
          (booking.status !== BookingStatus.WORK_COMPLETED &&
            booking.status !== BookingStatus.CUSTOMER_CONFIRMED) ||
          !booking.isEndOtpVerified ||
          !correctiveCompletion
        ) {
          throw new AppError(
            "Cannot resolve or close complaint until reopened corrective work is completed and confirmed by the customer via OTP.",
            409,
            "CORRECTIVE_WORK_NOT_CONFIRMED"
          );
        }

        correctiveCompletionId = correctiveCompletion.id;
      }

      const now = new Date();
      const resolution = await tx.complaintResolution.create({
        data: {
          complaintId,
          resolutionType: input.resolutionType,
          decisionSummary: input.decisionSummary,
          reason: input.reason,
          decidedByAdminId: actor.userId,
          previousStatus: complaint.status,
          newStatus: nextStatus,
          evidenceIds: input.evidenceIds ?? [],
        },
        select: {
          id: true,
          complaintId: true,
          resolutionType: true,
          decisionSummary: true,
          reason: true,
          previousStatus: true,
          newStatus: true,
          createdAt: true,
        },
      });

      const isResolved =
        nextStatus === ComplaintStatus.RESOLVED || nextStatus === ComplaintStatus.REJECTED;
      const isClosed = nextStatus === ComplaintStatus.CLOSED;

      const updatedComplaint = await tx.complaint.update({
        where: { id: complaintId },
        data: {
          status: nextStatus,
          resolutionNotes: input.decisionSummary,
          ...(isResolved ? { resolvedAt: now } : {}),
          ...(isClosed ? { closedAt: now } : {}),
        },
        select: {
          id: true,
          ticketId: true,
          status: true,
          resolutionNotes: true,
          resolvedAt: true,
          closedAt: true,
          updatedAt: true,
        },
      });

      await recordComplaintActivity(tx, {
        complaintId,
        actorUserId: actor.userId,
        actorType: "ADMIN",
        actionType: "RESOLUTION_RECORDED",
        visibility: ComplaintVisibility.PUBLIC_CASE,
        message: `${input.resolutionType}: ${input.decisionSummary}`,
        metadata: {
          resolutionId: resolution.id,
          resolutionType: input.resolutionType,
          previousStatus: complaint.status,
          newStatus: nextStatus,
          ...(correctiveCompletionId
            ? { correctiveCompletionRequestId: correctiveCompletionId }
            : {}),
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_COMPLAINT_RESOLUTION_RECORDED",
          targetEntityType: "COMPLAINT",
          targetEntityId: complaintId,
          description: `Recorded resolution (${input.resolutionType}) on complaint ${complaint.ticketId}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { status: complaint.status },
            after: { status: nextStatus, resolutionId: resolution.id },
          },
          metadata: { reason: input.reason, resolutionType: input.resolutionType },
        },
        tx
      );

      if (TERMINAL_COMPLAINT_STATUSES.has(nextStatus)) {
        await financialLedgerService.onDisputeResolved(tx, complaint.bookingId);
      }

      const resMeta = await tx.complaint.findUnique({
        where: { id: complaintId },
        select: {
          customerId: true,
          booking: { select: { provider: { select: { userId: true } } } },
        },
      });
      if (resMeta) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: resMeta.customerId,
          templateKey: "COMPLAINT_RESOLVED",
          bookingId: complaint.bookingId,
          idempotencyKey: `complaint:${complaintId}:resolved:${resolution.id}:customer`,
          deepLink: `/bookings/${complaint.bookingId}/complaints/${complaintId}`,
          variables: {
            complaintCode: complaint.ticketId,
            outcome: String(input.resolutionType),
          },
        });
        if (resMeta.booking.provider?.userId) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: resMeta.booking.provider.userId,
            templateKey: "PROVIDER_COMPLAINT_RESOLVED",
            bookingId: complaint.bookingId,
            idempotencyKey: `complaint:${complaintId}:resolved:${resolution.id}:provider`,
            deepLink: `/provider/complaints/${complaintId}`,
            variables: {
              complaintCode: complaint.ticketId,
              outcome: String(input.resolutionType),
            },
          });
        }
      }

      return { complaint: updatedComplaint, resolution };
    });
  }

  /**
   * Controlled Booking Reopening via centralized booking-lifecycle.service.ts.
   * Preserves original completion & assignment history and disconnects the previous provider
   * so no provider automatically regains access without explicit admin assignment.
   */
  public async reopenBooking(
    actor: AdminActorContext,
    complaintId: string,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.COMPLAINTS_REOPEN_BOOKING);

    return prisma.$transaction(async (tx) => {
      const complaintMeta = await tx.complaint.findUnique({
        where: { id: complaintId },
        select: { id: true, booking: { select: { providerId: true } } },
      });
      if (!complaintMeta) {
        throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
      }
      if (complaintMeta.booking.providerId) {
        await tx.$queryRaw`
          SELECT "id" FROM public."provider_profiles" WHERE "id" = ${complaintMeta.booking.providerId}::uuid FOR UPDATE
        `;
      }

      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          ticketId: string;
          bookingId: string;
          status: ComplaintStatus;
          reopenedBookingAt: Date | null;
        }>
      >`
        SELECT "id", "ticketId", "bookingId", "status", "reopenedBookingAt"
        FROM public."complaints"
        WHERE "id" = ${complaintId}::uuid
        FOR UPDATE
      `;

      const complaint = locked[0];
      if (!ACTIVE_COMPLAINT_STATUSES.has(complaint.status)) {
        throw new AppError(
          `Cannot reopen booking when complaint is in status ${complaint.status}.`,
          409,
          "COMPLAINT_NOT_ACTIVE"
        );
      }

      if (complaint.reopenedBookingAt) {
        throw new AppError(
          "Booking has already been reopened under this complaint.",
          409,
          "BOOKING_ALREADY_REOPENED"
        );
      }

      // Freshness check: the LATEST resolution decision for this complaint must itself
      // be a qualifying type. A historical qualifying decision that was superseded by a
      // later non-qualifying decision (e.g. EXPLANATION_PROVIDED, COMPLAINT_REJECTED)
      // must not authorize reopening. Tie-break on UUIDv7 `id` desc if timestamps match.
      const latestResolution = await tx.complaintResolution.findFirst({
        where: { complaintId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, resolutionType: true },
      });

      if (
        !latestResolution ||
        !QUALIFYING_REOPEN_RESOLUTION_TYPES.has(latestResolution.resolutionType)
      ) {
        throw new AppError(
          "The latest resolution decision must be ADDITIONAL_WORK_REQUESTED or " +
          "ADDITIONAL_INSPECTION_REQUIRED before reopening the booking.",
          409,
          "QUALIFYING_RESOLUTION_REQUIRED"
        );
      }

      const qualifyingResolution = latestResolution;

      const now = new Date();
      const transition = await executeBookingTransition(tx, {
        bookingId: complaint.bookingId,
        action: "ADMIN_REOPEN_BOOKING",
        actorUserId: actor.userId,
        actorType: "ADMIN",
        reasonNote: `Reopened via complaint ${complaint.ticketId}: ${reason}`,
        metadata: {
          complaintId: complaint.id,
          ticketId: complaint.ticketId,
          qualifyingResolutionId: qualifyingResolution.id,
        },
        bookingUpdateData: {
          provider: { disconnect: true },
          assignmentStatus: AssignmentStatus.UNASSIGNED,
          isEndOtpVerified: false,
        },
      });

      const updatedComplaint = await tx.complaint.update({
        where: { id: complaintId },
        data: {
          reopenedBookingAt: now,
          status: ComplaintStatus.REOPEN_WORK_REQUESTED,
        },
        select: {
          id: true,
          ticketId: true,
          bookingId: true,
          status: true,
          reopenedBookingAt: true,
        },
      });

      await recordComplaintActivity(tx, {
        complaintId,
        actorUserId: actor.userId,
        actorType: "ADMIN",
        actionType: "BOOKING_REOPENED",
        visibility: ComplaintVisibility.PUBLIC_CASE,
        message: `Booking reopened for corrective work: ${reason}`,
        metadata: {
          bookingId: complaint.bookingId,
          previousBookingStatus: transition.previousStatus,
          newBookingStatus: transition.booking.status,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_COMPLAINT_BOOKING_REOPENED",
          targetEntityType: "BOOKING",
          targetEntityId: complaint.bookingId,
          description: `Reopened booking ${transition.booking.bookingReference} via complaint ${complaint.ticketId}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: {
              bookingStatus: transition.previousStatus,
              complaintStatus: complaint.status,
            },
            after: {
              bookingStatus: transition.booking.status,
              complaintStatus: ComplaintStatus.REOPEN_WORK_REQUESTED,
            },
          },
          metadata: { complaintId, reason },
        },
        tx
      );

      const reopenComp = await tx.complaint.findUnique({
        where: { id: complaintId },
        select: { customerId: true },
      });
      if (reopenComp) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: reopenComp.customerId,
          templateKey: "COMPLAINT_REOPEN_APPROVED",
          bookingId: complaint.bookingId,
          idempotencyKey: `complaint:${complaintId}:reopened:${complaint.bookingId}:customer`,
          deepLink: `/bookings/${complaint.bookingId}`,
          variables: {
            complaintCode: complaint.ticketId,
            bookingCode: transition.booking.bookingReference,
          },
        });
      }

      return {
        complaint: updatedComplaint,
        booking: transition.booking,
      };
    });
  }

  public async closeComplaint(
    actor: AdminActorContext,
    complaintId: string,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.COMPLAINTS_RESOLVE);

    return prisma.$transaction(async (tx) => {
      const complaintMeta = await tx.complaint.findUnique({
        where: { id: complaintId },
        select: { id: true, booking: { select: { providerId: true } } },
      });
      if (!complaintMeta) {
        throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
      }
      if (complaintMeta.booking.providerId) {
        await tx.$queryRaw`
          SELECT "id" FROM public."provider_profiles" WHERE "id" = ${complaintMeta.booking.providerId}::uuid FOR UPDATE
        `;
      }

      const locked = await tx.$queryRaw<
        Array<{ id: string; ticketId: string; bookingId: string; status: ComplaintStatus }>
      >`
        SELECT "id", "ticketId", "bookingId", "status"
        FROM public."complaints"
        WHERE "id" = ${complaintId}::uuid
        FOR UPDATE
      `;

      const complaint = locked[0];
      if (complaint.status === ComplaintStatus.REOPEN_WORK_REQUESTED) {
        throw new AppError(
          "Cannot close complaint while reopened corrective work is still pending.",
          409,
          "REOPEN_WORK_PENDING"
        );
      }
      assertAdminComplaintTransition(complaint.status, ComplaintStatus.CLOSED);

      const now = new Date();
      const updated = await tx.complaint.update({
        where: { id: complaintId },
        data: {
          status: ComplaintStatus.CLOSED,
          closedAt: now,
        },
        select: {
          id: true,
          ticketId: true,
          status: true,
          closedAt: true,
          updatedAt: true,
        },
      });

      await recordComplaintActivity(tx, {
        complaintId,
        actorUserId: actor.userId,
        actorType: "ADMIN",
        actionType: "COMPLAINT_CLOSED",
        visibility: ComplaintVisibility.PUBLIC_CASE,
        message: `Complaint closed: ${reason}`,
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_COMPLAINT_CLOSED",
          targetEntityType: "COMPLAINT",
          targetEntityId: complaintId,
          description: `Closed complaint ${complaint.ticketId}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { status: complaint.status },
            after: { status: ComplaintStatus.CLOSED },
          },
          metadata: { reason },
        },
        tx
      );

      await financialLedgerService.onDisputeResolved(tx, complaint.bookingId);

      const closedComp = await tx.complaint.findUnique({
        where: { id: complaintId },
        select: { customerId: true },
      });
      if (closedComp) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: closedComp.customerId,
          templateKey: "COMPLAINT_CLOSED",
          bookingId: complaint.bookingId,
          idempotencyKey: `complaint:${complaintId}:closed:customer`,
          deepLink: `/bookings/${complaint.bookingId}/complaints/${complaintId}`,
          variables: {
            complaintCode: complaint.ticketId,
          },
        });
      }

      return updated;
    });
  }
}

export const adminComplaintService = new AdminComplaintService();
