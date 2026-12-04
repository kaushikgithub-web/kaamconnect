import { Request, Response, NextFunction } from "express";
import {
  CancellationActor,
  CancellationReasonCode,
  IntegrityCaseStatus,
  IntegrityDecisionOutcome,
  IntegrityReportCategory,
  IntegrityReporterRole,
  IntegrityReportStatus,
  IntegritySignalSeverity,
  QuotationScope,
  QuotationStatus,
} from "@prisma/client";
import { z } from "zod";
import { quotationService } from "../services/quotation.service";
import { pricingSnapshotService } from "../services/pricing-snapshot.service";
import { integrityReportService } from "../services/integrity-report.service";
import { integritySignalService } from "../services/integrity-signal.service";
import { integrityInvestigationService } from "../services/integrity-investigation.service";
import { conductPolicyService } from "../services/conduct-policy.service";
import { sendError, sendSuccess } from "../utils/response";
import {
  booleanQuerySchema,
  getAdminActor,
  getAdminRequestMeta,
  paginationSchema,
  reasonBodySchema,
  safeTextSchema,
  uuidSchema,
} from "../utils/admin-validation";

const listQuotationsQuerySchema = paginationSchema.extend({
  bookingId: uuidSchema.optional(),
  status: z.nativeEnum(QuotationStatus).optional(),
  quotationScope: z.nativeEnum(QuotationScope).optional(),
  providerId: uuidSchema.optional(),
});

const listCancellationsQuerySchema = paginationSchema.extend({
  reasonCode: z.nativeEnum(CancellationReasonCode).optional(),
  cancelledByRole: z.nativeEnum(CancellationActor).optional(),
  providerId: uuidSchema.optional(),
  arrivalOrInspectionRecorded: booleanQuerySchema.optional(),
});

const listIntegrityEventsQuerySchema = paginationSchema.extend({
  providerId: uuidSchema.optional(),
  bookingId: uuidSchema.optional(),
  severity: z.nativeEnum(IntegritySignalSeverity).optional(),
  signalCode: z.string().trim().max(80).optional(),
});

const listIntegrityReportsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(IntegrityReportStatus).optional(),
  category: z.nativeEnum(IntegrityReportCategory).optional(),
  providerId: uuidSchema.optional(),
  bookingId: uuidSchema.optional(),
});

const createAdminIntegrityReportSchema = z
  .object({
    bookingId: uuidSchema,
    category: z.nativeEnum(IntegrityReportCategory),
    description: safeTextSchema(10, 2000, "description"),
    idempotencyKey: safeTextSchema(8, 100, "idempotencyKey").optional(),
  })
  .strict();

const listIntegrityCasesQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(IntegrityCaseStatus).optional(),
  providerId: uuidSchema.optional(),
  assignedAdminId: uuidSchema.optional(),
});

const openCaseSchema = z
  .object({
    reportId: uuidSchema,
    evidenceReviewNotes: safeTextSchema(5, 2000, "evidenceReviewNotes").optional(),
    linkExistingIfActive: z.boolean().optional().default(true),
  })
  .strict();

const assignCaseSchema = z
  .object({
    assignedAdminId: uuidSchema,
    reason: safeTextSchema(5, 500, "reason").optional(),
  })
  .strict();

const noteBodySchema = z
  .object({
    note: safeTextSchema(5, 2000, "note"),
  })
  .strict();

const messageBodySchema = z
  .object({
    message: safeTextSchema(5, 2000, "message"),
  })
  .strict();

const decideCaseSchema = z
  .object({
    outcome: z.nativeEnum(IntegrityDecisionOutcome),
    decisionReason: safeTextSchema(10, 2000, "decisionReason"),
    restrictionHours: z.coerce.number().int().min(1).max(720).optional(),
  })
  .strict();

const decideAppealSchema = z
  .object({
    appealStatus: z.enum(["UPHELD", "REJECTED"]),
    appealDecisionReason: safeTextSchema(10, 2000, "appealDecisionReason"),
  })
  .strict();

const publishConductPolicySchema = z
  .object({
    title: safeTextSchema(5, 150, "title"),
    contentMarkdown: safeTextSchema(20, 10000, "contentMarkdown"),
    requiresReacceptance: z.boolean().optional().default(true),
  })
  .strict();

