import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { AdminRole } from "@prisma/client";
import { adminAuthService } from "../services/admin-auth.service";
import { sendError, sendSuccess } from "../utils/response";

export const createInvitationSchema = z.object({
  email: z.string().trim().email("Enter a valid administrator email address").max(255),
  fullName: z.string().trim().min(2, "Full name must be at least 2 characters").max(120),
  assignedRole: z.nativeEnum(AdminRole),
  department: z.string().trim().min(2, "Department is required").max(100),
  employeeId: z.string().trim().min(2).max(50).optional(),
});

export const acceptInvitationSchema = z.object({
  token: z.string().trim().min(16, "Valid invitation token is required").max(256),
  password: z
    .string()
    .min(12, "Administrator password must be at least 12 characters long")
    .max(128, "Password cannot exceed 128 characters")
    .regex(
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?])/,
      "Password must contain uppercase, lowercase, digit, and special character"
    ),
});

const uuidParamSchema = z.string().uuid("Invalid invitation ID format");

function getRequestMeta(req: Request) {
  return {
    ipAddress: req.ip || req.socket.remoteAddress || null,
    userAgent: req.headers["user-agent"] || null,
  };
}

export class AdminInvitationController {
  public async create(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = createInvitationSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid invitation payload.", 400, parsed.error.flatten());
        return;
      }

      const result = await adminAuthService.createInvitation(
        {
          userId: req.admin!.userId,
          adminProfileId: req.admin!.adminProfileId,
          role: req.admin!.role,
        },
        parsed.data,
        getRequestMeta(req)
      );

      sendSuccess(res, result, 201);
    } catch (error) {
      next(error);
    }
  }

  public async resend(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid invitation ID.", 400);
        return;
      }

      const result = await adminAuthService.resendInvitation(
        {
          userId: req.admin!.userId,
          adminProfileId: req.admin!.adminProfileId,
          role: req.admin!.role,
        },
        idParse.data,
        getRequestMeta(req)
      );

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  }

  public async revoke(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid invitation ID.", 400);
        return;
      }

      const result = await adminAuthService.revokeInvitation(
        {
          userId: req.admin!.userId,
          adminProfileId: req.admin!.adminProfileId,
          role: req.admin!.role,
        },
        idParse.data,
        getRequestMeta(req)
      );

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  }

  public async accept(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = acceptInvitationSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid acceptance payload.", 400, parsed.error.flatten());
        return;
      }

      const result = await adminAuthService.acceptInvitation(parsed.data, getRequestMeta(req));
      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  }
}

export const adminInvitationController = new AdminInvitationController();
