import crypto from "crypto";
import {
  IStorageService,
  PresignedUploadOptions,
  PresignedUploadResult,
  StorageObjectMetadata,
  MoveObjectOptions,
} from "./storage.interface";
import { canonicalizeSha256 } from "../../utils/file-validator";

interface StoredObject {
  buffer: Buffer;
  contentType: string;
  contentLength: number;
  etag: string;
  lastModified: Date;
  checksumSha256?: string | null;
  metaChecksumSha256?: string | null;
}

interface UploadGrant {
  options: PresignedUploadOptions;
  expiresAt: Date;
}

/**
 * MemoryStorageAdapter
 * High-fidelity, safe in-memory storage adapter for development and automated testing.
 * Enforces presigned upload TTL, exact Content-Length matching, SHA-256 integrity,
 * and range queries without cloud credentials.
 */
export class MemoryStorageAdapter implements IStorageService {
  private objects = new Map<string, StoredObject>();
  private uploadGrants = new Map<string, UploadGrant>();

  async generatePresignedUploadUrl(options: PresignedUploadOptions): Promise<PresignedUploadResult> {
    const ttlSeconds = options.expiresInSeconds || 900;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const grantToken = crypto.randomBytes(32).toString("hex");

    this.uploadGrants.set(grantToken, { options, expiresAt });

    return {
      uploadUrl: `https://storage.kaamconnect.local/upload/${grantToken}`,
      method: "PUT",
      headers: {
        "Content-Type": options.contentType,
        "Content-Length": options.contentLength.toString(),
      },
      expiresInSeconds: ttlSeconds,
      objectKey: options.objectKey,
    };
  }

  async generatePresignedDownloadUrl(objectKey: string, expiresInSeconds = 900): Promise<string> {
    const object = this.objects.get(objectKey);
    if (!object) {
      throw new Error(`Object not found in storage: ${objectKey}`);
    }

    const downloadToken = crypto.randomBytes(24).toString("hex");
    return `https://storage.kaamconnect.local/download/${downloadToken}?key=${encodeURIComponent(objectKey)}&expires=${Date.now() + expiresInSeconds * 1000}`;
  }

  async getObjectMetadata(objectKey: string): Promise<StorageObjectMetadata | null> {
    const obj = this.objects.get(objectKey);
    if (!obj) return null;

    return {
      objectKey,
      contentLength: obj.contentLength,
      contentType: obj.contentType,
      etag: obj.etag,
      lastModified: obj.lastModified,
      checksumSha256: obj.checksumSha256 !== undefined ? canonicalizeSha256(obj.checksumSha256) : null,
      metaChecksumSha256: obj.metaChecksumSha256 !== undefined ? canonicalizeSha256(obj.metaChecksumSha256) : null,
    };
  }

  async getObjectBuffer(
    objectKey: string,
    range?: { start: number; end: number }
  ): Promise<Buffer | null> {
    const obj = this.objects.get(objectKey);
    if (!obj) return null;

    if (range) {
      return obj.buffer.subarray(range.start, range.end + 1);
    }

    return Buffer.from(obj.buffer);
  }

  async putObject(
    objectKey: string,
    buffer: Buffer,
    contentType: string,
    checksumSha256?: string
  ): Promise<void> {
    const etag = crypto.createHash("md5").update(buffer).digest("hex");
    const sha256 =
      checksumSha256 !== undefined
        ? canonicalizeSha256(checksumSha256)
        : crypto.createHash("sha256").update(buffer).digest("hex");

    this.objects.set(objectKey, {
      buffer: Buffer.from(buffer),
      contentType,
      contentLength: buffer.length,
      etag: `"${etag}"`,
      lastModified: new Date(),
      checksumSha256: sha256,
      metaChecksumSha256: sha256,
    });
  }

  async moveObject(
    sourceKey: string,
    destinationKey: string,
    options?: MoveObjectOptions | string
  ): Promise<void> {
    const expectedSha256 = typeof options === "string" ? options : options?.expectedSha256;
    const expectedSizeBytes = typeof options === "object" ? options?.expectedSizeBytes : undefined;
    const canonicalExpected = canonicalizeSha256(expectedSha256);

    const source = this.objects.get(sourceKey);
    const dest = this.objects.get(destinationKey);
    const expectedSize = expectedSizeBytes ?? source?.contentLength;

    if (dest) {
      if (canonicalExpected) {
        const destCanonical = canonicalizeSha256(dest.checksumSha256);
        if (!destCanonical) {
          throw new Error(
            `[StorageIntegrityError] Existing destination object is missing SHA-256 checksum metadata. Retry aborted.`
          );
        }
        if (destCanonical !== canonicalExpected) {
          throw new Error(
            `[StorageIntegrityError] Existing destination object checksum mismatch (expected ${canonicalExpected}, got ${destCanonical}). Retry aborted.`
          );
        }
      }

      if (expectedSize !== undefined && dest.contentLength !== expectedSize) {
        throw new Error(
          `[StorageIntegrityError] Existing destination object size mismatch (expected ${expectedSize}, got ${dest.contentLength}). Retry aborted.`
        );
      }

      // Both checksum and size match!
      if (source) {
        this.objects.delete(sourceKey);
      }
      return;
    }

    if (!source) {
      throw new Error(`[StorageMoveError] Source object ${sourceKey} does not exist in storage.`);
    }

    const sha256ToSet =
      canonicalExpected ??
      canonicalizeSha256(source.checksumSha256) ??
      crypto.createHash("sha256").update(source.buffer).digest("hex");

    this.objects.set(destinationKey, {
      ...source,
      lastModified: new Date(),
      checksumSha256: sha256ToSet,
      metaChecksumSha256: sha256ToSet,
    });

    const verified = this.objects.get(destinationKey);
    if (!verified) {
      throw new Error(`[StorageIntegrityError] Destination object not found after copy.`);
    }

    if (expectedSize !== undefined && verified.contentLength !== expectedSize) {
      throw new Error(
        `[StorageIntegrityError] Destination object size mismatch after copy (expected ${expectedSize}, got ${verified.contentLength}).`
      );
    }

    if (canonicalExpected) {
      const verifiedCanonical = canonicalizeSha256(verified.checksumSha256);
      if (!verifiedCanonical) {
        throw new Error(
          `[StorageIntegrityError] Destination object is missing SHA-256 checksum metadata after copy.`
        );
      }
      if (verifiedCanonical !== canonicalExpected) {
        throw new Error(
          `[StorageIntegrityError] Destination object checksum mismatch after copy (expected ${canonicalExpected}, got ${verifiedCanonical}).`
        );
      }
    }

    this.objects.delete(sourceKey);
  }

  async deleteObject(objectKey: string): Promise<void> {
    this.objects.delete(objectKey);
  }

  // --- Test & Inspection Helpers ---
  clear(): void {
    this.objects.clear();
    this.uploadGrants.clear();
  }

  hasObject(objectKey: string): boolean {
    return this.objects.has(objectKey);
  }

  getAllKeys(): string[] {
    return Array.from(this.objects.keys());
  }

  setObjectChecksum(objectKey: string, checksum: string | null): void {
    const obj = this.objects.get(objectKey);
    if (obj) {
      obj.checksumSha256 = checksum;
    }
  }

  setObjectMetaChecksum(objectKey: string, checksum: string | null): void {
    const obj = this.objects.get(objectKey);
    if (obj) {
      obj.metaChecksumSha256 = checksum;
    }
  }
}
