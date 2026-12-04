import crypto from "crypto";
import {
  ComplaintVisibility,
  DocumentIngestionStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { AppError } from "../types";
import { storageService } from "./storage/storage.service";
import { malwareScanner } from "./scanner/scanner.service";
import {
  ALLOWED_MIME_TYPES,
  AllowedMimeType,
  canonicalizeSha256,
  computeSha256,
  validateMagicBytes,
} from "../utils/file-validator";
import {
  recordComplaintActivity,
  TERMINAL_COMPLAINT_STATUSES,
} from "./complaint-lifecycle.service";

const COMPLAINT_EVIDENCE_MIN_BYTES = 1024; // 1 KB

export class ComplaintEvidenceService {
  public async requestUploadIntent(
    actor: { userId: string; role: "CUSTOMER" | "PROVIDER"; providerId?: string },
    complaintId: string,
    input: { mimeType: string; fileSizeBytes: number; caption?: string }
  ) {
    const complaint = await prisma.complaint.findUnique({
      where: { id: complaintId },
      select: {
        id: true,
        customerId: true,
        providerId: true,
        status: true,
      },
    });

    if (!complaint) {
      throw new AppError("Complaint not found.", 404, "COMPLAINT_NOT_FOUND");
    }

    if (actor.role === "CUSTOMER" && complaint.customerId !== actor.userId) {
      throw new AppError("Access denied to this complaint.", 403, "FORBIDDEN");
    }

    if (actor.role === "PROVIDER" && complaint.providerId !== actor.providerId) {
      throw new AppError("Access denied to this complaint.", 403, "FORBIDDEN");
    }

    if (TERMINAL_COMPLAINT_STATUSES.has(complaint.status)) {
      throw new AppError(
        `Evidence cannot be uploaded when complaint is in status ${complaint.status}.`,
        409,
        "COMPLAINT_CLOSED_OR_RESOLVED"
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
    if (input.fileSizeBytes < COMPLAINT_EVIDENCE_MIN_BYTES || input.fileSizeBytes > maxSize) {
      throw new AppError(
        `Evidence file size must be between ${COMPLAINT_EVIDENCE_MIN_BYTES} and ${maxSize} bytes.`,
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
    const storageKey = `complaints/evidence/${complaintId}/${actor.role.toLowerCase()}/${Date.now()}_${crypto.randomBytes(8).toString("hex")}.${ext}`;

    const evidence = await prisma.complaintEvidence.create({
      data: {
        complaintId,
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
        complaintId: true,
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

  public async confirmUpload(
    actor: { userId: string; role: "CUSTOMER" | "PROVIDER"; providerId?: string },
    complaintId: string,
    evidenceId: string,
    expectedChecksumSha256?: string
  ) {
    const evidence = await prisma.complaintEvidence.findUnique({
      where: { id: evidenceId },
      include: {
        complaint: {
          select: { id: true, customerId: true, providerId: true, status: true },
        },
      },
    });

    if (!evidence || evidence.complaintId !== complaintId || evidence.deletedAt) {
      throw new AppError("Complaint evidence not found.", 404, "EVIDENCE_NOT_FOUND");
    }

    if (evidence.uploadedByUserId !== actor.userId || evidence.uploaderRole !== actor.role) {
      throw new AppError("Access denied to this complaint evidence.", 403, "FORBIDDEN");
    }

    if (actor.role === "CUSTOMER" && evidence.complaint.customerId !== actor.userId) {
      throw new AppError("Access denied to this complaint.", 403, "FORBIDDEN");
    }
    if (actor.role === "PROVIDER" && evidence.complaint.providerId !== actor.providerId) {
      throw new AppError("Access denied to this complaint.", 403, "FORBIDDEN");
    }

    if (evidence.ingestionStatus === DocumentIngestionStatus.CLEAN) {
      return {
        id: evidence.id,
        complaintId: evidence.complaintId,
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

    if (
      buffer.length < COMPLAINT_EVIDENCE_MIN_BYTES ||
      buffer.length > env.KYC_DOCUMENT_MAX_SIZE_BYTES
    ) {
      await prisma.complaintEvidence.update({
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
      await prisma.complaintEvidence.update({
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
      const canonicalExpected = canonicalizeSha256(expectedChecksumSha256);
      if (canonicalExpected !== computedSha) {
        await prisma.complaintEvidence.update({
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

    await prisma.complaintEvidence.update({
      where: { id: evidence.id },
      data: { ingestionStatus: DocumentIngestionStatus.SCANNING },
    });

    const scanResult = await malwareScanner.scanBuffer(buffer);
    const now = new Date();

    if (!scanResult.isClean) {
      await prisma.complaintEvidence.update({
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

    return prisma.$transaction(async (tx) => {
      const updated = await tx.complaintEvidence.update({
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
          complaintId: true,
          uploaderRole: true,
          mimeType: true,
          fileSizeBytes: true,
          checksumSha256: true,
          ingestionStatus: true,
          scannedAt: true,
          caption: true,
        },
      });

      await recordComplaintActivity(tx, {
        complaintId,
        actorUserId: actor.userId,
        actorType: actor.role,
        actionType:
          actor.role === "CUSTOMER"
            ? "CUSTOMER_EVIDENCE_UPLOADED"
            : "PROVIDER_EVIDENCE_UPLOADED",
        visibility: ComplaintVisibility.PUBLIC_CASE,
        message: `${actor.role} uploaded verified complaint evidence`,
        metadata: { evidenceId: updated.id, mimeType: updated.mimeType },
      });

      return updated;
    });
  }

  public async getSecureViewUrl(
    actor: { userId: string; role: "CUSTOMER" | "PROVIDER" | "ADMIN"; providerId?: string },
    complaintId: string,
    evidenceId: string
  ) {
    const evidence = await prisma.complaintEvidence.findUnique({
      where: { id: evidenceId },
      include: {
        complaint: {
          select: { id: true, customerId: true, providerId: true },
        },
      },
    });

    if (!evidence || evidence.complaintId !== complaintId || evidence.deletedAt) {
      throw new AppError("Complaint evidence not found.", 404, "EVIDENCE_NOT_FOUND");
    }

    if (actor.role === "CUSTOMER" && evidence.complaint.customerId !== actor.userId) {
      throw new AppError("Access denied to complaint evidence.", 403, "FORBIDDEN");
    }

    if (actor.role === "PROVIDER" && evidence.complaint.providerId !== actor.providerId) {
      throw new AppError("Access denied to complaint evidence.", 403, "FORBIDDEN");
    }

    if (evidence.ingestionStatus !== DocumentIngestionStatus.CLEAN) {
      throw new AppError(
        "Complaint evidence is not available until malware scanning passes.",
        409,
        "EVIDENCE_NOT_CLEAN"
      );
    }

    const viewUrl = await storageService.generatePresignedDownloadUrl(evidence.storageKey, 300);

    return {
      evidenceId: evidence.id,
      complaintId: evidence.complaintId,
      uploaderRole: evidence.uploaderRole,
      mimeType: evidence.mimeType,
      caption: evidence.caption,
      viewUrl,
      expiresInSeconds: 300,
    };
  }
}

export const complaintEvidenceService = new ComplaintEvidenceService();
