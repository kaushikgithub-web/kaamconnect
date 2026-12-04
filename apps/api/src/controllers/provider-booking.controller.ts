import { Request, Response, NextFunction } from "express";
import { BookingStatus, CancellationReasonCode, PhotoStage } from "@prisma/client";
import { z } from "zod";
import { providerBookingService } from "../services/provider-booking.service";
import { bookingEvidenceService } from "../services/booking-evidence.service";
import { sendError, sendSuccess } from "../utils/response";
import {
  paginationSchema,
  safeTextSchema,
  uuidSchema,
} from "../utils/admin-validation";

const listBookingsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(BookingStatus).optional(),
});

const acceptBodySchema = z
  .object({
    expectedStatus: z.nativeEnum(BookingStatus).optional(),
  })
  .strict();

const rejectBodySchema = z
  .object({
    reason: safeTextSchema(10, 500, "reason"),
    expectedStatus: z.nativeEnum(BookingStatus).optional(),
  })
  .strict();

const stepBodySchema = z
  .object({
    note: safeTextSchema(2, 500, "note").optional(),
    expectedStatus: z.nativeEnum(BookingStatus).optional(),
  })
  .strict();

const progressBodySchema = z
  .object({
    description: safeTextSchema(5, 500, "description"),
  })
  .strict();

const evidenceIntentSchema = z
  .object({
    stage: z.nativeEnum(PhotoStage),
    mimeType: z.enum(["image/jpeg", "image/png"]),
    fileSizeBytes: z.coerce.number().int().positive().max(10 * 1024 * 1024),
    caption: safeTextSchema(1, 255, "caption").optional(),
  })
  .strict();

const evidenceConfirmSchema = z
  .object({
    checksumSha256: z.string().trim().min(64).max(75).optional(),
  })
  .strict();

const completionRequestSchema = z
  .object({
    summary: safeTextSchema(10, 1000, "summary"),
    workNotes: safeTextSchema(1, 2000, "workNotes").optional(),
    quotationId: uuidSchema.optional(),
    evidencePhotoIds: z.array(uuidSchema).min(1).max(10),
    expectedStatus: z.nativeEnum(BookingStatus).optional(),
  })
  .strict();

const providerCancelSchema = z
  .object({
    reasonCode: z.nativeEnum(CancellationReasonCode),
    explanation: safeTextSchema(5, 1000, "explanation").optional(),
    reason: safeTextSchema(5, 255, "reason").optional(),
  })
  .strict();

export class ProviderBookingController {
  public async listBookings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listBookingsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await providerBookingService.listAssignedBookings(
        req.provider!.id,
        parsed.data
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
      const result = await providerBookingService.getAssignedBooking(req.provider!.id, id.data);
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
      const result = await providerBookingService.getTimeline(req.provider!.id, id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async accept(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      const parsed = acceptBodySchema.safeParse(req.body ?? {});
      if (!id.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId or payload.", 400);
        return;
      }
      const result = await providerBookingService.acceptAssignment(
        req.provider!.id,
        req.user!.id,
        id.data,
        parsed.data.expectedStatus
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async reject(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      const parsed = rejectBodySchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Valid bookingId and rejection reason (>=10 chars) are required.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await providerBookingService.rejectAssignment(
        req.provider!.id,
        req.user!.id,
        id.data,
        parsed.data.reason,
        parsed.data.expectedStatus
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async markOnTheWay(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      const parsed = stepBodySchema.safeParse(req.body ?? {});
      if (!id.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId or payload.", 400);
        return;
      }
      const result = await providerBookingService.markOnTheWay(
        req.provider!.id,
        req.user!.id,
        id.data,
        parsed.data.note,
        parsed.data.expectedStatus
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async startWork(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      const parsed = stepBodySchema.safeParse(req.body ?? {});
      if (!id.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId or payload.", 400);
        return;
      }
      const result = await providerBookingService.startWork(
        req.provider!.id,
        req.user!.id,
        id.data,
        parsed.data.note,
        parsed.data.expectedStatus
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async recordProgress(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      const parsed = progressBodySchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Valid bookingId and description are required.", 400);
        return;
      }
      const result = await providerBookingService.recordProgress(
        req.provider!.id,
        req.user!.id,
        id.data,
        parsed.data.description
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async requestEvidenceUploadIntent(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      const parsed = evidenceIntentSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid bookingId or evidence upload intent payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await bookingEvidenceService.requestUploadIntent(
        req.provider!.id,
        id.data,
        parsed.data
      );
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async confirmEvidenceUpload(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      const photoId = uuidSchema.safeParse(req.params.photoId);
      const parsed = evidenceConfirmSchema.safeParse(req.body ?? {});
      if (!bookingId.success || !photoId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId, photoId, or payload.", 400);
        return;
      }
      const result = await bookingEvidenceService.confirmUpload(
        req.provider!.id,
        bookingId.data,
        photoId.data,
        parsed.data.checksumSha256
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
        { userId: req.user!.id, role: "PROVIDER", providerId: req.provider!.id },
        bookingId.data,
        photoId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async requestCompletion(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      const parsed = completionRequestSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid bookingId or completion request payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await providerBookingService.requestCompletion(
        req.provider!.id,
        req.user!.id,
        id.data,
        parsed.data
      );
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async cancelBooking(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.bookingId);
      const parsed = providerCancelSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Valid bookingId and cancellation reasonCode are required.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await providerBookingService.cancelBooking(
        req.provider!.id,
        req.user!.id,
        id.data,
        parsed.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const providerBookingController = new ProviderBookingController();
