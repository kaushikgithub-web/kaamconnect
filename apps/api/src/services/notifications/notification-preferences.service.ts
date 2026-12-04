import {
  NotificationCategory,
  NotificationChannel,
  Prisma,
} from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../types";

export const CONFIGURABLE_NOTIFICATION_CATEGORIES: readonly NotificationCategory[] = [
  NotificationCategory.BOOKING,
  NotificationCategory.QUOTATION,
  NotificationCategory.PAYMENT,
  NotificationCategory.REFUND,
  NotificationCategory.COMPLAINT,
  NotificationCategory.INTEGRITY,
  NotificationCategory.KYC,
  NotificationCategory.SETTLEMENT,
  NotificationCategory.OPERATIONS,
  NotificationCategory.SECURITY,
  NotificationCategory.SYSTEM,
];

export const CONFIGURABLE_NOTIFICATION_CHANNELS: readonly NotificationChannel[] = [
  NotificationChannel.IN_APP,
  NotificationChannel.PUSH,
  NotificationChannel.EMAIL,
  NotificationChannel.SMS,
];

/**
 * Categories or combinations that users cannot disable for security or legal safety.
 */
export function isMandatoryPreferenceCombination(
  category: NotificationCategory,
  channel: NotificationChannel
): boolean {
  if (category === NotificationCategory.SECURITY) {
    return true;
  }
  if (
    channel === NotificationChannel.IN_APP &&
    (category === NotificationCategory.COMPLAINT ||
      category === NotificationCategory.INTEGRITY ||
      category === NotificationCategory.KYC ||
      category === NotificationCategory.OPERATIONS)
  ) {
    return true;
  }
  return false;
}

export interface PreferenceMatrixItem {
  category: NotificationCategory;
  channel: NotificationChannel;
  enabled: boolean;
  mandatory: boolean;
}

export class NotificationPreferencesService {
  public async getUserPreferences(
    userId: string,
    tx?: Prisma.TransactionClient
  ): Promise<{ preferences: PreferenceMatrixItem[] }> {
    const db = tx ?? prisma;
    const rows = await db.notificationPreference.findMany({
      where: { userId },
    });

    const rowMap = new Map<string, boolean>();
    for (const row of rows) {
      rowMap.set(`${row.category}:${row.channel}`, row.enabled);
    }

    const preferences: PreferenceMatrixItem[] = [];
    for (const category of CONFIGURABLE_NOTIFICATION_CATEGORIES) {
      for (const channel of CONFIGURABLE_NOTIFICATION_CHANNELS) {
        const mandatory = isMandatoryPreferenceCombination(category, channel);
        const stored = rowMap.get(`${category}:${channel}`);
        preferences.push({
          category,
          channel,
          enabled: mandatory ? true : stored ?? true,
          mandatory,
        });
      }
    }

    return { preferences };
  }

  public async updateUserPreferences(
    userId: string,
    updates: Array<{
      category: NotificationCategory;
      channel: NotificationChannel;
      enabled: boolean;
    }>
  ): Promise<{ preferences: PreferenceMatrixItem[] }> {
    if (!updates.length) {
      throw new AppError("At least one preference update is required", 400, "EMPTY_PREFERENCE_UPDATES");
    }

    for (const item of updates) {
      if (!CONFIGURABLE_NOTIFICATION_CHANNELS.includes(item.channel)) {
        throw new AppError(
          `Channel ${item.channel} is not configurable`,
          400,
          "UNSUPPORTED_NOTIFICATION_CHANNEL"
        );
      }
      if (!item.enabled && isMandatoryPreferenceCombination(item.category, item.channel)) {
        throw new AppError(
          `Mandatory notifications for ${item.category} on ${item.channel} cannot be disabled`,
          400,
          "MANDATORY_NOTIFICATION_PREFERENCE_LOCKED"
        );
      }
    }

    await prisma.$transaction(async (tx) => {
      for (const item of updates) {
        await tx.notificationPreference.upsert({
          where: {
            userId_category_channel: {
              userId,
              category: item.category,
              channel: item.channel,
            },
          },
          update: {
            enabled: item.enabled,
          },
          create: {
            userId,
            category: item.category,
            channel: item.channel,
            enabled: item.enabled,
          },
        });
      }
    });

    return this.getUserPreferences(userId);
  }

  public async resolveEffectiveChannelsInTx(
    tx: Prisma.TransactionClient,
    params: {
      recipientUserId: string;
      category: NotificationCategory;
      requestedChannels: NotificationChannel[];
      isMandatory: boolean;
      hasEmail: boolean;
      hasPhone: boolean;
      activeDeviceCount: number;
    }
  ): Promise<NotificationChannel[]> {
    const prefs = await tx.notificationPreference.findMany({
      where: {
        userId: params.recipientUserId,
        category: params.category,
      },
    });
    const disabledChannels = new Set<NotificationChannel>(
      prefs.filter((p) => !p.enabled).map((p) => p.channel)
    );

    const effective = new Set<NotificationChannel>();

    // In-app inbox record is the durable source of truth when requested or mandatory
    if (params.isMandatory || params.requestedChannels.includes(NotificationChannel.IN_APP)) {
      effective.add(NotificationChannel.IN_APP);
    }

    for (const ch of params.requestedChannels) {
      if (!CONFIGURABLE_NOTIFICATION_CHANNELS.includes(ch)) continue;
      if (ch === NotificationChannel.IN_APP) {
        if (
          params.isMandatory ||
          isMandatoryPreferenceCombination(params.category, ch) ||
          !disabledChannels.has(ch)
        ) {
          effective.add(ch);
        }
        continue;
      }

      const forced = params.isMandatory || isMandatoryPreferenceCombination(params.category, ch);
      if (!forced && disabledChannels.has(ch)) {
        continue;
      }

      if (ch === NotificationChannel.EMAIL && !params.hasEmail) {
        continue;
      }
      if (ch === NotificationChannel.SMS && !params.hasPhone) {
        continue;
      }
      if (ch === NotificationChannel.PUSH && params.activeDeviceCount <= 0) {
        continue;
      }

      effective.add(ch);
    }

    return Array.from(effective);
  }
}

export const notificationPreferencesService = new NotificationPreferencesService();

