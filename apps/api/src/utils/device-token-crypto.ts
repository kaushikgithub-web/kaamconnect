import crypto from "crypto";
import { env } from "../config/env";
import { AppError } from "../types";

const DEV_ONLY_PUSH_TOKEN_FALLBACK_KEY =
  "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";

export interface EncryptedDeviceTokenPayload {
  encryptedToken: string;
  tokenIv: string;
  tokenAuthTag: string;
  tokenKeyVersion: string;
}

export function getActivePushTokenKeyVersion(): string {
  const version = (process.env.PUSH_TOKEN_KEY_VERSION ?? "v1").trim();
  if (!version) {
    throw new AppError("Missing push token encryption key version", 500, "MISSING_PUSH_TOKEN_KEY_VERSION");
  }
  return version;
}

function getPushTokenKeyRegistry(): Record<string, string> {
  const registry: Record<string, string> = Object.create(null);

  const rawMulti = process.env.PUSH_TOKEN_ENCRYPTION_KEYS;

  if (rawMulti && rawMulti.trim().length > 0) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMulti);
    } catch {
      throw new AppError(
        "Invalid PUSH_TOKEN_ENCRYPTION_KEYS JSON configuration",
        500,
        "PUSH_TOKEN_KEY_CONFIGURATION_ERROR"
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new AppError(
        "PUSH_TOKEN_ENCRYPTION_KEYS must be a JSON object mapping key version to secret",
        500,
        "PUSH_TOKEN_KEY_CONFIGURATION_ERROR"
      );
    }
    for (const [ver, keyVal] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof keyVal !== "string" || keyVal.length < 32) {
        throw new AppError(
          `Invalid key material in PUSH_TOKEN_ENCRYPTION_KEYS for version ${ver}`,
          500,
          "PUSH_TOKEN_KEY_CONFIGURATION_ERROR"
        );
      }
      registry[ver] = keyVal;
    }
  }

  const activeVersion = getActivePushTokenKeyVersion();
  const primaryKey = process.env.PUSH_TOKEN_ENCRYPTION_KEY;

  if (primaryKey !== undefined && primaryKey.length > 0) {
    if (primaryKey.length < 32) {
      throw new AppError(
        "PUSH_TOKEN_ENCRYPTION_KEY must be at least 32 characters",
        500,
        "PUSH_TOKEN_KEY_CONFIGURATION_ERROR"
      );
    }
    registry[activeVersion] = primaryKey;
  } else if (
    (process.env.NODE_ENV ?? env.NODE_ENV) === "development" &&
    primaryKey === undefined &&
    !Object.prototype.hasOwnProperty.call(registry, activeVersion)
  ) {
    // Strictly restricted to local development without .env key; test and production fail closed.
    registry[activeVersion] = DEV_ONLY_PUSH_TOKEN_FALLBACK_KEY;
  }

  return registry;
}

function resolvePushTokenAes256Key(keyVersion?: string | null): Buffer {
  if (!keyVersion || typeof keyVersion !== "string" || keyVersion.trim().length === 0) {
    throw new AppError(
      "Missing push token encryption key version",
      500,
      "MISSING_PUSH_TOKEN_KEY_VERSION"
    );
  }

  const registry = getPushTokenKeyRegistry();
  if (Object.keys(registry).length === 0) {
    throw new AppError(
      "Push token encryption key is not configured",
      500,
      "MISSING_PUSH_TOKEN_ENCRYPTION_KEY"
    );
  }

  if (!Object.prototype.hasOwnProperty.call(registry, keyVersion)) {
    throw new AppError(
      `Unsupported push token encryption key version: ${keyVersion}`,
      500,
      "UNSUPPORTED_PUSH_TOKEN_KEY_VERSION"
    );
  }

  const raw = registry[keyVersion];
  if (!raw || raw.length < 32) {
    throw new AppError(
      `Invalid key material for push token key version: ${keyVersion}`,
      500,
      "PUSH_TOKEN_KEY_CONFIGURATION_ERROR"
    );
  }

  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, "hex");
  }
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

function buildDeviceTokenAad(deviceId: string, userId: string): Buffer {
  return Buffer.from(`${deviceId}:${userId}`, "utf8");
}

/**
 * Encrypts a push device token with AES-256-GCM, binding ciphertext to (deviceId, userId) via AAD.
 * Encryption keys remain strictly outside PostgreSQL via versioned environment configuration.
 */
export function encryptDeviceToken(params: {
  rawToken: string;
  deviceId: string;
  userId: string;
  keyVersion?: string;
}): EncryptedDeviceTokenPayload {
  const keyVersion = params.keyVersion ?? getActivePushTokenKeyVersion();
  const key = resolvePushTokenAes256Key(keyVersion);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(buildDeviceTokenAad(params.deviceId, params.userId));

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
 * Decrypts an AES-256-GCM encrypted push device token for authorized delivery adapter use only.
 * Fails closed on missing keys, unknown key versions, malformed payloads, or tag/AAD tampering.
 */
export function decryptDeviceToken(params: {
  encryptedToken: string | null;
  tokenIv: string | null;
  tokenAuthTag: string | null;
  tokenKeyVersion: string | null;
  deviceId: string;
  userId: string;
}): string {
  const key = resolvePushTokenAes256Key(params.tokenKeyVersion);

  if (
    !params.encryptedToken ||
    !params.tokenIv ||
    !params.tokenAuthTag ||
    !/^[0-9a-fA-F]{24}$/.test(params.tokenIv) ||
    !/^[0-9a-fA-F]{32}$/.test(params.tokenAuthTag) ||
    !/^[0-9a-fA-F]+$/.test(params.encryptedToken) ||
    params.encryptedToken.length % 2 !== 0
  ) {
    throw new AppError(
      "Malformed encrypted device token payload",
      500,
      "MALFORMED_DEVICE_TOKEN_CIPHERTEXT"
    );
  }

  const iv = Buffer.from(params.tokenIv, "hex");
  const authTag = Buffer.from(params.tokenAuthTag, "hex");
  const encrypted = Buffer.from(params.encryptedToken, "hex");

  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(buildDeviceTokenAad(params.deviceId, params.userId));
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString("utf8");
  } catch {
    throw new AppError(
      "Failed to authenticate encrypted device push token",
      500,
      "DEVICE_TOKEN_DECRYPTION_FAILED"
    );
  }
}
