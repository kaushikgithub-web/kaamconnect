import { NextFunction, Request, Response } from "express";
import {
  DevicePlatform,
  NotificationAudienceRole,
  NotificationCategory,
  NotificationChannel,
} from "@prisma/client";
import { z } from "zod";
import { AppError } from "../types";
import { sendSuccess } from "../utils/response";
import {
  notificationCenterService,
  notificationDeviceService,
  notificationPreferencesService,
} from "../services/notifications";

const uuidParamSchema = z.string().uuid("Invalid UUID identifier");

const listNotificationsQuerySchema = z
  .object({
    unreadOnly: z
      .union([z.boolean(), z.enum(["true", "false"])])
      .optional()
      .transform((val) => val === true || val === "true"),
    category: z.nativeEnum(NotificationCategory).optional(),
    page: z.coerce.number().int().positive().max(1000).optional(),
    pageSize: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();

const markAllReadBodySchema = z
  .object({
    category: z.nativeEnum(NotificationCategory).optional(),
  })
  .strict();

const updatePreferencesSchema = z
  .object({
    preferences: z
      .array(
        z
          .object({
            category: z.nativeEnum(NotificationCategory),
            channel: z.nativeEnum(NotificationChannel),
            enabled: z.boolean(),
          })
          .strict()
      )
      .min(1)
      .max(50),
  })
  .strict();

const registerDeviceSchema = z
  .object({
    platform: z.nativeEnum(DevicePlatform),
    deviceToken: z.string().trim().min(16).max(512),
    deviceInstallationId: z.string().trim().min(4).max(120).optional(),
    previousDeviceToken: z.string().trim().min(16).max(512).optional(),
    appRoleContext: z
      .enum([NotificationAudienceRole.CUSTOMER, NotificationAudienceRole.PROVIDER])
      .optional(),
  })
  .strict();

export class NotificationController {
  // ---------------- CUSTOMER INBOX ----------------
  public async listCustomerNotifications(req: Request, res: Response, next: NextFunction) {
    try {
      const query = listNotificationsQuerySchema.parse(req.query);
      const data = await notificationCenterService.listInboxNotifications({
        userId: req.user!.id,
        audienceRole: NotificationAudienceRole.CUSTOMER,
        ...query,
      });
      sendSuccess(res, data);
    } catch (err) {
      next(err);
    }
  }

  public async getCustomerUnreadCount(req: Request, res: Response, next: NextFunction) {
    try {
      const unreadCount = await notificationCenterService.getUnreadCount({
        userId: req.user!.id,
        audienceRole: NotificationAudienceRole.CUSTOMER,
      });
      sendSuccess(res, { unreadCount });
    } catch (err) {
      next(err);
    }
  }

  public async markCustomerNotificationRead(req: Request, res: Response, next: NextFunction) {
    try {
      const notificationId = uuidParamSchema.parse(req.params.notificationId);
      const notification = await notificationCenterService.markAsRead({
        userId: req.user!.id,
        audienceRole: NotificationAudienceRole.CUSTOMER,
        notificationId,
      });
      sendSuccess(res, { notification }, 200, "Notification marked as read.");
    } catch (err) {
      next(err);
    }
  }

  public async markAllCustomerNotificationsRead(req: Request, res: Response, next: NextFunction) {
    try {
      const body = markAllReadBodySchema.parse(req.body ?? {});
      const result = await notificationCenterService.markAllAsRead({
        userId: req.user!.id,
        audienceRole: NotificationAudienceRole.CUSTOMER,
        category: body.category,
      });
      sendSuccess(res, result, 200, "All notifications marked as read.");
    } catch (err) {
      next(err);
    }
  }

  // ---------------- PROVIDER / PARTNER INBOX ----------------
  public async listProviderNotifications(req: Request, res: Response, next: NextFunction) {
    try {
      const query = listNotificationsQuerySchema.parse(req.query);
      const data = await notificationCenterService.listInboxNotifications({
        userId: req.user!.id,
        audienceRole: NotificationAudienceRole.PROVIDER,
        ...query,
      });
      sendSuccess(res, data);
    } catch (err) {
      next(err);
    }
  }

  public async getProviderUnreadCount(req: Request, res: Response, next: NextFunction) {
    try {
      const unreadCount = await notificationCenterService.getUnreadCount({
        userId: req.user!.id,
        audienceRole: NotificationAudienceRole.PROVIDER,
      });
      sendSuccess(res, { unreadCount });
    } catch (err) {
      next(err);
    }
  }

  public async markProviderNotificationRead(req: Request, res: Response, next: NextFunction) {
    try {
      const notificationId = uuidParamSchema.parse(req.params.notificationId);
      const notification = await notificationCenterService.markAsRead({
        userId: req.user!.id,
        audienceRole: NotificationAudienceRole.PROVIDER,
        notificationId,
      });
      sendSuccess(res, { notification }, 200, "Notification marked as read.");
    } catch (err) {
      next(err);
    }
  }

  public async markAllProviderNotificationsRead(req: Request, res: Response, next: NextFunction) {
    try {
      const body = markAllReadBodySchema.parse(req.body ?? {});
      const result = await notificationCenterService.markAllAsRead({
        userId: req.user!.id,
        audienceRole: NotificationAudienceRole.PROVIDER,
        category: body.category,
      });
      sendSuccess(res, result, 200, "All notifications marked as read.");
    } catch (err) {
      next(err);
    }
  }

  // ---------------- PREFERENCES ----------------
  public async getPreferences(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await notificationPreferencesService.getUserPreferences(req.user!.id);
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }

  public async updatePreferences(req: Request, res: Response, next: NextFunction) {
    try {
      const parsed = updatePreferencesSchema.parse(req.body);
      const result = await notificationPreferencesService.updateUserPreferences(
        req.user!.id,
        parsed.preferences
      );
      sendSuccess(res, result, 200, "Notification preferences updated.");
    } catch (err) {
      next(err);
    }
  }

  // ---------------- PUSH DEVICES ----------------
  public async registerDevice(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) {
        throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
      }
      const parsed = registerDeviceSchema.parse(req.body);
      const result = await notificationDeviceService.registerDevice({
        userId: req.user.id,
        platform: parsed.platform,
        deviceToken: parsed.deviceToken,
        deviceInstallationId: parsed.deviceInstallationId,
        previousDeviceToken: parsed.previousDeviceToken,
        appRoleContext: parsed.appRoleContext,
      });
      sendSuccess(res, result, result.idempotentReuse ? 200 : 201, "Device registered.");
    } catch (err) {
      next(err);
    }
  }

  public async listDevices(req: Request, res: Response, next: NextFunction) {
    try {
      const devices = await notificationDeviceService.listUserDevices(req.user!.id);
      sendSuccess(res, { devices });
    } catch (err) {
      next(err);
    }
  }

  public async revokeDevice(req: Request, res: Response, next: NextFunction) {
    try {
      const deviceId = uuidParamSchema.parse(req.params.deviceId);
      const device = await notificationDeviceService.revokeDevice(req.user!.id, deviceId);
      sendSuccess(res, { device }, 200, "Device revoked.");
    } catch (err) {
      next(err);
    }
  }
}

export const notificationController = new NotificationController();

