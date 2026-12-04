import crypto from "crypto";
import { env } from "../config/env";

/**
 * Generate a cryptographically secure 6-digit numeric completion OTP.
 */
export function generateCompletionOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

/**
 * Compute keyed HMAC-SHA256 of the completion OTP bound to bookingId, challengeId,
 * and the dedicated server-side COMPLETION_OTP_SECRET_KEY.
 */
export function hashCompletionOtp(otp: string, bookingId: string, challengeId: string): string {
  const secret = process.env.COMPLETION_OTP_SECRET_KEY || env.COMPLETION_OTP_SECRET_KEY;
  if (
    process.env.NODE_ENV === "production" &&
    (!secret || secret.startsWith("kaamconnect-dev-") || secret.length < 32)
  ) {
    throw new Error(
      "[SecurityFatal] Invalid COMPLETION_OTP_SECRET_KEY in production environment."
    );
  }

  const payload = `completion:${bookingId}:${challengeId}:${otp}`;
  return crypto.createHmac("sha256", secret).update(payload, "utf8").digest("hex");
}

/**
 * Constant-time verification of a submitted completion OTP against its stored HMAC-SHA256 hash.
 */
export function verifyCompletionOtpHash(
  otp: string,
  bookingId: string,
  challengeId: string,
  storedHash: string
): boolean {
  try {
    const computedHash = hashCompletionOtp(otp, bookingId, challengeId);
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
