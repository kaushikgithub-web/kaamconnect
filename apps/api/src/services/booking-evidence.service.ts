import crypto from "crypto";
import {
  BookingStatus,
  DocumentIngestionStatus,
  PhotoStage,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { AppError } from "../types";
import { storageService } from "./storage/storage.service";
import { malwareScanner } from "./scanner/scanner.service";
import {
  canonicalizeSha256,
  computeSha256,
  validateMagicBytes,
} from "../utils/file-validator";

const EVIDENCE_ALLOWED_MIMES = new Set(["image/jpeg", "image/png"]);
const EVIDENCE_MIN_BYTES = 1024; // 1 KB
const EVIDENCE_UPLOAD_ELIGIBLE_STATUSES = new Set<BookingStatus>([
  BookingStatus.PROVIDER_ACCEPTED,
  BookingStatus.ON_THE_WAY,
  BookingStatus.WORK_STARTED,
]);

export interface RequestEvidenceUploadInput {
  stage: PhotoStage;
  mimeType: string;
  fileSizeBytes: number;
  caption?: string;
}

export class BookingEvidenceService {
  /**
   * 1. Provider requests a presigned private-storage upload intent for booking evidence.
   */
  public async requestUploadIntent(
    providerId: string,
    bookingId: string,
    input: RequestEvidenceUploadInput
  ) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        providerId: true,
        status: true,
      },
    });

    if (!booking) {
      throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    }

    if (booking.providerId !== providerId) {
      throw new AppError(
        "Only the assigned provider can upload evidence for this booking.",
        403,
        "FORBIDDEN"
      );
    }

    if (!EVIDENCE_UPLOAD_ELIGIBLE_STATUSES.has(booking.status)) {
      throw new AppError(
        `Evidence cannot be uploaded when booking is in status ${booking.status}.`,
        409,
        "INVALID_BOOKING_STATUS"
      );
    }

    if (!EVIDENCE_ALLOWED_MIMES.has(input.mimeType)) {
      throw new AppError(
        "Unsupported evidence file type. Only JPEG and PNG images are permitted.",
        400,
        "UNSUPPORTED_FILE_TYPE"
      );
    }

    const maxSize = env.KYC_DOCUMENT_MAX_SIZE_BYTES;
    if (input.fileSizeBytes < EVIDENCE_MIN_BYTES || input.fileSizeBytes > maxSize) {
      throw new AppError(
        `Evidence file size must be between ${EVIDENCE_MIN_BYTES} and ${maxSize} bytes.`,
        400,
        "INVALID_FILE_SIZE"
      );
    }

    const provider = await prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: { userId: true },
    });
    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
    }

    const ext = input.mimeType === "image/png" ? "png" : "jpg";
    const storageKey = `bookings/evidence/${bookingId}/${providerId}/${Date.now()}_${crypto.randomBytes(8).toString("hex")}.${ext}`;

    const photo = await prisma.bookingPhoto.create({
      data: {
        bookingId,
        uploadedByUserId: provider.userId,
        fileUrl: `private://${storageKey}`,
        storageKey,
        fileSizeBytes: input.fileSizeBytes,
        mimeType: input.mimeType,
        ingestionStatus: DocumentIngestionStatus.UPLOAD_PENDING,
        stage: input.stage,
        caption: input.caption ?? null,
      },
      select: {
        id: true,
        bookingId: true,
        stage: true,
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
      photo,
      uploadUrl: uploadIntent.uploadUrl,
      expiresInSeconds: uploadIntent.expiresInSeconds,
      method: uploadIntent.method,
      headers: uploadIntent.headers,
    };
  }

  /**
   * 2. Confirm upload: verifies magic bytes, SHA-256 checksum, and malware scan.
   */
  public async confirmUpload(
    providerId: string,
    bookingId: string,
    photoId: string,
    expectedChecksumSha256?: string
  ) {
    const provider = await prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: { userId: true },
    });
    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
    }

    const photo = await prisma.bookingPhoto.findUnique({
      where: { id: photoId },
      include: {
        booking: { select: { id: true, providerId: true, status: true } },
      },
    });

    if (!photo || photo.bookingId !== bookingId || photo.deletedAt) {
      throw new AppError("Evidence photo not found.", 404, "EVIDENCE_NOT_FOUND");
    }

    if (
      photo.booking.providerId !== providerId ||
      photo.uploadedByUserId !== provider.userId
    ) {
      throw new AppError("Access denied to evidence photo.", 403, "FORBIDDEN");
    }

    if (!photo.storageKey || !photo.mimeType) {
      throw new AppError("Evidence storage metadata is incomplete.", 409, "INVALID_EVIDENCE_STATE");
    }

    if (photo.ingestionStatus === DocumentIngestionStatus.CLEAN) {
      return {
        id: photo.id,
        bookingId: photo.bookingId,
        stage: photo.stage,
        ingestionStatus: photo.ingestionStatus,
        checksumSha256: photo.checksumSha256,
        scannedAt: photo.scannedAt,
      };
    }

    const buffer = await storageService.getObjectBuffer(photo.storageKey);
    if (!buffer || buffer.length === 0) {
      throw new AppError(
        "Uploaded evidence object not found in private storage.",
        409,
        "EVIDENCE_OBJECT_MISSING"
      );
    }

    if (
      buffer.length < EVIDENCE_MIN_BYTES ||
      buffer.length > env.KYC_DOCUMENT_MAX_SIZE_BYTES
    ) {
      await prisma.bookingPhoto.update({
        where: { id: photo.id },
        data: {
          ingestionStatus: DocumentIngestionStatus.REJECTED,
          scanResult: "INVALID_FILE_SIZE",
          scannedAt: new Date(),
        },
      });
      throw new AppError("Uploaded evidence size is out of allowed bounds.", 400, "INVALID_FILE_SIZE");
    }

    const magicCheck = validateMagicBytes(buffer, photo.mimeType);
    if (!magicCheck.isValid) {
      await prisma.bookingPhoto.update({
        where: { id: photo.id },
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
        await prisma.bookingPhoto.update({
          where: { id: photo.id },
          data: {
            ingestionStatus: DocumentIngestionStatus.REJECTED,
            scanResult: "CHECKSUM_MISMATCH",
            scannedAt: new Date(),
          },
        });
        throw new AppError("Evidence checksum verification failed.", 400, "CHECKSUM_MISMATCH");
      }
    }

    await prisma.bookingPhoto.update({
      where: { id: photo.id },
      data: { ingestionStatus: DocumentIngestionStatus.SCANNING },
    });

    const scanResult = await malwareScanner.scanBuffer(buffer);
    const now = new Date();

    if (!scanResult.isClean) {
      await prisma.bookingPhoto.update({
        where: { id: photo.id },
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

    const updated = await prisma.bookingPhoto.update({
      where: { id: photo.id },
      data: {
        fileSizeBytes: buffer.length,
        checksumSha256: computedSha,
        ingestionStatus: DocumentIngestionStatus.CLEAN,
        scanResult: "CLEAN",
        scannedAt: now,
      },
      select: {
        id: true,
        bookingId: true,
        stage: true,
        mimeType: true,
        fileSizeBytes: true,
        checksumSha256: true,
        ingestionStatus: true,
        scannedAt: true,
        caption: true,
      },
    });

    return updated;
  }

  /**
   * 3. Generate a short-lived (300s) presigned view URL for CLEAN evidence.
   * Enforces strict customer/provider booking ownership.
   */
  public async getSecureViewUrl(
    actor: { userId: string; role: "CUSTOMER" | "PROVIDER"; providerId?: string },
    bookingId: string,
    photoId: string
  ) {
    const photo = await prisma.bookingPhoto.findUnique({
      where: { id: photoId },
      include: {
        booking: { select: { id: true, customerId: true, providerId: true } },
      },
    });

    if (!photo || photo.bookingId !== bookingId || photo.deletedAt) {
      throw new AppError("Evidence photo not found.", 404, "EVIDENCE_NOT_FOUND");
    }

    if (actor.role === "CUSTOMER" && photo.booking.customerId !== actor.userId) {
      throw new AppError("Access denied to booking evidence.", 403, "FORBIDDEN");
    }

    if (actor.role === "PROVIDER" && photo.booking.providerId !== actor.providerId) {
      throw new AppError("Access denied to booking evidence.", 403, "FORBIDDEN");
    }

    if (photo.ingestionStatus !== DocumentIngestionStatus.CLEAN || !photo.storageKey) {
      throw new AppError(
        "Evidence is not available for viewing until malware scanning passes.",
        409,
        "EVIDENCE_NOT_CLEAN"
      );
    }

    const viewUrl = await storageService.generatePresignedDownloadUrl(photo.storageKey, 300);

    return {
      photoId: photo.id,
      bookingId: photo.bookingId,
      stage: photo.stage,
      mimeType: photo.mimeType,
      caption: photo.caption,
      viewUrl,
      expiresInSeconds: 300,
    };
  }
}

export const bookingEvidenceService = new BookingEvidenceService();
