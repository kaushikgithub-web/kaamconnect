import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { OtpPurpose } from "@prisma/client";
import { authService } from "../services/auth.service";
import { sendSuccess, sendError } from "../utils/response";
import { env } from "../config/env";
import { logger } from "../config/logger";

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

// ==========================================
// Zod Validation Schemas
// ==========================================
export const registerSchema = z.object({
  fullName: z.string().trim().min(2, "Full name must be at least 2 characters").max(120),
  phone: z.string().regex(INDIAN_MOBILE_REGEX, "Enter a valid 10-digit Indian mobile number (6-9)"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters long")
    .max(128, "Password cannot exceed 128 characters")
    .regex(
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?])/,
      "Password must contain at least one uppercase letter, one lowercase letter, one digit, and one special character"
    ),
  email: z.string().email("Enter a valid email address").optional().or(z.literal("")),
  preferredLanguage: z.enum(["hi", "en"]).default("hi"),
});

export const verifyOtpSchema = z.object({
  phone: z.string().regex(INDIAN_MOBILE_REGEX, "Enter a valid 10-digit Indian mobile number"),
  otp: z.string().regex(/^\d{6}$/, "Verification code must be exactly 6 digits"),
  purpose: z.nativeEnum(OtpPurpose),
});

export const resendOtpSchema = z.object({
  phone: z.string().regex(INDIAN_MOBILE_REGEX, "Enter a valid 10-digit Indian mobile number"),
  purpose: z.nativeEnum(OtpPurpose),
});

export const loginPasswordSchema = z.object({
  phone: z.string().regex(INDIAN_MOBILE_REGEX, "Enter a valid 10-digit Indian mobile number"),
  password: z.string().min(1, "Password is required"),
  rememberMe: z.boolean().optional().default(true),
});

export const otpRequestSchema = z.object({
  phone: z.string().regex(INDIAN_MOBILE_REGEX, "Enter a valid 10-digit Indian mobile number"),
});

export const otpVerifyLoginSchema = z.object({
  phone: z.string().regex(INDIAN_MOBILE_REGEX, "Enter a valid 10-digit Indian mobile number"),
  otp: z.string().regex(/^\d{6}$/, "Sign-in code must be exactly 6 digits"),
});

export const resetPasswordSchema = z.object({
  phone: z.string().regex(INDIAN_MOBILE_REGEX, "Enter a valid 10-digit Indian mobile number"),
  otp: z.string().regex(/^\d{6}$/, "Reset code must be exactly 6 digits"),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters")
    .max(128)
    .regex(
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?])/,
      "New password must contain uppercase, lowercase, digit, and special symbol"
    ),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters")
    .max(128)
    .regex(
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?])/,
      "New password must contain uppercase, lowercase, digit, and special symbol"
    ),
});

export const switchPersonaSchema = z
  .object({
    persona: z.enum(["CUSTOMER", "PROVIDER"]),
  })
  .strict();

export const enablePartnerPersonaSchema = z
  .object({
    primaryTrade: z.string().trim().min(2, "Primary trade category is required").max(80),
    fullName: z.string().trim().min(2, "Full name must be at least 2 characters").max(120).optional(),
    termsAccepted: z.literal(true, {
      errorMap: () => ({ message: "You must accept partner terms and conditions" }),
    }),
  })
  .strict();

export const enableCustomerPersonaSchema = z
  .object({
    fullName: z.string().trim().min(2, "Full name must be at least 2 characters").max(120).optional(),
    preferredLanguage: z.enum(["hi", "en"]).default("hi"),
  })
  .strict();

// ==========================================
// Cookie Security Helpers (RFC 6265bis Compliant)
// ==========================================
export function getAuthCookieName(): string {
  if (process.env.NODE_ENV === "production") {
    return "__Host-kaamconnect_rt";
  }
  return process.env.AUTH_COOKIE_NAME || "kaamconnect_rt_dev";
}

export function setRefreshTokenCookie(res: Response, token: string, days = 7): void {
  const isProd = process.env.NODE_ENV === "production";
  const cookieName = getAuthCookieName();
  const maxAge = days * 24 * 60 * 60 * 1000;

  res.cookie(cookieName, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge,
  });
}

export function clearRefreshTokenCookie(res: Response): void {
  const isProd = process.env.NODE_ENV === "production";
  const cookieName = getAuthCookieName();

  res.clearCookie(cookieName, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
  });
}

export function isExplicitMobileClientRequest(req: Request): boolean {
  const clientPlatform = req.headers["x-client-platform"];
  const hasOrigin = Boolean(req.headers.origin);
  const hasReferer = Boolean(req.headers.referer);
  const hasSecFetchSite = Boolean(req.headers["sec-fetch-site"]);
  return (
    typeof clientPlatform === "string" &&
    clientPlatform.trim().toLowerCase() === "mobile" &&
    !hasOrigin &&
    !hasReferer &&
    !hasSecFetchSite
  );
}

