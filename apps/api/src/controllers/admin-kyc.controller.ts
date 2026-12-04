import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { KYC_REJECTION_CODES } from "../security/kyc-risk-matrix";
import { adminDirectoryService } from "../services/admin-directory.service";
import { adminKycService } from "../services/admin-kyc.service";
import { sendError, sendSuccess } from "../utils/response";

const uuidSchema = z.string().uuid("Invalid UUID identifier");

const queueQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  tradeCategory: z.string().trim().max(80).optional(),
  riskTier: z.enum(["STANDARD", "HIGH_LIABILITY", "ALL"]).default("ALL"),
});

const viewUrlSchema = z.object({
  viewReason: z.string().trim().min(10, "View reason must be at least 10 characters").max(500),
});

const submitReviewSchema = z
  .object({
    decision: z.enum(["APPROVE_STANDARD", "ENDORSE_STAGE1", "ACTION_REQUIRED", "REJECT"]),
    serviceId: z.string().uuid().optional(),
    documentId: z.string().uuid().optional(),
    rejectionCode: z.enum(KYC_REJECTION_CODES).optional(),
    reviewerNotes: z.string().trim().min(20, "Reviewer notes must be at least 20 characters").max(2000),
  })
  .superRefine((data, ctx) => {
    if (
      (data.decision === "ACTION_REQUIRED" || data.decision === "REJECT") &&
      !data.rejectionCode
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "rejectionCode is required for ACTION_REQUIRED or REJECT decisions.",
        path: ["rejectionCode"],
      });
    }
  });

const endorseStage2Schema = z.object({
  approverNotes: z.string().trim().min(15, "Approver notes must be at least 15 characters").max(2000),
  serviceId: z.string().uuid().optional(),
});

const rejectStage2Schema = z.object({
  rejectionCode: z.enum(KYC_REJECTION_CODES),
  approverNotes: z.string().trim().min(20, "Approver notes must be at least 20 characters").max(2000),
  permanentReject: z.boolean().optional().default(false),
});

const escalateSchema = z.object({
  escalationNotes: z.string().trim().min(15, "Escalation notes must be at least 15 characters").max(2000),
});

const operationalReasonSchema = z.object({
  reason: z.string().trim().min(15, "Reason must be at least 15 characters").max(1000),
});

function getActor(req: Request) {
  return {
    userId: req.admin!.userId,
    adminProfileId: req.admin!.adminProfileId,
    role: req.admin!.role,
    sessionId: req.admin!.sessionId,
  };
}

function getMeta(req: Request) {
  return {
    ipAddress: req.ip || req.socket.remoteAddress || null,
    userAgent: req.headers["user-agent"] || null,
  };
}

export class AdminKycController {
  public async getQueue(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = queueQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid queue query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await adminKycService.getKycQueue(getActor(req), parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getProviderDossier(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.providerId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid providerId.", 400);
        return;
      }
      const result = await adminKycService.getProviderKycDossier(getActor(req), id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getEligibleDocuments(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.providerId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid providerId.", 400);
        return;
      }
      const result = await adminKycService.getProviderEligibleDocuments(getActor(req), id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async generateDocumentViewUrl(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const providerId = uuidSchema.safeParse(req.params.providerId);
      const docId = uuidSchema.safeParse(req.params.docId);
      const body = viewUrlSchema.safeParse(req.body);
      if (!providerId.success || !docId.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid providerId, docId, and viewReason are required.", 400);
        return;
      }
      const result = await adminKycService.generateDocumentViewUrl(
        getActor(req),
        providerId.data,
        docId.data,
        body.data.viewReason,
        getMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async submitReview(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const providerId = uuidSchema.safeParse(req.params.providerId);
      const body = submitReviewSchema.safeParse(req.body);
      if (!providerId.success || !body.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid KYC review payload.",
          400,
          body.success ? undefined : body.error.flatten()
        );
        return;
      }
      const result = await adminKycService.submitKycReview(
        getActor(req),
        providerId.data,
        body.data,
        getMeta(req)
      );
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async listProviderReviews(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const providerId = uuidSchema.safeParse(req.params.providerId);
      if (!providerId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid providerId.", 400);
        return;
      }
      const result = await adminDirectoryService.getProviderReviewHistory(getActor(req), providerId.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async endorseStage2(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const reviewId = uuidSchema.safeParse(req.params.reviewId);
      const body = endorseStage2Schema.safeParse(req.body);
      if (!reviewId.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid reviewId and approverNotes are required.", 400);
        return;
      }
      const result = await adminKycService.endorseStage2Review(
        getActor(req),
        reviewId.data,
        body.data,
        getMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async rejectStage2(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const reviewId = uuidSchema.safeParse(req.params.reviewId);
      const body = rejectStage2Schema.safeParse(req.body);
      if (!reviewId.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid reviewId, rejectionCode, and approverNotes are required.", 400);
        return;
      }
      const result = await adminKycService.rejectStage2Review(
        getActor(req),
        reviewId.data,
        body.data,
        getMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async escalateReview(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const reviewId = uuidSchema.safeParse(req.params.reviewId);
      const body = escalateSchema.safeParse(req.body);
      if (!reviewId.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid reviewId and escalationNotes are required.", 400);
        return;
      }
      const result = await adminKycService.escalateKycReview(
        getActor(req),
        reviewId.data,
        body.data,
        getMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async suspendProvider(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      const body = operationalReasonSchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid provider ID and reason are required.", 400);
        return;
      }
      const result = await adminKycService.suspendProvider(
        getActor(req),
        id.data,
        body.data.reason,
        getMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async reactivateProvider(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      const body = operationalReasonSchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid provider ID and reason are required.", 400);
        return;
      }
      const result = await adminKycService.reactivateProvider(
        getActor(req),
        id.data,
        body.data.reason,
        getMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async setLegalHold(req: Request, res: Response, next: NextFunction, hold: boolean): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      const body = operationalReasonSchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid provider ID and reason are required.", 400);
        return;
      }
      const result = await adminKycService.setProviderLegalHold(
        getActor(req),
        id.data,
        hold,
        body.data.reason,
        getMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const adminKycController = new AdminKycController();
