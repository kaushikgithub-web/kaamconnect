import crypto from "crypto";
import {
  NotificationAttemptOutcome,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationPriority,
  Prisma,
} from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { logger } from "../../config/logger";
import { hasAdminPermission } from "../../security/admin-permissions";
import { getNotificationAdapter } from "./adapters/mock-notification-adapters";
import { notificationPreferencesService } from "./notification-preferences.service";
import {
  resolveAndRenderTemplate,
  resolveSupportedLanguage,
} from "./notification-templates";

export interface PublishNotificationInput {
  recipientUserId: string;
  templateKey: string;
  templateVersion?: number;
  language?: string;
  bookingId?: string | null;
  idempotencyKey: string;
  correlationId?: string | null;
  variables?: Record<string, string | number | boolean | null | undefined>;
  deepLink?: string | null;
  channels?: NotificationChannel[];
  priority?: NotificationPriority;
  isMandatory?: boolean;
  expiresAt?: Date | null;
  maxAttempts?: number;
  maxRetryAgeHours?: number;
  structuredData?: Record<string, unknown> | null;
}

export interface PublishAdminsNotificationInput {
  templateKey: string;
  requiredAdminPermission: string;
  templateVersion?: number;
  language?: string;
  bookingId?: string | null;
  idempotencyKey: string;
  correlationId?: string | null;
  variables?: Record<string, string | number | boolean | null | undefined>;
  deepLink?: string | null;
  channels?: NotificationChannel[];
  priority?: NotificationPriority;
  isMandatory?: boolean;
  expiresAt?: Date | null;
  structuredData?: Record<string, unknown> | null;
}

export interface PublishNotificationResult {
  skippedDuplicate: boolean;
  notificationId: string;
  deliveryIds: string[];
  channels: NotificationChannel[];
}

