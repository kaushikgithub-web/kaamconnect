import crypto from "crypto";
import {
  CancellationActor,
  CancellationReasonCode,
  IntegrityAppealStatus,
  IntegrityCaseStatus,
  IntegrityDecisionOutcome,
  IntegrityReportStatus,
  Prisma,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import {
  AdminPermission,
  assertAdminPermission,
  hasAdminPermission,
} from "../security/admin-permissions";
import { AdminActorContext, PaginationQuery } from "./admin-directory.service";
import { RequestMeta } from "./admin-auth.service";
import { appendAdminAuditLog } from "./admin-audit.service";
import { notificationPublisherService } from "./notifications";

const ACTIVE_CASE_STATUSES: IntegrityCaseStatus[] = [
  IntegrityCaseStatus.OPEN,
  IntegrityCaseStatus.UNDER_REVIEW,
  IntegrityCaseStatus.AWAITING_PROVIDER_RESPONSE,
  IntegrityCaseStatus.INVESTIGATING,
];

function isUniqueConstraintError(err: unknown): boolean {
  return (
    Boolean(err) &&
    typeof err === "object" &&
    (err as { code?: string }).code === "P2002"
  );
}

function generateCaseNumber(): string {
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `KC-CASE-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

export class IntegrityInvestigationService {
  /**
   * Admin opens a formal investigation case from an integrity report,
   * or links an additional report into the provider's single active investigation case.
   */
  public async openCaseFromReport(
    actor: AdminActorContext,
    input: {
      reportId: string;
      evidenceReviewNotes?: string;
      linkExistingIfActive?: boolean;
    },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_INVESTIGATE);

    try {
      return await prisma.$transaction(async (tx) => {
        const reportMeta = await tx.integrityReport.findUnique({
          where: { id: input.reportId },
          select: {
            id: true,
            bookingId: true,
            providerId: true,
            status: true,
            caseId: true,
          },
        });

        if (!reportMeta) {
          throw new AppError("Integrity report not found.", 404, "INTEGRITY_REPORT_NOT_FOUND");
        }
        if (!reportMeta.providerId) {
          throw new AppError(
            "Report does not reference a provider profile to investigate.",
            409,
            "PROVIDER_REQUIRED_FOR_CASE"
          );
        }

        // Canonical lock order: ProviderProfile -> IntegrityReport
        await tx.$queryRaw`
          SELECT "id" FROM public."provider_profiles" WHERE "id" = ${reportMeta.providerId}::uuid FOR UPDATE
        `;

        const lockedReports = await tx.$queryRaw<
          Array<{
            id: string;
            reportReference: string;
            providerId: string | null;
            bookingId: string;
            caseId: string | null;
            status: IntegrityReportStatus;
          }>
        >`
          SELECT "id", "reportReference", "providerId", "bookingId", "caseId", "status"
          FROM public."integrity_reports"
          WHERE "id" = ${input.reportId}::uuid
          FOR UPDATE
        `;
        const report = lockedReports[0];

        if (report.caseId) {
          throw new AppError(
            "This integrity report is already linked to an investigation case.",
            409,
            "REPORT_ALREADY_LINKED"
          );
        }

        const existingActiveCase = await tx.integrityCase.findFirst({
          where: {
            providerId: reportMeta.providerId,
            status: { in: ACTIVE_CASE_STATUSES },
          },
        });

        if (existingActiveCase) {
          if (!input.linkExistingIfActive) {
            throw new AppError(
              `Provider already has active investigation case ${existingActiveCase.caseNumber}.`,
              409,
              "ACTIVE_INTEGRITY_CASE_EXISTS"
            );
          }

          await tx.integrityReport.update({
            where: { id: report.id },
            data: {
              caseId: existingActiveCase.id,
              status: IntegrityReportStatus.LINKED_TO_CASE,
            },
          });

          await tx.integrityCaseActivity.create({
            data: {
              caseId: existingActiveCase.id,
              actorUserId: actor.userId,
              actorRole: "ADMIN",
              actionType: "REPORT_LINKED_TO_CASE",
              visibility: "ADMIN_ONLY",
              message: `Linked integrity report ${report.reportReference} to active case.`,
              metadata: { reportId: report.id, bookingId: report.bookingId },
            },
          });

          await appendAdminAuditLog(
            {
              adminUserId: actor.userId,
              actorRole: actor.role,
              actionType: "ADMIN_INTEGRITY_REPORT_LINKED_TO_CASE",
              targetEntityType: "INTEGRITY_CASE",
              targetEntityId: existingActiveCase.id,
              description: `Linked report ${report.reportReference} to case ${existingActiveCase.caseNumber}`,
              ipAddress: meta.ipAddress,
              userAgent: meta.userAgent,
            },
            tx
          );

          return {
            linkedToExisting: true,
            case: existingActiveCase,
          };
        }

        const createdCase = await tx.integrityCase.create({
          data: {
            caseNumber: generateCaseNumber(),
            providerId: reportMeta.providerId,
            bookingId: report.bookingId,
            primaryReportId: report.id,
            status: IntegrityCaseStatus.OPEN,
            evidenceReviewNotes: input.evidenceReviewNotes ?? null,
          },
        });

        await tx.integrityReport.update({
          where: { id: report.id },
          data: {
            caseId: createdCase.id,
            status: IntegrityReportStatus.LINKED_TO_CASE,
          },
        });

        await tx.integrityCaseActivity.create({
          data: {
            caseId: createdCase.id,
            actorUserId: actor.userId,
            actorRole: "ADMIN",
            actionType: "CASE_OPENED",
            visibility: "ADMIN_ONLY",
            message: `Investigation case opened from report ${report.reportReference}.`,
            metadata: { reportId: report.id, bookingId: report.bookingId },
          },
        });

        await appendAdminAuditLog(
          {
            adminUserId: actor.userId,
            actorRole: actor.role,
            actionType: "ADMIN_INTEGRITY_CASE_OPENED",
            targetEntityType: "INTEGRITY_CASE",
            targetEntityId: createdCase.id,
            description: `Opened integrity case ${createdCase.caseNumber} from report ${report.reportReference}`,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            diffSnapshot: {
              after: {
                caseNumber: createdCase.caseNumber,
                providerId: createdCase.providerId,
                status: createdCase.status,
              },
            },
          },
          tx
        );

        return {
          linkedToExisting: false,
          case: createdCase,
        };
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AppError(
          "An active investigation case already exists for this provider or report.",
          409,
          "ACTIVE_INTEGRITY_CASE_EXISTS"
        );
      }
      throw err;
    }
  }

  public async assignCase(
    actor: AdminActorContext,
    caseId: string,
    input: { assignedAdminId: string; reason?: string },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_CASE_ASSIGN);

    return prisma.$transaction(async (tx) => {
      const targetAdmin = await tx.adminProfile.findUnique({
        where: { userId: input.assignedAdminId },
        include: { user: { select: { status: true, deletedAt: true } } },
      });

      if (
        !targetAdmin ||
        targetAdmin.user.deletedAt ||
        targetAdmin.user.status !== "ACTIVE" ||
        !hasAdminPermission(targetAdmin.role, AdminPermission.INTEGRITY_INVESTIGATE)
      ) {
        throw new AppError(
          "Target assignee must be an active administrator with INTEGRITY_INVESTIGATE permission.",
          400,
          "INVALID_INVESTIGATOR_ASSIGNEE"
        );
      }

      const lockedCases = await tx.$queryRaw<
        Array<{
          id: string;
          caseNumber: string;
          status: IntegrityCaseStatus;
          assignedAdminId: string | null;
        }>
      >`
        SELECT "id", "caseNumber", "status", "assignedAdminId"
        FROM public."integrity_cases"
        WHERE "id" = ${caseId}::uuid
        FOR UPDATE
      `;
      if (!lockedCases || lockedCases.length === 0) {
        throw new AppError("Integrity case not found.", 404, "INTEGRITY_CASE_NOT_FOUND");
      }

      const current = lockedCases[0];
      if (
        current.status === IntegrityCaseStatus.DECIDED ||
        current.status === IntegrityCaseStatus.CLOSED
      ) {
        throw new AppError(
          `Cannot assign case in status ${current.status}.`,
          409,
          "CASE_NOT_ASSIGNABLE"
        );
      }

      const nextStatus =
        current.status === IntegrityCaseStatus.OPEN
          ? IntegrityCaseStatus.UNDER_REVIEW
          : current.status;

      const updated = await tx.integrityCase.update({
        where: { id: caseId },
        data: {
          assignedAdminId: input.assignedAdminId,
          status: nextStatus,
        },
      });

      await tx.integrityCaseActivity.create({
        data: {
          caseId,
          actorUserId: actor.userId,
          actorRole: "ADMIN",
          actionType: "CASE_ASSIGNED",
          visibility: "ADMIN_ONLY",
          message: input.reason ?? `Assigned case to admin ${input.assignedAdminId}`,
          metadata: {
            previousAssignee: current.assignedAdminId,
            assignedAdminId: input.assignedAdminId,
          },
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_INTEGRITY_CASE_ASSIGNED",
          targetEntityType: "INTEGRITY_CASE",
          targetEntityId: caseId,
          description: `Assigned case ${current.caseNumber} to ${input.assignedAdminId}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { assignedAdminId: current.assignedAdminId, status: current.status },
            after: { assignedAdminId: input.assignedAdminId, status: nextStatus },
          },
        },
        tx
      );

      return updated;
    });
  }

  public async addInternalNote(
    actor: AdminActorContext,
    caseId: string,
    input: { note: string },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_INVESTIGATE);

    return prisma.$transaction(async (tx) => {
      const existing = await tx.integrityCase.findUnique({
        where: { id: caseId },
        select: { id: true, caseNumber: true, status: true },
      });
      if (!existing) {
        throw new AppError("Integrity case not found.", 404, "INTEGRITY_CASE_NOT_FOUND");
      }
      if (existing.status === IntegrityCaseStatus.CLOSED) {
        throw new AppError("Cannot add notes to a closed case.", 409, "CASE_CLOSED");
      }

      const activity = await tx.integrityCaseActivity.create({
        data: {
          caseId,
          actorUserId: actor.userId,
          actorRole: "ADMIN",
          actionType: "INTERNAL_NOTE",
          visibility: "ADMIN_ONLY",
          message: input.note,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_INTEGRITY_NOTE_ADDED",
          targetEntityType: "INTEGRITY_CASE",
          targetEntityId: caseId,
          description: `Added internal investigation note to case ${existing.caseNumber}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return activity;
    });
  }

  public async requestProviderResponse(
    actor: AdminActorContext,
    caseId: string,
    input: { message: string },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_INVESTIGATE);

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; caseNumber: string; status: IntegrityCaseStatus }>
      >`
        SELECT "id", "caseNumber", "status"
        FROM public."integrity_cases"
        WHERE "id" = ${caseId}::uuid
        FOR UPDATE
      `;
      if (!locked || locked.length === 0) {
        throw new AppError("Integrity case not found.", 404, "INTEGRITY_CASE_NOT_FOUND");
      }
      const c = locked[0];
      if (!ACTIVE_CASE_STATUSES.includes(c.status)) {
        throw new AppError(
          `Cannot request provider response in case status ${c.status}.`,
          409,
          "INVALID_CASE_STATUS"
        );
      }

      const updated = await tx.integrityCase.update({
        where: { id: caseId },
        data: { status: IntegrityCaseStatus.AWAITING_PROVIDER_RESPONSE },
      });

      await tx.integrityCaseActivity.create({
        data: {
          caseId,
          actorUserId: actor.userId,
          actorRole: "ADMIN",
          actionType: "PROVIDER_RESPONSE_REQUESTED",
          visibility: "PROVIDER_VISIBLE",
          message: input.message,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_INTEGRITY_PROVIDER_RESPONSE_REQUESTED",
          targetEntityType: "INTEGRITY_CASE",
          targetEntityId: caseId,
          description: `Requested provider explanation on case ${c.caseNumber}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      const caseTarget = await tx.integrityCase.findUnique({
        where: { id: caseId },
        select: {
          bookingId: true,
          booking: { select: { bookingReference: true } },
          provider: { select: { userId: true } },
        },
      });
      if (caseTarget?.provider?.userId) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: caseTarget.provider.userId,
          templateKey: "PROVIDER_INTEGRITY_RESPONSE_REQUESTED",
          bookingId: caseTarget.bookingId,
          idempotencyKey: `integrity_case:${caseId}:response_req:${updated.updatedAt.getTime()}:provider`,
          deepLink: `/provider/integrity-cases/${caseId}`,
          variables: {
            caseCode: c.caseNumber,
            bookingCode: caseTarget.booking?.bookingReference || "N/A",
          },
        });
      }

      return updated;
    });
  }

  public async requestCustomerClarification(
    actor: AdminActorContext,
    caseId: string,
    input: { message: string },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_INVESTIGATE);

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; caseNumber: string; status: IntegrityCaseStatus }>
      >`
        SELECT "id", "caseNumber", "status"
        FROM public."integrity_cases"
        WHERE "id" = ${caseId}::uuid
        FOR UPDATE
      `;
      if (!locked || locked.length === 0) {
        throw new AppError("Integrity case not found.", 404, "INTEGRITY_CASE_NOT_FOUND");
      }
      const c = locked[0];
      if (!ACTIVE_CASE_STATUSES.includes(c.status)) {
        throw new AppError(
          `Cannot request customer clarification in case status ${c.status}.`,
          409,
          "INVALID_CASE_STATUS"
        );
      }

      const updated = await tx.integrityCase.update({
        where: { id: caseId },
        data: {
          customerClarification: input.message,
          status:
            c.status === IntegrityCaseStatus.OPEN
              ? IntegrityCaseStatus.INVESTIGATING
              : c.status,
        },
      });

      await tx.integrityCaseActivity.create({
        data: {
          caseId,
          actorUserId: actor.userId,
          actorRole: "ADMIN",
          actionType: "CUSTOMER_CLARIFICATION_REQUESTED",
          visibility: "CUSTOMER_VISIBLE",
          message: input.message,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_INTEGRITY_CUSTOMER_CLARIFICATION_REQUESTED",
          targetEntityType: "INTEGRITY_CASE",
          targetEntityId: caseId,
          description: `Requested customer clarification on case ${c.caseNumber}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return updated;
    });
  }

  /**
   * Provider views only their own investigation cases (without internal-only notes or risk signals)
   * and submits their explanation.
   */
  public async listProviderCases(providerId: string, query: PaginationQuery) {
    const where: Prisma.IntegrityCaseWhereInput = { providerId };
    const [items, total] = await Promise.all([
      prisma.integrityCase.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          caseNumber: true,
          bookingId: true,
          status: true,
          providerRespondedAt: true,
          decisionOutcome: true,
          decisionReason: true,
          decidedAt: true,
          restrictionUntil: true,
          appealStatus: true,
          appealSubmittedAt: true,
          appealDecisionReason: true,
          appealDecidedAt: true,
          createdAt: true,
        },
      }),
      prisma.integrityCase.count({ where }),
    ]);

    return { items, total, page: query.page, limit: query.limit };
  }

  public async getProviderCase(providerId: string, caseId: string) {
    const c = await prisma.integrityCase.findUnique({
      where: { id: caseId },
      select: {
        id: true,
        caseNumber: true,
        providerId: true,
        bookingId: true,
        status: true,
        providerResponse: true,
        providerRespondedAt: true,
        decisionOutcome: true,
        decisionReason: true,
        decidedAt: true,
        restrictionUntil: true,
        appealStatus: true,
        appealReason: true,
        appealSubmittedAt: true,
        appealDecisionReason: true,
        appealDecidedAt: true,
        createdAt: true,
        activities: {
          where: { visibility: { in: ["PROVIDER_VISIBLE", "PUBLIC_CASE"] } },
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            actorRole: true,
            actionType: true,
            message: true,
            createdAt: true,
          },
        },
      },
    });

    if (!c) {
      throw new AppError("Integrity case not found.", 404, "INTEGRITY_CASE_NOT_FOUND");
    }
    if (c.providerId !== providerId) {
      throw new AppError("Access denied to this integrity case.", 403, "FORBIDDEN");
    }

    return c;
  }

  public async submitProviderResponse(
    providerId: string,
    providerUserId: string,
    caseId: string,
    responseText: string
  ) {
    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; providerId: string; status: IntegrityCaseStatus }>
      >`
        SELECT "id", "providerId", "status"
        FROM public."integrity_cases"
        WHERE "id" = ${caseId}::uuid
        FOR UPDATE
      `;

      if (!locked || locked.length === 0) {
        throw new AppError("Integrity case not found.", 404, "INTEGRITY_CASE_NOT_FOUND");
      }
      const c = locked[0];
      if (c.providerId !== providerId) {
        throw new AppError("Access denied to respond to this case.", 403, "FORBIDDEN");
      }
      if (!ACTIVE_CASE_STATUSES.includes(c.status)) {
        throw new AppError(
          `Cannot submit provider response when case is in status ${c.status}.`,
          409,
          "CASE_NOT_OPEN_FOR_RESPONSE"
        );
      }

      const now = new Date();
      const updated = await tx.integrityCase.update({
        where: { id: caseId },
        data: {
          providerResponse: responseText,
          providerRespondedAt: now,
          status: IntegrityCaseStatus.INVESTIGATING,
        },
      });

      await tx.integrityCaseActivity.create({
        data: {
          caseId,
          actorUserId: providerUserId,
          actorRole: "PROVIDER",
          actionType: "PROVIDER_RESPONSE_SUBMITTED",
          visibility: "PROVIDER_VISIBLE",
          message: responseText,
        },
      });

      return updated;
    });
  }

  /**
   * Enforcement decision (requires INTEGRITY_ENFORCE, separate from investigation).
   */
  public async decideCase(
    actor: AdminActorContext,
    caseId: string,
    input: {
      outcome: IntegrityDecisionOutcome;
      decisionReason: string;
      restrictionHours?: number;
    },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_ENFORCE);

    if (
      input.outcome === IntegrityDecisionOutcome.TEMPORARY_DISPATCH_RESTRICTION &&
      (!input.restrictionHours || input.restrictionHours < 1 || input.restrictionHours > 720)
    ) {
      throw new AppError(
        "TEMPORARY_DISPATCH_RESTRICTION requires restrictionHours between 1 and 720.",
        400,
        "RESTRICTION_DURATION_REQUIRED"
      );
    }

    return prisma.$transaction(async (tx) => {
      const caseMeta = await tx.integrityCase.findUnique({
        where: { id: caseId },
        select: {
          id: true,
          providerId: true,
          provider: { select: { userId: true } },
        },
      });
      if (!caseMeta) {
        throw new AppError("Integrity case not found.", 404, "INTEGRITY_CASE_NOT_FOUND");
      }

      if (caseMeta.provider.userId === actor.userId) {
        throw new AppError(
          "Administrator cannot decide an investigation targeting their own user account.",
          403,
          "SELF_ENFORCEMENT_FORBIDDEN"
        );
      }

      const lockedProviderRows = await tx.$queryRaw<
        Array<{ id: string; integrityRestrictedUntil: Date | null; integrityRestrictionReason: string | null }>
      >`
        SELECT "id", "integrityRestrictedUntil", "integrityRestrictionReason"
        FROM public."provider_profiles"
        WHERE "id" = ${ caseMeta.providerId }:: uuid
        FOR UPDATE
        `;
      const existingRestrictedUntil = lockedProviderRows[0]?.integrityRestrictedUntil ?? null;

      const lockedCases = await tx.$queryRaw<
        Array<{ id: string; caseNumber: string; status: IntegrityCaseStatus }>
      >`
        SELECT "id", "caseNumber", "status"
        FROM public."integrity_cases"
        WHERE "id" = ${ caseId }:: uuid
        FOR UPDATE
      `;
      const current = lockedCases[0];

      if (!ACTIVE_CASE_STATUSES.includes(current.status)) {
        throw new AppError(
          `Integrity case in status ${ current.status } has already been decided or closed.`,
          409,
          "CASE_ALREADY_DECIDED"
        );
      }

      const now = new Date();
      const restrictionUntil =
        input.outcome === IntegrityDecisionOutcome.TEMPORARY_DISPATCH_RESTRICTION &&
        input.restrictionHours
          ? new Date(now.getTime() + input.restrictionHours * 60 * 60 * 1000)
          : null;

      if (restrictionUntil) {
        const effectiveUntil =
          existingRestrictedUntil && existingRestrictedUntil.getTime() > restrictionUntil.getTime()
            ? existingRestrictedUntil
            : restrictionUntil;
        const effectiveReason =
          effectiveUntil === existingRestrictedUntil && lockedProviderRows[0]?.integrityRestrictionReason
            ? lockedProviderRows[0].integrityRestrictionReason
            : input.decisionReason.slice(0, 500);
        await tx.providerProfile.update({
          where: { id: caseMeta.providerId },
          data: {
            integrityRestrictedUntil: effectiveUntil,
            integrityRestrictionReason: effectiveReason,
          },
        });
      }

      const updatedCase = await tx.integrityCase.update({
        where: { id: caseId },
        data: {
          status: IntegrityCaseStatus.DECIDED,
          decisionOutcome: input.outcome,
          decisionReason: input.decisionReason,
          decidedByAdminId: actor.userId,
          decidedAt: now,
          restrictionUntil,
        },
      });

      await tx.integrityCaseActivity.create({
        data: {
          caseId,
          actorUserId: actor.userId,
          actorRole: "ADMIN",
          actionType: "CASE_DECIDED",
          visibility: "PROVIDER_VISIBLE",
          message: `Decision recorded: ${ input.outcome } — ${ input.decisionReason } `,
          metadata: {
            outcome: input.outcome,
            restrictionUntil: restrictionUntil?.toISOString() ?? null,
          },
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_INTEGRITY_CASE_DECIDED",
          targetEntityType: "INTEGRITY_CASE",
          targetEntityId: caseId,
          description: `Decided integrity case ${ current.caseNumber }: ${ input.outcome } `,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { status: current.status },
            after: {
              status: IntegrityCaseStatus.DECIDED,
              decisionOutcome: input.outcome,
              restrictionUntil: restrictionUntil?.toISOString() ?? null,
            },
          },
          metadata: { decisionReason: input.decisionReason },
        },
        tx
      );

      await notificationPublisherService.publishInTx(tx, {
        recipientUserId: caseMeta.provider.userId,
        templateKey: "PROVIDER_INTEGRITY_DECISION_ISSUED",
        bookingId: updatedCase.bookingId,
        idempotencyKey: `integrity_case:${caseId}:decided:provider`,
        deepLink: `/provider/integrity-cases/${caseId}`,
        variables: {
          caseCode: updatedCase.caseNumber,
          action: String(input.outcome),
        },
      });

      return updatedCase;
    });
  }

  public async submitAppeal(
    providerId: string,
    providerUserId: string,
    caseId: string,
    appealReason: string
  ) {
    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          providerId: string;
          status: IntegrityCaseStatus;
          decisionOutcome: IntegrityDecisionOutcome | null;
          appealStatus: IntegrityAppealStatus;
        }>
      >`
        SELECT "id", "providerId", "status", "decisionOutcome", "appealStatus"
        FROM public."integrity_cases"
        WHERE "id" = ${ caseId }:: uuid
        FOR UPDATE
      `;

      if (!locked || locked.length === 0) {
        throw new AppError("Integrity case not found.", 404, "INTEGRITY_CASE_NOT_FOUND");
      }
      const c = locked[0];
      if (c.providerId !== providerId) {
        throw new AppError("Access denied to appeal this case.", 403, "FORBIDDEN");
      }
      if (c.status !== IntegrityCaseStatus.DECIDED) {
        throw new AppError(
          `Appeals can only be submitted on DECIDED cases(current: ${ c.status }).`,
          409,
          "CASE_NOT_DECIDED"
        );
      }
      if (c.appealStatus !== IntegrityAppealStatus.NONE) {
        throw new AppError(
          `An appeal is already recorded(${ c.appealStatus }).`,
          409,
          "APPEAL_ALREADY_SUBMITTED"
        );
      }
      if (
        c.decisionOutcome === IntegrityDecisionOutcome.NO_VIOLATION ||
        c.decisionOutcome === IntegrityDecisionOutcome.CUSTOMER_MISUSE_NOTED
      ) {
        throw new AppError(
          "No adverse action to appeal on this case.",
          409,
          "NO_ADVERSE_OUTCOME"
        );
      }

      const now = new Date();
      const updated = await tx.integrityCase.update({
        where: { id: caseId },
        data: {
          appealStatus: IntegrityAppealStatus.SUBMITTED,
          appealReason,
          appealSubmittedAt: now,
        },
      });

      await tx.integrityCaseActivity.create({
        data: {
          caseId,
          actorUserId: providerUserId,
          actorRole: "PROVIDER",
          actionType: "APPEAL_SUBMITTED",
          visibility: "PROVIDER_VISIBLE",
          message: appealReason,
        },
      });

      return updated;
    });
  }

  /**
   * Independent appeal review (requires INTEGRITY_APPEAL_REVIEW and blocks self-review by the original decider).
   */
  public async decideAppeal(
    actor: AdminActorContext,
    caseId: string,
    input: {
      appealStatus: "UPHELD" | "REJECTED";
      appealDecisionReason: string;
    },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_APPEAL_REVIEW);

    return prisma.$transaction(async (tx) => {
      const caseMeta = await tx.integrityCase.findUnique({
        where: { id: caseId },
        select: { id: true, providerId: true, provider: { select: { userId: true } } },
      });
      if (!caseMeta) {
        throw new AppError("Integrity case not found.", 404, "INTEGRITY_CASE_NOT_FOUND");
      }

      // Canonical lock order: ProviderProfile -> IntegrityCase
      await tx.$queryRaw`
        SELECT "id" FROM public."provider_profiles" WHERE "id" = ${ caseMeta.providerId }::uuid FOR UPDATE
        `;

      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          caseNumber: string;
          decidedByAdminId: string | null;
          appealStatus: IntegrityAppealStatus;
          decisionOutcome: IntegrityDecisionOutcome | null;
        }>
      >`
        SELECT "id", "caseNumber", "decidedByAdminId", "appealStatus", "decisionOutcome"
        FROM public."integrity_cases"
        WHERE "id" = ${ caseId }:: uuid
        FOR UPDATE
      `;
      const current = locked[0];

      if (current.decidedByAdminId === actor.userId || caseMeta.provider.userId === actor.userId) {
        throw new AppError(
          "Original decision maker cannot review or self-approve their own enforcement appeal.",
          403,
          "APPEAL_SELF_REVIEW_FORBIDDEN"
        );
      }

      if (
        current.appealStatus !== IntegrityAppealStatus.SUBMITTED &&
        current.appealStatus !== IntegrityAppealStatus.UNDER_REVIEW
      ) {
        throw new AppError(
          `Appeal is not pending review(current status: ${ current.appealStatus }).`,
          409,
          "APPEAL_NOT_PENDING"
        );
      }

      const now = new Date();
      const targetAppealStatus =
        input.appealStatus === "UPHELD"
          ? IntegrityAppealStatus.UPHELD
          : IntegrityAppealStatus.REJECTED;

      if (
        targetAppealStatus === IntegrityAppealStatus.UPHELD &&
        current.decisionOutcome === IntegrityDecisionOutcome.TEMPORARY_DISPATCH_RESTRICTION
      ) {
        const remainingRestriction = await tx.integrityCase.findFirst({
          where: {
            providerId: caseMeta.providerId,
            id: { not: caseId },
            status: { in: [IntegrityCaseStatus.DECIDED, IntegrityCaseStatus.CLOSED] },
            decisionOutcome: IntegrityDecisionOutcome.TEMPORARY_DISPATCH_RESTRICTION,
            appealStatus: { not: IntegrityAppealStatus.UPHELD },
            restrictionUntil: { gt: now },
          },
          orderBy: { restrictionUntil: "desc" },
          select: { restrictionUntil: true, decisionReason: true },
        });

        await tx.providerProfile.update({
          where: { id: caseMeta.providerId },
          data: remainingRestriction
            ? {
                integrityRestrictedUntil: remainingRestriction.restrictionUntil,
                integrityRestrictionReason: remainingRestriction.decisionReason?.slice(0, 500) ?? null,
              }
            : {
                integrityRestrictedUntil: null,
                integrityRestrictionReason: null,
              },
        });
      }

      const updated = await tx.integrityCase.update({
        where: { id: caseId },
        data: {
          appealStatus: targetAppealStatus,
          appealDecisionReason: input.appealDecisionReason,
          appealDecidedByAdminId: actor.userId,
          appealDecidedAt: now,
        },
      });

      await tx.integrityCaseActivity.create({
        data: {
          caseId,
          actorUserId: actor.userId,
          actorRole: "ADMIN",
          actionType: "APPEAL_DECIDED",
          visibility: "PROVIDER_VISIBLE",
          message: `Appeal ${ targetAppealStatus }: ${ input.appealDecisionReason } `,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_INTEGRITY_APPEAL_DECIDED",
          targetEntityType: "INTEGRITY_CASE",
          targetEntityId: caseId,
          description: `Appeal ${ targetAppealStatus } for case ${ current.caseNumber } `,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { appealStatus: current.appealStatus },
            after: { appealStatus: targetAppealStatus },
          },
          metadata: { appealDecisionReason: input.appealDecisionReason },
        },
        tx
      );

      await notificationPublisherService.publishInTx(tx, {
        recipientUserId: caseMeta.provider.userId,
        templateKey: "PROVIDER_INTEGRITY_APPEAL_DECIDED",
        bookingId: updated.bookingId,
        idempotencyKey: `integrity_case:${caseId}:appeal_decided:provider`,
        deepLink: `/provider/integrity-cases/${caseId}`,
        variables: {
          caseCode: current.caseNumber,
          appealOutcome: String(targetAppealStatus),
        },
      });

      return updated;
    });
  }

  public async closeCase(
    actor: AdminActorContext,
    caseId: string,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_ENFORCE);

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          caseNumber: string;
          status: IntegrityCaseStatus;
          appealStatus: IntegrityAppealStatus;
        }>
      >`
        SELECT "id", "caseNumber", "status", "appealStatus"
        FROM public."integrity_cases"
        WHERE "id" = ${ caseId }:: uuid
        FOR UPDATE
      `;
      if (!locked || locked.length === 0) {
        throw new AppError("Integrity case not found.", 404, "INTEGRITY_CASE_NOT_FOUND");
      }
      const current = locked[0];

      if (current.status !== IntegrityCaseStatus.DECIDED) {
        throw new AppError(
          `Case must be DECIDED before closing(current: ${ current.status }).`,
          409,
          "CASE_NOT_DECIDED"
        );
      }

      if (
        current.appealStatus === IntegrityAppealStatus.SUBMITTED ||
        current.appealStatus === IntegrityAppealStatus.UNDER_REVIEW
      ) {
        throw new AppError(
          "Cannot close case while an appeal is pending review.",
          409,
          "APPEAL_PENDING_REVIEW"
        );
      }

      const now = new Date();
      const updated = await tx.integrityCase.update({
        where: { id: caseId },
        data: {
          status: IntegrityCaseStatus.CLOSED,
          closedByAdminId: actor.userId,
          closedAt: now,
        },
      });

      await tx.integrityReport.updateMany({
        where: { caseId, status: { not: IntegrityReportStatus.DISMISSED } },
        data: { status: IntegrityReportStatus.RESOLVED },
      });

      await tx.integrityCaseActivity.create({
        data: {
          caseId,
          actorUserId: actor.userId,
          actorRole: "ADMIN",
          actionType: "CASE_CLOSED",
          visibility: "PROVIDER_VISIBLE",
          message: reason,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_INTEGRITY_CASE_CLOSED",
          targetEntityType: "INTEGRITY_CASE",
          targetEntityId: caseId,
          description: `Closed integrity case ${ current.caseNumber }: ${ reason } `,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return updated;
    });
  }

  public async listAdminCases(
    actor: AdminActorContext,
    query: PaginationQuery & {
      status?: IntegrityCaseStatus;
      providerId?: string;
      assignedAdminId?: string;
    }
  ) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_REPORTS_READ);

    const where: Prisma.IntegrityCaseWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.providerId ? { providerId: query.providerId } : {}),
      ...(query.assignedAdminId ? { assignedAdminId: query.assignedAdminId } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.integrityCase.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          provider: {
            select: {
              id: true,
              fullName: true,
              isSuspended: true,
              integrityRestrictedUntil: true,
            },
          },
          _count: { select: { linkedReports: true, activities: true } },
        },
      }),
      prisma.integrityCase.count({ where }),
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

  public async getAdminCase(actor: AdminActorContext, caseId: string) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_REPORTS_READ);

    const c = await prisma.integrityCase.findUnique({
      where: { id: caseId },
      include: {
        provider: {
          select: {
            id: true,
            fullName: true,
            isSuspended: true,
            integrityRestrictedUntil: true,
            integrityRestrictionReason: true,
          },
        },
        linkedReports: {
          select: {
            id: true,
            reportReference: true,
            category: true,
            reporterRole: true,
            status: true,
            createdAt: true,
          },
        },
        activities: { orderBy: { createdAt: "asc" } },
      },
    });

    if (!c) {
      throw new AppError("Integrity case not found.", 404, "INTEGRITY_CASE_NOT_FOUND");
    }
    return c;
  }

  public async listAdminCancellations(
    actor: AdminActorContext,
    query: PaginationQuery & {
      reasonCode?: CancellationReasonCode;
      cancelledByRole?: CancellationActor;
      providerId?: string;
      arrivalOrInspectionRecorded?: boolean;
    }
  ) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_REPORTS_READ);

    const where: Prisma.BookingCancellationWhereInput = {
      ...(query.reasonCode ? { reasonCode: query.reasonCode } : {}),
      ...(query.cancelledByRole ? { cancelledByRole: query.cancelledByRole } : {}),
      ...(query.providerId ? { providerIdAtCancellation: query.providerId } : {}),
      ...(query.arrivalOrInspectionRecorded !== undefined
        ? { arrivalOrInspectionRecorded: query.arrivalOrInspectionRecorded }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.bookingCancellation.findMany({
        where,
        orderBy: { cancelledAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          booking: {
            select: {
              id: true,
              bookingReference: true,
              pricingModelSnapshot: true,
              serviceNameSnapshotEn: true,
            },
          },
        },
      }),
      prisma.bookingCancellation.count({ where }),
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
}

export const integrityInvestigationService = new IntegrityInvestigationService();
