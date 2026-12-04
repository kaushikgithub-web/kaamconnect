import { Request, Response, NextFunction } from "express";
import {
  Currency,
  IntegrityReportCategory,
  IntegrityReporterRole,
} from "@prisma/client";
import { z } from "zod";
import { quotationService } from "../services/quotation.service";
import { integrityReportService } from "../services/integrity-report.service";
import { sendError, sendSuccess } from "../utils/response";
import {
  paginationSchema,
  safeTextSchema,
  uuidSchema,
} from "../utils/admin-validation";

const approveQuotationSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    expectedTotalPaise: z.coerce.number().int().positive(),
    expectedCurrency: z.nativeEnum(Currency).default(Currency.INR),
    idempotencyKey: safeTextSchema(8, 100, "idempotencyKey").optional(),
  })
  .strict();

const rejectQuotationSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    reason: safeTextSchema(5, 500, "reason"),
    idempotencyKey: safeTextSchema(8, 100, "idempotencyKey").optional(),
  })
  .strict();

const clarifyQuotationSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    note: safeTextSchema(5, 1000, "note"),
    idempotencyKey: safeTextSchema(8, 100, "idempotencyKey").optional(),
  })
  .strict();

const createIntegrityReportSchema = z
  .object({
    category: z.nativeEnum(IntegrityReportCategory),
    description: safeTextSchema(10, 2000, "description"),
    idempotencyKey: safeTextSchema(8, 100, "idempotencyKey").optional(),
  })
  .strict();

const evidenceIntentSchema = z
  .object({
    mimeType: z.enum(["image/jpeg", "image/png", "application/pdf"]),
    fileSizeBytes: z.coerce.number().int().positive().max(10 * 1024 * 1024),
    caption: safeTextSchema(1, 255, "caption").optional(),
  })
  .strict();

const evidenceConfirmSchema = z
  .object({
    checksumSha256: z.string().trim().min(64).max(75).optional(),
  })
  .strict();

export class CustomerPricingIntegrityController {
  public async listQuotations(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      if (!bookingId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId.", 400);
        return;
      }
      const result = await quotationService.listQuotationsForCustomer(
        req.user!.id,
        bookingId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async approveQuotation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      const quotationId = uuidSchema.safeParse(req.params.quotationId);
      const headerKey =
        typeof req.headers["idempotency-key"] === "string"
          ? req.headers["idempotency-key"].trim()
          : undefined;
      const bodyWithKey =
        headerKey && req.body && typeof req.body === "object" && !("idempotencyKey" in req.body)
          ? { ...req.body, idempotencyKey: headerKey }
          : req.body;
      const parsed = approveQuotationSchema.safeParse(bodyWithKey);
      if (!bookingId.success || !quotationId.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Valid bookingId, quotationId, expectedVersion, expectedTotalPaise, and currency are required.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }

      const result = await quotationService.approveQuotation(
        req.user!.id,
        bookingId.data,
        quotationId.data,
        parsed.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async rejectQuotation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      const quotationId = uuidSchema.safeParse(req.params.quotationId);
      const headerKey =
        typeof req.headers["idempotency-key"] === "string"
          ? req.headers["idempotency-key"].trim()
          : undefined;
      const bodyWithKey =
        headerKey && req.body && typeof req.body === "object" && !("idempotencyKey" in req.body)
          ? { ...req.body, idempotencyKey: headerKey }
          : req.body;
      const parsed = rejectQuotationSchema.safeParse(bodyWithKey);
      if (!bookingId.success || !quotationId.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid bookingId, quotationId, or rejection payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }

      const result = await quotationService.rejectQuotation(
        req.user!.id,
        bookingId.data,
        quotationId.data,
        parsed.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async requestClarification(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      const quotationId = uuidSchema.safeParse(req.params.quotationId);
      const headerKey =
        typeof req.headers["idempotency-key"] === "string"
          ? req.headers["idempotency-key"].trim()
          : undefined;
      const bodyWithKey =
        headerKey && req.body && typeof req.body === "object" && !("idempotencyKey" in req.body)
          ? { ...req.body, idempotencyKey: headerKey }
          : req.body;
      const parsed = clarifyQuotationSchema.safeParse(bodyWithKey);
      if (!bookingId.success || !quotationId.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid bookingId, quotationId, or clarification note.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }

      const result = await quotationService.requestClarification(
        req.user!.id,
        bookingId.data,
        quotationId.data,
        parsed.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async createIntegrityReport(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      const headerKey =
        typeof req.headers["idempotency-key"] === "string"
          ? req.headers["idempotency-key"].trim()
          : undefined;
      const bodyWithKey =
        headerKey && req.body && typeof req.body === "object" && !("idempotencyKey" in req.body)
          ? { ...req.body, idempotencyKey: headerKey }
          : req.body;
      const parsed = createIntegrityReportSchema.safeParse(bodyWithKey);

      if (!bookingId.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid bookingId or integrity report payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }

      const result = await integrityReportService.createReport({
        actorUserId: req.user!.id,
        reporterRole: IntegrityReporterRole.CUSTOMER,
        bookingId: bookingId.data,
        category: parsed.data.category,
        description: parsed.data.description,
        idempotencyKey: parsed.data.idempotencyKey,
      });
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async listIntegrityReports(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const parsed = paginationSchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400);
        return;
      }
      const result = await integrityReportService.listMyReports(req.user!.id, parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getIntegrityReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.reportId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid reportId.", 400);
        return;
      }
      const result = await integrityReportService.getMyReport(req.user!.id, id.data);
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
      const reportId = uuidSchema.safeParse(req.params.reportId);
      const parsed = evidenceIntentSchema.safeParse(req.body);
      if (!reportId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid reportId or upload metadata.", 400);
        return;
      }
      const result = await integrityReportService.requestEvidenceUploadIntent(
        { userId: req.user!.id, role: "CUSTOMER" },
        reportId.data,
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
      const reportId = uuidSchema.safeParse(req.params.reportId);
      const evidenceId = uuidSchema.safeParse(req.params.evidenceId);
      const parsed = evidenceConfirmSchema.safeParse(req.body ?? {});
      if (!reportId.success || !evidenceId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid reportId, evidenceId, or payload.", 400);
        return;
      }
      const result = await integrityReportService.confirmEvidenceUpload(
        { userId: req.user!.id, role: "CUSTOMER" },
        reportId.data,
        evidenceId.data,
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
      const reportId = uuidSchema.safeParse(req.params.reportId);
      const evidenceId = uuidSchema.safeParse(req.params.evidenceId);
      if (!reportId.success || !evidenceId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid reportId or evidenceId.", 400);
        return;
      }
      const result = await integrityReportService.getEvidenceViewUrl(
        { role: "CUSTOMER", userId: req.user!.id },
        reportId.data,
        evidenceId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const customerPricingIntegrityController = new CustomerPricingIntegrityController();
