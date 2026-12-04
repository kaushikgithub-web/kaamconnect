import { Request, Response, NextFunction } from "express";
import { UserRole } from "@prisma/client";
import { sendError } from "../utils/response";

/**
 * IDOR Protection Helper: Enforces that the target user/customer ID matches the authenticated caller,
 * unless the caller has elevated administrative privileges.
 */
export function enforceUserOwnership(paramName = "userId") {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
      return;
    }

    // Admins bypass ownership checks
    if (req.user.role === UserRole.ADMIN || req.user.role === UserRole.OPERATOR) {
      next();
      return;
    }

    const targetUserId = req.params[paramName] || req.body[paramName];
    if (targetUserId && targetUserId !== req.user.id) {
      sendError(
        res,
        "FORBIDDEN",
        "Access denied: You do not have permission to access another user's resources.",
        403
      );
      return;
    }

    next();
  };
}
