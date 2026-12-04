import { Request, Response, NextFunction } from "express";
import {
  CommissionStatus,
  FinancialAdjustmentDirection,
  PaymentStatus,
  RefundStatus,
  RefundType,
  SettlementStatus,
} from "@prisma/client";
import { z } from "zod";
import { financialReconciliationService } from "../services/financial-reconciliation.service";
import { refundService } from "../services/refund-lifecycle.service";
import { settlementService } from "../services/settlement.service";
import { sendError, sendSuccess } from "../utils/response";
import {
  getAdminActor,
  getAdminRequestMeta,
  paginationSchema,
  reasonBodySchema,
  safeTextSchema,
  uuidSchema,
} from "../utils/admin-validation";

const listPaymentsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(PaymentStatus).optional(),
  bookingId: uuidSchema.optional(),
  customerId: uuidSchema.optional(),
});

const listRefundsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(RefundStatus).optional(),
  bookingId: uuidSchema.optional(),
  paymentId: uuidSchema.optional(),
});

const createAdminRefundSchema = z
  .object({
    amountPaise: z.number().int().positive().max(100_000_000).optional(),
    refundType: z.nativeEnum(RefundType).default(RefundType.PARTIAL),
    reason: safeTextSchema(10, 255, "reason"),
    idempotencyKey: z.string().trim().min(8).max(100),
    complaintId: uuidSchema.optional(),
    cancellationId: uuidSchema.optional(),
  })
  .strict();

const executeRefundSchema = z
  .object({
    reason: safeTextSchema(5, 500, "reason").optional(),
    simulateFailure: z.boolean().optional(),
  })
  .strict();

const listCommissionsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(CommissionStatus).optional(),
  providerId: uuidSchema.optional(),
  bookingId: uuidSchema.optional(),
});

const updateCommissionConfigSchema = z
  .object({
    targetType: z.enum(["CATEGORY", "SERVICE"]),
    targetId: uuidSchema,
    commissionRatePercent: z.union([z.number().min(0).max(100), z.string().trim().min(1).max(10)]),
    reason: safeTextSchema(10, 500, "reason"),
  })
  .strict();

const listSettlementsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(SettlementStatus).optional(),
  providerId: uuidSchema.optional(),
});

const markPaidSchema = z
  .object({
    externalTransferRef: z.string().trim().min(4).max(100),
    reason: safeTextSchema(10, 500, "reason"),
    idempotencyKey: z.string().trim().min(8).max(100).optional(),
  })
  .strict();

const markSettlementFailedSchema = z
  .object({
    failureReason: safeTextSchema(10, 500, "failureReason"),
  })
  .strict();

const reconciliationQuerySchema = z.object({
  bookingId: uuidSchema.optional(),
  providerId: uuidSchema.optional(),
});

const listAdjustmentsQuerySchema = paginationSchema.extend({
  providerId: uuidSchema.optional(),
  bookingId: uuidSchema.optional(),
});

const createAdjustmentSchema = z
  .object({
    direction: z.nativeEnum(FinancialAdjustmentDirection),
    amountPaise: z.number().int().positive().max(100_000_000),
    providerId: uuidSchema.optional(),
    bookingId: uuidSchema.optional(),
    paymentId: uuidSchema.optional(),
    settlementId: uuidSchema.optional(),
    reason: safeTextSchema(10, 1000, "reason"),
    idempotencyKey: z.string().trim().min(8).max(100),
  })
  .strict();

