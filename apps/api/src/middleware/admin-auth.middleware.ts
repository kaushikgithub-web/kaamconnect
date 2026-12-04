import { Request, Response, NextFunction } from "express";
import { AdminRole, UserStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { verifyAdminAccessToken } from "../utils/jwt";
import { sendError } from "../utils/response";
import {
  AdminPermission,
  hasAdminPermission,
  isKnownAdminPermission,
  isKnownAdminRole,
} from "../security/admin-permissions";

/**
 * Administrative Authentication Middleware
 * Verifies the short-lived admin access JWT, checks User status & tokenVersion,
 * verifies AdminProfile TOTP enrollment, and verifies active AdminSession.
 */
export async function requireAdminAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    sendError(res, "UNAUTHORIZED", "Administrative bearer token is required.", 401);
    return;
  }

  const token = authHeader.substring(7).trim();
  if (!token) {
    sendError(res, "UNAUTHORIZED", "Administrative bearer token is missing.", 401);
    return;
  }

  try {
    const decoded = verifyAdminAccessToken(token);

    const [adminProfile, session] = await Promise.all([
      prisma.adminProfile.findUnique({
        where: { id: decoded.adminProfileId },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              status: true,
              tokenVersion: true,
              deletedAt: true,
            },
          },
        },
      }),
      prisma.adminSession.findUnique({
        where: { id: decoded.sessionId },
        select: {
          id: true,
          adminProfileId: true,
          isRevoked: true,
          expiresAt: true,
        },
      }),
    ]);

    if (!adminProfile || !adminProfile.user || adminProfile.user.id !== decoded.sub) {
      sendError(res, "UNAUTHORIZED", "Administrator account not found.", 401);
      return;
    }

    const { user } = adminProfile;
    if (user.deletedAt || user.status !== UserStatus.ACTIVE) {
      sendError(
        res,
        "ACCOUNT_INACTIVE",
        "Active administrator account status is required.",
        403
      );
      return;
    }

    if (user.tokenVersion !== decoded.tokenVersion) {
      sendError(
        res,
        "TOKEN_REVOKED",
        "Your administrative session has been invalidated.",
        401
      );
      return;
    }

    if (!adminProfile.isTotpEnabled) {
      sendError(
        res,
        "MFA_REQUIRED",
        "MFA enrollment is required for administrative access.",
        403
      );
      return;
    }

    if (
      !session ||
      session.adminProfileId !== adminProfile.id ||
      session.isRevoked ||
      session.expiresAt <= new Date()
    ) {
      sendError(
        res,
        "SESSION_REVOKED",
        "Administrative session is expired or revoked.",
        401
      );
      return;
    }

    req.admin = {
      userId: user.id,
      adminProfileId: adminProfile.id,
      role: adminProfile.role,
      sessionId: session.id,
      tokenVersion: user.tokenVersion,
      aal: decoded.aal,
      email: user.email,
      fullName: adminProfile.fullName,
      department: adminProfile.department,
      employeeId: adminProfile.employeeId,
    };

    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Administrative Role-Based Access Control (RBAC) Guard
 */
export function requireAdminRole(...allowedRoles: AdminRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.admin) {
      sendError(res, "UNAUTHORIZED", "Administrative authentication required.", 401);
      return;
    }

    if (!allowedRoles.includes(req.admin.role)) {
      sendError(
        res,
        "FORBIDDEN",
        "You do not have the required administrative role for this action.",
        403
      );
      return;
    }

    next();
  };
}

/**
 * Centralized Permission-Based Access Control (PBAC) Guard.
 * Deny-by-default: rejects unknown roles, unknown permissions, or missing grants.
 */
export function requireAdminPermission(...requiredPermissions: AdminPermission[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.admin) {
      sendError(res, "UNAUTHORIZED", "Administrative authentication required.", 401);
      return;
    }

    if (!isKnownAdminRole(req.admin.role) || requiredPermissions.length === 0) {
      sendError(res, "FORBIDDEN", "Invalid administrative authorization context.", 403);
      return;
    }

    for (const permission of requiredPermissions) {
      if (!isKnownAdminPermission(permission) || !hasAdminPermission(req.admin.role, permission)) {
        sendError(
          res,
          "FORBIDDEN",
          `Missing required administrative permission: ${String(permission)}`,
          403
        );
        return;
      }
    }

    next();
  };
}