export class AdminIntegrityController {
  public async getBookingPricingSnapshot(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      if (!bookingId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId.", 400);
        return;
      }
      const result = await pricingSnapshotService.getBookingInvoiceForActor(
        { role: "ADMIN", adminActor: getAdminActor(req) },
        bookingId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getBookingQuotations(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const bookingId = uuidSchema.safeParse(req.params.bookingId);
      if (!bookingId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid bookingId.", 400);
        return;
      }
      const result = await quotationService.getAdminBookingPricingAndQuotations(
        getAdminActor(req),
        bookingId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listQuotations(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listQuotationsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await quotationService.listAdminQuotations(getAdminActor(req), parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listCancellations(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const parsed = listCancellationsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await integrityInvestigationService.listAdminCancellations(
        getAdminActor(req),
        parsed.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listIntegrityEvents(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const parsed = listIntegrityEventsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await integritySignalService.listAdminIntegrityEvents(
        getAdminActor(req),
        parsed.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listReports(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listIntegrityReportsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await integrityReportService.listAdminReports(
        getAdminActor(req),
        parsed.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async createReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = createAdminIntegrityReportSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid report payload.", 400, parsed.error.flatten());
        return;
      }
      const actor = getAdminActor(req);
      const result = await integrityReportService.createReport({
        actorUserId: actor.userId,
        reporterRole: IntegrityReporterRole.ADMIN,
        adminActor: actor,
        meta: getAdminRequestMeta(req),
        bookingId: parsed.data.bookingId,
        category: parsed.data.category,
        description: parsed.data.description,
        idempotencyKey: parsed.data.idempotencyKey,
      });
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async getReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const reportId = uuidSchema.safeParse(req.params.reportId);
      if (!reportId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid reportId.", 400);
        return;
      }
      const result = await integrityReportService.getAdminReport(
        getAdminActor(req),
        reportId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getReportEvidenceViewUrl(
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
        { role: "ADMIN", adminActor: getAdminActor(req) },
        reportId.data,
        evidenceId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listCases(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listIntegrityCasesQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await integrityInvestigationService.listAdminCases(
        getAdminActor(req),
        parsed.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getCase(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const caseId = uuidSchema.safeParse(req.params.caseId);
      if (!caseId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid caseId.", 400);
        return;
      }
      const result = await integrityInvestigationService.getAdminCase(
        getAdminActor(req),
        caseId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async openCase(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = openCaseSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid openCase payload.", 400, parsed.error.flatten());
        return;
      }
      const result = await integrityInvestigationService.openCaseFromReport(
        getAdminActor(req),
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, result.linkedToExisting ? 200 : 201);
    } catch (err) {
      next(err);
    }
  }

  public async assignCase(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const caseId = uuidSchema.safeParse(req.params.caseId);
      const parsed = assignCaseSchema.safeParse(req.body);
      if (!caseId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid caseId or assign payload.", 400);
        return;
      }
      const result = await integrityInvestigationService.assignCase(
        getAdminActor(req),
        caseId.data,
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async addInternalNote(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const caseId = uuidSchema.safeParse(req.params.caseId);
      const parsed = noteBodySchema.safeParse(req.body);
      if (!caseId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid caseId or note payload.", 400);
        return;
      }
      const result = await integrityInvestigationService.addInternalNote(
        getAdminActor(req),
        caseId.data,
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async requestProviderResponse(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const caseId = uuidSchema.safeParse(req.params.caseId);
      const parsed = messageBodySchema.safeParse(req.body);
      if (!caseId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid caseId or message payload.", 400);
        return;
      }
      const result = await integrityInvestigationService.requestProviderResponse(
        getAdminActor(req),
        caseId.data,
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async requestCustomerClarification(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const caseId = uuidSchema.safeParse(req.params.caseId);
      const parsed = messageBodySchema.safeParse(req.body);
      if (!caseId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid caseId or message payload.", 400);
        return;
      }
      const result = await integrityInvestigationService.requestCustomerClarification(
        getAdminActor(req),
        caseId.data,
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async decideCase(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const caseId = uuidSchema.safeParse(req.params.caseId);
      const parsed = decideCaseSchema.safeParse(req.body);
      if (!caseId.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid caseId or decision payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await integrityInvestigationService.decideCase(
        getAdminActor(req),
        caseId.data,
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async decideAppeal(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const caseId = uuidSchema.safeParse(req.params.caseId);
      const parsed = decideAppealSchema.safeParse(req.body);
      if (!caseId.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid caseId or appeal decision payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await integrityInvestigationService.decideAppeal(
        getAdminActor(req),
        caseId.data,
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async closeCase(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const caseId = uuidSchema.safeParse(req.params.caseId);
      const parsed = reasonBodySchema.safeParse(req.body);
      if (!caseId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Valid caseId and reason (>=10 chars) are required.", 400);
        return;
      }
      const result = await integrityInvestigationService.closeCase(
        getAdminActor(req),
        caseId.data,
        parsed.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listConductPolicies(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const result = await conductPolicyService.listPolicies(getAdminActor(req));
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async publishConductPolicy(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const parsed = publishConductPolicySchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid policy publication payload.",
          400,
          parsed.error.flatten()
        );
        return;
      }
      const result = await conductPolicyService.publishPolicyVersion(
        getAdminActor(req),
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }
}

export const adminIntegrityController = new AdminIntegrityController();