export function applyNoStoreHeaders(res: Response): void {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
}

export function applySessionTransport(
  req: Request,
  res: Response,
  refreshToken: string,
  days = 7
): void {
  applyNoStoreHeaders(res);
  setRefreshTokenCookie(res, refreshToken, days);

  // Native React Native transport: deliver rotated refresh credential out-of-band via
  // non-CORS-exposed header so Expo SecureStore can persist it without ever placing
  // refresh tokens in JSON bodies or exposing them to browser JS.
  if (isExplicitMobileClientRequest(req)) {
    res.setHeader("X-Mobile-Refresh-Token", refreshToken);
  }
}

export function getRefreshTokenFromRequest(req: Request): string | undefined {
  const primaryName = getAuthCookieName();
  const headerToken = req.headers["x-refresh-token"];
  const fromHeader =
    typeof headerToken === "string" && headerToken.trim().length > 0
      ? headerToken.trim()
      : undefined;

  return (
    req.cookies?.[primaryName] ||
    req.cookies?.["__Host-kaamconnect_rt"] ||
    req.cookies?.["kaamconnect_rt_dev"] ||
    req.cookies?.["kc_refresh_token"] ||
    fromHeader ||
    req.body?.refreshToken
  );
}

// ==========================================
// Controller Implementation
// ==========================================
export class AuthController {
  /**
   * POST /api/v1/auth/register
   */
  async register(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = registerSchema.parse(req.body);
      const result = await authService.registerCustomer({
        fullName: parsed.fullName,
        phone: parsed.phone,
        password: parsed.password,
        email: parsed.email || undefined,
        preferredLanguage: parsed.preferredLanguage,
      });

      logger.info({ phone: parsed.phone, userId: result.userId }, "Customer registration initiated");
      sendSuccess(
        res,
        result,
        201,
        "Registration initiated. Verification OTP sent to mobile number."
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/verify-otp
   */
  async verifyOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = verifyOtpSchema.parse(req.body);
      const result = await authService.verifyRegistrationOtp(parsed, {
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      applySessionTransport(req, res, result.refreshToken, env.REFRESH_TOKEN_EXPIRES_IN_DAYS);
      logger.info({ userId: result.user.id }, "Customer account verified and logged in");

      sendSuccess(
        res,
        {
          accessToken: result.accessToken,
          expiresIn: result.expiresIn,
          user: result.user,
        },
        200,
        "Mobile number successfully verified. You are now signed in."
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/resend-otp
   */
  async resendOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = resendOtpSchema.parse(req.body);
      const result = await authService.resendOtp(parsed.phone, parsed.purpose);

      logger.info({ phone: parsed.phone, purpose: parsed.purpose }, "Verification OTP resent");
      sendSuccess(res, result, 200, "Fresh verification OTP dispatched.");
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/login
   */
  async login(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = loginPasswordSchema.parse(req.body);
      const result = await authService.loginWithPassword({
        phone: parsed.phone,
        password: parsed.password,
        rememberMe: parsed.rememberMe,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      const days = parsed.rememberMe
        ? env.REFRESH_TOKEN_REMEMBER_DAYS
        : env.REFRESH_TOKEN_EXPIRES_IN_DAYS;
      applySessionTransport(req, res, result.refreshToken, days);

      logger.info({ userId: result.user.id }, "Customer password login successful");
      sendSuccess(
        res,
        {
          accessToken: result.accessToken,
          expiresIn: result.expiresIn,
          user: result.user,
        },
        200,
        "Sign in successful."
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/login/otp-request
   */
  async requestLoginOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = otpRequestSchema.parse(req.body);
      const result = await authService.requestLoginOtp(parsed.phone);

      logger.info({ phone: parsed.phone }, "Passwordless login OTP requested");
      sendSuccess(res, result, 200, result.message);
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/login/otp-verify
   */
  async verifyLoginOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = otpVerifyLoginSchema.parse(req.body);
      const result = await authService.verifyLoginOtp(parsed.phone, parsed.otp, {
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      applySessionTransport(req, res, result.refreshToken, env.REFRESH_TOKEN_EXPIRES_IN_DAYS);
      logger.info({ userId: result.user.id }, "Customer passwordless login verified");

      sendSuccess(
        res,
        {
          accessToken: result.accessToken,
          expiresIn: result.expiresIn,
          user: result.user,
        },
        200,
        "Sign in successful."
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/refresh
   */
  async refresh(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawToken = getRefreshTokenFromRequest(req);

      if (!rawToken) {
        sendError(res, "INVALID_REFRESH_TOKEN", "Refresh token is missing.", 401);
        return;
      }

      const result = await authService.rotateRefreshToken({
        rawRefreshToken: rawToken,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      applySessionTransport(req, res, result.refreshToken, env.REFRESH_TOKEN_EXPIRES_IN_DAYS);
      sendSuccess(
        res,
        {
          accessToken: result.accessToken,
          expiresIn: result.expiresIn,
        },
        200,
        "Token refreshed successfully."
      );
    } catch (error) {
      clearRefreshTokenCookie(res);
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/logout
   */
  async logout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawToken = getRefreshTokenFromRequest(req);
      const rawDeviceToken =
        typeof req.body?.deviceToken === "string" ? req.body.deviceToken : undefined;
      await authService.logout(rawToken, rawDeviceToken);
      clearRefreshTokenCookie(res);

      sendSuccess(res, null, 200, "Signed out successfully.");
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/logout-all
   */
  async logoutAll(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      await authService.logoutAll(req.user.id);
      clearRefreshTokenCookie(res);

      sendSuccess(res, null, 200, "All active sessions have been terminated.");
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/forgot-password
   */
  async forgotPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = otpRequestSchema.parse(req.body);
      const result = await authService.requestPasswordReset(parsed.phone);

      logger.info({ phone: parsed.phone }, "Password reset requested");
      sendSuccess(res, result, 200, result.message);
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/reset-password
   */
  async resetPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = resetPasswordSchema.parse(req.body);
      const result = await authService.resetPassword(parsed);
      clearRefreshTokenCookie(res);

      logger.info({ phone: parsed.phone }, "Password successfully reset with OTP");
      sendSuccess(res, null, 200, result.message);
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST / PUT /api/v1/auth/change-password
   */
  async changePassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const parsed = changePasswordSchema.parse(req.body);
      const result = await authService.changePassword({
        userId: req.user.id,
        currentPassword: parsed.currentPassword,
        newPassword: parsed.newPassword,
      });

      clearRefreshTokenCookie(res);
      logger.info({ userId: req.user.id }, "Customer password changed");
      sendSuccess(res, null, 200, result.message);
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/auth/me
   */
  async getMe(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const customer = await authService.getCurrentCustomer(req.user.id);
      sendSuccess(res, customer, 200);
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/auth/sessions
   */
  async getSessions(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const sessions = await authService.getCustomerSessions(req.user.id, req.user.sessionId);
      sendSuccess(res, sessions, 200);
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/auth/sessions/:sessionId
   */
  async revokeSession(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const { sessionId } = req.params;
      await authService.revokeSession(req.user.id, sessionId);

      sendSuccess(res, null, 200, "Session terminated successfully.");
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/auth/context
   * Returns shared-identity profile summary, available personas, server-derived active persona,
   * partner KYC/readiness status, and permitted next actions.
   */
  async getContext(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      applyNoStoreHeaders(res);
      const context = await authService.getIdentityContext(req.user.id, req.user.sessionId);
      sendSuccess(res, context, 200);
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/persona/switch
   * Atomically updates the caller's session activePersona after validating profile ownership.
   */
  async switchPersona(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const parsed = switchPersonaSchema.parse(req.body);
      applyNoStoreHeaders(res);
      const context = await authService.switchPersona(
        req.user.id,
        req.user.sessionId,
        parsed.persona
      );
      sendSuccess(res, context, 200, `Active persona switched to ${parsed.persona}.`);
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/personas/partner/enable
   * Enables a ProviderProfile on the authenticated user's existing User identity.
   */
  async enablePartnerPersona(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const parsed = enablePartnerPersonaSchema.parse(req.body);
      applyNoStoreHeaders(res);
      const result = await authService.enablePartnerPersona(
        req.user.id,
        req.user.sessionId,
        parsed
      );
      sendSuccess(
        res,
        result,
        result.alreadyEnabled ? 200 : 201,
        result.alreadyEnabled
          ? "Partner persona is already enabled on this account."
          : "Partner persona enabled. Complete onboarding and KYC verification to accept jobs."
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/personas/customer/enable
   * Enables a CustomerProfile on the authenticated user's existing User identity.
   */
  async enableCustomerPersona(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const parsed = enableCustomerPersonaSchema.parse(req.body ?? {});
      applyNoStoreHeaders(res);
      const result = await authService.enableCustomerPersona(
        req.user.id,
        req.user.sessionId,
        parsed
      );
      sendSuccess(
        res,
        result,
        result.alreadyEnabled ? 200 : 201,
        result.alreadyEnabled
          ? "Customer persona is already enabled on this account."
          : "Customer persona enabled on your account."
      );
    } catch (error) {
      next(error);
    }
  }
}

export const authController = new AuthController();
