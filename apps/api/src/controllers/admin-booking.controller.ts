import { Request, Response, NextFunction } from "express";
import { BookingStatus } from "@prisma/client";
import { z } from "zod";
import { adminBookingService } from "../services/admin-booking.service";
import { sendError, sendSuccess } from "../utils/response";
import {
  booleanQuerySchema,
  getAdminActor,
  getAdminRequestMeta,
  paginationSchema,
  safeTextSchema,
  uuidSchema,
} from "../utils/admin-validation";

const listBookingsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(BookingStatus).optional(),
  cityHubId: uuidSchema.optional(),
  serviceAreaId: uuidSchema.optional(),
  serviceId: uuidSchema.optional(),
  assigned: booleanQuerySchema.optional(),
  providerId: uuidSchema.optional(),
  customerId: uuidSchema.optional(),
  createdFrom: z.coerce.date().optional(),
  createdTo: z.coerce.date().optional(),
  scheduledFrom: z.coerce.date().optional(),
  scheduledTo: z.coerce.date().optional(),
  search: z.string().trim().max(100).optional(),
  sortBy: z.enum(["createdAt", "scheduledDate", "totalAmount", "status"]).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

const assignProviderSchema = z
  .object({
    providerId: uuidSchema,
    isReassignment: z.boolean().optional(),
    reason: safeTextSchema(10, 500, "reason").optional(),
    expectedStatus: z.nativeEnum(BookingStatus).optional(),
  })
  .strict();

export class AdminBookingController {
  public async listBookings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listBookingsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await adminBookingService.listBookings(getAdminActor(req), parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getBooking(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId.", 400);
        return;
      }
      const result = await adminBookingService.getBookingById(getAdminActor(req), id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async assignProvider(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      const parsed = assignProviderSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid bookingId or assignment payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await adminBookingService.assignProvider(
        getAdminActor(req),
        id.data,
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const adminBookingController = new AdminBookingController();
