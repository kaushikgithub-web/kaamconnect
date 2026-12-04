import { Request, Response, NextFunction } from "express";
import {
  BookingStatus,
  IntegrityReportCategory,
  IntegrityReporterRole,
  QuotationItemType,
  QuotationScope,
} from "@prisma/client";
import { z } from "zod";
import { quotationService } from "../services/quotation.service";
import { pricingSnapshotService } from "../services/pricing-snapshot.service";
import { integrityReportService } from "../services/integrity-report.service";
import { integrityInvestigationService } from "../services/integrity-investigation.service";
import { conductPolicyService } from "../services/conduct-policy.service";
import { sendError, sendSuccess } from "../utils/response";
import {
  paginationSchema,
  safeTextSchema,
  uuidSchema,
} from "../utils/admin-validation";

const quotationItemSchema = z
  .object({
    itemType: z.nativeEnum(QuotationItemType),
    itemDescription: safeTextSchema(2, 255, "itemDescription"),
    quantity: z.union([z.string().trim().min(1).max(20), z.number().positive()]),
    unit: safeTextSchema(1, 30, "unit"),
    unitPricePaise: z.coerce.number().int().positive().max(100_000_000),
    taxAmountPaise: z.coerce.number().int().min(0).max(50_000_000).optional(),
    discountAmountPaise: z.coerce.number().int().min(0).max(50_000_000).optional(),
    warrantyTerms: safeTextSchema(2, 500, "warrantyTerms").optional(),
  })
  .strict();

const recordInspectionSchema = z
  .object({
    notes: safeTextSchema(5, 2000, "notes"),
    expectedStatus: z.nativeEnum(BookingStatus).optional(),
  })
  .strict();

const createQuotationSchema = z
  .object({
    quotationScope: z.nativeEnum(QuotationScope).default(QuotationScope.PRIMARY),
    items: z.array(quotationItemSchema).min(1).max(50),
    validityHours: z.coerce.number().int().min(1).max(720).optional(),
    notes: safeTextSchema(2, 2000, "notes").optional(),
    warrantyTerms: safeTextSchema(2, 500, "warrantyTerms").optional(),
  })
  .strict();

const reviseQuotationSchema = z
  .object({
    revisionReason: safeTextSchema(5, 500, "revisionReason"),
    items: z.array(quotationItemSchema).min(1).max(50),
    validityHours: z.coerce.number().int().min(1).max(720).optional(),
    notes: safeTextSchema(2, 2000, "notes").optional(),
    warrantyTerms: safeTextSchema(2, 500, "warrantyTerms").optional(),
  })
  .strict();

const createProviderIntegrityReportSchema = z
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

const caseResponseSchema = z
  .object({
    response: safeTextSchema(10, 4000, "response"),
  })
  .strict();

const appealSchema = z
  .object({
    appealReason: safeTextSchema(10, 2000, "appealReason"),
  })
  .strict();

const acknowledgeConductSchema = z
  .object({
    policyVersionId: uuidSchema,
  })
  .strict();

export class ProviderPricingIntegrityController {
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

  public async getBookingInvoice(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      if (!bookingId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId.", 400);
        return;
      }
      const result = await pricingSnapshotService.getBookingInvoiceForActor(
        { role: "PROVIDER", providerId: req.provider!.id },
        bookingId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async recordInspection(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      const parsed = recordInspectionSchema.safeParse(req.body);
      if (!bookingId.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid bookingId or inspection payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await quotationService.recordInspection(
        req.provider!.id,
        req.user!.id,
        bookingId.data,
        parsed.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listQuotations(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      if (!bookingId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId.", 400);
        return;
      }
      const result = await quotationService.listQuotationsForProvider(
        req.provider!.id,
        bookingId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async createQuotation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      const parsed = createQuotationSchema.safeParse(req.body);
      if (!bookingId.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid bookingId or quotation payload. Totals are calculated server-side from line items.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await quotationService.createQuotation(
        req.provider!.id,
        req.user!.id,
        bookingId.data,
        parsed.data
      );
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async reviseQuotation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      const quotationId = uuidSchema.safeParse(req.params.quotationId);
      const parsed = reviseQuotationSchema.safeParse(req.body);
      if (!bookingId.success || !quotationId.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid bookingId, quotationId, or revision payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await quotationService.reviseQuotation(
        req.provider!.id,
        req.user!.id,
        bookingId.data,
        quotationId.data,
        parsed.data
      );
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async startAdditionalWork(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      const quotationId = uuidSchema.safeParse(req.params.quotationId);
      if (!bookingId.success || !quotationId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId or quotationId.", 400);
        return;
      }
      const result = await quotationService.updateAdditionalWorkExecution(
        req.provider!.id,
        req.user!.id,
        bookingId.data,
        quotationId.data,
        "START"
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async completeAdditionalWork(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      const quotationId = uuidSchema.safeParse(req.params.quotationId);
      if (!bookingId.success || !quotationId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId or quotationId.", 400);
        return;
      }
      const result = await quotationService.updateAdditionalWorkExecution(
        req.provider!.id,
        req.user!.id,
        bookingId.data,
        quotationId.data,
        "COMPLETE"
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
      const parsed = createProviderIntegrityReportSchema.safeParse(bodyWithKey);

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
        reporterRole: IntegrityReporterRole.PROVIDER,
        providerId: req.provider!.id,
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
        { userId: req.user!.id, role: "PROVIDER" },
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
        { userId: req.user!.id, role: "PROVIDER" },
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
        { role: "PROVIDER", userId: req.user!.id },
        reportId.data,
        evidenceId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listIntegrityCases(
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
      const result = await integrityInvestigationService.listProviderCases(
        req.provider!.id,
        parsed.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getIntegrityCase(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.caseId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid caseId.", 400);
        return;
      }
      const result = await integrityInvestigationService.getProviderCase(
        req.provider!.id,
        id.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async submitCaseResponse(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.caseId);
      const parsed = caseResponseSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Valid caseId and response (>=10 chars) are required.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await integrityInvestigationService.submitProviderResponse(
        req.provider!.id,
        req.user!.id,
        id.data,
        parsed.data.response
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async submitCaseAppeal(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.caseId);
      const parsed = appealSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Valid caseId and appealReason (>=10 chars) are required.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await integrityInvestigationService.submitAppeal(
        req.provider!.id,
        req.user!.id,
        id.data,
        parsed.data.appealReason
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getCodeOfConduct(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await conductPolicyService.getProviderConductStatus(req.provider!.id);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async acknowledgeCodeOfConduct(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const parsed = acknowledgeConductSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Valid policyVersionId is required.",
          400,
          parsed.error.flatten()
        );
        return;
      }
      const result = await conductPolicyService.acknowledgeActivePolicy(
        req.provider!.id,
        req.user!.id,
        parsed.data,
        {
          ipAddress: req.ip || req.socket.remoteAddress || null,
          userAgent: req.headers["user-agent"] || null,
        }
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const providerPricingIntegrityController = new ProviderPricingIntegrityController();