export class AdminFinanceController {
  // Payments
  public async listPayments(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listPaymentsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid payment query parameters.", 400);
        return;
      }
      const data = await financialReconciliationService.listAdminPayments(
        getAdminActor(req),
        parsed.data
      );
      sendSuccess(res, data, 200);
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
      const data = await financialReconciliationService.getAdminPaymentDetail(
        getAdminActor(req),
        paymentId.data
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  // Refunds
  public async listRefunds(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listRefundsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid refund query parameters.", 400);
        return;
      }
      const data = await refundService.listAdminRefunds(getAdminActor(req), parsed.data);
      sendSuccess(res, data, 200);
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
      const data = await refundService.getAdminRefund(getAdminActor(req), refundId.data);
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async createRefund(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const paymentId = uuidSchema.safeParse(req.params.paymentId);
      const parsed = createAdminRefundSchema.safeParse(req.body);
      if (!paymentId.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid refund creation payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const actor = getAdminActor(req);
      const result = await refundService.createRefundRequest({
        actorUserId: actor.userId,
        actorRole: "ADMIN",
        adminActor: actor,
        meta: getAdminRequestMeta(req),
        paymentId: paymentId.data,
        amountPaise: parsed.data.amountPaise,
        refundType: parsed.data.refundType,
        reason: parsed.data.reason,
        idempotencyKey: parsed.data.idempotencyKey,
        complaintId: parsed.data.complaintId,
        cancellationId: parsed.data.cancellationId,
      });
      sendSuccess(res, result.body, result.statusCode);
    } catch (err) {
      next(err);
    }
  }

  public async approveRefund(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const refundId = uuidSchema.safeParse(req.params.refundId);
      const parsed = reasonBodySchema.safeParse(req.body);
      if (!refundId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid refundId or approval reason.", 400);
        return;
      }
      const data = await refundService.approveRefund(
        getAdminActor(req),
        refundId.data,
        parsed.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async rejectRefund(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const refundId = uuidSchema.safeParse(req.params.refundId);
      const parsed = reasonBodySchema.safeParse(req.body);
      if (!refundId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid refundId or rejection reason.", 400);
        return;
      }
      const data = await refundService.rejectRefund(
        getAdminActor(req),
        refundId.data,
        parsed.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async executeRefund(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const refundId = uuidSchema.safeParse(req.params.refundId);
      const parsed = executeRefundSchema.safeParse(req.body ?? {});
      if (!refundId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid refund execution payload.", 400);
        return;
      }
      const data = await refundService.executeRefund(
        getAdminActor(req),
        refundId.data,
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  // Commissions
  public async listCommissions(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listCommissionsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid commission query parameters.", 400);
        return;
      }
      const data = await financialReconciliationService.listAdminCommissions(
        getAdminActor(req),
        parsed.data
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async updateCommissionConfig(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const parsed = updateCommissionConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid commission configuration payload.",
          400,
          parsed.error.flatten()
        );
        return;
      }
      const data = await financialReconciliationService.updateCommissionConfig(
        getAdminActor(req),
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  // Settlements
  public async listSettlements(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listSettlementsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid settlement query parameters.", 400);
        return;
      }
      const data = await settlementService.listAdminSettlements(getAdminActor(req), parsed.data);
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getSettlement(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const settlementId = uuidSchema.safeParse(req.params.settlementId);
      if (!settlementId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid settlementId parameter.", 400);
        return;
      }
      const data = await settlementService.getAdminSettlement(
        getAdminActor(req),
        settlementId.data
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async approveSettlement(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const settlementId = uuidSchema.safeParse(req.params.settlementId);
      const parsed = reasonBodySchema.safeParse(req.body);
      if (!settlementId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid settlementId or approval reason.", 400);
        return;
      }
      const data = await settlementService.approveSettlement(
        getAdminActor(req),
        settlementId.data,
        parsed.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async rejectSettlement(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const settlementId = uuidSchema.safeParse(req.params.settlementId);
      const parsed = reasonBodySchema.safeParse(req.body);
      if (!settlementId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid settlementId or rejection reason.", 400);
        return;
      }
      const data = await settlementService.rejectSettlement(
        getAdminActor(req),
        settlementId.data,
        parsed.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async markSettlementPaid(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const settlementId = uuidSchema.safeParse(req.params.settlementId);
      const parsed = markPaidSchema.safeParse(req.body);
      if (!settlementId.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid mark-paid payload; externalTransferRef and reason are required.",
          400
        );
        return;
      }
      const headerKey = req.headers["idempotency-key"];
      const resolvedKey =
        parsed.data.idempotencyKey ??
        (typeof headerKey === "string" && headerKey.trim().length >= 8
          ? headerKey.trim().slice(0, 100)
          : undefined);
      const data = await settlementService.markSettlementPaid(
        getAdminActor(req),
        settlementId.data,
        {
          externalTransferRef: parsed.data.externalTransferRef,
          reason: parsed.data.reason,
          idempotencyKey: resolvedKey,
        },
        getAdminRequestMeta(req)
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async markSettlementFailed(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const settlementId = uuidSchema.safeParse(req.params.settlementId);
      const parsed = markSettlementFailedSchema.safeParse(req.body);
      if (!settlementId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid failureReason payload.", 400);
        return;
      }
      const data = await settlementService.markSettlementFailed(
        getAdminActor(req),
        settlementId.data,
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  // Reconciliation & Compensating Adjustments
  public async runReconciliation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = reconciliationQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid reconciliation filter parameters.", 400);
        return;
      }
      const data = await financialReconciliationService.runReadOnlyReconciliation(
        getAdminActor(req),
        parsed.data
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listAdjustments(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listAdjustmentsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid adjustments query parameters.", 400);
        return;
      }
      const data = await financialReconciliationService.listFinancialAdjustments(
        getAdminActor(req),
        parsed.data
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async createAdjustment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = createAdjustmentSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid financial adjustment payload.",
          400,
          parsed.error.flatten()
        );
        return;
      }
      const result = await financialReconciliationService.createFinancialAdjustment(
        getAdminActor(req),
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result.body, result.statusCode);
    } catch (err) {
      next(err);
    }
  }
}

export const adminFinanceController = new AdminFinanceController();
