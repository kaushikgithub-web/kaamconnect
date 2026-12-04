import crypto from "crypto";
import argon2 from "argon2";
import { env } from "../config/env";

/**
 * Standard Argon2id configuration per OWASP Password Storage Guidelines (RFC 9106)
 */
export const ARGON2_OPTIONS = {
  type: argon2.argon2id as 2,
  memoryCost: 65536, // 64 MB
  timeCost: 3,       // 3 iterations
  parallelism: 4,    // 4 threads
  hashLength: 32,    // 32 bytes (256-bit output)
};

// Static pre-computed dummy Argon2id hash for constant-time evaluation on missing accounts
const DUMMY_ARGON2_HASH =
  "$argon2id$v=19$m=65536,t=3,p=4$dGVzdHNhbHQxNmJ5dGVz$f8rYQWf/aK1z47r2Xp598B67kG2F9423X09yW15jE0M";

/**
 * Hash a plain password using Argon2id.
 */
export async function hashPassword(plain: string): Promise<string> {
  const hash = await argon2.hash(plain, ARGON2_OPTIONS);
  return hash as string;
}

/**
 * Verify a plain password against an Argon2id hash.
 */
export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

/**
 * Perform a dummy verification against a static hash to eliminate timing attacks
 * when a probed user account does not exist.
 */
export async function dummyVerifyPassword(plain: string): Promise<void> {
  try {
    await argon2.verify(DUMMY_ARGON2_HASH, plain);
  } catch {
    // Ignore error
  }
}

/**
 * Generate a 6-digit numeric OTP using a cryptographically secure random generator.
 */
export function generateOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

/**
 * Compute an HMAC-SHA256 hash of an OTP bound to phone, purpose, and server pepper.
 */
export function hashOtp(otp: string, phone: string, purpose: string): string {
  const cleanPhone = phone.replace(/\D/g, "");
  const payload = `${cleanPhone}:${purpose}:${otp}`;
  return crypto.createHmac("sha256", env.OTP_SECRET_KEY).update(payload).digest("hex");
}

/**
 * Timing-safe verification of an OTP against its stored HMAC-SHA256 hash.
 */
export function verifyOtpHash(otp: string, phone: string, purpose: string, storedHash: string): boolean {
  try {
    const computedHash = hashOtp(otp, phone, purpose);
    const computedBuf = Buffer.from(computedHash, "hex");
    const storedBuf = Buffer.from(storedHash, "hex");

    if (computedBuf.length !== storedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(computedBuf, storedBuf);
  } catch {
    return false;
  }
}

/**
 * Generate a 64-byte high-entropy cryptographically secure random token (hex-encoded).
 */
export function generateRandomToken(bytes = 64): string {
  return crypto.randomBytes(bytes).toString("hex");
}

/**
 * Hash a raw opaque token using SHA-256 for zero-plaintext database storage.
 */
export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}