export class NotificationPublisherService {
  /**
   * Publishes a persistent Notification and durable NotificationDelivery outbox records
   * atomically inside the caller's Prisma transaction (`tx`).
   */
  public async publishInTx(
    tx: Prisma.TransactionClient,
    input: PublishNotificationInput
  ): Promise<PublishNotificationResult> {
    const existing = await tx.notification.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: { id: true, channel: true },
    });
    if (existing) {
      return {
        skippedDuplicate: true,
        notificationId: existing.id,
        deliveryIds: [],
        channels: [],
      };
    }

    const user = await tx.user.findUnique({
      where: { id: input.recipientUserId },
      select: {
        id: true,
        email: true,
        phone: true,
        deletedAt: true,
        customerProfile: { select: { preferredLanguage: true } },
      },
    });

    if (!user || user.deletedAt) {
      return {
        skippedDuplicate: false,
        notificationId: "",
        deliveryIds: [],
        channels: [],
      };
    }

    const activeDeviceCount = await tx.notificationDevice.count({
      where: { userId: user.id, isActive: true },
    });

    const preferredLang = resolveSupportedLanguage(
      input.language ||
        user.customerProfile?.preferredLanguage ||
        "en"
    );

    const rendered = await resolveAndRenderTemplate(tx, {
      templateKey: input.templateKey,
      templateVersion: input.templateVersion,
      language: preferredLang,
      variables: input.variables,
      deepLink: input.deepLink,
      overridePriority: input.priority,
      overrideMandatory: input.isMandatory,
    });

    // Enforce channel preference opt-out vs mandatory transactional/security routing
    const requestedChannels =
      input.channels && input.channels.length > 0
        ? input.channels
        : rendered.defaultChannels;

    const effectiveChannels = await notificationPreferencesService.resolveEffectiveChannelsInTx(tx, {
      recipientUserId: user.id,
      category: rendered.category,
      requestedChannels,
      isMandatory: rendered.isMandatory,
      hasEmail: Boolean(user.email),
      hasPhone: Boolean(user.phone),
      activeDeviceCount,
    });

    if (!effectiveChannels.includes(NotificationChannel.IN_APP) && rendered.isMandatory) {
      effectiveChannels.unshift(NotificationChannel.IN_APP);
    }

    // Use createMany({ skipDuplicates: true }) to remain safe against concurrent P2002 in interactive PG tx
    const notificationId = crypto.randomUUID();
    const now = new Date();
    const primaryChannel = effectiveChannels[0] ?? NotificationChannel.IN_APP;

    const createRes = await tx.notification.createMany({
      data: [
        {
          id: notificationId,
          userId: user.id,
          bookingId: input.bookingId ?? null,
          channel: primaryChannel,
          category: rendered.category,
          eventType: rendered.eventType,
          priority: rendered.priority,
          audienceRole: rendered.audienceRole,
          requiredAdminPermission: rendered.requiredAdminPermission,
          idempotencyKey: input.idempotencyKey,
          title: rendered.title,
          body: rendered.body,
          actionUrl: rendered.actionUrl,
          deepLink: rendered.deepLink,
          structuredData: (input.structuredData ?? rendered.sanitizedVariables) as Prisma.InputJsonValue,
          language: rendered.language,
          templateKey: rendered.templateKey,
          templateVersion: rendered.templateVersion,
          isMandatory: rendered.isMandatory,
          expiresAt: input.expiresAt ?? null,
          isRead: false,
          sentAt: now,
        },
      ],
      skipDuplicates: true,
    });

    if (createRes.count === 0) {
      const winner = await tx.notification.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        select: { id: true },
      });
      return {
        skippedDuplicate: true,
        notificationId: winner?.id ?? notificationId,
        deliveryIds: [],
        channels: [],
      };
    }

    const maxAttempts = Math.max(1, input.maxAttempts ?? 5);
    const maxRetryAgeMs = (input.maxRetryAgeHours ?? 24) * 60 * 60 * 1000;
    const maxRetryUntil = new Date(now.getTime() + maxRetryAgeMs);

    const payloadSnapshot: Prisma.InputJsonValue = {
      title: rendered.title,
      body: rendered.body,
      emailSubject: rendered.emailSubject,
      emailBodyHtml: rendered.emailBodyHtml,
      smsBody: rendered.smsBody,
      pushTitle: rendered.pushTitle,
      pushBody: rendered.pushBody,
      deepLink: rendered.deepLink,
      category: rendered.category,
      eventType: rendered.eventType,
      audienceRole: rendered.audienceRole,
      language: rendered.language,
    };

    const deliveryIds: string[] = [];

    for (const channel of effectiveChannels) {
      const adapter = getNotificationAdapter(channel);
      const deliveryId = crypto.randomUUID();
      const deliveryIdempotencyKey = `${input.idempotencyKey}:${channel}`;
      const isInAppImmediate = channel === NotificationChannel.IN_APP;

      const delivCreate = await tx.notificationDelivery.createMany({
        data: [
          {
            id: deliveryId,
            notificationId,
            recipientUserId: user.id,
            channel,
            provider: adapter.providerName,
            idempotencyKey: deliveryIdempotencyKey,
            status: isInAppImmediate
              ? NotificationDeliveryStatus.DELIVERED
              : NotificationDeliveryStatus.PENDING,
            attempts: isInAppImmediate ? 1 : 0,
            maxAttempts,
            maxRetryUntil,
            externalMessageId: isInAppImmediate ? `inapp-${notificationId}` : null,
            deliveredAt: isInAppImmediate ? now : null,
            payloadSnapshot,
            correlationId: input.correlationId ?? null,
          },
        ],
        skipDuplicates: true,
      });

      if (delivCreate.count > 0) {
        deliveryIds.push(deliveryId);
        if (isInAppImmediate) {
          await tx.notificationDeliveryAttempt.create({
            data: {
              deliveryId,
              attemptNumber: 1,
              workerToken: crypto.randomUUID(),
              channel,
              provider: adapter.providerName,
              outcome: NotificationAttemptOutcome.DELIVERED,
              externalMessageId: `inapp-${notificationId}`,
              durationMs: 0,
              attemptedAt: now,
            },
          });
        }
      }
    }

    return {
      skippedDuplicate: false,
      notificationId,
      deliveryIds,
      channels: effectiveChannels,
    };
  }

  /**
   * Publishes an ADMIN-audience notification to all active admins holding `requiredAdminPermission`.
   */
  public async publishForAdminsInTx(
    tx: Prisma.TransactionClient,
    input: PublishAdminsNotificationInput
  ): Promise<PublishNotificationResult[]> {
    const admins = await tx.adminProfile.findMany({
      where: {
        user: {
          status: "ACTIVE",
          deletedAt: null,
        },
      },
      select: {
        userId: true,
        role: true,
      },
    });

    const eligibleAdmins = admins.filter((a) =>
      hasAdminPermission(a.role, input.requiredAdminPermission)
    );

    const results: PublishNotificationResult[] = [];
    for (const admin of eligibleAdmins) {
      const res = await this.publishInTx(tx, {
        recipientUserId: admin.userId,
        templateKey: input.templateKey,
        templateVersion: input.templateVersion,
        language: input.language,
        bookingId: input.bookingId,
        idempotencyKey: `${input.idempotencyKey}:admin:${admin.userId}`,
        correlationId: input.correlationId,
        variables: input.variables,
        deepLink: input.deepLink,
        channels: input.channels,
        priority: input.priority,
        isMandatory: input.isMandatory,
        expiresAt: input.expiresAt,
        structuredData: input.structuredData,
      });
      results.push(res);
    }

    return results;
  }

  /**
   * Best-effort wrapper for non-blocking notifications after commit or operational alerts.
   * Failures are logged and swallowed so primary workflows never fail due to notification issues.
   */
  public async publishSafe(input: PublishNotificationInput): Promise<void> {
    try {
      await prisma.$transaction(async (tx) => {
        await this.publishInTx(tx, input);
      });
    } catch (err) {
      logger.error(
        {
          err,
          templateKey: input.templateKey,
          idempotencyKey: input.idempotencyKey,
          recipientUserId: input.recipientUserId,
        },
        "[NotificationPublisher] Non-fatal error publishing best-effort notification"
      );
    }
  }

  public async publishAdminsSafe(input: PublishAdminsNotificationInput): Promise<void> {
    try {
      await prisma.$transaction(async (tx) => {
        await this.publishForAdminsInTx(tx, input);
      });
    } catch (err) {
      logger.error(
        {
          err,
          templateKey: input.templateKey,
          idempotencyKey: input.idempotencyKey,
        },
        "[NotificationPublisher] Non-fatal error publishing admin operational notification"
      );
    }
  }
}

export const notificationPublisherService = new NotificationPublisherService();
