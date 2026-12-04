import crypto from "crypto";
import {
  DocumentIngestionStatus,
  IntegrityReportCategory,
  IntegrityReporterRole,
  IntegrityReportStatus,
  Prisma,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { AppError } from "../types";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { AdminActorContext, PaginationQuery } from "./admin-directory.service";
import { RequestMeta } from "./admin-auth.service";
import { appendAdminAuditLog } from "./admin-audit.service";
import { storageService } from "./storage/storage.service";
import { malwareScanner } from "./scanner/scanner.service";
import {
  ALLOWED_MIME_TYPES,
  AllowedMimeType,
  canonicalizeSha256,
  computeSha256,
  validateMagicBytes,
} from "../utils/file-validator";
import { integritySignalService } from "./integrity-signal.service";
import { notificationPublisherService } from "./notifications";

const REPORT_EVIDENCE_MIN_BYTES = 1024;

function isUniqueConstraintError(err: unknown): boolean {
  return (
    Boolean(err) &&
    typeof err === "object" &&
    (err as { code?: string }).code === "P2002"
  );
}

function generateReportReference(): string {
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `KC-INT-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

export class IntegrityReportService {
  /**
   * Creates an integrity report from a Customer, Provider, or Admin.
   * Never automatically modifies booking status, financial ledger, or provider suspension.
   */
  public async createReport(input: {
    actorUserId: string;
    reporterRole: IntegrityReporterRole;
    providerId?: string;
    adminActor?: AdminActorContext;
    meta?: RequestMeta;
    bookingId: string;
    category: IntegrityReportCategory;
    description: string;
    idempotencyKey?: string;
  }) {
    if (input.reporterRole === IntegrityReporterRole.ADMIN) {
      if (!input.adminActor) {
        throw new AppError("Admin actor context is required.", 403, "FORBIDDEN");
      }
      assertAdminPermission(input.adminActor, AdminPermission.INTEGRITY_INVESTIGATE);
    }

    if (input.idempotencyKey) {
      const existing = await prisma.integrityReport.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existing) {
        if (
          existing.reporterUserId !== input.actorUserId ||
          existing.bookingId !== input.bookingId ||
          existing.category !== input.category
        ) {
          throw new AppError(
            "Idempotency key has already been used for a different integrity report.",
            409,
            "IDEMPOTENCY_KEY_CONFLICT"
          );
        }
        return existing;
      }
    }

    try {
      return await prisma.$transaction(async (tx) => {
        const booking = await tx.booking.findUnique({
          where: { id: input.bookingId },
          select: {
            id: true,
            customerId: true,
            providerId: true,
            assignments: input.providerId
              ? { where: { providerId: input.providerId }, select: { id: true } }
              : false,
          },
        });

        if (!booking) {
          throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
        }

        if (
          input.reporterRole === IntegrityReporterRole.CUSTOMER &&
          booking.customerId !== input.actorUserId
        ) {
          throw new AppError("Access denied to report on this booking.", 403, "FORBIDDEN");
        }

        if (input.reporterRole === IntegrityReporterRole.PROVIDER) {
          const hasRelation =
            Boolean(input.providerId && booking.providerId === input.providerId) ||
            (Array.isArray(booking.assignments) && booking.assignments.length > 0);
          if (!hasRelation) {
            throw new AppError(
              "Only assigned or previously assigned providers can file an integrity report for this booking.",
              403,
              "FORBIDDEN"
            );
          }
        }

        const existingActive = await tx.integrityReport.findFirst({
          where: {
            bookingId: input.bookingId,
            reporterUserId: input.actorUserId,
            category: input.category,
            status: {
              notIn: [IntegrityReportStatus.RESOLVED, IntegrityReportStatus.DISMISSED],
            },
          },
          select: { id: true },
        });

        if (existingActive) {
          throw new AppError(
            "An active integrity report for this booking and category already exists from you.",
            409,
            "DUPLICATE_INTEGRITY_REPORT"
          );
        }

        const report = await tx.integrityReport.create({
          data: {
            reportReference: generateReportReference(),
            bookingId: booking.id,
            reporterUserId: input.actorUserId,
            reporterRole: input.reporterRole,
            customerId: booking.customerId,
            providerId: booking.providerId ?? input.providerId ?? null,
            category: input.category,
            description: input.description,
            status: IntegrityReportStatus.SUBMITTED,
            idempotencyKey: input.idempotencyKey ?? null,
          },
        });

        await integritySignalService.evaluateIntegrityReportSignal(tx, {
          reportId: report.id,
          bookingId: report.bookingId,
          providerId: report.providerId,
          customerId: report.customerId,
          category: report.category,
          reporterRole: report.reporterRole,
        });

        if (input.reporterRole === IntegrityReporterRole.ADMIN && input.adminActor) {
          await appendAdminAuditLog(
            {
              adminUserId: input.adminActor.userId,
              actorRole: input.adminActor.role,
              actionType: "ADMIN_INTEGRITY_REPORT_CREATED",
              targetEntityType: "INTEGRITY_REPORT",
              targetEntityId: report.id,
              description: `Admin filed integrity report ${report.reportReference} (${report.category})`,
              ipAddress: input.meta?.ipAddress,
              userAgent: input.meta?.userAgent,
              metadata: { bookingId: report.bookingId, category: report.category },
            },
            tx
          );
        }

        await notificationPublisherService.publishForAdminsInTx(tx, {
          templateKey: "ADMIN_INTEGRITY_REPORT_SUBMITTED",
          requiredAdminPermission: "INTEGRITY_REPORTS_READ",
          bookingId: report.bookingId,
          idempotencyKey: `integrity_report:${report.id}:submitted:admin`,
          deepLink: `/admin/integrity/reports/${report.id}`,
          variables: {
            reportCode: report.reportReference,
            signalType: String(report.category),
          },
        });

        return {
          id: report.id,
          reportReference: report.reportReference,
          bookingId: report.bookingId,
          reporterRole: report.reporterRole,
          category: report.category,
          status: report.status,
          description: report.description,
          createdAt: report.createdAt,
        };
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AppError(
          "An active integrity report for this booking and category already exists.",
          409,
          "DUPLICATE_INTEGRITY_REPORT"
        );
      }
      throw err;
    }
  }

  public async listMyReports(actorUserId: string, query: PaginationQuery) {
    const where: Prisma.IntegrityReportWhereInput = { reporterUserId: actorUserId };
    const [items, total] = await Promise.all([
      prisma.integrityReport.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          reportReference: true,
          bookingId: true,
          reporterRole: true,
          category: true,
          status: true,
          description: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.integrityReport.count({ where }),
    ]);

    return { items, total, page: query.page, limit: query.limit };
  }

  public async getMyReport(actorUserId: string, reportId: string) {
    const report = await prisma.integrityReport.findUnique({
      where: { id: reportId },
      select: {
        id: true,
        reportReference: true,
        bookingId: true,
        reporterUserId: true,
        reporterRole: true,
        category: true,
        status: true,
        description: true,
        createdAt: true,
        updatedAt: true,
        evidence: {
          where: { deletedAt: null },
          orderBy: { createdAt: "asc" },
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
      },
    });

    if (!report) {
      throw new AppError("Integrity report not found.", 404, "INTEGRITY_REPORT_NOT_FOUND");
    }
    if (report.reporterUserId !== actorUserId) {
      throw new AppError("Access denied to this integrity report.", 403, "FORBIDDEN");
    }

    return {
      id: report.id,
      reportReference: report.reportReference,
      bookingId: report.bookingId,
      reporterRole: report.reporterRole,
      category: report.category,
      status: report.status,
      description: report.description,
      evidence: report.evidence,
      createdAt: report.createdAt,
      updatedAt: report.updatedAt,
    };
  }

  public async requestEvidenceUploadIntent(
    actor: { userId: string; role: "CUSTOMER" | "PROVIDER" },
    reportId: string,
    input: { mimeType: string; fileSizeBytes: number; caption?: string }
  ) {
    const report = await prisma.integrityReport.findUnique({
      where: { id: reportId },
      select: { id: true, reporterUserId: true, reporterRole: true, status: true },
    });

    if (!report) {
      throw new AppError("Integrity report not found.", 404, "INTEGRITY_REPORT_NOT_FOUND");
    }
    if (report.reporterUserId !== actor.userId || report.reporterRole !== actor.role) {
      throw new AppError("Access denied to upload evidence to this report.", 403, "FORBIDDEN");
    }
    if (
      report.status === IntegrityReportStatus.RESOLVED ||
      report.status === IntegrityReportStatus.DISMISSED
    ) {
      throw new AppError(
        `Evidence cannot be uploaded when report is in status ${report.status}.`,
        409,
        "REPORT_CLOSED"
      );
    }

    if (!ALLOWED_MIME_TYPES.includes(input.mimeType as AllowedMimeType)) {
      throw new AppError(
        "Unsupported evidence file type. Allowed: JPEG, PNG, PDF.",
        400,
        "UNSUPPORTED_FILE_TYPE"
      );
    }

    const maxSize = env.KYC_DOCUMENT_MAX_SIZE_BYTES;
    if (input.fileSizeBytes < REPORT_EVIDENCE_MIN_BYTES || input.fileSizeBytes > maxSize) {
      throw new AppError(
        `Evidence file size must be between ${REPORT_EVIDENCE_MIN_BYTES} and ${maxSize} bytes.`,
        400,
        "INVALID_FILE_SIZE"
      );
    }

    const ext =
      input.mimeType === "application/pdf"
        ? "pdf"
        : input.mimeType === "image/png"
          ? "png"
          : "jpg";
    const storageKey = `integrity/evidence/${reportId}/${actor.role.toLowerCase()}/${Date.now()}_${crypto.randomBytes(8).toString("hex")}.${ext}`;

    const evidence = await prisma.integrityReportEvidence.create({
      data: {
        reportId,
        uploadedByUserId: actor.userId,
        uploaderRole: actor.role,
        storageKey,
        fileSizeBytes: input.fileSizeBytes,
        mimeType: input.mimeType,
        ingestionStatus: DocumentIngestionStatus.UPLOAD_PENDING,
        caption: input.caption ?? null,
      },
      select: {
        id: true,
        reportId: true,
        uploaderRole: true,
        mimeType: true,
        fileSizeBytes: true,
        ingestionStatus: true,
        caption: true,
        createdAt: true,
      },
    });

    const uploadIntent = await storageService.generatePresignedUploadUrl({
      objectKey: storageKey,
      contentType: input.mimeType,
      contentLength: input.fileSizeBytes,
      expiresInSeconds: env.PRESIGNED_URL_TTL_SECONDS,
    });

    return {
      evidence,
      uploadUrl: uploadIntent.uploadUrl,
      expiresInSeconds: uploadIntent.expiresInSeconds,
      method: uploadIntent.method,
      headers: uploadIntent.headers,
    };
  }

  public async confirmEvidenceUpload(
    actor: { userId: string; role: "CUSTOMER" | "PROVIDER" },
    reportId: string,
    evidenceId: string,
    expectedChecksumSha256?: string
  ) {
    const evidence = await prisma.integrityReportEvidence.findUnique({
      where: { id: evidenceId },
      include: { report: { select: { id: true, reporterUserId: true } } },
    });

    if (!evidence || evidence.reportId !== reportId || evidence.deletedAt) {
      throw new AppError("Integrity report evidence not found.", 404, "EVIDENCE_NOT_FOUND");
    }
    if (evidence.uploadedByUserId !== actor.userId || evidence.uploaderRole !== actor.role) {
      throw new AppError("Access denied to this report evidence.", 403, "FORBIDDEN");
    }

    if (evidence.ingestionStatus === DocumentIngestionStatus.CLEAN) {
      return {
        id: evidence.id,
        reportId: evidence.reportId,
        ingestionStatus: evidence.ingestionStatus,
        checksumSha256: evidence.checksumSha256,
        scannedAt: evidence.scannedAt,
      };
    }

    const buffer = await storageService.getObjectBuffer(evidence.storageKey);
    if (!buffer || buffer.length === 0) {
      throw new AppError(
        "Uploaded evidence object not found in private storage.",
        409,
        "EVIDENCE_OBJECT_MISSING"
      );
    }

    if (buffer.length < REPORT_EVIDENCE_MIN_BYTES || buffer.length > env.KYC_DOCUMENT_MAX_SIZE_BYTES) {
      await prisma.integrityReportEvidence.update({
        where: { id: evidence.id },
        data: {
          ingestionStatus: DocumentIngestionStatus.REJECTED,
          scanResult: "INVALID_FILE_SIZE",
          scannedAt: new Date(),
        },
      });
      throw new AppError("Uploaded evidence size is out of allowed bounds.", 400, "INVALID_FILE_SIZE");
    }

    const magicCheck = validateMagicBytes(buffer, evidence.mimeType);
    if (!magicCheck.isValid) {
      await prisma.integrityReportEvidence.update({
        where: { id: evidence.id },
        data: {
          ingestionStatus: DocumentIngestionStatus.REJECTED,
          scanResult: "MAGIC_BYTES_MISMATCH",
          scannedAt: new Date(),
        },
      });
      throw new AppError(
        "Uploaded file signature does not match declared MIME type.",
        400,
        "INVALID_FILE_SIGNATURE"
      );
    }

    const computedSha = computeSha256(buffer);
    if (expectedChecksumSha256) {
      const expected = canonicalizeSha256(expectedChecksumSha256);
      if (expected !== computedSha) {
        await prisma.integrityReportEvidence.update({
          where: { id: evidence.id },
          data: {
            ingestionStatus: DocumentIngestionStatus.REJECTED,
            scanResult: "CHECKSUM_MISMATCH",
            scannedAt: new Date(),
          },
        });
        throw new AppError("Evidence checksum verification failed.", 400, "CHECKSUM_MISMATCH");
      }
    }

    await prisma.integrityReportEvidence.update({
      where: { id: evidence.id },
      data: { ingestionStatus: DocumentIngestionStatus.SCANNING },
    });

    const scanResult = await malwareScanner.scanBuffer(buffer);
    const now = new Date();
    if (!scanResult.isClean) {
      await prisma.integrityReportEvidence.update({
        where: { id: evidence.id },
        data: {
          ingestionStatus: DocumentIngestionStatus.REJECTED,
          scanResult: `INFECTED:${scanResult.virusName ?? "MALWARE"}`,
          scannedAt: now,
        },
      });
      throw new AppError(
        "Evidence file failed malware security scanning and was quarantined.",
        422,
        "MALWARE_DETECTED"
      );
    }

    return prisma.integrityReportEvidence.update({
      where: { id: evidence.id },
      data: {
        fileSizeBytes: buffer.length,
        checksumSha256: computedSha,
        ingestionStatus: DocumentIngestionStatus.CLEAN,
        scanResult: "CLEAN",
        scannedAt: now,
      },
      select: {
        id: true,
        reportId: true,
        ingestionStatus: true,
        checksumSha256: true,
        scannedAt: true,
      },
    });
  }

  public async getEvidenceViewUrl(
    actor:
      | { role: "CUSTOMER" | "PROVIDER"; userId: string }
      | { role: "ADMIN"; adminActor: AdminActorContext },
    reportId: string,
    evidenceId: string
  ) {
    if (actor.role === "ADMIN") {
      assertAdminPermission(actor.adminActor, AdminPermission.INTEGRITY_REPORTS_READ);
    }

    const evidence = await prisma.integrityReportEvidence.findUnique({
      where: { id: evidenceId },
      include: {
        report: { select: { id: true, reporterUserId: true } },
      },
    });

    if (!evidence || evidence.reportId !== reportId || evidence.deletedAt) {
      throw new AppError("Integrity report evidence not found.", 404, "EVIDENCE_NOT_FOUND");
    }

    if (actor.role !== "ADMIN" && evidence.report.reporterUserId !== actor.userId) {
      throw new AppError("Access denied to this evidence file.", 403, "FORBIDDEN");
    }

    if (evidence.ingestionStatus !== DocumentIngestionStatus.CLEAN) {
      throw new AppError(
        "Evidence cannot be viewed until malware scanning is CLEAN.",
        409,
        "EVIDENCE_NOT_CLEAN"
      );
    }

    const viewUrl = await storageService.generatePresignedDownloadUrl(
      evidence.storageKey,
      env.PRESIGNED_URL_TTL_SECONDS
    );

    return {
      evidenceId: evidence.id,
      mimeType: evidence.mimeType,
      viewUrl,
      expiresInSeconds: env.PRESIGNED_URL_TTL_SECONDS,
    };
  }

  public async listAdminReports(
    actor: AdminActorContext,
    query: PaginationQuery & {
      status?: IntegrityReportStatus;
      category?: IntegrityReportCategory;
      providerId?: string;
      bookingId?: string;
    }
  ) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_REPORTS_READ);

    const where: Prisma.IntegrityReportWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.providerId ? { providerId: query.providerId } : {}),
      ...(query.bookingId ? { bookingId: query.bookingId } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.integrityReport.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          reportReference: true,
          bookingId: true,
          reporterRole: true,
          providerId: true,
          category: true,
          status: true,
          caseId: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { evidence: true } },
        },
      }),
      prisma.integrityReport.count({ where }),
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

  public async getAdminReport(actor: AdminActorContext, reportId: string) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_REPORTS_READ);

    const report = await prisma.integrityReport.findUnique({
      where: { id: reportId },
      include: {
        booking: {
          select: {
            id: true,
            bookingReference: true,
            status: true,
            pricingModelSnapshot: true,
          },
        },
        provider: {
          select: {
            id: true,
            fullName: true,
            isSuspended: true,
            integrityRestrictedUntil: true,
          },
        },
        evidence: {
          where: { deletedAt: null },
          select: {
            id: true,
            uploaderRole: true,
            mimeType: true,
            fileSizeBytes: true,
            checksumSha256: true,
            ingestionStatus: true,
            caption: true,
            isLegalHold: true,
            createdAt: true,
          },
        },
        integrityCase: {
          select: {
            id: true,
            caseNumber: true,
            status: true,
            decisionOutcome: true,
          },
        },
      },
    });

    if (!report) {
      throw new AppError("Integrity report not found.", 404, "INTEGRITY_REPORT_NOT_FOUND");
    }

    return report;
  }
}

export const integrityReportService = new IntegrityReportService();
