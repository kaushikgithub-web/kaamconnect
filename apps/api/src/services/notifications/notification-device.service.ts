import crypto from "crypto";
import { DevicePlatform, NotificationAudienceRole, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../types";
import {
  decryptDeviceToken,
  encryptDeviceToken,
  getActivePushTokenKeyVersion,
} from "../../utils/device-token-crypto";

export interface RegisterDeviceInput {
  userId: string;
  platform: DevicePlatform;
  deviceToken: string;
  deviceInstallationId?: string | null;
  previousDeviceToken?: string | null;
  appRoleContext?: NotificationAudienceRole | null;
}

export interface MaskedDeviceView {
  id: string;
  platform: DevicePlatform;
  tokenPreview: string;
  deviceInstallationId: string | null;
  appRoleContext: NotificationAudienceRole | null;
  isActive: boolean;
  revokedAt: Date | null;
  revocationReason: string | null;
  lastUsedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export function hashDeviceToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim()).digest("hex");
}

export function maskDeviceToken(rawToken: string): string {
  const trimmed = rawToken.trim();
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}***${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

function toMaskedView(row: {
  id: string;
  platform: DevicePlatform;
  tokenPreview: string;
  deviceInstallationId: string | null;
  appRoleContext: NotificationAudienceRole | null;
  isActive: boolean;
  revokedAt: Date | null;
  revocationReason: string | null;
  lastUsedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}): MaskedDeviceView {
  return {
    id: row.id,
    platform: row.platform,
    tokenPreview: row.tokenPreview,
    deviceInstallationId: row.deviceInstallationId,
    appRoleContext: row.appRoleContext,
    isActive: row.isActive,
    revokedAt: row.revokedAt,
    revocationReason: row.revocationReason,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface ResolvedPushTarget {
  deviceId: string;
  platform: DevicePlatform;
  appRoleContext: NotificationAudienceRole | null;
  token: string;
}

export class NotificationDeviceService {
  public async registerDevice(input: RegisterDeviceInput): Promise<{
    device: MaskedDeviceView;
    rotatedPreviousCount: number;
    idempotentReuse: boolean;
  }> {
    const normalizedToken = input.deviceToken.trim();
    if (normalizedToken.length < 16 || normalizedToken.length > 512) {
      throw new AppError(
        "Device push token must be between 16 and 512 characters",
        400,
        "INVALID_DEVICE_TOKEN"
      );
    }
    if (/[\s\r\n\0]/.test(normalizedToken)) {
      throw new AppError(
        "Device push token contains invalid whitespace or control characters",
        400,
        "INVALID_DEVICE_TOKEN"
      );
    }

    const deviceTokenHash = hashDeviceToken(normalizedToken);
    const tokenPreview = maskDeviceToken(normalizedToken);
    const installationId = input.deviceInstallationId?.trim() || null;
    const prevTokenHash = input.previousDeviceToken?.trim()
      ? hashDeviceToken(input.previousDeviceToken.trim())
      : null;

    return prisma.$transaction(async (tx) => {
      // 1. Cross-user active token hijacking protection
      const activeCollision = await tx.notificationDevice.findFirst({
        where: {
          deviceTokenHash,
          isActive: true,
        },
      });

      if (activeCollision && activeCollision.userId !== input.userId) {
        throw new AppError(
          "Device token is already bound to another active account",
          409,
          "DEVICE_TOKEN_CONFLICT"
        );
      }

      if (prevTokenHash) {
        const prevCollision = await tx.notificationDevice.findFirst({
          where: {
            deviceTokenHash: prevTokenHash,
            isActive: true,
          },
          select: { userId: true },
        });
        if (prevCollision && prevCollision.userId !== input.userId) {
          throw new AppError(
            "Previous device token belongs to another active account",
            409,
            "DEVICE_TOKEN_CONFLICT"
          );
        }
      }

      const activeKeyVersion = getActivePushTokenKeyVersion();

      // 2. Idempotent re-registration for same user + token (re-encrypts if key version rotated or missing)
      if (activeCollision && activeCollision.userId === input.userId) {
        const needsReencryption =
          !activeCollision.encryptedToken ||
          !activeCollision.tokenIv ||
          !activeCollision.tokenAuthTag ||
          activeCollision.tokenKeyVersion !== activeKeyVersion;

        const cipherData = needsReencryption
          ? encryptDeviceToken({
              rawToken: normalizedToken,
              deviceId: activeCollision.id,
              userId: input.userId,
              keyVersion: activeKeyVersion,
            })
          : null;

        const updated = await tx.notificationDevice.update({
          where: { id: activeCollision.id },
          data: {
            platform: input.platform,
            appRoleContext: input.appRoleContext ?? activeCollision.appRoleContext,
            lastUsedAt: new Date(),
            ...(cipherData ?? {}),
          },
        });
        return {
          device: toMaskedView(updated),
          rotatedPreviousCount: 0,
          idempotentReuse: true,
        };
      }

      // 3. Token rotation: atomically deactivate & wipe old ciphertext strictly for this user
      let rotatedPreviousCount = 0;
      const rotationFilters: Prisma.NotificationDeviceWhereInput[] = [];
      if (prevTokenHash) {
        rotationFilters.push({ deviceTokenHash: prevTokenHash });
      }
      if (installationId) {
        rotationFilters.push({ deviceInstallationId: installationId });
      }

      if (rotationFilters.length > 0) {
        const rotated = await tx.notificationDevice.updateMany({
          where: {
            userId: input.userId,
            isActive: true,
            OR: rotationFilters,
          },
          data: {
            isActive: false,
            revokedAt: new Date(),
            revocationReason: "TOKEN_ROTATED",
            encryptedToken: null,
            tokenIv: null,
            tokenAuthTag: null,
            tokenKeyVersion: null,
          },
        });
        rotatedPreviousCount = rotated.count;
      }

      const deviceId = crypto.randomUUID();
      const encrypted = encryptDeviceToken({
        rawToken: normalizedToken,
        deviceId,
        userId: input.userId,
        keyVersion: activeKeyVersion,
      });

      const created = await tx.notificationDevice.create({
        data: {
          id: deviceId,
          userId: input.userId,
          platform: input.platform,
          deviceTokenHash,
          tokenPreview,
          encryptedToken: encrypted.encryptedToken,
          tokenIv: encrypted.tokenIv,
          tokenAuthTag: encrypted.tokenAuthTag,
          tokenKeyVersion: encrypted.tokenKeyVersion,
          deviceInstallationId: installationId,
          appRoleContext: input.appRoleContext ?? null,
          isActive: true,
          lastUsedAt: new Date(),
        },
      });

      return {
        device: toMaskedView(created),
        rotatedPreviousCount,
        idempotentReuse: false,
      };
    });
  }

  /**
   * Authorized internal delivery helper: decrypts active, unrevoked push tokens strictly in memory
   * using AES-256-GCM authenticated with (deviceId, userId). Never expose returned tokens in APIs or logs.
   */
  public async resolveActivePushTargetsForDelivery(userId: string): Promise<ResolvedPushTarget[]> {
    const activeDevices = await prisma.notificationDevice.findMany({
      where: {
        userId,
        isActive: true,
        revokedAt: null,
      },
      orderBy: [{ lastUsedAt: "desc" }],
      select: {
        id: true,
        userId: true,
        platform: true,
        appRoleContext: true,
        encryptedToken: true,
        tokenIv: true,
        tokenAuthTag: true,
        tokenKeyVersion: true,
      },
    });

    const targets: ResolvedPushTarget[] = [];
    for (const dev of activeDevices) {
      const token = decryptDeviceToken({
        encryptedToken: dev.encryptedToken,
        tokenIv: dev.tokenIv,
        tokenAuthTag: dev.tokenAuthTag,
        tokenKeyVersion: dev.tokenKeyVersion,
        deviceId: dev.id,
        userId: dev.userId,
      });
      targets.push({
        deviceId: dev.id,
        platform: dev.platform,
        appRoleContext: dev.appRoleContext,
        token,
      });
    }
    return targets;
  }

  public async listUserDevices(userId: string): Promise<MaskedDeviceView[]> {
    const rows = await prisma.notificationDevice.findMany({
      where: { userId },
      orderBy: [{ isActive: "desc" }, { lastUsedAt: "desc" }],
    });
    return rows.map(toMaskedView);
  }

  public async revokeDevice(userId: string, deviceId: string, reason = "USER_REVOKED"): Promise<MaskedDeviceView> {
    const existing = await prisma.notificationDevice.findUnique({
      where: { id: deviceId },
    });
    if (!existing) {
      throw new AppError("Notification device not found", 404, "DEVICE_NOT_FOUND");
    }
    if (existing.userId !== userId) {
      throw new AppError("Forbidden: cannot revoke another user's device", 403, "FORBIDDEN");
    }
    if (!existing.isActive) {
      return toMaskedView(existing);
    }
    const updated = await prisma.notificationDevice.update({
      where: { id: deviceId },
      data: {
        isActive: false,
        revokedAt: new Date(),
        revocationReason: reason,
        encryptedToken: null,
        tokenIv: null,
        tokenAuthTag: null,
        tokenKeyVersion: null,
      },
    });
    return toMaskedView(updated);
  }

  public async revokeByRawTokenInTx(
    tx: Prisma.TransactionClient,
    userId: string,
    rawToken: string,
    reason = "USER_LOGOUT"
  ): Promise<number> {
    const tokenHash = hashDeviceToken(rawToken);
    const res = await tx.notificationDevice.updateMany({
      where: {
        userId,
        deviceTokenHash: tokenHash,
        isActive: true,
      },
      data: {
        isActive: false,
        revokedAt: new Date(),
        revocationReason: reason,
        encryptedToken: null,
        tokenIv: null,
        tokenAuthTag: null,
        tokenKeyVersion: null,
      },
    });
    return res.count;
  }

  public async revokeAllUserDevicesInTx(
    tx: Prisma.TransactionClient,
    userId: string,
    reason = "USER_LOGOUT_ALL"
  ): Promise<number> {
    const res = await tx.notificationDevice.updateMany({
      where: {
        userId,
        isActive: true,
      },
      data: {
        isActive: false,
        revokedAt: new Date(),
        revocationReason: reason,
        encryptedToken: null,
        tokenIv: null,
        tokenAuthTag: null,
        tokenKeyVersion: null,
      },
    });
    return res.count;
  }
}

export const notificationDeviceService = new NotificationDeviceService();

