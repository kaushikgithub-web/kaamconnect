import { Request, Response, NextFunction } from "express";
import {
  AdminRole,
  InvitationStatus,
  ProviderAvailability,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { z } from "zod";
import { adminDirectoryService } from "../services/admin-directory.service";
import { sendError, sendSuccess } from "../utils/response";

const uuidSchema = z.string().uuid("Invalid UUID identifier");

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const listAdminUsersSchema = paginationSchema.extend({
  role: z.nativeEnum(AdminRole).optional(),
  status: z.nativeEnum(UserStatus).optional(),
  search: z.string().trim().max(100).optional(),
  sortBy: z.enum(["createdAt", "fullName", "role"]).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

const listInvitationsSchema = paginationSchema.extend({
  status: z.nativeEnum(InvitationStatus).optional(),
  assignedRole: z.nativeEnum(AdminRole).optional(),
});

const listProvidersSchema = paginationSchema.extend({
  verificationStatus: z.nativeEnum(VerificationStatus).optional(),
  isSuspended: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  availability: z.nativeEnum(ProviderAvailability).optional(),
  userStatus: z.nativeEnum(UserStatus).optional(),
  cityHubId: uuidSchema.optional(),
  serviceAreaId: uuidSchema.optional(),
  serviceId: uuidSchema.optional(),
  tradeCategory: z.string().trim().max(80).optional(),
  registeredFrom: z.coerce.date().optional(),
  registeredTo: z.coerce.date().optional(),
  search: z.string().trim().max(100).optional(),
  sortBy: z.enum(["createdAt", "fullName", "rating", "completedJobs"]).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

const reasonBodySchema = z.object({
  reason: z.string().trim().min(10, "Reason must be at least 10 characters").max(500),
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

export class AdminDirectoryController {
  public async getMe(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await adminDirectoryService.getMyProfile(getActor(req));
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listSessions(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await adminDirectoryService.listMySessions(getActor(req));
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async revokeSession(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.sessionId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid sessionId.", 400);
        return;
      }
      const result = await adminDirectoryService.revokeSession(getActor(req), id.data, getMeta(req));
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async logoutAll(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await adminDirectoryService.logoutAllSessions(getActor(req), getMeta(req));
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listAdminUsers(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listAdminUsersSchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await adminDirectoryService.listAdminUsers(getActor(req), parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getAdminUser(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid admin user ID.", 400);
        return;
      }
      const result = await adminDirectoryService.getAdminUserById(getActor(req), id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getAdminActivity(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      const q = paginationSchema.safeParse(req.query);
      if (!id.success || !q.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid parameters.", 400);
        return;
      }
      const result = await adminDirectoryService.getAdminUserActivity(getActor(req), id.data, q.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async deactivateAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      const body = reasonBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid admin ID and reason (>=10 chars) are required.", 400);
        return;
      }
      const result = await adminDirectoryService.deactivateAdminUser(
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

  public async reactivateAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      const body = reasonBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid admin ID and reason (>=10 chars) are required.", 400);
        return;
      }
      const result = await adminDirectoryService.reactivateAdminUser(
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

  public async listInvitations(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listInvitationsSchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await adminDirectoryService.listInvitations(getActor(req), parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listProviders(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listProvidersSchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await adminDirectoryService.listProviders(getActor(req), parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getProvider(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid provider ID.", 400);
        return;
      }
      const result = await adminDirectoryService.getProviderById(getActor(req), id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getProviderVerification(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid provider ID.", 400);
        return;
      }
      const result = await adminDirectoryService.getProviderVerification(getActor(req), id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getProviderDocuments(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid provider ID.", 400);
        return;
      }
      const result = await adminDirectoryService.getProviderDocuments(getActor(req), id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getProviderReviewHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid provider ID.", 400);
        return;
      }
      const result = await adminDirectoryService.getProviderReviewHistory(getActor(req), id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const adminDirectoryController = new AdminDirectoryController();
