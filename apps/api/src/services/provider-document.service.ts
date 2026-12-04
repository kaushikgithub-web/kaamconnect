import crypto from "crypto";
import {
  DocumentType,
  DocumentIngestionStatus,
  VerificationStatus,
  BookingStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { storageService } from "./storage/storage.service";
import { malwareScanner } from "./scanner/scanner.service";
import {
  validateMagicBytes,
  computeSha256,
  canonicalizeSha256,
  sanitizeMaskedId,
  ALLOWED_MIME_TYPES,
  AllowedMimeType,
} from "../utils/file-validator";
import { AppError } from "../types";
import { logger } from "../config/logger";
import { env } from "../config/env";

export interface RequestUploadIntentInput {
  documentType: DocumentType;
  fileSizeBytes: number;
  mimeType: string;
  documentNumberMasked?: string | null;
}

export interface ConfirmUploadInput {
  documentId: string;
  documentNumberMasked?: string | null;
}

export class ProviderDocumentService {
  /**
   * 1. Request Upload Intent
   * Validates size bounds and MIME type, issues a short-lived presigned upload URL (15m TTL),
   * and initializes/updates a ProviderDocument record in UPLOAD_PENDING status.
   */
  async requestUploadIntent(providerId: string, input: RequestUploadIntentInput) {
    // 1. Verify provider profile exists
    const provider = await prisma.providerProfile.findUnique({
      where: { id: providerId },
    });
    if (!provider) {
      throw new AppError(
        "Provider profile not found.",
        404,
        "PROVIDER_NOT_FOUND"
      );
    }

    // 2. Aadhaar Document Privacy Guard:
    // Until an automated OCR and visual redaction masking pipeline is integrated to reliably guarantee
    // that uploaded image/PDF binaries contain only masked numbers (and not raw 12-digit numbers),
    // Aadhaar document uploads are disabled. Providers must upload alternative government IDs.
    if (
      input.documentType === DocumentType.AADHAAR_CARD_FRONT ||
      input.documentType === DocumentType.AADHAAR_CARD_BACK
    ) {
      throw new AppError(
        "Aadhaar document uploads are currently disabled pending automated visual masking verification. Please upload an alternative government-issued identity document (PAN Card, Voter ID, Driving License, or Passport).",
        400,
        "AADHAAR_UPLOAD_DISABLED"
      );
    }

    // 3. Validate MIME type
    if (!ALLOWED_MIME_TYPES.includes(input.mimeType as AllowedMimeType)) {
      throw new AppError(
        `Unsupported file type: ${input.mimeType}. Allowed formats: JPEG, PNG, PDF.`,
        400,
        "UNSUPPORTED_FILE_TYPE"
      );
    }

    // PROFILE_SELFIE must be an image (never PDF)
    if (input.documentType === DocumentType.PROFILE_SELFIE && input.mimeType === "application/pdf") {
      throw new AppError(
        "Profile selfie must be an image (JPEG or PNG), not a PDF document.",
        400,
        "UNSUPPORTED_FILE_TYPE"
      );
    }

    // 3. Validate file size bounds
    const minSize = input.documentType === DocumentType.PROFILE_SELFIE ? 10240 : env.KYC_DOCUMENT_MIN_SIZE_BYTES;
    const maxSize = env.KYC_DOCUMENT_MAX_SIZE_BYTES;

    if (input.fileSizeBytes > maxSize) {
      throw new AppError(
        `File size (${input.fileSizeBytes} bytes) exceeds maximum ceiling of ${maxSize} bytes (5 MB).`,
        400,
        "FILE_TOO_LARGE"
      );
    }

    if (input.fileSizeBytes < minSize) {
      throw new AppError(
        `File size (${input.fileSizeBytes} bytes) is below minimum threshold of ${minSize} bytes.`,
        400,
        "FILE_TOO_SMALL"
      );
    }

    // 4. Sanitize masked identity identifier (prohibits raw 12-digit Aadhaar)
    let sanitizedMaskedNumber: string | null = null;
    try {
      sanitizedMaskedNumber = sanitizeMaskedId(input.documentNumberMasked);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Invalid masked identity identifier.";
      throw new AppError(msg, 400, "UNMASKED_AADHAAR_PROHIBITED");
    }

    // 5. Generate secure private object key
    // Pattern: kyc/quarantine/<providerId>/<docType>/<timestamp>_<randomHex>.<ext>
    const ext = input.mimeType === "application/pdf" ? "pdf" : input.mimeType === "image/png" ? "png" : "jpg";
    const objectKey = `kyc/quarantine/${providerId}/${input.documentType}/${Date.now()}_${crypto.randomBytes(8).toString("hex")}.${ext}`;

    // 6. Generate presigned upload URL with exact Content-Length enforcement
    const presigned = await storageService.generatePresignedUploadUrl({
      objectKey,
      contentType: input.mimeType,
      contentLength: input.fileSizeBytes,
      expiresInSeconds: env.PRESIGNED_URL_TTL_SECONDS,
    });

    // 7. Check if an active (non-deleted) document of this type exists for this provider
    const existingDoc = await prisma.providerDocument.findFirst({
      where: {
        providerId,
        documentType: input.documentType,
        deletedAt: null,
      },
    });

    // Invariant: Provider cannot overwrite or replace an approved VERIFIED document without audit
    if (existingDoc && existingDoc.verificationStatus === VerificationStatus.VERIFIED) {
      throw new AppError(
        "This KYC document has already been verified and approved by administration. Modification requires operational review.",
        403,
        "VERIFIED_DOCUMENT_IMMUTABLE"
      );
    }

    let documentRecord;
    if (existingDoc) {
      documentRecord = await prisma.providerDocument.update({
        where: { id: existingDoc.id },
        data: {
          storageKey: objectKey,
          fileUrl: objectKey, // Stored as private key, not public URL
          fileSizeBytes: input.fileSizeBytes,
          mimeType: input.mimeType,
          documentNumberMasked: sanitizedMaskedNumber || existingDoc.documentNumberMasked,
          ingestionStatus: DocumentIngestionStatus.UPLOAD_PENDING,
          verificationStatus: VerificationStatus.PENDING,
          rejectionReason: null,
          scanResult: null,
          scannedAt: null,
        },
      });
    } else {
      documentRecord = await prisma.providerDocument.create({
        data: {
          providerId,
          documentType: input.documentType,
          storageKey: objectKey,
          fileUrl: objectKey,
          fileSizeBytes: input.fileSizeBytes,
          mimeType: input.mimeType,
          documentNumberMasked: sanitizedMaskedNumber,
          ingestionStatus: DocumentIngestionStatus.UPLOAD_PENDING,
          verificationStatus: VerificationStatus.PENDING,
        },
      });
    }

    // 8. Audit log event (never log raw numbers, binary content, or signed URLs)
    logger.info({
      event: "DOCUMENT_UPLOAD_INTENT",
      providerId,
      documentId: documentRecord.id,
      documentType: input.documentType,
      fileSizeBytes: input.fileSizeBytes,
      mimeType: input.mimeType,
    });

    return {
      documentId: documentRecord.id,
      documentType: documentRecord.documentType,
      uploadUrl: presigned.uploadUrl,
      method: presigned.method,
      headers: presigned.headers,
      objectKey,
      expiresInSeconds: presigned.expiresInSeconds,
      ingestionStatus: documentRecord.ingestionStatus,
    };
  }

  /**
   * 2. Confirm KYC Document Upload
   * Executes mandatory 6-step independent validation pipeline:
   * 1. Intent & ownership assert
   * 2. Cloud HeadObject metadata query
   * 3. Sizing validation (actual vs declared)
   * 4. Magic-number binary signature inspection
   * 5. SHA-256 cryptographic checksum calculation
   * 6. Malware scanning (fail-closed) & quarantine/clean promotion
   */
  async confirmUpload(providerId: string, input: ConfirmUploadInput) {
    // 1. Fetch document and assert ownership
    const doc = await prisma.providerDocument.findUnique({
      where: { id: input.documentId },
    });

    if (!doc || doc.deletedAt !== null) {
      throw new AppError("KYC document record not found.", 404, "DOCUMENT_NOT_FOUND");
    }

    if (doc.providerId !== providerId) {
      throw new AppError(
        "Access denied. You do not own this document.",
        403,
        "FORBIDDEN"
      );
    }

    // Idempotent retry check: if already CLEAN, return existing verified document record
    if (doc.ingestionStatus === DocumentIngestionStatus.CLEAN) {
      return {
        id: doc.id,
        documentType: doc.documentType,
        documentNumberMasked: doc.documentNumberMasked,
        fileSizeBytes: doc.fileSizeBytes,
        mimeType: doc.mimeType,
        checksumSha256: doc.checksumSha256,
        ingestionStatus: doc.ingestionStatus,
        verificationStatus: doc.verificationStatus,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
      };
    }

    // Confirmation is valid for initial UPLOAD_PENDING or retrying a previously QUARANTINED file
    if (
      doc.ingestionStatus !== DocumentIngestionStatus.UPLOAD_PENDING &&
      doc.ingestionStatus !== DocumentIngestionStatus.QUARANTINED
    ) {
      throw new AppError(
        `Document upload cannot be confirmed in current status: ${doc.ingestionStatus}.`,
        400,
        "INVALID_INGESTION_STATUS"
      );
    }

    if (!doc.storageKey) {
      throw new AppError("Document storage key is missing.", 500, "STORAGE_KEY_MISSING");
    }

    // 2. Query storage for uploaded object metadata (HeadObject)
    // Support retry where object may have already transitioned to clean storage in prior attempt
    let activeKey = doc.storageKey;
    let metadata = await storageService.getObjectMetadata(activeKey);
    const cleanKey = doc.storageKey.replace("kyc/quarantine/", "kyc/clean/");

    if (!metadata) {
      const cleanMeta = await storageService.getObjectMetadata(cleanKey);
      if (
        cleanMeta &&
        cleanMeta.contentLength === doc.fileSizeBytes &&
        cleanMeta.checksumSha256 &&
        doc.checksumSha256 &&
        cleanMeta.checksumSha256.toLowerCase() === doc.checksumSha256.toLowerCase()
      ) {
        activeKey = cleanKey;
        metadata = cleanMeta;
      }
    }

    if (!metadata) {
      throw new AppError(
        "Uploaded document binary was not found in storage. Ensure upload completed before confirming.",
        400,
        "OBJECT_NOT_FOUND"
      );
    }

    // 3. Server-side size verification (actual object size vs declared size)
    if (metadata.contentLength !== doc.fileSizeBytes) {
      // Reject and purge mismatched upload
      await storageService.deleteObject(activeKey).catch(() => { });
      await prisma.providerDocument.update({
        where: { id: doc.id },
        data: {
          ingestionStatus: DocumentIngestionStatus.REJECTED,
          rejectionReason: `SIZE_MISMATCH: Actual size (${metadata.contentLength}) differed from pre-signed size (${doc.fileSizeBytes})`,
        },
      });

      throw new AppError(
        `Actual uploaded object size (${metadata.contentLength} bytes) does not match declared size (${doc.fileSizeBytes} bytes).`,
        400,
        "SIZE_MISMATCH"
      );
    }

    if (metadata.contentLength > env.KYC_DOCUMENT_MAX_SIZE_BYTES) {
      await storageService.deleteObject(activeKey).catch(() => { });
      await prisma.providerDocument.update({
        where: { id: doc.id },
        data: {
          ingestionStatus: DocumentIngestionStatus.REJECTED,
          rejectionReason: "FILE_TOO_LARGE: Uploaded object exceeded 5MB ceiling.",
        },
      });
      throw new AppError("Uploaded file exceeds 5MB ceiling.", 400, "FILE_TOO_LARGE");
    }

    // 4. Magic-number binary header inspection (first 16 bytes)
    const headerBuffer = await storageService.getObjectBuffer(activeKey, {
      start: 0,
      end: 15,
    });

    if (!headerBuffer) {
      throw new AppError("Failed to read binary header from storage.", 500, "BINARY_READ_ERROR");
    }

    const signatureCheck = validateMagicBytes(headerBuffer, doc.mimeType || "");
    if (!signatureCheck.isValid) {
      await storageService.deleteObject(activeKey).catch(() => { });
      await prisma.providerDocument.update({
        where: { id: doc.id },
        data: {
          ingestionStatus: DocumentIngestionStatus.REJECTED,
          rejectionReason: `INVALID_FILE_SIGNATURE: Detected signature does not match declared MIME type ${doc.mimeType}`,
        },
      });

      throw new AppError(
        `File signature mismatch. Binary header does not match declared format (${doc.mimeType}).`,
        400,
        "INVALID_FILE_SIGNATURE"
      );
    }

    // 5. Read full binary to compute SHA-256 and scan
    const fullBuffer = await storageService.getObjectBuffer(activeKey);
    if (!fullBuffer) {
      throw new AppError("Failed to read full binary from storage.", 500, "BINARY_READ_ERROR");
    }

    const checksumSha256 = computeSha256(fullBuffer);

    // Place document into QUARANTINED state
    await prisma.providerDocument.update({
      where: { id: doc.id },
      data: {
        ingestionStatus: DocumentIngestionStatus.QUARANTINED,
        checksumSha256,
      },
    });

    logger.info({
      event: "DOCUMENT_SCAN_STARTED",
      providerId,
      documentId: doc.id,
      documentType: doc.documentType,
      checksumSha256,
    });

    // 6. Execute Malware Scan
    const scanResult = await malwareScanner.scanBuffer(fullBuffer);

    // Case 6A: Clean binary verified
    if (scanResult.isClean && scanResult.status === "CLEAN") {
      const expectedSha256 = checksumSha256 || doc.checksumSha256!;

      // Retry-safe move workflow from quarantine to clean storage prefix with SHA-256 integrity verification
      try {
        await storageService.moveObject(doc.storageKey, cleanKey, {
          expectedSha256,
          expectedSizeBytes: doc.fileSizeBytes,
        });
      } catch (err: unknown) {
        throw new AppError(
          `Destination storage move failed: ${err instanceof Error ? err.message : String(err)}`,
          500,
          "STORAGE_VERIFICATION_FAILED"
        );
      }

      // Verify destination object exists and both size and SHA-256 match before promoting to CLEAN
      const cleanMetadata = await storageService.getObjectMetadata(cleanKey);
      const canonicalExpected = canonicalizeSha256(expectedSha256);
      if (
        !cleanMetadata ||
        cleanMetadata.contentLength !== doc.fileSizeBytes ||
        !cleanMetadata.checksumSha256 ||
        cleanMetadata.checksumSha256 !== canonicalExpected
      ) {
        throw new AppError(
          "Destination storage verification failed after move. Document remains quarantined.",
          500,
          "STORAGE_VERIFICATION_FAILED"
        );
      }

      const updatedDoc = await prisma.providerDocument.update({
        where: { id: doc.id },
        data: {
          storageKey: cleanKey,
          fileUrl: cleanKey,
          ingestionStatus: DocumentIngestionStatus.CLEAN,
          scanResult: "CLEAN",
          scannedAt: scanResult.scannedAt,
        },
      });

      logger.info({
        event: "DOCUMENT_SCAN_PASSED",
        providerId,
        documentId: doc.id,
        documentType: doc.documentType,
        checksumSha256,
      });

      return {
        id: updatedDoc.id,
        documentType: updatedDoc.documentType,
        documentNumberMasked: updatedDoc.documentNumberMasked,
        fileSizeBytes: updatedDoc.fileSizeBytes,
        mimeType: updatedDoc.mimeType,
        checksumSha256: updatedDoc.checksumSha256,
        ingestionStatus: updatedDoc.ingestionStatus,
        verificationStatus: updatedDoc.verificationStatus,
        createdAt: updatedDoc.createdAt,
        updatedAt: updatedDoc.updatedAt,
      };
    }

    // Case 6B: Malware detected
    if (scanResult.status === "INFECTED") {
      // Immediately shred / delete object from storage
      await storageService.deleteObject(doc.storageKey).catch(() => { });

      await prisma.providerDocument.update({
        where: { id: doc.id },
        data: {
          ingestionStatus: DocumentIngestionStatus.REJECTED,
          scanResult: scanResult.virusName || "VIRUS_DETECTED",
          rejectionReason: `MALWARE_DETECTED: ${scanResult.virusName || "Malicious payload detected"}`,
          scannedAt: scanResult.scannedAt,
        },
      });

      logger.warn({
        event: "DOCUMENT_SCAN_REJECTED",
        providerId,
        documentId: doc.id,
        documentType: doc.documentType,
        virusName: scanResult.virusName,
      });

      throw new AppError(
        `Malware detected in uploaded file (${scanResult.virusName || "Infected payload"}). Upload rejected and purged.`,
        400,
        "MALWARE_DETECTED"
      );
    }

    // Case 6C: Scanner failure / timeout (FAIL CLOSED)
    // The document remains in QUARANTINED state and is NEVER promoted to CLEAN.
    await prisma.providerDocument.update({
      where: { id: doc.id },
      data: {
        ingestionStatus: DocumentIngestionStatus.QUARANTINED,
        scanResult: scanResult.error || "SCANNER_ERROR",
        scannedAt: scanResult.scannedAt,
      },
    });

    logger.error({
      event: "DOCUMENT_SCAN_ERROR",
      providerId,
      documentId: doc.id,
      documentType: doc.documentType,
      error: scanResult.error,
    });

    throw new AppError(
      "Malware scanner is temporarily unavailable or timed out. Document remains isolated in quarantine.",
      503,
      "SCANNER_UNAVAILABLE"
    );
  }

  /**
   * 3. Get Document Status
   * Returns current technical ingestion and administrative verification states.
   */
  async getDocumentStatus(providerId: string, documentId: string) {
    const doc = await prisma.providerDocument.findUnique({
      where: { id: documentId },
    });

    if (!doc || doc.deletedAt !== null) {
      throw new AppError("KYC document not found.", 404, "DOCUMENT_NOT_FOUND");
    }

    if (doc.providerId !== providerId) {
      throw new AppError("Access denied.", 403, "FORBIDDEN");
    }

    return {
      id: doc.id,
      documentType: doc.documentType,
      documentNumberMasked: doc.documentNumberMasked,
      fileSizeBytes: doc.fileSizeBytes,
      mimeType: doc.mimeType,
      checksumSha256: doc.checksumSha256,
      ingestionStatus: doc.ingestionStatus,
      verificationStatus: doc.verificationStatus,
      rejectionReason: doc.rejectionReason,
      scannedAt: doc.scannedAt,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  /**
   * 4. List Provider's KYC Documents
   * Returns metadata only; never leaks raw binary content or internal storage paths.
   * Excludes soft-deleted records.
   */
  async listDocuments(providerId: string) {
    const documents = await prisma.providerDocument.findMany({
      where: {
        providerId,
        deletedAt: null,
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        documentType: true,
        documentNumberMasked: true,
        fileSizeBytes: true,
        mimeType: true,
        checksumSha256: true,
        ingestionStatus: true,
        verificationStatus: true,
        rejectionReason: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return documents;
  }

  /**
   * 5. Secure Document View (15-Minute Presigned Download URL)
   * Critical Invariant: Quarantined, scanning, expired, rejected, or soft-deleted documents are INACCESSIBLE.
   * Only CLEAN documents may be retrieved.
   */
  async getSecureViewUrl(providerId: string, documentId: string) {
    const doc = await prisma.providerDocument.findUnique({
      where: { id: documentId },
    });

    if (!doc || doc.deletedAt !== null) {
      throw new AppError("KYC document not found.", 404, "DOCUMENT_NOT_FOUND");
    }

    if (doc.providerId !== providerId) {
      throw new AppError("Access denied.", 403, "FORBIDDEN");
    }

    // Strict Isolation Invariant: Quarantined files are strictly inaccessible
    if (doc.ingestionStatus !== DocumentIngestionStatus.CLEAN) {
      throw new AppError(
        `Document in ${doc.ingestionStatus} status is isolated in quarantine and cannot be viewed.`,
        403,
        "DOCUMENT_NOT_ACCESSIBLE"
      );
    }

    if (!doc.storageKey) {
      throw new AppError("Storage key missing for document.", 500, "STORAGE_KEY_MISSING");
    }

    const viewUrl = await storageService.generatePresignedDownloadUrl(doc.storageKey, 900);

    return {
      documentId: doc.id,
      documentType: doc.documentType,
      viewUrl,
      expiresInSeconds: 900,
    };
  }

  /**
   * 6. Retention-Safe Document Deletion
   * Preserves database record, SHA-256 checksum, file size, and audit history via soft-deletion.
   * Enforces legal-hold and active dispute blocks.
   */
  async deleteDocument(providerId: string, documentId: string) {
    const doc = await prisma.providerDocument.findUnique({
      where: { id: documentId },
      include: {
        provider: true,
      },
    });

    if (!doc || doc.deletedAt !== null) {
      throw new AppError("KYC document not found.", 404, "DOCUMENT_NOT_FOUND");
    }

    if (doc.providerId !== providerId) {
      throw new AppError("Access denied.", 403, "FORBIDDEN");
    }

    // Invariant 1: Verified KYC documents cannot be deleted directly without administrative authorization
    if (doc.verificationStatus === VerificationStatus.VERIFIED) {
      throw new AppError(
        "Verified KYC documents cannot be deleted directly without administrative authorization.",
        403,
        "VERIFIED_DOCUMENT_IMMUTABLE"
      );
    }

    // Invariant 2: Explicit Legal Hold Check (ADR-004 & KYC Security Spec)
    // Deletion is strictly blocked if an active legal hold is placed on the provider or document.
    // Suspension remains an independent provider operational status and does NOT imply a legal hold.
    if (doc.isLegalHold || doc.provider.isLegalHold) {
      throw new AppError(
        "Document deletion is restricted while provider record or document is under an active legal hold.",
        403,
        "LEGAL_HOLD_ACTIVE"
      );
    }

    // Invariant 3: Active engagements / open bookings check
    const activeAssignments = await prisma.providerAssignment.count({
      where: {
        providerId,
        booking: {
          status: {
            in: [
              BookingStatus.REQUESTED,
              BookingStatus.PROVIDER_ASSIGNED,
              BookingStatus.PROVIDER_ACCEPTED,
              BookingStatus.ON_THE_WAY,
              BookingStatus.WORK_STARTED,
            ],
          },
        },
      },
    });

    if (activeAssignments > 0) {
      throw new AppError(
        "Document cannot be deleted while you have active service bookings or in-progress customer engagements.",
        400,
        "ACTIVE_ENGAGEMENT_EXISTS"
      );
    }

    // Retention-Safe Soft Deletion: Preserve metadata and audit history in PostgreSQL
    const updatedDoc = await prisma.providerDocument.update({
      where: { id: documentId },
      data: {
        deletedAt: new Date(),
      },
    });

    logger.info({
      event: "DOCUMENT_SOFT_DELETED",
      providerId,
      documentId,
      documentType: doc.documentType,
      checksumSha256: doc.checksumSha256,
      ingestionStatus: doc.ingestionStatus,
      deletedAt: updatedDoc.deletedAt,
    });

    return {
      success: true,
      message: "KYC document soft-deleted successfully. Metadata and audit trail preserved.",
      documentId: doc.id,
      deletedAt: updatedDoc.deletedAt,
    };
  }
}

export const providerDocumentService = new ProviderDocumentService();
