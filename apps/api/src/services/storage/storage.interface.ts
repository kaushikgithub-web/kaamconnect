/**
 * KaamConnect — Private Object Storage Interface
 * Defines contracts for cloud-agnostic private object storage (S3, GCS, Memory, Local Disk).
 */

export interface PresignedUploadOptions {
  objectKey: string;
  contentType: string;
  contentLength: number; // Exact size required for PUT
  expiresInSeconds?: number; // Defaults to 900 (15m)
}

export interface PresignedUploadResult {
  uploadUrl: string;
  method: "PUT" | "POST";
  headers: Record<string, string>;
  expiresInSeconds: number;
  objectKey: string;
}

export interface StorageObjectMetadata {
  objectKey: string;
  contentLength: number;
  contentType: string;
  etag: string;
  lastModified: Date;
  checksumSha256?: string | null; // Canonical server-computed cryptographic checksum (from x-amz-checksum-sha256)
  metaChecksumSha256?: string | null; // Stored user metadata claim (from x-amz-meta-checksum-sha256)
}

export interface MoveObjectOptions {
  expectedSha256?: string;
  expectedSizeBytes?: number;
}

export interface IStorageService {
  /**
   * Generates a short-lived presigned upload URL (default 15m TTL).
   * For PUT: Enforces exact Content-Length matching.
   */
  generatePresignedUploadUrl(options: PresignedUploadOptions): Promise<PresignedUploadResult>;

  /**
   * Generates a short-lived presigned download/view URL (default 15m TTL).
   * Only generated for CLEAN documents.
   */
  generatePresignedDownloadUrl(objectKey: string, expiresInSeconds?: number): Promise<string>;

  /**
   * Retrieves server-side metadata (size, content-type, etag, checksum) for validation.
   */
  getObjectMetadata(objectKey: string): Promise<StorageObjectMetadata | null>;

  /**
   * Retrieves object binary buffer, optionally with byte range (e.g. bytes 0-15 for magic bytes).
   */
  getObjectBuffer(objectKey: string, range?: { start: number; end: number }): Promise<Buffer | null>;

  /**
   * Writes a binary buffer directly into storage. Used by upload adapters and testing.
   */
  putObject(
    objectKey: string,
    buffer: Buffer,
    contentType: string,
    checksumSha256?: string
  ): Promise<void>;

  /**
   * Retry-safely moves an object from quarantine to clean destination with SHA-256 and size verification.
   */
  moveObject(
    sourceKey: string,
    destinationKey: string,
    options?: MoveObjectOptions | string
  ): Promise<void>;

  /**
   * Deletes an object from storage (e.g. infected file shredding or cleanup).
   */
  deleteObject(objectKey: string): Promise<void>;
}
