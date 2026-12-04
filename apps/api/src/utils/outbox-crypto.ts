import crypto from "crypto";
import { env } from "../config/env";
import { AppError } from "../types";

export interface EncryptedOutboxToken {
  encryptedToken: string;
  tokenIv: string;
  tokenAuthTag: string;
  tokenKeyVersion: string;
}

function getOutboxKeyRegistry(): Record<string, string> {
  const registry: Record<string, string> = Object.create(null);

  if (env.ADMIN_OUTBOX_ENCRYPTION_KEYS) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(env.ADMIN_OUTBOX_ENCRYPTION_KEYS);
    } catch {
      throw new AppError(
        "Invalid ADMIN_OUTBOX_ENCRYPTION_KEYS JSON configuration",
        500,
        "OUTBOX_KEY_CONFIGURATION_ERROR"
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new AppError(
        "ADMIN_OUTBOX_ENCRYPTION_KEYS must be a JSON object mapping version to key",
        500,
        "OUTBOX_KEY_CONFIGURATION_ERROR"
      );
    }
    for (const [ver, keyVal] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof keyVal === "string" && keyVal.length >= 32) {
        registry[ver] = keyVal;
      }
    }
  }

  if (env.ADMIN_OUTBOX_ENCRYPTION_KEY && env.ADMIN_OUTBOX_ENCRYPTION_KEY.length >= 32) {
    registry[env.ADMIN_OUTBOX_KEY_VERSION] = env.ADMIN_OUTBOX_ENCRYPTION_KEY;
  }

  return registry;
}

function resolveOutboxAes256Key(keyVersion?: string | null): Buffer {
  if (!keyVersion || typeof keyVersion !== "string" || keyVersion.trim().length === 0) {
    throw new AppError("Missing outbox encryption key version", 500, "MISSING_OUTBOX_KEY_VERSION");
  }

  const registry = getOutboxKeyRegistry();
  if (!Object.prototype.hasOwnProperty.call(registry, keyVersion)) {
    throw new AppError(
      `Unsupported outbox encryption key version: ${keyVersion}`,
      500,
      "UNSUPPORTED_OUTBOX_KEY_VERSION"
    );
  }

  const raw = registry[keyVersion];
  if (!raw || raw.length < 32) {
    throw new AppError(
      `Invalid key material for outbox key version: ${keyVersion}`,
      500,
      "OUTBOX_KEY_CONFIGURATION_ERROR"
    );
  }

  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, "hex");
  }
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

function buildAad(outboxId: string, invitationId: string): Buffer {
  return Buffer.from(`${outboxId}:${invitationId}`, "utf8");
}

/**
 * Encrypt a raw invitation token with AES-256-GCM, binding ciphertext to (outboxId, invitationId) via AAD.
 */
export function encryptOutboxInvitationToken(params: {
  rawToken: string;
  outboxId: string;
  invitationId: string;
  keyVersion?: string;
}): EncryptedOutboxToken {
  const keyVersion = params.keyVersion ?? env.ADMIN_OUTBOX_KEY_VERSION;
  const key = resolveOutboxAes256Key(keyVersion);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(buildAad(params.outboxId, params.invitationId));

  const encryptedBuf = Buffer.concat([cipher.update(params.rawToken, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedToken: encryptedBuf.toString("hex"),
    tokenIv: iv.toString("hex"),
    tokenAuthTag: authTag.toString("hex"),
    tokenKeyVersion: keyVersion,
  };
}

/**
 * Decrypt an outbox invitation token with AES-256-GCM, failing closed on any tamper, AAD mismatch, or key error.
 */
export function decryptOutboxInvitationToken(params: {
  encryptedToken: string | null;
  tokenIv: string | null;
  tokenAuthTag: string | null;
  tokenKeyVersion: string | null;
  outboxId: string;
  invitationId: string;
}): string {
  const key = resolveOutboxAes256Key(params.tokenKeyVersion);

  if (
    !params.encryptedToken ||
    !params.tokenIv ||
    !params.tokenAuthTag ||
    !/^[0-9a-fA-F]{24}$/.test(params.tokenIv) ||
    !/^[0-9a-fA-F]{32}$/.test(params.tokenAuthTag) ||
    !/^[0-9a-fA-F]+$/.test(params.encryptedToken) ||
    params.encryptedToken.length % 2 !== 0
  ) {
    throw new AppError("Malformed outbox encrypted token payload", 500, "MALFORMED_OUTBOX_CIPHERTEXT");
  }

  const iv = Buffer.from(params.tokenIv, "hex");
  const authTag = Buffer.from(params.tokenAuthTag, "hex");
  const encrypted = Buffer.from(params.encryptedToken, "hex");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(buildAad(params.outboxId, params.invitationId));
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString("utf8");
}
