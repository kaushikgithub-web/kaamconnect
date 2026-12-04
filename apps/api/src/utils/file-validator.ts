import crypto from "crypto";

export const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "application/pdf",
] as const;

export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

export const ALLOWED_EXTENSIONS: Record<AllowedMimeType, string[]> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "application/pdf": [".pdf"],
};

// Magic Byte Signatures
const SIGNATURES = {
  JPEG: [0xff, 0xd8, 0xff],
  PNG: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  PDF: [0x25, 0x50, 0x44, 0x46, 0x2d], // %PDF-
};

export interface MagicByteValidationResult {
  isValid: boolean;
  detectedMimeType: AllowedMimeType | null;
}

/**
 * Validates the binary header (first 16 bytes) against standard magic numbers.
 * Defends against MIME spoofing and extension-renaming attacks.
 */
export function validateMagicBytes(
  buffer: Buffer,
  declaredMimeType: string
): MagicByteValidationResult {
  if (!buffer || buffer.length < 4) {
    return { isValid: false, detectedMimeType: null };
  }

  let detected: AllowedMimeType | null = null;

  // Check JPEG
  if (
    buffer[0] === SIGNATURES.JPEG[0] &&
    buffer[1] === SIGNATURES.JPEG[1] &&
    buffer[2] === SIGNATURES.JPEG[2]
  ) {
    detected = "image/jpeg";
  }
  // Check PNG
  else if (
    buffer.length >= 8 &&
    SIGNATURES.PNG.every((byte, idx) => buffer[idx] === byte)
  ) {
    detected = "image/png";
  }
  // Check PDF
  else if (
    buffer.length >= 5 &&
    SIGNATURES.PDF.every((byte, idx) => buffer[idx] === byte)
  ) {
    detected = "application/pdf";
  }

  const isValid = detected !== null && detected === declaredMimeType;
  return { isValid, detectedMimeType: detected };
}

/**
 * Computes deterministic SHA-256 cryptographic hash of document binary.
 */
export function computeSha256(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/**
 * Canonicalizes a SHA-256 checksum to lowercase 64-character hexadecimal format.
 * - Converts AWS S3 Base64 representations (32 raw bytes -> 44 chars Base64) to lowercase hex.
 * - Validates standard 64-character hex strings and returns lowercase.
 * - Detects and rejects incompatible multipart composite checksums (e.g. trailing "-1", "-2").
 * - Returns null if the checksum is null, undefined, empty, invalid, or multipart composite.
 */
export function canonicalizeSha256(rawChecksum?: string | null): string | null {
  if (!rawChecksum) return null;
  const trimmed = rawChecksum.trim();

  // Reject incompatible multipart composite checksums (e.g. "xxx-1", "xxx-2")
  if (trimmed.includes("-")) {
    return null;
  }

  // 1. Lowercase 64-character hex representation
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  // 2. AWS S3 Base64 encoded SHA-256 (32 bytes = 44 base64 chars, ending with '=')
  if (/^[A-Za-z0-9+/]{43}=$/.test(trimmed)) {
    try {
      const buf = Buffer.from(trimmed, "base64");
      if (buf.length === 32) {
        return buf.toString("hex").toLowerCase();
      }
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Sanitizes and validates masked identity identifiers.
 * Strictly prohibits 12-digit unmasked Aadhaar numbers.
 */
export function sanitizeMaskedId(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();

  // Strict Data Minimization Defense: Reject 12-digit unmasked Aadhaar
  const pureDigits = trimmed.replace(/\D/g, "");
  if (pureDigits.length === 12 && /^\d{12}$/.test(pureDigits)) {
    throw new Error(
      "UNMASKED_AADHAAR_PROHIBITED: Raw 12-digit Aadhaar numbers must not be submitted. Provide masked format (XXXX-XXXX-1234) or last 4 digits."
    );
  }

  // PAN format: 5 letters, 4 digits, 1 letter
  if (/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/i.test(trimmed)) {
    return trimmed.toUpperCase();
  }

  // Accept already masked format
  if (/^X{4}-X{4}-\d{4}$/i.test(trimmed) || /^X{8}\d{4}$/i.test(trimmed)) {
    const last4 = trimmed.slice(-4);
    return `XXXX-XXXX-${last4}`;
  }

  // Format 4 trailing digits into standard masked format XXXX-XXXX-1234
  if (/^\d{4}$/.test(trimmed)) {
    return `XXXX-XXXX-${trimmed}`;
  }

  // Return sanitized string (truncated to 50 chars)
  return trimmed.substring(0, 50);
}
