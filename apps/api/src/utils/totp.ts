import crypto from "crypto";
import { env } from "../config/env";
import { AppError } from "../types";
import { hashPassword, verifyPassword } from "./crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // Excludes 0, O, 1, I
const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;

export interface EncryptedTotpSecret {
  encrypted: string;
  iv: string;
  authTag: string;
  keyVersion: string;
}

export interface TotpVerifyResult {
  valid: boolean;
  step?: bigint;
}

/**
 * Encode a Buffer into RFC 4648 Base32 (uppercase, no padding).
 */
export function encodeBase32(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;

    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

/**
 * Decode an RFC 4648 Base32 string into a Buffer.
 */
export function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/=+$/, "").replace(/\s+/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) {
      throw new Error("Invalid Base32 character in TOTP secret");
    }
    value = (value << 5) | idx;
    bits += 5;

    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/**
 * Generate a 160-bit (20-byte) CSPRNG TOTP secret encoded as Base32.
 */
export function generateTotpSecret(byteLength = 20): string {
  const randomBytes = crypto.randomBytes(byteLength);
  return encodeBase32(randomBytes);
}

/**
 * Build an otpauth:// URI for authenticator apps.
 */
export function buildTotpUri(params: {
  secretBase32: string;
  email: string;
  issuer?: string;
}): string {
  const issuer = params.issuer || "KaamConnect Admin";
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(params.email)}`;
  const query = new URLSearchParams({
    secret: params.secretBase32,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

/**
 * Build the versioned TOTP encryption key registry from environment configuration.
 */
function getTotpKeyRegistry(): Record<string, string> {
  const registry: Record<string, string> = Object.create(null);

  if (env.ADMIN_TOTP_ENCRYPTION_KEYS) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(env.ADMIN_TOTP_ENCRYPTION_KEYS);
    } catch {
      throw new AppError(
        "Invalid ADMIN_TOTP_ENCRYPTION_KEYS JSON configuration",
        500,
        "INVALID_KEY_CONFIGURATION"
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new AppError(
        "ADMIN_TOTP_ENCRYPTION_KEYS must be a JSON object mapping version to key",
        500,
        "INVALID_KEY_CONFIGURATION"
      );
    }
    for (const [ver, keyVal] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof keyVal === "string" && keyVal.length >= 32) {
        registry[ver] = keyVal;
      }
    }
  }

  // Current active key version from primary env vars
  registry[env.ADMIN_TOTP_KEY_VERSION] = env.ADMIN_TOTP_ENCRYPTION_KEY;
  return registry;
}

/**
 * Resolve a 32-byte AES-256 key strictly by keyVersion.
 * Never falls back to the current key when an unknown or missing version is supplied.
 */
function resolveAes256Key(keyVersion?: string): Buffer {
  if (!keyVersion || typeof keyVersion !== "string" || keyVersion.trim().length === 0) {
    throw new AppError("Missing TOTP encryption key version", 500, "MISSING_KEY_VERSION");
  }

  const registry = getTotpKeyRegistry();
  if (!Object.prototype.hasOwnProperty.call(registry, keyVersion)) {
    throw new AppError(
      `Unsupported TOTP encryption key version: ${keyVersion}`,
      500,
      "UNSUPPORTED_KEY_VERSION"
    );
  }

  const raw = registry[keyVersion];
  if (!raw || raw.length < 32) {
    throw new AppError(
      `Invalid key material for TOTP key version: ${keyVersion}`,
      500,
      "INVALID_KEY_CONFIGURATION"
    );
  }

  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, "hex");
  }
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

/**
 * Encrypt a Base32 TOTP secret using AES-256-GCM.
 */
export function encryptTotpSecret(
  secretBase32: string,
  keyVersion = env.ADMIN_TOTP_KEY_VERSION
): EncryptedTotpSecret {
  const key = resolveAes256Key(keyVersion);
  const iv = crypto.randomBytes(12); // 96-bit recommended GCM nonce
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encryptedBuf = Buffer.concat([cipher.update(secretBase32, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encrypted: encryptedBuf.toString("hex"),
    iv: iv.toString("hex"),
    authTag: authTag.toString("hex"),
    keyVersion,
  };
}

/**
 * Decrypt an AES-256-GCM encrypted TOTP secret.
 */
export function decryptTotpSecret(payload: EncryptedTotpSecret): string {
  const key = resolveAes256Key(payload.keyVersion);

  if (
    !/^[0-9a-fA-F]{24}$/.test(payload.iv) ||
    !/^[0-9a-fA-F]{32}$/.test(payload.authTag) ||
    !/^[0-9a-fA-F]+$/.test(payload.encrypted) ||
    payload.encrypted.length % 2 !== 0
  ) {
    throw new AppError("Malformed encrypted TOTP payload", 500, "MALFORMED_TOTP_CIPHERTEXT");
  }

  const iv = Buffer.from(payload.iv, "hex");
  const authTag = Buffer.from(payload.authTag, "hex");
  const encrypted = Buffer.from(payload.encrypted, "hex");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString("utf8");
}

/**
 * Compute an RFC 6238 / RFC 4226 6-digit TOTP code for a given time step.
 */
export function generateTotpCode(secretBase32: string, step?: number): string {
  const counter = step ?? Math.floor(Date.now() / 1000 / TOTP_PERIOD_SECONDS);
  const secretBytes = decodeBase32(secretBase32);

  const counterBuf = Buffer.alloc(8);
  const bigCounter = BigInt(counter);
  counterBuf.writeBigUInt64BE(bigCounter, 0);

  const hmac = crypto.createHmac("sha1", secretBytes).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binary % 10 ** TOTP_DIGITS;
  return otp.toString().padStart(TOTP_DIGITS, "0");
}

/**
 * Verify a 6-digit TOTP code with constant-time comparison and replay protection.
 */
export function verifyTotpCode(
  secretBase32: string,
  code: string,
  options?: {
    window?: number;
    lastUsedStep?: bigint | number | null;
    nowMs?: number;
  }
): TotpVerifyResult {
  const normalizedCode = code.trim();
  if (!/^\d{6}$/.test(normalizedCode)) {
    return { valid: false };
  }

  const window = options?.window ?? 1;
  const nowMs = options?.nowMs ?? Date.now();
  const currentStep = Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
  const codeBuf = Buffer.from(normalizedCode, "utf8");

  for (let offset = -window; offset <= window; offset++) {
    const candidateStep = currentStep + offset;
    if (candidateStep < 0) continue;

    // Enforce single-use per step (prevent TOTP replay within the same 30s window)
    if (
      options?.lastUsedStep !== undefined &&
      options.lastUsedStep !== null &&
      BigInt(candidateStep) <= BigInt(options.lastUsedStep)
    ) {
      continue;
    }

    const expected = generateTotpCode(secretBase32, candidateStep);
    const expectedBuf = Buffer.from(expected, "utf8");

    if (
      codeBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(codeBuf, expectedBuf)
    ) {
      return { valid: true, step: BigInt(candidateStep) };
    }
  }

  return { valid: false };
}

/**
 * Generate N high-entropy human-readable backup recovery codes (XXXX-XXXX-XXXX)
 * and their Argon2id hashes.
 */
export async function generateRecoveryCodes(count = 10): Promise<{
  plaintextCodes: string[];
  codeHashes: string[];
}> {
  const plaintextCodes: string[] = [];

  for (let i = 0; i < count; i++) {
    const groups: string[] = [];
    for (let g = 0; g < 3; g++) {
      let group = "";
      for (let c = 0; c < 4; c++) {
        const idx = crypto.randomInt(0, RECOVERY_ALPHABET.length);
        group += RECOVERY_ALPHABET[idx];
      }
      groups.push(group);
    }
    plaintextCodes.push(groups.join("-"));
  }

  const codeHashes = await Promise.all(
    plaintextCodes.map((code) => hashPassword(normalizeRecoveryCode(code)))
  );

  return { plaintextCodes, codeHashes };
}

/**
 * Normalize a recovery code before hashing or verification.
 */
export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Verify a recovery code against its stored Argon2id hash.
 */
export async function verifyRecoveryCode(hash: string, candidateCode: string): Promise<boolean> {
  const normalized = normalizeRecoveryCode(candidateCode);
  if (normalized.length < 8) {
    return false;
  }
  return verifyPassword(hash, normalized);
}
