import { Request, Response, NextFunction } from "express";
import { CancellationReasonCode } from "@prisma/client";
import { z } from "zod";
import { customerBookingService } from "../services/customer-booking.service";
import { pricingSnapshotService } from "../services/pricing-snapshot.service";
import { bookingEvidenceService } from "../services/booking-evidence.service";
import { sendError, sendSuccess } from "../utils/response";
import { safeTextSchema, uuidSchema } from "../utils/admin-validation";

const confirmCompletionSchema = z
  .object({
    otp: z.string().trim().regex(/^\d{6}$/, "OTP must be a 6-digit numeric code"),
  })
  .strict();

const createBookingSchema = z
  .object({
    serviceId: uuidSchema,
    addressId: uuidSchema,
    scheduledDate: z.coerce.date(),
    scheduledTimeSlot: safeTextSchema(3, 50, "scheduledTimeSlot"),
    customerNotes: safeTextSchema(1, 1000, "customerNotes").optional(),
    isEmergency: z.boolean().optional(),
    alternatePhone: z.string().trim().regex(/^\d{10}$/).optional(),
    idempotencyKey: safeTextSchema(8, 100, "idempotencyKey").optional(),
  })
  .strict();

const cancelBookingSchema = z
  .object({
    reasonCode: z.nativeEnum(CancellationReasonCode).optional(),
    explanation: safeTextSchema(3, 1000, "explanation").optional(),
    reason: safeTextSchema(5, 255, "reason").optional(),
    detailedNotes: safeTextSchema(1, 1000, "detailedNotes").optional(),
  })
  .strict()
  .refine((val) => Boolean(val.reasonCode || val.reason), {
    message: "Either reasonCode or reason is required.",
  });

export class CustomerBookingController {
  public async getServicePricing(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.serviceId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid serviceId.", 400);
        return;
      }
      const result = await pricingSnapshotService.getPublicOrCustomerServicePricing(id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async createBooking(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const headerKey =
        typeof req.headers["idempotency-key"] === "string"
          ? req.headers["idempotency-key"].trim()
          : undefined;
      const bodyWithKey =
        headerKey && req.body && typeof req.body === "object" && !("idempotencyKey" in req.body)
          ? { ...req.body, idempotencyKey: headerKey }
          : req.body;

      const parsed = createBookingSchema.safeParse(bodyWithKey);
      if (!parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid booking creation payload. Server computes all pricing terms automatically.",
          400,
          parsed.error.flatten()
        );
        return;
      }

      const result = await customerBookingService.createBooking(req.user!.id, parsed.data);
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async getInvoice(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId.", 400);
        return;
      }
      const result = await pricingSnapshotService.getBookingInvoiceForActor(
        { role: "CUSTOMER", userId: req.user!.id },
        id.data
      );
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
      const result = await customerBookingService.getBooking(req.user!.id, id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getTimeline(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId.", 400);
        return;
      }
      const result = await customerBookingService.getTimeline(req.user!.id, id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async requestCompletionOtp(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId.", 400);
        return;
      }
      const result = await customerBookingService.requestCompletionOtp(
        req.user!.id,
        id.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async confirmCompletion(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      const parsed = confirmCompletionSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Valid bookingId and 6-digit OTP are required.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await customerBookingService.confirmCompletion(
        req.user!.id,
        id.data,
        parsed.data.otp
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getEvidenceViewUrl(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      const photoId = uuidSchema.safeParse(req.params.photoId);
      if (!bookingId.success || !photoId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId or photoId.", 400);
        return;
      }
      const result = await bookingEvidenceService.getSecureViewUrl(
        { userId: req.user!.id, role: "CUSTOMER" },
        bookingId.data,
        photoId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async cancelBooking(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      const parsed = cancelBookingSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Valid bookingId and cancellation reasonCode or reason (>=5 chars) are required.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await customerBookingService.cancelBooking(
        req.user!.id,
        id.data,
        {
          reasonCode: parsed.data.reasonCode,
          explanation: parsed.data.explanation,
          reason: parsed.data.reason,
          detailedNotes: parsed.data.detailedNotes,
        }
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const customerBookingController = new CustomerBookingController();
