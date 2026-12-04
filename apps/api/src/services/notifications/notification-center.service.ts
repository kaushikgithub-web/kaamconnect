import {
  NotificationAudienceRole,
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  Prisma,
} from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError, AuthenticatedAdmin } from "../../types";
import {
  AdminPermission,
  ROLE_PERMISSIONS,
  assertAdminPermission,
  hasAdminPermission,
} from "../../security/admin-permissions";
import { appendAdminAuditLog } from "../admin-audit.service";

export const MAX_REPLAY_BATCH_SIZE = 50;
export const DEFAULT_REPLAY_BATCH_SIZE = 25;

export interface InboxListFilters {
  userId: string;
  audienceRole: NotificationAudienceRole;
  unreadOnly?: boolean;
  category?: NotificationCategory;
  page?: number;
  pageSize?: number;
}

export interface AdminRequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

export class NotificationCenterService {
  /**
   * Lists customer/provider inbox notifications strictly scoped by (userId, audienceRole).
   * Expired notifications are ALWAYS excluded from customer and partner inboxes.
   */
  public async listInboxNotifications(filters: InboxListFilters) {
    if (
      filters.audienceRole !== NotificationAudienceRole.CUSTOMER &&
      filters.audienceRole !== NotificationAudienceRole.PROVIDER
    ) {
      throw new AppError("Invalid inbox audience role", 400, "INVALID_AUDIENCE_ROLE");
    }

    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(50, Math.max(1, filters.pageSize ?? 20));
    const now = new Date();

    const where: Prisma.NotificationWhereInput = {
      userId: filters.userId,
      audienceRole: filters.audienceRole,
      ...(filters.unreadOnly ? { isRead: false } : {}),
      ...(filters.category ? { category: filters.category } : {}),
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    };

    const [items, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          bookingId: true,
          category: true,
          eventType: true,
          priority: true,
          audienceRole: true,
          title: true,
          body: true,
          deepLink: true,
          actionUrl: true,
          structuredData: true,
          language: true,
          templateKey: true,
          templateVersion: true,
          isMandatory: true,
          isRead: true,
          readAt: true,
          sentAt: true,
          expiresAt: true,
          createdAt: true,
        },
      }),
      prisma.notification.count({ where }),
      this.getUnreadCount({
        userId: filters.userId,
        audienceRole: filters.audienceRole,
      }),
    ]);

    return {
      items,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
      unreadCount,
    };
  }

  public async getUnreadCount(params: {
    userId: string;
    audienceRole: NotificationAudienceRole;
  }): Promise<number> {
    const now = new Date();
    return prisma.notification.count({
      where: {
        userId: params.userId,
        audienceRole: params.audienceRole,
        isRead: false,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });
  }

  public async markAsRead(params: {
    userId: string;
    audienceRole: NotificationAudienceRole;
    notificationId: string;
  }) {
    const existing = await prisma.notification.findUnique({
      where: { id: params.notificationId },
    });

    if (!existing) {
      throw new AppError("Notification not found", 404, "NOTIFICATION_NOT_FOUND");
    }

    if (
      existing.userId !== params.userId ||
      existing.audienceRole !== params.audienceRole
    ) {
      throw new AppError(
        "Forbidden: notification does not belong to your active profile",
        403,
        "FORBIDDEN"
      );
    }

    if (existing.expiresAt && existing.expiresAt.getTime() <= Date.now()) {
      throw new AppError("Notification has expired", 404, "NOTIFICATION_NOT_FOUND");
    }

    if (existing.isRead) {
      return existing;
    }

    const updated = await prisma.notification.update({
      where: { id: existing.id },
      data: {
        isRead: true,
        readAt: existing.readAt ?? new Date(),
      },
    });

    return updated;
  }

  public async markAllAsRead(params: {
    userId: string;
    audienceRole: NotificationAudienceRole;
    category?: NotificationCategory;
  }) {
    const now = new Date();
    const res = await prisma.notification.updateMany({
      where: {
        userId: params.userId,
        audienceRole: params.audienceRole,
        isRead: false,
        ...(params.category ? { category: params.category } : {}),
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      data: {
        isRead: true,
        readAt: now,
      },
    });

    return { markedCount: res.count };
  }

  // -------------------- ADMIN INBOX & DELIVERY OPS --------------------

  public async listAdminInbox(
    actor: AuthenticatedAdmin,
    filters: {
      unreadOnly?: boolean;
      category?: NotificationCategory;
      includeExpired?: boolean;
      page?: number;
      pageSize?: number;
    }
  ) {
    assertAdminPermission(actor, AdminPermission.NOTIFICATIONS_READ);

    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(50, Math.max(1, filters.pageSize ?? 20));
    const now = new Date();
    const allowedPermissions = Array.from(ROLE_PERMISSIONS[actor.role] ?? []);

    const permissionClause: Prisma.NotificationWhereInput = {
      OR: [
        { requiredAdminPermission: null },
        ...(allowedPermissions.length > 0
          ? [{ requiredAdminPermission: { in: allowedPermissions } }]
          : []),
      ],
    };

    const expiryClause: Prisma.NotificationWhereInput | null = filters.includeExpired
      ? null
      : { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };

    const andFilters: Prisma.NotificationWhereInput[] = [permissionClause];
    if (expiryClause) {
      andFilters.push(expiryClause);
    }

    const baseWhere: Prisma.NotificationWhereInput = {
      userId: actor.userId,
      audienceRole: NotificationAudienceRole.ADMIN,
      ...(filters.category ? { category: filters.category } : {}),
      AND: andFilters,
    };

    const listWhere: Prisma.NotificationWhereInput = {
      ...baseWhere,
      ...(filters.unreadOnly ? { isRead: false } : {}),
    };

    const unreadWhere: Prisma.NotificationWhereInput = {
      ...baseWhere,
      isRead: false,
    };

    const [items, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where: listWhere,
        orderBy: [{ createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.notification.count({ where: listWhere }),
      prisma.notification.count({ where: unreadWhere }),
    ]);

    return {
      items,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
      unreadCount,
    };
  }

  public async markAdminNotificationAsRead(
    actor: AuthenticatedAdmin,
    notificationId: string
  ) {
    assertAdminPermission(actor, AdminPermission.NOTIFICATIONS_READ);

    const existing = await prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!existing) {
      throw new AppError("Notification not found", 404, "NOTIFICATION_NOT_FOUND");
    }
    if (
      existing.userId !== actor.userId ||
      existing.audienceRole !== NotificationAudienceRole.ADMIN
    ) {
      throw new AppError(
        "Forbidden: cannot read or mutate another administrator's notification",
        403,
        "FORBIDDEN"
      );
    }
    if (
      existing.requiredAdminPermission &&
      !hasAdminPermission(actor.role, existing.requiredAdminPermission)
    ) {
      throw new AppError(
        `Role ${actor.role} lacks required permission ${existing.requiredAdminPermission}`,
        403,
        "FORBIDDEN"
      );
    }
    if (existing.isRead) {
      return existing;
    }

    return prisma.notification.update({
      where: { id: existing.id },
      data: {
        isRead: true,
        readAt: new Date(),
      },
    });
  }

  public async getAdminDeliverySummary(actor: AuthenticatedAdmin) {
    assertAdminPermission(actor, AdminPermission.NOTIFICATIONS_READ);

    const grouped = await prisma.notificationDelivery.groupBy({
      by: ["status", "channel"],
      _count: { _all: true },
    });

    const totalsByStatus: Record<NotificationDeliveryStatus, number> = {
      PENDING: 0,
      PROCESSING: 0,
      RETRY_SCHEDULED: 0,
      DELIVERED: 0,
      FAILED: 0,
      DEAD_LETTERED: 0,
    };

    for (const g of grouped) {
      totalsByStatus[g.status] += g._count._all;
    }

    const recentDeadLetters = await prisma.notificationDelivery.findMany({
      where: {
        status: {
          in: [
            NotificationDeliveryStatus.DEAD_LETTERED,
            NotificationDeliveryStatus.FAILED,
          ],
        },
      },
      orderBy: [{ updatedAt: "desc" }],
      take: 20,
      select: {
        id: true,
        notificationId: true,
        channel: true,
        provider: true,
        status: true,
        uncertainOutcome: true,
        attempts: true,
        maxAttempts: true,
        lastErrorCode: true,
        lastErrorMessage: true,
        lastErrorAt: true,
        deadLetteredAt: true,
        createdAt: true,
      },
    });

    return {
      totalsByStatus,
      breakdown: grouped.map((g) => ({
        status: g.status,
        channel: g.channel,
        count: g._count._all,
      })),
      recentFailures: recentDeadLetters,
    };
  }

  public async listAdminDeliveries(
    actor: AuthenticatedAdmin,
    filters: {
      status?: NotificationDeliveryStatus;
      channel?: NotificationChannel;
      notificationId?: string;
      page?: number;
      pageSize?: number;
    }
  ) {
    assertAdminPermission(actor, AdminPermission.NOTIFICATIONS_READ);

    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));

    const where: Prisma.NotificationDeliveryWhereInput = {
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.channel ? { channel: filters.channel } : {}),
      ...(filters.notificationId ? { notificationId: filters.notificationId } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.notificationDelivery.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          notificationId: true,
          recipientUserId: true,
          channel: true,
          provider: true,
          idempotencyKey: true,
          status: true,
          uncertainOutcome: true,
          attempts: true,
          maxAttempts: true,
          nextAttemptAt: true,
          maxRetryUntil: true,
          lastErrorCode: true,
          lastErrorMessage: true,
          lastErrorAt: true,
          externalMessageId: true,
          deliveredAt: true,
          deadLetteredAt: true,
          createdAt: true,
          updatedAt: true,
          attemptLogs: {
            orderBy: [{ attemptNumber: "asc" }],
            select: {
              id: true,
              attemptNumber: true,
              channel: true,
              provider: true,
              outcome: true,
              uncertainOutcome: true,
              errorCode: true,
              errorMessage: true,
              durationMs: true,
              attemptedAt: true,
            },
          },
        },
      }),
      prisma.notificationDelivery.count({ where }),
    ]);

    return {
      items,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  public async retryDelivery(
    actor: AuthenticatedAdmin,
    deliveryId: string,
    reason: string,
    meta: AdminRequestMeta = {}
  ) {
    assertAdminPermission(actor, AdminPermission.NOTIFICATIONS_OPERATIONS_MANAGE);

    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) {
      throw new AppError("Retry reason must be at least 3 characters", 400, "INVALID_RETRY_REASON");
    }

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          status: NotificationDeliveryStatus;
          channel: NotificationChannel;
          attempts: number;
          maxAttempts: number;
        }>
      >`
        SELECT nd."id", nd."status", nd."channel", nd."attempts", nd."maxAttempts"
        FROM "notification_deliveries" nd
        WHERE nd."id" = ${deliveryId}::uuid
        FOR UPDATE
      `;

      const delivery = locked[0];
      if (!delivery) {
        throw new AppError("Notification delivery not found", 404, "DELIVERY_NOT_FOUND");
      }

      if (delivery.status === NotificationDeliveryStatus.DELIVERED) {
        throw new AppError(
          "Cannot retry a notification delivery that is already DELIVERED",
          409,
          "DELIVERY_ALREADY_DELIVERED"
        );
      }

      if (delivery.status === NotificationDeliveryStatus.PROCESSING) {
        throw new AppError(
          "Delivery is currently leased by an active worker",
          409,
          "DELIVERY_IN_PROGRESS"
        );
      }

      if (
        delivery.status === NotificationDeliveryStatus.PENDING ||
        delivery.status === NotificationDeliveryStatus.RETRY_SCHEDULED
      ) {
        throw new AppError(
          `Delivery in status ${delivery.status} is already queued and cannot be manually retried concurrently`,
          409,
          "DELIVERY_ALREADY_QUEUED"
        );
      }

      // Only FAILED or DEAD_LETTERED terminal rows can be manually transitioned to PENDING
      const now = new Date();
      const updated = await tx.notificationDelivery.update({
        where: { id: delivery.id },
        data: {
          status: NotificationDeliveryStatus.PENDING,
          uncertainOutcome: false,
          maxAttempts: Math.max(delivery.maxAttempts, delivery.attempts + 3),
          nextAttemptAt: now,
          maxRetryUntil: new Date(now.getTime() + 24 * 60 * 60 * 1000),
          lockedAt: null,
          leaseExpiresAt: null,
          workerToken: null,
          deadLetteredAt: null,
        },
        select: {
          id: true,
          notificationId: true,
          channel: true,
          provider: true,
          status: true,
          uncertainOutcome: true,
          attempts: true,
          maxAttempts: true,
          nextAttemptAt: true,
          maxRetryUntil: true,
          updatedAt: true,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "NOTIFICATION_DELIVERY_MANUAL_RETRY",
          targetEntityType: "NotificationDelivery",
          targetEntityId: delivery.id,
          description: `Manual notification delivery retry queued: ${trimmedReason}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            previousStatus: delivery.status,
            newStatus: NotificationDeliveryStatus.PENDING,
            channel: delivery.channel,
            reason: trimmedReason,
          },
        },
        tx
      );

      return {
        alreadyQueued: false,
        delivery: updated,
      };
    });
  }

  public async replayDeadLetterDeliveries(
    actor: AuthenticatedAdmin,
    params: {
      channel?: NotificationChannel;
      limit?: number;
      reason: string;
    },
    meta: AdminRequestMeta = {}
  ) {
    assertAdminPermission(actor, AdminPermission.NOTIFICATIONS_OPERATIONS_MANAGE);

    const trimmedReason = params.reason.trim();
    if (trimmedReason.length < 3) {
      throw new AppError("Replay reason must be at least 3 characters", 400, "INVALID_REPLAY_REASON");
    }

    const requestedLimit = params.limit ?? DEFAULT_REPLAY_BATCH_SIZE;
    if (
      !Number.isInteger(requestedLimit) ||
      requestedLimit < 1 ||
      requestedLimit > MAX_REPLAY_BATCH_SIZE
    ) {
      throw new AppError(
        `Bulk replay batch limit must be between 1 and ${MAX_REPLAY_BATCH_SIZE}`,
        400,
        "REPLAY_BATCH_LIMIT_EXCEEDED"
      );
    }

    return prisma.$transaction(async (tx) => {
      // Atomic SKIP LOCKED claim-and-update ensures concurrent bulk replay requests
      // claim strictly disjoint DEAD_LETTERED rows and never touch DELIVERED/PENDING/PROCESSING rows.
      const replayedRows = params.channel
        ? await tx.$queryRaw<Array<{ id: string; channel: NotificationChannel }>>`
            WITH candidate_dlq AS (
              SELECT nd."id", nd."attempts", nd."maxAttempts"
              FROM "notification_deliveries" nd
              WHERE nd."status" = 'DEAD_LETTERED'::"NotificationDeliveryStatus"
                AND nd."channel" = ${params.channel}::"NotificationChannel"
              ORDER BY nd."createdAt" ASC
              LIMIT ${requestedLimit}
              FOR UPDATE OF nd SKIP LOCKED
            )
            UPDATE "notification_deliveries" nd
            SET
              "status" = 'PENDING'::"NotificationDeliveryStatus",
              "uncertainOutcome" = false,
              "maxAttempts" = GREATEST(candidate_dlq."maxAttempts", candidate_dlq."attempts" + 3),
              "nextAttemptAt" = clock_timestamp(),
              "maxRetryUntil" = clock_timestamp() + INTERVAL '24 hours',
              "lockedAt" = NULL,
              "leaseExpiresAt" = NULL,
              "workerToken" = NULL,
              "deadLetteredAt" = NULL,
              "updatedAt" = clock_timestamp()
            FROM candidate_dlq
            WHERE nd."id" = candidate_dlq."id"
            RETURNING nd."id", nd."channel"
          `
        : await tx.$queryRaw<Array<{ id: string; channel: NotificationChannel }>>`
            WITH candidate_dlq AS (
              SELECT nd."id", nd."attempts", nd."maxAttempts"
              FROM "notification_deliveries" nd
              WHERE nd."status" = 'DEAD_LETTERED'::"NotificationDeliveryStatus"
              ORDER BY nd."createdAt" ASC
              LIMIT ${requestedLimit}
              FOR UPDATE OF nd SKIP LOCKED
            )
            UPDATE "notification_deliveries" nd
            SET
              "status" = 'PENDING'::"NotificationDeliveryStatus",
              "uncertainOutcome" = false,
              "maxAttempts" = GREATEST(candidate_dlq."maxAttempts", candidate_dlq."attempts" + 3),
              "nextAttemptAt" = clock_timestamp(),
              "maxRetryUntil" = clock_timestamp() + INTERVAL '24 hours',
              "lockedAt" = NULL,
              "leaseExpiresAt" = NULL,
              "workerToken" = NULL,
              "deadLetteredAt" = NULL,
              "updatedAt" = clock_timestamp()
            FROM candidate_dlq
            WHERE nd."id" = candidate_dlq."id"
            RETURNING nd."id", nd."channel"
          `;

      const replayedIds = replayedRows.map((r) => r.id);
      const outcome = replayedIds.length > 0 ? "REPLAYED" : "NO_ELIGIBLE_DEAD_LETTERS";

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "NOTIFICATION_DEAD_LETTER_REPLAY",
          targetEntityType: "NotificationDelivery",
          targetEntityId: replayedIds[0] ?? "NONE",
          description: `Replayed ${replayedIds.length} dead-lettered notification deliveries (${outcome}): ${trimmedReason}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            outcome,
            requestedLimit,
            replayedCount: replayedIds.length,
            replayedIds,
            channel: params.channel ?? null,
            reason: trimmedReason,
          },
        },
        tx
      );

      return {
        outcome,
        requestedLimit,
        maxBatchSize: MAX_REPLAY_BATCH_SIZE,
        replayedCount: replayedIds.length,
        replayedIds,
      };
    });
  }
}

export const notificationCenterService = new NotificationCenterService();
