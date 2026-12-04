import { Request, Response, NextFunction } from "express";
import { PaymentMethod, PaymentStatus, RefundStatus, RefundType } from "@prisma/client";
import { z } from "zod";
import { customerPaymentService } from "../services/payment-lifecycle.service";
import { refundService } from "../services/refund-lifecycle.service";
import { sendError, sendSuccess } from "../utils/response";
import { paginationSchema, safeTextSchema, uuidSchema } from "../utils/admin-validation";

const listCustomerPaymentsQuerySchema = paginationSchema
  .extend({
    status: z.nativeEnum(PaymentStatus).optional(),
  })
  .strict();

const listCustomerRefundsQuerySchema = paginationSchema
  .extend({
    status: z.nativeEnum(RefundStatus).optional(),
    bookingId: uuidSchema.optional(),
  })
  .strict();

const createPaymentSchema = z
  .object({
    paymentMethod: z.enum([
      PaymentMethod.UPI,
      PaymentMethod.CARD,
      PaymentMethod.NET_BANKING,
      PaymentMethod.WALLET,
    ]),
    idempotencyKey: z
      .string()
      .trim()
      .min(8, "idempotencyKey must be at least 8 characters")
      .max(100)
      .optional(),
  })
  .strict();

const retryPaymentSchema = z
  .object({
    idempotencyKey: z
      .string()
      .trim()
      .min(8, "idempotencyKey must be at least 8 characters")
      .max(100)
      .optional(),
  })
  .strict();

const customerRefundRequestSchema = z
  .object({
    amountPaise: z.number().int().positive().max(100_000_000).optional(),
    refundType: z
      .enum([
        RefundType.CANCELLATION,
        RefundType.COMPLAINT,
        RefundType.FULL,
        RefundType.PARTIAL,
      ])
      .default(RefundType.PARTIAL),
    reason: safeTextSchema(10, 255, "reason"),
    idempotencyKey: z
      .string()
      .trim()
      .min(8, "idempotencyKey must be at least 8 characters")
      .max(100)
      .optional(),
    complaintId: uuidSchema.optional(),
    cancellationId: uuidSchema.optional(),
  })
  .strict();

function resolveIdempotencyKey(req: Request, bodyKey?: string): string | null {
  const headerVal = req.headers["idempotency-key"];
  const fromHeader = typeof headerVal === "string" ? headerVal.trim() : "";
  const candidate = bodyKey || fromHeader;
  if (!candidate || candidate.length < 8 || candidate.length > 100) {
    return null;
  }
  return candidate;
}

export class CustomerPaymentController {
  public async getBookingPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      if (!bookingId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId parameter.", 400);
        return;
      }
      const data = await customerPaymentService.getBookingPayments(req.user!.id, bookingId.data);
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async createPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      const parsed = createPaymentSchema.safeParse(req.body);
      if (!bookingId.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid payment creation payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }

      const idempotencyKey = resolveIdempotencyKey(req, parsed.data.idempotencyKey);
      if (!idempotencyKey) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "A valid idempotencyKey (8..100 characters) is required in body or Idempotency-Key header.",
          400
        );
        return;
      }

      const result = await customerPaymentService.createPaymentOrder(req.user!.id, bookingId.data, {
        paymentMethod: parsed.data.paymentMethod,
        idempotencyKey,
      });

      sendSuccess(res, result.body, result.statusCode);
    } catch (err) {
      next(err);
    }
  }

  public async getPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const paymentId = uuidSchema.safeParse(req.params.paymentId);
      if (!paymentId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid paymentId parameter.", 400);
        return;
      }
      const data = await customerPaymentService.getPaymentById(req.user!.id, paymentId.data);
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async retryPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const paymentId = uuidSchema.safeParse(req.params.paymentId);
      const parsed = retryPaymentSchema.safeParse(req.body ?? {});
      if (!paymentId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid payment retry payload.", 400);
        return;
      }

      const idempotencyKey = resolveIdempotencyKey(req, parsed.data.idempotencyKey);
      if (!idempotencyKey) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "A valid idempotencyKey (8..100 characters) is required in body or Idempotency-Key header.",
          400
        );
        return;
      }

      const result = await customerPaymentService.retryPaymentOrder(req.user!.id, paymentId.data, {
        idempotencyKey,
      });
      sendSuccess(res, result.body, result.statusCode);
    } catch (err) {
      next(err);
    }
  }

  public async requestRefund(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const paymentId = uuidSchema.safeParse(req.params.paymentId);
      const parsed = customerRefundRequestSchema.safeParse(req.body);
      if (!paymentId.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid refund request payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }

      const idempotencyKey = resolveIdempotencyKey(req, parsed.data.idempotencyKey);
      if (!idempotencyKey) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "A valid idempotencyKey (8..100 characters) is required in body or Idempotency-Key header.",
          400
        );
        return;
      }

      const result = await refundService.createRefundRequest({
        actorUserId: req.user!.id,
        actorRole: "CUSTOMER",
        paymentId: paymentId.data,
        amountPaise: parsed.data.amountPaise,
        refundType: parsed.data.refundType,
        reason: parsed.data.reason,
        idempotencyKey,
        complaintId: parsed.data.complaintId,
        cancellationId: parsed.data.cancellationId,
      });
      sendSuccess(res, result.body, result.statusCode);
    } catch (err) {
      next(err);
    }
  }

  public async listPayments(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listCustomerPaymentsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid payment query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await customerPaymentService.listCustomerPayments(req.user!.id, parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listRefunds(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listCustomerRefundsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid refund query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await refundService.listCustomerRefunds(req.user!.id, parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getRefund(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const refundId = uuidSchema.safeParse(req.params.refundId);
      if (!refundId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid refundId parameter.", 400);
        return;
      }
      const result = await refundService.getCustomerRefund(req.user!.id, refundId.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const customerPaymentController = new CustomerPaymentController();
