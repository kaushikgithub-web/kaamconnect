import { Request, Response, NextFunction } from "express";
import { CommissionStatus, SettlementStatus } from "@prisma/client";
import { z } from "zod";
import { settlementService } from "../services/settlement.service";
import { sendError, sendSuccess } from "../utils/response";
import { paginationSchema, uuidSchema } from "../utils/admin-validation";

const RAW_SENSITIVE_DIGITS_PATTERN = /^\d{9,19}$/;

const listEarningsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(CommissionStatus).optional(),
});

const listSettlementsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(SettlementStatus).optional(),
});

const requestSettlementSchema = z
  .object({
    amountPaise: z.number().int().positive().max(100_000_000).optional(),
    payoutMethod: z.enum(["UPI", "BANK_TRANSFER_REF"]).default("UPI"),
    payoutUpiId: z
      .string()
      .trim()
      .min(3)
      .max(100)
      .refine((val) => !RAW_SENSITIVE_DIGITS_PATTERN.test(val.replace(/[\s-]/g, "")), {
        message: "Do not submit raw bank account or card numbers.",
      })
      .optional(),
    idempotencyKey: z
      .string()
      .trim()
      .min(8, "idempotencyKey must be at least 8 characters")
      .max(100)
      .optional(),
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

export class ProviderFinanceController {
  public async getEarningsSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await settlementService.getProviderEarningsSummary(req.provider!.id);
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listEarnings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listEarningsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid earnings query parameters.", 400);
        return;
      }
      const data = await settlementService.listProviderEarnings(req.provider!.id, parsed.data);
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listSettlements(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listSettlementsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid settlements query parameters.", 400);
        return;
      }
      const data = await settlementService.listProviderSettlements(req.provider!.id, parsed.data);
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
      const data = await settlementService.getProviderSettlement(
        req.provider!.id,
        settlementId.data
      );
      sendSuccess(res, data, 200);
    } catch (err) {
      next(err);
    }
  }

  public async requestSettlement(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = requestSettlementSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid settlement request payload.",
          400,
          parsed.error.flatten()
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

      const result = await settlementService.requestSettlement(req.user!.id, req.provider!.id, {
        amountPaise: parsed.data.amountPaise,
        payoutMethod: parsed.data.payoutMethod,
        payoutUpiId: parsed.data.payoutUpiId,
        idempotencyKey,
      });
      sendSuccess(res, result.body, result.statusCode);
    } catch (err) {
      next(err);
    }
  }
}

export const providerFinanceController = new ProviderFinanceController();
