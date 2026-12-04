import { NextFunction, Request, Response } from "express";
import {
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
} from "@prisma/client";
import { z } from "zod";
import { sendSuccess } from "../utils/response";
import {
  MAX_REPLAY_BATCH_SIZE,
  notificationCenterService,
} from "../services/notifications";

const uuidSchema = z.string().uuid("Invalid UUID identifier");

const adminInboxQuerySchema = z
  .object({
    unreadOnly: z
      .union([z.boolean(), z.enum(["true", "false"])])
      .optional()
      .transform((val) => val === true || val === "true"),
    category: z.nativeEnum(NotificationCategory).optional(),
    includeExpired: z
      .union([z.boolean(), z.enum(["true", "false"])])
      .optional()
      .transform((val) => val === true || val === "true"),
    page: z.coerce.number().int().positive().max(1000).optional(),
    pageSize: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();

const listDeliveriesQuerySchema = z
  .object({
    status: z.nativeEnum(NotificationDeliveryStatus).optional(),
    channel: z.nativeEnum(NotificationChannel).optional(),
    notificationId: z.string().uuid().optional(),
    page: z.coerce.number().int().positive().max(1000).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

const retryDeliveryBodySchema = z
  .object({
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

const replayDeadLettersBodySchema = z
  .object({
    channel: z.nativeEnum(NotificationChannel).optional(),
    limit: z.coerce.number().int().min(1).max(MAX_REPLAY_BATCH_SIZE).optional(),
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

export class AdminNotificationController {
  public async listInbox(req: Request, res: Response, next: NextFunction) {
    try {
      const query = adminInboxQuerySchema.parse(req.query);
      const result = await notificationCenterService.listAdminInbox(req.admin!, query);
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }

  public async markRead(req: Request, res: Response, next: NextFunction) {
    try {
      const notificationId = uuidSchema.parse(req.params.notificationId);
      const notification = await notificationCenterService.markAdminNotificationAsRead(
        req.admin!,
        notificationId
      );
      sendSuccess(res, { notification }, 200, "Admin notification marked as read.");
    } catch (err) {
      next(err);
    }
  }

  public async getDeliveriesSummary(req: Request, res: Response, next: NextFunction) {
    try {
      const summary = await notificationCenterService.getAdminDeliverySummary(req.admin!);
      sendSuccess(res, summary);
    } catch (err) {
      next(err);
    }
  }

  public async listDeliveries(req: Request, res: Response, next: NextFunction) {
    try {
      const query = listDeliveriesQuerySchema.parse(req.query);
      const result = await notificationCenterService.listAdminDeliveries(req.admin!, query);
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }

  public async retryDelivery(req: Request, res: Response, next: NextFunction) {
    try {
      const deliveryId = uuidSchema.parse(req.params.deliveryId);
      const body = retryDeliveryBodySchema.parse(req.body);
      const result = await notificationCenterService.retryDelivery(
        req.admin!,
        deliveryId,
        body.reason,
        {
          ipAddress: req.ip,
          userAgent: req.headers["user-agent"] ?? null,
        }
      );
      sendSuccess(res, result, 200, "Delivery queued for retry.");
    } catch (err) {
      next(err);
    }
  }

  public async replayDeadLetters(req: Request, res: Response, next: NextFunction) {
    try {
      const body = replayDeadLettersBodySchema.parse(req.body);
      const result = await notificationCenterService.replayDeadLetterDeliveries(
        req.admin!,
        body,
        {
          ipAddress: req.ip,
          userAgent: req.headers["user-agent"] ?? null,
        }
      );
      sendSuccess(res, result, 200, "Dead-letter deliveries queued for replay.");
    } catch (err) {
      next(err);
    }
  }
}

export const adminNotificationController = new AdminNotificationController();

