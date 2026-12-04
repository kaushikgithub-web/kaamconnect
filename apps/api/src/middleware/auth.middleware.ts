import { Request, Response, NextFunction } from "express";
import { UserRole, UserStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { verifyAccessToken } from "../utils/jwt";
import { sendError } from "../utils/response";

/**
 * Authentication Middleware
 * Extracts and verifies the access JWT from the Authorization header,
 * checks database revocation status & tokenVersion, and attaches req.user.
 */
export async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    sendError(res, "UNAUTHORIZED", "Authentication bearer token is required.", 401);
    return;
  }

  const token = authHeader.substring(7).trim();
  if (!token) {
    sendError(res, "UNAUTHORIZED", "Authentication token is missing.", 401);
    return;
  }

  try {
    const decoded = verifyAccessToken(token);

    // Verify current user status and tokenVersion against server-side state
    const user = await prisma.user.findUnique({
      where: { id: decoded.sub },
      select: {
        id: true,
        role: true,
        status: true,
        tokenVersion: true,
        deletedAt: true,
      },
    });

    if (!user || user.deletedAt) {
      sendError(
        res,
        "ACCOUNT_INACTIVE",
        "Active account status is required for this operation.",
        403
      );
      return;
    }

    if (user.status === UserStatus.SUSPENDED) {
      sendError(
        res,
        "ACCOUNT_SUSPENDED",
        "Your account has been suspended. Please contact customer support.",
        403
      );
      return;
    }

    // Immediate global session invalidation check
    if (user.tokenVersion !== decoded.tokenVersion) {
      sendError(
        res,
        "TOKEN_REVOKED",
        "Your session has been invalidated. Please sign in again.",
        401
      );
      return;
    }

    req.user = {
      id: user.id,
      role: user.role,
      status: user.status,
      sessionId: decoded.sessionId,
      tokenVersion: user.tokenVersion,
    };

    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Role-Based Access Control (RBAC) Guard
 */
export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      sendError(
        res,
        "FORBIDDEN",
        "You do not have permission to perform this action.",
        403
      );
      return;
    }

    next();
  };
}

/**
 * Customer Profile Guard
 * Ensures the authenticated user exists in PostgreSQL, has an ACTIVE status,
 * and holds an existing CustomerProfile in the database.
 * Does NOT trust JWT status claims or grant access based solely on the UserRole.CUSTOMER enum.
 * Executes a single database query retrieving the current User and associated CustomerProfile.
 * Supports dual personas where a single User holds both CustomerProfile and ProviderProfile.
 */
export async function requireCustomer(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.user) {
    sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true,
        status: true,
        deletedAt: true,
        customerProfile: true,
      },
    });

    if (!user || user.deletedAt) {
      sendError(
        res,
        "ACCOUNT_INACTIVE",
        "Active account status is required for this operation.",
        403
      );
      return;
    }

    if (user.status === UserStatus.SUSPENDED) {
      sendError(
        res,
        "ACCOUNT_SUSPENDED",
        "Your account is currently suspended. Please contact customer support.",
        403
      );
      return;
    }

    if (user.status !== UserStatus.ACTIVE) {
      sendError(
        res,
        "ACCOUNT_INACTIVE",
        "Active account status is required for this operation.",
        403
      );
      return;
    }

    if (!user.customerProfile) {
      sendError(
        res,
        "CUSTOMER_PROFILE_REQUIRED",
        "Access denied. A customer profile is required to access customer endpoints.",
        403
      );
      return;
    }

    req.customer = user.customerProfile;
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Active Account Guard: Ensures account is not pending or inactive
 */
export function requireActiveAccount(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
    return;
  }

  if (req.user.status !== UserStatus.ACTIVE) {
    sendError(
      res,
      "ACCOUNT_INACTIVE",
      "Active account status is required for this operation.",
      403
    );
    return;
  }

  next();
}
