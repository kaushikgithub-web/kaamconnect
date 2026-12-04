import { Request, Response, NextFunction } from "express";
import {
  ComplaintCategory,
  ComplaintResolutionType,
  ComplaintSeverity,
  ComplaintStatus,
} from "@prisma/client";
import { z } from "zod";
import { adminComplaintService } from "../services/admin-complaint.service";
import { complaintEvidenceService } from "../services/complaint-evidence.service";
import { sendError, sendSuccess } from "../utils/response";
import {
  getAdminActor,
  getAdminRequestMeta,
  paginationSchema,
  reasonBodySchema,
  safeTextSchema,
  uuidSchema,
} from "../utils/admin-validation";

const listAdminComplaintsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(ComplaintStatus).optional(),
  category: z.nativeEnum(ComplaintCategory).optional(),
  severity: z.nativeEnum(ComplaintSeverity).optional(),
  bookingId: uuidSchema.optional(),
  providerId: uuidSchema.optional(),
  customerId: uuidSchema.optional(),
  assignedAdminId: uuidSchema.optional(),
  createdFrom: z.coerce.date().optional(),
  createdTo: z.coerce.date().optional(),
  search: z.string().trim().max(100).optional(),
  sortBy: z.enum(["createdAt", "severity", "status"]).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

const assignInvestigatorSchema = z
  .object({
    assignedAdminId: uuidSchema,
    reason: safeTextSchema(5, 500, "reason").optional(),
  })
  .strict();

const updatePrioritySchema = z
  .object({
    severity: z.nativeEnum(ComplaintSeverity),
    reason: safeTextSchema(5, 500, "reason"),
  })
  .strict();

const internalNoteSchema = z
  .object({
    note: safeTextSchema(5, 2000, "note"),
  })
  .strict();

const requestInfoSchema = z
  .object({
    targetParty: z.enum(["CUSTOMER", "PROVIDER"]),
    message: safeTextSchema(5, 2000, "message"),
  })
  .strict();

const recordResolutionSchema = z
  .object({
    resolutionType: z.nativeEnum(ComplaintResolutionType),
    decisionSummary: safeTextSchema(10, 2000, "decisionSummary"),
    reason: safeTextSchema(10, 1000, "reason"),
    targetStatus: z.nativeEnum(ComplaintStatus).optional(),
    expectedStatus: z.nativeEnum(ComplaintStatus).optional(),
    evidenceIds: z.array(uuidSchema).max(20).optional(),
  })
  .strict();

export class AdminComplaintController {
  public async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listAdminComplaintsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await adminComplaintService.listComplaints(getAdminActor(req), parsed.data);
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
      const result = await adminComplaintService.getComplaint(getAdminActor(req), id.data);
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
      const result = await adminComplaintService.getTimeline(getAdminActor(req), id.data);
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
        { userId: req.admin!.userId, role: "ADMIN" },
        complaintId.data,
        evidenceId.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async assign(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.complaintId);
      const parsed = assignInvestigatorSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid complaintId or assignment payload.", 400);
        return;
      }
      const result = await adminComplaintService.assignInvestigator(
        getAdminActor(req),
        id.data,
        parsed.data.assignedAdminId,
        parsed.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async updatePriority(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.complaintId);
      const parsed = updatePrioritySchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid complaintId or priority payload.", 400);
        return;
      }
      const result = await adminComplaintService.updatePriority(
        getAdminActor(req),
        id.data,
        parsed.data.severity,
        parsed.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async addInternalNote(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.complaintId);
      const parsed = internalNoteSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid complaintId or internal note.", 400);
        return;
      }
      const result = await adminComplaintService.addInternalNote(
        getAdminActor(req),
        id.data,
        parsed.data.note,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async requestInformation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.complaintId);
      const parsed = requestInfoSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid complaintId or info request payload.", 400);
        return;
      }
      const result = await adminComplaintService.requestInformation(
        getAdminActor(req),
        id.data,
        parsed.data.targetParty,
        parsed.data.message,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async recordResolution(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.complaintId);
      const parsed = recordResolutionSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid complaintId or resolution payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await adminComplaintService.recordResolution(
        getAdminActor(req),
        id.data,
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async reopenBooking(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.complaintId);
      const body = reasonBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid complaintId and reason (>=10 chars) are required.", 400);
        return;
      }
      const result = await adminComplaintService.reopenBooking(
        getAdminActor(req),
        id.data,
        body.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async close(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.complaintId);
      const body = reasonBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid complaintId and reason (>=10 chars) are required.", 400);
        return;
      }
      const result = await adminComplaintService.closeComplaint(
        getAdminActor(req),
        id.data,
        body.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const adminComplaintController = new AdminComplaintController();
