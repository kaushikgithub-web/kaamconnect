import { Request, Response, NextFunction } from "express";
import { ComplaintStatus } from "@prisma/client";
import { z } from "zod";
import { providerComplaintService } from "../services/provider-complaint.service";
import { complaintEvidenceService } from "../services/complaint-evidence.service";
import { sendError, sendSuccess } from "../utils/response";
import {
  paginationSchema,
  safeTextSchema,
  uuidSchema,
} from "../utils/admin-validation";

const listComplaintsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(ComplaintStatus).optional(),
});

const responseBodySchema = z
  .object({
    message: safeTextSchema(5, 2000, "message"),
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

export class ProviderComplaintController {
  public async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listComplaintsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400);
        return;
      }
      const result = await providerComplaintService.listComplaints(
        req.provider!.id,
        parsed.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async get(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.complaintId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid complaintId.", 400);
        return;
      }
      const result = await providerComplaintService.getComplaint(req.provider!.id, id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getTimeline(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.complaintId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid complaintId.", 400);
        return;
      }
      const result = await providerComplaintService.getTimeline(req.provider!.id, id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async submitResponse(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.complaintId);
      const parsed = responseBodySchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid complaintId or response message.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await providerComplaintService.submitResponse(
        req.provider!.id,
        req.user!.id,
        id.data,
        parsed.data.message
      );
      sendSuccess(res, result, 201);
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
      const id = uuidSchema.safeParse(req.params.complaintId);
      const parsed = evidenceIntentSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid complaintId or evidence payload.", 400);
        return;
      }
      const result = await complaintEvidenceService.requestUploadIntent(
        { userId: req.user!.id, role: "PROVIDER", providerId: req.provider!.id },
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
      const complaintId = uuidSchema.safeParse(req.params.complaintId);
      const evidenceId = uuidSchema.safeParse(req.params.evidenceId);
      const parsed = evidenceConfirmSchema.safeParse(req.body ?? {});
      if (!complaintId.success || !evidenceId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid complaintId or evidenceId.", 400);
        return;
      }
      const result = await complaintEvidenceService.confirmUpload(
        { userId: req.user!.id, role: "PROVIDER", providerId: req.provider!.id },
        complaintId.data,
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
      const complaintId = uuidSchema.safeParse(req.params.complaintId);
      const evidenceId = uuidSchema.safeParse(req.params.evidenceId);
      if (!complaintId.success || !evidenceId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid complaintId or evidenceId.", 400);
        return;
      }
      const result = await complaintEvidenceService.getSecureViewUrl(
        { userId: req.user!.id, role: "PROVIDER", providerId: req.provider!.id },
        complaintId.data,
        evidenceId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const providerComplaintController = new ProviderComplaintController();
