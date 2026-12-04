import crypto from "crypto";
import {
  AdminRole,
  DocumentIngestionStatus,
  DocumentType,
  KycActionType,
  Prisma,
  ProviderAvailability,
  VerificationStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import {
  classifyProviderDossierRisk,
  classifyServiceRisk,
  KycRejectionCode,
  KycRiskTier,
} from "../security/kyc-risk-matrix";
import { storageService } from "./storage/storage.service";
import { appendAdminAuditLog } from "./admin-audit.service";
import { AdminActorContext, PaginationQuery } from "./admin-directory.service";
import { RequestMeta } from "./admin-auth.service";
import { notificationPublisherService } from "./notifications";

const DOCUMENT_VIEW_TTL_SECONDS = 300;
const AADHAAR_DOC_TYPES = new Set<DocumentType>([
  DocumentType.AADHAAR_CARD,
  DocumentType.AADHAAR_CARD_FRONT,
  DocumentType.AADHAAR_CARD_BACK,
]);

export type KycReviewDecision =
  | "APPROVE_STANDARD"
  | "ENDORSE_STAGE1"
  | "ACTION_REQUIRED"
  | "REJECT";

export interface SubmitKycReviewInput {
  decision: KycReviewDecision;
  serviceId?: string;
  documentId?: string;
  rejectionCode?: KycRejectionCode;
  reviewerNotes: string;
}

export class AdminKycService {
  private async getDbClockTimestamp(tx: Prisma.TransactionClient): Promise<Date> {
    const rows = await tx.$queryRaw<Array<{ now: Date }>>`
      SELECT pg_catalog.clock_timestamp() AS now
    `;
    return rows[0].now;
  }

  private mapKycSqlError(err: unknown): never {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("dual-authorization violation")) {
      throw new AppError(
        "Stage 2 reviewer cannot be the same administrator who performed Stage 1.",
        403,
        "ANTI_COLLUSION_VIOLATION"
      );
    }
    if (msg.includes("self-review prohibited")) {
      throw new AppError("Self-review is strictly prohibited.", 403, "SELF_REVIEW_PROHIBITED");
    }
    if (msg.includes("endorsement expired")) {
      throw new AppError("Stage 1 endorsement has expired.", 409, "STAGE1_ENDORSEMENT_EXPIRED");
    }
    if (msg.includes("revoked, superseded, or already decided")) {
      throw new AppError(
        "Stage 1 endorsement has already been decided, revoked, or superseded.",
        409,
        "ENDORSEMENT_NOT_ACTIVE"
      );
    }
    if (msg.includes("clean-only invariant violation")) {
      throw new AppError(
        "Document is not eligible for inspection; ingestionStatus must be CLEAN.",
        403,
        "DOCUMENT_NOT_CLEAN"
      );
    }
    throw err;
  }

  private async callAppendKycReviewAction(
    tx: Prisma.TransactionClient,
    params: {
      actionId?: string;
      providerId: string;
      actorAdminProfileId: string;
      action: KycActionType;
      stage1ActionId?: string | null;
      suppliedStage1ReviewerId?: string | null;
      documentId?: string | null;
      serviceId?: string | null;
      rejectionCode?: string | null;
      reviewerNotes?: string | null;
      endorsementExpiresAt?: Date | null;
      ipAddress?: string | null;
      userAgent?: string | null;
      diffSnapshot?: Record<string, unknown> | null;
    }
  ) {
    const actionId = params.actionId || crypto.randomUUID();
    const diffJson = params.diffSnapshot ? JSON.stringify(params.diffSnapshot) : null;
    const userAgent = params.userAgent ? params.userAgent.slice(0, 255) : null;

    try {
      const rows = await tx.$queryRaw<
        Array<{
          action_id: string;
          provider_id: string;
          stage1_reviewer_id: string;
          stage2_approver_id: string | null;
          stage1_action_id: string | null;
          action: KycActionType;
          endorsement_expires_at: Date | null;
          created_at: Date;
        }>
      >`
        SELECT * FROM kaamconnect_append_kyc_review_action(
          ${actionId}::uuid,
          ${params.providerId}::uuid,
          ${params.actorAdminProfileId}::uuid,
          ${params.action}::public."KycActionType",
          ${params.stage1ActionId ?? null}::uuid,
          ${params.suppliedStage1ReviewerId ?? null}::uuid,
          ${params.documentId ?? null}::uuid,
          ${params.serviceId ?? null}::uuid,
          ${params.rejectionCode ?? null}::varchar(50),
          ${params.reviewerNotes ?? null}::text,
          ${params.endorsementExpiresAt ?? null}::timestamptz(6),
          ${params.ipAddress ?? null}::varchar(45),
          ${userAgent}::varchar(255),
          ${diffJson}::jsonb
        )
      `;
      return rows[0];
    } catch (err) {
      this.mapKycSqlError(err);
    }
  }

  /**
   * 1. GET /api/v1/admin/kyc/queue
   */
  public async getKycQueue(
    actor: AdminActorContext,
    query: PaginationQuery & {
      tradeCategory?: string;
      riskTier?: KycRiskTier | "ALL";
    }
  ) {
    assertAdminPermission(actor, AdminPermission.KYC_QUEUE_READ);

    const providers = await prisma.providerProfile.findMany({
      where: {
        verificationStatus: VerificationStatus.UNDER_REVIEW,
        ...(query.tradeCategory ? { tradeCategory: query.tradeCategory } : {}),
      },
      orderBy: { updatedAt: "asc" },
      include: {
        services: {
          where: { isActive: true },
          include: { service: { select: { id: true, slug: true, nameEn: true } } },
        },
        kycReviewActions: {
          where: { action: KycActionType.ENDORSED_STEP1 },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: {
            id: true,
            stage1ReviewerId: true,
            endorsementExpiresAt: true,
            createdAt: true,
          },
        },
      },
    });

    const now = new Date();
    const mapped = providers
      .map((p) => {
        const risk = classifyProviderDossierRisk(p.services.map((s) => s.service));
        const latestS1 = p.kycReviewActions[0] || null;
        const hasActiveStage1 =
          latestS1 !== null &&
          latestS1.endorsementExpiresAt !== null &&
          latestS1.endorsementExpiresAt > now;

        return {
          providerId: p.id,
          fullName: p.fullName,
          tradeCategory: p.tradeCategory,
          verificationStatus: p.verificationStatus,
          riskTier: risk.riskTier,
          requiresFourEyes: risk.requiresFourEyes,
          pendingStage2: hasActiveStage1,
          stage1ReviewId: hasActiveStage1 ? latestS1.id : null,
          endorsementExpiresAt: hasActiveStage1 ? latestS1.endorsementExpiresAt : null,
          submittedAt: p.onboardingCompletedAt || p.updatedAt,
        };
      })
      .filter((item) => {
        if (!query.riskTier || query.riskTier === "ALL") return true;
        return item.riskTier === query.riskTier;
      });

    const total = mapped.length;
    const start = (query.page - 1) * query.limit;
    const items = mapped.slice(start, start + query.limit);

    return { items, total, page: query.page, limit: query.limit };
  }

  /**
   * 2. GET /api/v1/admin/kyc/providers/:providerId
   */
  public async getProviderKycDossier(actor: AdminActorContext, providerId: string) {
    assertAdminPermission(actor, AdminPermission.KYC_PROVIDER_READ);

    const provider = await prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: {
        id: true,
        userId: true,
        fullName: true,
        tradeCategory: true,
        tradeCategoryHi: true,
        onboardingStep: true,
        onboardingCompletedAt: true,
        verificationStatus: true,
        isSuspended: true,
        isLegalHold: true,
        createdAt: true,
        updatedAt: true,
        services: {
          where: { isActive: true },
          select: {
            serviceId: true,
            service: { select: { id: true, slug: true, nameEn: true } },
          },
        },
        documents: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            documentType: true,
            documentNumberMasked: true,
            mimeType: true,
            fileSizeBytes: true,
            checksumSha256: true,
            ingestionStatus: true,
            verificationStatus: true,
            rejectionReason: true,
            isLegalHold: true,
            scannedAt: true,
            verifiedAt: true,
            createdAt: true,
            updatedAt: true,
          },
        },
        kycReviewActions: {
          orderBy: { createdAt: "desc" },
          take: 10,
          select: {
            id: true,
            action: true,
            stage1ReviewerId: true,
            stage2ApproverId: true,
            stage1ActionId: true,
            rejectionCode: true,
            reviewerNotes: true,
            endorsementExpiresAt: true,
            createdAt: true,
          },
        },
      },
    });

    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
    }

    const risk = classifyProviderDossierRisk(provider.services.map((s) => s.service));

    return {
      ...provider,
      riskTier: risk.riskTier,
      requiresFourEyes: risk.requiresFourEyes,
    };
  }

  /**
   * 3. GET /api/v1/admin/kyc/providers/:providerId/documents
   * Returns only CLEAN, non-deleted, non-Aadhaar documents (without storage keys).
   */
  public async getProviderEligibleDocuments(actor: AdminActorContext, providerId: string) {
    assertAdminPermission(actor, AdminPermission.KYC_PROVIDER_READ);

    const provider = await prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: { id: true },
    });
    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
    }

    const docs = await prisma.providerDocument.findMany({
      where: {
        providerId,
        deletedAt: null,
        ingestionStatus: DocumentIngestionStatus.CLEAN,
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        documentType: true,
        documentNumberMasked: true,
        mimeType: true,
        fileSizeBytes: true,
        checksumSha256: true,
        ingestionStatus: true,
        verificationStatus: true,
        isLegalHold: true,
        scannedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return docs.filter((d) => !AADHAAR_DOC_TYPES.has(d.documentType));
  }

  /**
   * 4. POST /api/v1/admin/kyc/providers/:providerId/documents/:documentId/view-url
   * Generates a 300s presigned GET URL strictly for CLEAN, non-deleted, non-Aadhaar documents.
   */
  public async generateDocumentViewUrl(
    actor: AdminActorContext,
    providerId: string,
    documentId: string,
    viewReason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.KYC_DOCUMENT_VIEW);

    const doc = await prisma.$transaction(async (tx) => {
      const found = await tx.providerDocument.findUnique({
        where: { id: documentId },
        select: {
          id: true,
          providerId: true,
          documentType: true,
          ingestionStatus: true,
          deletedAt: true,
          storageKey: true,
          mimeType: true,
          checksumSha256: true,
        },
      });

      if (!found || found.providerId !== providerId) {
        throw new AppError(
          "Document not found for the specified provider.",
          404,
          "DOCUMENT_NOT_FOUND"
        );
      }

      if (AADHAAR_DOC_TYPES.has(found.documentType)) {
        throw new AppError(
          "Aadhaar document access is disabled.",
          403,
          "AADHAAR_ACCESS_DISABLED"
        );
      }

      if (found.deletedAt !== null) {
        throw new AppError(
          "Soft-deleted documents cannot be viewed.",
          403,
          "DOCUMENT_DELETED"
        );
      }

      if (found.ingestionStatus !== DocumentIngestionStatus.CLEAN || !found.storageKey) {
        throw new AppError(
          `Document binary is not available for inspection (status: ${found.ingestionStatus}).`,
          403,
          "DOCUMENT_NOT_CLEAN"
        );
      }

      await this.callAppendKycReviewAction(tx, {
        providerId,
        actorAdminProfileId: actor.adminProfileId,
        action: KycActionType.DOCUMENT_VIEWED,
        documentId: found.id,
        reviewerNotes: viewReason,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_KYC_DOCUMENT_VIEWED",
          targetEntityType: "PROVIDER_DOCUMENT",
          targetEntityId: found.id,
          description: `Generated 300s presigned view URL for provider ${providerId}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            providerId,
            documentType: found.documentType,
            checksumSha256: found.checksumSha256,
          },
        },
        tx
      );

      return found;
    });

    const viewUrl = await storageService.generatePresignedDownloadUrl(
      doc.storageKey!,
      DOCUMENT_VIEW_TTL_SECONDS
    );

    return {
      viewUrl,
      expiresInSeconds: DOCUMENT_VIEW_TTL_SECONDS,
      mimeType: doc.mimeType,
      checksumSha256: doc.checksumSha256,
    };
  }

  /**
   * 5. POST /api/v1/admin/kyc/providers/:providerId/reviews
   * Submits Stage 1 endorsement, standard-risk approval, remediation (ACTION_REQUIRED), or rejection.
   */
  public async submitKycReview(
    actor: AdminActorContext,
    providerId: string,
    input: SubmitKycReviewInput,
    meta: RequestMeta
  ) {
    if (input.decision === "APPROVE_STANDARD") {
      assertAdminPermission(actor, AdminPermission.KYC_REVIEW_SUBMIT);
    } else if (input.decision === "ENDORSE_STAGE1") {
      assertAdminPermission(actor, AdminPermission.KYC_ENDORSE_STAGE1);
    } else {
      assertAdminPermission(actor, AdminPermission.KYC_REJECT);
    }

    return prisma.$transaction(async (tx) => {
      const providerRows = await tx.$queryRaw<
        Array<{
          id: string;
          userId: string;
          verificationStatus: VerificationStatus;
          isSuspended: boolean;
          isLegalHold: boolean;
        }>
      >`
        SELECT "id", "userId", "verificationStatus", "isSuspended", "isLegalHold"
        FROM public."provider_profiles"
        WHERE "id" = ${providerId}::uuid
        FOR UPDATE
      `;

      const provider = providerRows[0];
      if (!provider) {
        throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
      }

      if (provider.userId === actor.userId) {
        throw new AppError("Administrators cannot review their own provider profile.", 403, "SELF_REVIEW_PROHIBITED");
      }

      if (provider.verificationStatus !== VerificationStatus.UNDER_REVIEW) {
        throw new AppError(
          `Provider must be UNDER_REVIEW to submit a KYC review (current: ${provider.verificationStatus}).`,
          409,
          "INVALID_VERIFICATION_STATE"
        );
      }

      const dbNow = await this.getDbClockTimestamp(tx);
      const [services, docs] = await Promise.all([
        tx.providerService.findMany({
          where: { providerId, isActive: true },
          include: { service: { select: { id: true, slug: true, nameEn: true } } },
        }),
        tx.providerDocument.findMany({
          where: { providerId, deletedAt: null },
          select: {
            id: true,
            documentType: true,
            ingestionStatus: true,
            verificationStatus: true,
            checksumSha256: true,
            updatedAt: true,
          },
        }),
      ]);

      const cleanDocs = docs.filter(
        (d) => d.ingestionStatus === DocumentIngestionStatus.CLEAN && !AADHAAR_DOC_TYPES.has(d.documentType)
      );

      if (input.decision === "APPROVE_STANDARD" || input.decision === "ENDORSE_STAGE1") {
        if (cleanDocs.length === 0) {
          throw new AppError(
            "At least one CLEAN, non-deleted KYC document is required for approval or endorsement.",
            400,
            "NO_CLEAN_DOCUMENTS"
          );
        }

        const pendingScanDocs = docs.filter(
          (d) =>
            d.ingestionStatus === DocumentIngestionStatus.QUARANTINED ||
            d.ingestionStatus === DocumentIngestionStatus.SCANNING ||
            d.ingestionStatus === DocumentIngestionStatus.UPLOAD_PENDING
        );
        if (pendingScanDocs.length > 0) {
          throw new AppError(
            "Cannot approve or endorse while documents are still quarantined or scanning.",
            409,
            "DOCUMENTS_NOT_CLEAN"
          );
        }

        const risk = input.serviceId
          ? (() => {
              const targetSvc = services.find((s) => s.serviceId === input.serviceId);
              if (!targetSvc) {
                throw new AppError("Service is not mapped to this provider.", 400, "SERVICE_NOT_MAPPED");
              }
              return classifyServiceRisk(targetSvc.service);
            })()
          : classifyProviderDossierRisk(services.map((s) => s.service));

        if (input.decision === "APPROVE_STANDARD" && risk.requiresFourEyes) {
          throw new AppError(
            "High-liability or unclassified services require Four-Eyes Stage 1 endorsement and independent Stage 2 approval.",
            400,
            "HIGH_LIABILITY_REQUIRES_STAGE1_ENDORSEMENT"
          );
        }
      }

      if (input.decision === "ENDORSE_STAGE1") {
        // Prevent duplicate active unexpired Stage 1 endorsements
        const existingActiveS1 = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT kra."id"
          FROM public."kyc_review_actions" kra
          WHERE kra."providerId" = ${providerId}::uuid
            AND kra."action" = 'ENDORSED_STEP1'
            AND kra."endorsementExpiresAt" > ${dbNow}::timestamptz(6)
            AND NOT EXISTS (
              SELECT 1 FROM public."kyc_review_actions" k2
              WHERE (k2."stage1ActionId" = kra."id" AND k2."action" IN ('ENDORSEMENT_REVOKED', 'APPROVED_STEP2', 'REJECTED_STEP2'))
                 OR (k2."providerId" = ${providerId}::uuid AND k2."createdAt" > kra."createdAt" AND k2."action" IN ('ENDORSEMENT_REVOKED', 'ACTION_REQUIRED', 'REJECTED', 'LEGAL_HOLD_APPLIED'))
            )
          LIMIT 1
        `;

        if (existingActiveS1.length > 0) {
          throw new AppError(
            "An active Stage 1 endorsement already exists for this provider.",
            409,
            "STAGE1_ENDORSEMENT_ALREADY_ACTIVE"
          );
        }

        const expiresAt = new Date(dbNow.getTime() + 72 * 60 * 60 * 1000);
        const docEvidence = cleanDocs.map((d) => ({
          id: d.id,
          checksumSha256: d.checksumSha256,
          updatedAt: d.updatedAt.toISOString(),
        }));

        const actionRow = await this.callAppendKycReviewAction(tx, {
          providerId,
          actorAdminProfileId: actor.adminProfileId,
          action: KycActionType.ENDORSED_STEP1,
          serviceId: input.serviceId ?? null,
          reviewerNotes: input.reviewerNotes,
          endorsementExpiresAt: expiresAt,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            cleanDocuments: docEvidence,
          },
        });

        await appendAdminAuditLog(
          {
            adminUserId: actor.userId,
            actorRole: actor.role,
            actionType: "ADMIN_KYC_STAGE1_ENDORSED",
            targetEntityType: "KYC_REVIEW_ACTION",
            targetEntityId: actionRow.action_id,
            description: `Stage 1 KYC endorsement recorded for provider ${providerId}`,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            metadata: {
              providerId,
              endorsementExpiresAt: actionRow.endorsement_expires_at?.toISOString(),
            },
          },
          tx
        );

        const stg1Prov = await tx.providerProfile.findUnique({
          where: { id: providerId },
          select: { userId: true, fullName: true },
        });
        if (stg1Prov) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: stg1Prov.userId,
            templateKey: "PROVIDER_KYC_STAGE2_QUEUED",
            idempotencyKey: `kyc:${actionRow.action_id}:stage2_queued:provider`,
            deepLink: `/provider/kyc`,
            variables: {
              kycStatus: "UNDER_REVIEW",
            },
          });
          await notificationPublisherService.publishForAdminsInTx(tx, {
            templateKey: "ADMIN_KYC_STAGE2_PENDING",
            requiredAdminPermission: "KYC_DECIDE_STAGE2",
            idempotencyKey: `kyc:${actionRow.action_id}:stage2_pending:admin`,
            deepLink: `/admin/kyc/${providerId}`,
            variables: {
              providerName: stg1Prov.fullName,
              providerId,
            },
          });
        }

        return {
          reviewId: actionRow.action_id,
          providerId,
          action: actionRow.action,
          verificationStatus: VerificationStatus.UNDER_REVIEW,
          endorsementExpiresAt: actionRow.endorsement_expires_at,
        };
      }

      if (input.decision === "APPROVE_STANDARD") {
        const actionRow = await this.callAppendKycReviewAction(tx, {
          providerId,
          actorAdminProfileId: actor.adminProfileId,
          action: KycActionType.APPROVED_STANDARD,
          serviceId: input.serviceId ?? null,
          reviewerNotes: input.reviewerNotes,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });

        await tx.providerProfile.update({
          where: { id: providerId },
          data: { verificationStatus: VerificationStatus.VERIFIED },
        });

        await tx.providerDocument.updateMany({
          where: {
            providerId,
            deletedAt: null,
            ingestionStatus: DocumentIngestionStatus.CLEAN,
            verificationStatus: VerificationStatus.UNDER_REVIEW,
          },
          data: {
            verificationStatus: VerificationStatus.VERIFIED,
            verifiedAt: dbNow,
          },
        });

        await appendAdminAuditLog(
          {
            adminUserId: actor.userId,
            actorRole: actor.role,
            actionType: "ADMIN_KYC_APPROVED_STANDARD",
            targetEntityType: "PROVIDER_PROFILE",
            targetEntityId: providerId,
            description: `Approved standard-risk KYC for provider ${providerId}`,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            metadata: { reviewId: actionRow.action_id },
          },
          tx
        );

        const stdProv = await tx.providerProfile.findUnique({
          where: { id: providerId },
          select: { userId: true },
        });
        if (stdProv) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: stdProv.userId,
            templateKey: "PROVIDER_KYC_APPROVED",
            idempotencyKey: `kyc:${actionRow.action_id}:approved:provider`,
            deepLink: `/provider/kyc`,
            variables: {
              partnerCode: providerId.slice(0, 8).toUpperCase(),
            },
          });
        }

        return {
          reviewId: actionRow.action_id,
          providerId,
          action: actionRow.action,
          verificationStatus: VerificationStatus.VERIFIED,
        };
      }

      // ACTION_REQUIRED or REJECT
      if (!input.rejectionCode) {
        throw new AppError("Structured rejectionCode is required.", 400, "REJECTION_CODE_REQUIRED");
      }

      const isPermanentReject = input.decision === "REJECT";
      const kycAction = isPermanentReject ? KycActionType.REJECTED : KycActionType.ACTION_REQUIRED;
      const nextStatus = isPermanentReject ? VerificationStatus.REJECTED : VerificationStatus.PENDING;

      const actionRow = await this.callAppendKycReviewAction(tx, {
        providerId,
        actorAdminProfileId: actor.adminProfileId,
        action: kycAction,
        documentId: input.documentId ?? null,
        serviceId: input.serviceId ?? null,
        rejectionCode: input.rejectionCode,
        reviewerNotes: input.reviewerNotes,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      await tx.providerProfile.update({
        where: { id: providerId },
        data: { verificationStatus: nextStatus },
      });

      if (input.documentId) {
        await tx.providerDocument.updateMany({
          where: { id: input.documentId, providerId, deletedAt: null },
          data: {
            verificationStatus: VerificationStatus.REJECTED,
            rejectionReason: `${input.rejectionCode}: ${input.reviewerNotes}`.slice(0, 255),
          },
        });
      }

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: isPermanentReject ? "ADMIN_KYC_REJECTED" : "ADMIN_KYC_ACTION_REQUIRED",
          targetEntityType: "PROVIDER_PROFILE",
          targetEntityId: providerId,
          description: `${kycAction} (${input.rejectionCode}) for provider ${providerId}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            reviewId: actionRow.action_id,
            rejectionCode: input.rejectionCode,
          },
        },
        tx
      );

      const rejKycProv = await tx.providerProfile.findUnique({
        where: { id: providerId },
        select: { userId: true },
      });
      if (rejKycProv) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: rejKycProv.userId,
          templateKey: "PROVIDER_KYC_REJECTED",
          idempotencyKey: `kyc:${actionRow.action_id}:rejected:provider`,
          deepLink: `/provider/kyc`,
          variables: {
            reason: `${input.rejectionCode}: ${input.reviewerNotes}`,
          },
        });
      }

      return {
        reviewId: actionRow.action_id,
        providerId,
        action: actionRow.action,
        verificationStatus: nextStatus,
      };
    });
  }

  /**
   * 6. POST /api/v1/admin/kyc/reviews/:reviewId/endorse
   * Stage 2 independent Four-Eyes final approval.
   */
  public async endorseStage2Review(
    actor: AdminActorContext,
    reviewId: string,
    input: { approverNotes: string; serviceId?: string },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.KYC_DECIDE_STAGE2);

    return prisma.$transaction(async (tx) => {
      const s1Rows = await tx.$queryRaw<
        Array<{
          id: string;
          providerId: string;
          stage1ReviewerId: string;
          action: string;
          endorsementExpiresAt: Date | null;
          createdAt: Date;
          diffSnapshot: Prisma.JsonValue;
        }>
      >`
        SELECT "id", "providerId", "stage1ReviewerId", "action"::text AS action,
               "endorsementExpiresAt", "createdAt", "diffSnapshot"
        FROM public."kyc_review_actions"
        WHERE "id" = ${reviewId}::uuid
      `;

      const s1 = s1Rows[0];
      if (!s1) {
        throw new AppError("Stage 1 review action not found.", 404, "REVIEW_NOT_FOUND");
      }

      if (s1.action !== "ENDORSED_STEP1") {
        throw new AppError("Referenced review is not a Stage 1 endorsement.", 400, "INVALID_STAGE1_REVIEW");
      }

      if (s1.stage1ReviewerId === actor.adminProfileId) {
        throw new AppError(
          "Stage 2 approver cannot be the same administrator who performed Stage 1.",
          403,
          "ANTI_COLLUSION_VIOLATION"
        );
      }

      const providerRows = await tx.$queryRaw<
        Array<{ id: string; userId: string; verificationStatus: VerificationStatus }>
      >`
        SELECT "id", "userId", "verificationStatus"
        FROM public."provider_profiles"
        WHERE "id" = ${s1.providerId}::uuid
        FOR UPDATE
      `;
      const provider = providerRows[0];
      if (!provider) {
        throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
      }

      if (provider.verificationStatus !== VerificationStatus.UNDER_REVIEW) {
        throw new AppError(
          `Provider is not UNDER_REVIEW (current: ${provider.verificationStatus}).`,
          409,
          "INVALID_VERIFICATION_STATE"
        );
      }

      // Check whether any document for this provider was created, modified, or deleted after Stage 1 endorsement
      const mutatedDocs = await tx.providerDocument.findMany({
        where: {
          providerId: s1.providerId,
          OR: [
            { updatedAt: { gt: s1.createdAt } },
            { createdAt: { gt: s1.createdAt } },
            { deletedAt: { gt: s1.createdAt } },
          ],
        },
        select: { id: true },
      });

      if (mutatedDocs.length > 0) {
        throw new AppError(
          "Provider documents were modified after Stage 1 endorsement; endorsement is stale and must be re-reviewed.",
          409,
          "STALE_ENDORSEMENT_DOCUMENTS_CHANGED"
        );
      }

      const dbNow = await this.getDbClockTimestamp(tx);

      const actionRow = await this.callAppendKycReviewAction(tx, {
        providerId: s1.providerId,
        actorAdminProfileId: actor.adminProfileId,
        action: KycActionType.APPROVED_STEP2,
        stage1ActionId: s1.id,
        suppliedStage1ReviewerId: s1.stage1ReviewerId,
        serviceId: input.serviceId ?? null,
        reviewerNotes: input.approverNotes,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      await tx.providerProfile.update({
        where: { id: s1.providerId },
        data: { verificationStatus: VerificationStatus.VERIFIED },
      });

      await tx.providerDocument.updateMany({
        where: {
          providerId: s1.providerId,
          deletedAt: null,
          ingestionStatus: DocumentIngestionStatus.CLEAN,
          verificationStatus: VerificationStatus.UNDER_REVIEW,
        },
        data: {
          verificationStatus: VerificationStatus.VERIFIED,
          verifiedAt: dbNow,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_KYC_STAGE2_APPROVED",
          targetEntityType: "PROVIDER_PROFILE",
          targetEntityId: s1.providerId,
          description: `Stage 2 Four-Eyes approval completed for provider ${s1.providerId}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            stage1ActionId: s1.id,
            stage2ActionId: actionRow.action_id,
          },
        },
        tx
      );

      const stg2Prov = await tx.providerProfile.findUnique({
        where: { id: s1.providerId },
        select: { userId: true },
      });
      if (stg2Prov) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: stg2Prov.userId,
          templateKey: "PROVIDER_KYC_APPROVED",
          idempotencyKey: `kyc:${actionRow.action_id}:stage2_approved:provider`,
          deepLink: `/provider/kyc`,
          variables: {
            partnerCode: s1.providerId.slice(0, 8).toUpperCase(),
          },
        });
      }

      return {
        reviewId: actionRow.action_id,
        stage1ActionId: s1.id,
        providerId: s1.providerId,
        action: actionRow.action,
        verificationStatus: VerificationStatus.VERIFIED,
      };
    });
  }

  /**
   * 7. POST /api/v1/admin/kyc/reviews/:reviewId/reject
   * Stage 2 disagreement / rejection.
   */
  public async rejectStage2Review(
    actor: AdminActorContext,
    reviewId: string,
    input: {
      rejectionCode: KycRejectionCode;
      approverNotes: string;
      permanentReject?: boolean;
    },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.KYC_DECIDE_STAGE2);

    return prisma.$transaction(async (tx) => {
      const s1Rows = await tx.$queryRaw<
        Array<{ id: string; providerId: string; stage1ReviewerId: string; action: string }>
      >`
        SELECT "id", "providerId", "stage1ReviewerId", "action"::text AS action
        FROM public."kyc_review_actions"
        WHERE "id" = ${reviewId}::uuid
      `;
      const s1 = s1Rows[0];
      if (!s1) {
        throw new AppError("Stage 1 review action not found.", 404, "REVIEW_NOT_FOUND");
      }

      const nextStatus = input.permanentReject
        ? VerificationStatus.REJECTED
        : VerificationStatus.PENDING;

      const actionRow = await this.callAppendKycReviewAction(tx, {
        providerId: s1.providerId,
        actorAdminProfileId: actor.adminProfileId,
        action: KycActionType.REJECTED_STEP2,
        stage1ActionId: s1.id,
        suppliedStage1ReviewerId: s1.stage1ReviewerId,
        rejectionCode: input.rejectionCode,
        reviewerNotes: input.approverNotes,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      await tx.providerProfile.update({
        where: { id: s1.providerId },
        data: { verificationStatus: nextStatus },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_KYC_STAGE2_REJECTED",
          targetEntityType: "PROVIDER_PROFILE",
          targetEntityId: s1.providerId,
          description: `Stage 2 KYC rejected (${input.rejectionCode}) for provider ${s1.providerId}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            stage1ActionId: s1.id,
            stage2ActionId: actionRow.action_id,
            rejectionCode: input.rejectionCode,
            permanentReject: Boolean(input.permanentReject),
          },
        },
        tx
      );

      const stg2RejProv = await tx.providerProfile.findUnique({
        where: { id: s1.providerId },
        select: { userId: true },
      });
      if (stg2RejProv) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: stg2RejProv.userId,
          templateKey: "PROVIDER_KYC_REJECTED",
          idempotencyKey: `kyc:${actionRow.action_id}:stage2_rejected:provider`,
          deepLink: `/provider/kyc`,
          variables: {
            reason: `${input.rejectionCode}: ${input.approverNotes}`,
          },
        });
      }

      return {
        reviewId: actionRow.action_id,
        stage1ActionId: s1.id,
        providerId: s1.providerId,
        action: actionRow.action,
        verificationStatus: nextStatus,
      };
    });
  }

  /**
   * 8. POST /api/v1/admin/kyc/reviews/:reviewId/escalate
   */
  public async escalateKycReview(
    actor: AdminActorContext,
    reviewId: string,
    input: { escalationNotes: string },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.KYC_ESCALATE);

    return prisma.$transaction(async (tx) => {
      const targetReview = await tx.kycReviewAction.findUnique({
        where: { id: reviewId },
        select: { id: true, providerId: true },
      });

      if (!targetReview) {
        throw new AppError("Review action not found.", 404, "REVIEW_NOT_FOUND");
      }

      const actionRow = await this.callAppendKycReviewAction(tx, {
        providerId: targetReview.providerId,
        actorAdminProfileId: actor.adminProfileId,
        action: KycActionType.QUEUE_ASSIGNED,
        reviewerNotes: `[ESCALATED] ${input.escalationNotes}`,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        diffSnapshot: { escalatedFromReviewId: targetReview.id },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_KYC_ESCALATED",
          targetEntityType: "KYC_REVIEW_ACTION",
          targetEntityId: targetReview.id,
          description: `Escalated KYC review ${targetReview.id} for provider ${targetReview.providerId}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            providerId: targetReview.providerId,
            escalationActionId: actionRow.action_id,
          },
        },
        tx
      );

      return {
        escalationActionId: actionRow.action_id,
        escalatedFromReviewId: targetReview.id,
        providerId: targetReview.providerId,
      };
    });
  }

  /**
   * 9. Operational Provider Controls: Suspend / Reactivate (never alters verificationStatus or isLegalHold)
   */
  public async suspendProvider(
    actor: AdminActorContext,
    providerId: string,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_SUSPEND);

    return prisma.$transaction(async (tx) => {
      const provider = await tx.providerProfile.findUnique({
        where: { id: providerId },
        select: { id: true, isSuspended: true, verificationStatus: true, isLegalHold: true },
      });

      if (!provider) {
        throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
      }

      if (provider.isSuspended) {
        throw new AppError("Provider is already suspended.", 409, "ALREADY_SUSPENDED");
      }

      const updated = await tx.providerProfile.update({
        where: { id: providerId },
        data: {
          isSuspended: true,
          availability: ProviderAvailability.OFFLINE,
        },
        select: {
          id: true,
          isSuspended: true,
          availability: true,
          verificationStatus: true,
          isLegalHold: true,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_PROVIDER_SUSPENDED",
          targetEntityType: "PROVIDER_PROFILE",
          targetEntityId: providerId,
          description: `Suspended provider ${providerId}: ${reason}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { reason },
        },
        tx
      );

      const suspProv = await tx.providerProfile.findUnique({
        where: { id: providerId },
        select: { userId: true },
      });
      if (suspProv) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: suspProv.userId,
          templateKey: "PROVIDER_ACCOUNT_SUSPENDED",
          idempotencyKey: `provider:${providerId}:suspended:${Date.now()}:provider`,
          deepLink: `/provider/status`,
          variables: { reason },
        });
      }

      return updated;
    });
  }

  public async reactivateProvider(
    actor: AdminActorContext,
    providerId: string,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_REACTIVATE);

    return prisma.$transaction(async (tx) => {
      const provider = await tx.providerProfile.findUnique({
        where: { id: providerId },
        select: { id: true, isSuspended: true },
      });

      if (!provider) {
        throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
      }

      if (!provider.isSuspended) {
        throw new AppError("Provider is not suspended.", 409, "NOT_SUSPENDED");
      }

      const updated = await tx.providerProfile.update({
        where: { id: providerId },
        data: { isSuspended: false },
        select: {
          id: true,
          isSuspended: true,
          availability: true,
          verificationStatus: true,
          isLegalHold: true,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_PROVIDER_REACTIVATED",
          targetEntityType: "PROVIDER_PROFILE",
          targetEntityId: providerId,
          description: `Reactivated provider ${providerId}: ${reason}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { reason },
        },
        tx
      );

      const reactProv = await tx.providerProfile.findUnique({
        where: { id: providerId },
        select: { userId: true },
      });
      if (reactProv) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: reactProv.userId,
          templateKey: "PROVIDER_ACCOUNT_REACTIVATED",
          idempotencyKey: `provider:${providerId}:reactivated:${Date.now()}:provider`,
          deepLink: `/provider/status`,
          variables: { note: reason },
        });
      }

      return updated;
    });
  }

  public async setProviderLegalHold(
    actor: AdminActorContext,
    providerId: string,
    hold: boolean,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.KYC_LEGAL_HOLD_MANAGE);

    return prisma.$transaction(async (tx) => {
      const provider = await tx.providerProfile.findUnique({
        where: { id: providerId },
        select: { id: true, isLegalHold: true },
      });

      if (!provider) {
        throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
      }

      const kycAction = hold ? KycActionType.LEGAL_HOLD_APPLIED : KycActionType.LEGAL_HOLD_REMOVED;

      await this.callAppendKycReviewAction(tx, {
        providerId,
        actorAdminProfileId: actor.adminProfileId,
        action: kycAction,
        reviewerNotes: reason,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      const updated = await tx.providerProfile.update({
        where: { id: providerId },
        data: { isLegalHold: hold },
        select: {
          id: true,
          isLegalHold: true,
          isSuspended: true,
          verificationStatus: true,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: hold ? "ADMIN_LEGAL_HOLD_APPLIED" : "ADMIN_LEGAL_HOLD_REMOVED",
          targetEntityType: "PROVIDER_PROFILE",
          targetEntityId: providerId,
          description: `${kycAction} for provider ${providerId}: ${reason}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { reason, isLegalHold: hold },
        },
        tx
      );

      return updated;
    });
  }
}

export const adminKycService = new AdminKycService();
