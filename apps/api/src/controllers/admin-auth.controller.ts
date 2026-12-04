import crypto from "crypto";
import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { env } from "../config/env";
import { adminAuthService } from "../services/admin-auth.service";
import { sendError, sendSuccess } from "../utils/response";

export const completeMfaSchema = z.object({
  enrollmentToken: z.string().min(10, "Enrollment token is required"),
  totpCode: z.string().regex(/^\d{6}$/, "TOTP code must be exactly 6 digits"),
});

export const loginInitiateSchema = z.object({
  email: z.string().trim().email("Enter a valid administrator email"),
  password: z.string().min(1, "Password is required"),
});

export const loginVerifyMfaSchema = z.object({
  mfaToken: z.string().min(10, "MFA token is required"),
  code: z.string().trim().min(6, "Verification code is required").max(32),
  isBackupCode: z.boolean().optional().default(false),
});

export const initiateTotpReplaceSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  currentTotpCode: z.string().regex(/^\d{6}$/, "Current 6-digit TOTP code is required"),
});

export const confirmTotpReplaceSchema = z.object({
  replaceToken: z.string().min(10, "Replace token is required"),
  totpCode: z.string().regex(/^\d{6}$/, "TOTP code must be exactly 6 digits"),
});

export const regenerateRecoveryCodesSchema = z.object({
  totpCode: z.string().regex(/^\d{6}$/, "TOTP code must be exactly 6 digits"),
});

export function getAdminRefreshCookieName(): string {
  if (env.NODE_ENV === "production") {
    return "__Host-kaamconnect_admin_refresh";
  }
  return env.ADMIN_REFRESH_COOKIE_NAME || "kaamconnect_admin_refresh_dev";
}

export function getAdminCsrfCookieName(): string {
  if (env.NODE_ENV === "production") {
    return "__Host-kaamconnect_admin_csrf";
  }
  return "kaamconnect_admin_csrf_dev";
}

function setAdminSessionCookies(res: Response, refreshToken: string): string {
  const isProd = env.NODE_ENV === "production";
  const maxAge = env.ADMIN_REFRESH_TOKEN_EXPIRES_IN_HOURS * 60 * 60 * 1000;
  const csrfToken = crypto.randomBytes(32).toString("hex");

  res.cookie(getAdminRefreshCookieName(), refreshToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge,
  });

  res.cookie(getAdminCsrfCookieName(), csrfToken, {
    httpOnly: false,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge,
  });

  return csrfToken;
}

function clearAdminSessionCookies(res: Response): void {
  const isProd = env.NODE_ENV === "production";
  res.clearCookie(getAdminRefreshCookieName(), {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
  });
  res.clearCookie(getAdminCsrfCookieName(), {
    httpOnly: false,
    secure: isProd,
    sameSite: "lax",
    path: "/",
  });
}

function getAdminRefreshTokenFromRequest(req: Request): string | undefined {
  const primary = getAdminRefreshCookieName();
  return (
    req.cookies?.[primary] ||
    req.cookies?.["__Host-kaamconnect_admin_refresh"] ||
    req.cookies?.["kaamconnect_admin_refresh_dev"]
  );
}

function getRequestMeta(req: Request) {
  return {
    ipAddress: req.ip || req.socket.remoteAddress || null,
    userAgent: req.headers["user-agent"] || null,
  };
}

export class AdminAuthController {
  public async completeMfa(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = completeMfaSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid MFA enrollment payload.", 400, parsed.error.flatten());
        return;
      }

      const result = await adminAuthService.completeMfaEnrollment(parsed.data, getRequestMeta(req));
      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  }

  public async loginInitiate(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = loginInitiateSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid login payload.", 400, parsed.error.flatten());
        return;
      }

      const result = await adminAuthService.loginInitiate(parsed.data, getRequestMeta(req));
      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  }

  public async loginVerifyMfa(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = loginVerifyMfaSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid MFA verification payload.", 400, parsed.error.flatten());
        return;
      }

      const result = await adminAuthService.loginVerifyMfa(parsed.data, getRequestMeta(req));
      const csrfToken = setAdminSessionCookies(res, result.refreshToken);

      sendSuccess(
        res,
        {
          accessToken: result.accessToken,
          expiresInSeconds: result.expiresInSeconds,
          csrfToken,
          admin: result.admin,
        },
        200
      );
    } catch (error) {
      next(error);
    }
  }

  public async refresh(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawRefreshToken = getAdminRefreshTokenFromRequest(req);
      if (!rawRefreshToken) {
        sendError(res, "REFRESH_TOKEN_MISSING", "Administrative refresh cookie is required.", 401);
        return;
      }

      const result = await adminAuthService.refreshSession(rawRefreshToken, getRequestMeta(req));
      const csrfToken = setAdminSessionCookies(res, result.refreshToken);

      sendSuccess(
        res,
        {
          accessToken: result.accessToken,
          expiresInSeconds: result.expiresInSeconds,
          csrfToken,
        },
        200
      );
    } catch (error) {
      next(error);
    }
  }

  public async logout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawRefreshToken = getAdminRefreshTokenFromRequest(req);
      const result = await adminAuthService.logout(
        {
          sessionId: req.admin?.sessionId,
          rawRefreshToken,
          adminUserId: req.admin?.userId,
          adminRole: req.admin?.role,
        },
        getRequestMeta(req)
      );

      clearAdminSessionCookies(res);
      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  }

  public async me(req: Request, res: Response): Promise<void> {
    sendSuccess(res, { admin: req.admin }, 200);
  }

  public async initiateTotpReplace(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = initiateTotpReplaceSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Current password is required.", 400, parsed.error.flatten());
        return;
      }

      const result = await adminAuthService.initiateTotpReplace(
        {
          userId: req.admin!.userId,
          adminProfileId: req.admin!.adminProfileId,
          sessionId: req.admin!.sessionId,
          role: req.admin!.role,
        },
        parsed.data,
        getRequestMeta(req)
      );

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  }

  public async confirmTotpReplace(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = confirmTotpReplaceSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid TOTP replacement payload.", 400, parsed.error.flatten());
        return;
      }

      const result = await adminAuthService.confirmTotpReplace(
        {
          userId: req.admin!.userId,
          adminProfileId: req.admin!.adminProfileId,
          sessionId: req.admin!.sessionId,
          role: req.admin!.role,
        },
        parsed.data,
        getRequestMeta(req)
      );

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  }

  public async regenerateRecoveryCodes(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = regenerateRecoveryCodesSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Valid 6-digit TOTP code is required.", 400, parsed.error.flatten());
        return;
      }

      const result = await adminAuthService.regenerateRecoveryCodes(
        {
          userId: req.admin!.userId,
          adminProfileId: req.admin!.adminProfileId,
          role: req.admin!.role,
        },
        parsed.data.totpCode,
        getRequestMeta(req)
      );

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  }
}

export const adminAuthController = new AdminAuthController();
