import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { OtpPurpose, ProviderAvailability } from "@prisma/client";
import { providerService } from "../services/provider.service";
import { authService } from "../services/auth.service";
import { dispatchEligibilityService } from "../services/dispatch-eligibility.service";
import { sendSuccess, sendError } from "../utils/response";
import {
  applySessionTransport,
  clearRefreshTokenCookie,
  getRefreshTokenFromRequest,
} from "./auth.controller";

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

// ==========================================
// Zod Validation Schemas
// ==========================================
export const providerRegisterSchema = z.object({
  phone: z.string().regex(INDIAN_MOBILE_REGEX, "Enter a valid 10-digit Indian mobile number (starts with 6-9)"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters long")
    .max(128, "Password cannot exceed 128 characters")
    .regex(
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?])/,
      "Password must contain uppercase, lowercase, digit, and special symbol"
    ),
  primaryTrade: z.string().min(2, "Primary trade category is required"),
  fullName: z.string().trim().min(2, "Full name must be at least 2 characters").max(120).optional(),
  email: z.string().email("Enter a valid email address").optional().or(z.literal("")),
  termsAccepted: z.literal(true, {
    errorMap: () => ({ message: "You must accept partner terms and conditions" }),
  }),
});

export const providerVerifyOtpSchema = z.object({
  phone: z.string().regex(INDIAN_MOBILE_REGEX, "Enter a valid 10-digit Indian mobile number"),
  otp: z.string().regex(/^\d{6}$/, "Verification code must be exactly 6 digits"),
  purpose: z.nativeEnum(OtpPurpose),
});

export const providerResendOtpSchema = z.object({
  phone: z.string().regex(INDIAN_MOBILE_REGEX, "Enter a valid 10-digit Indian mobile number"),
  purpose: z.nativeEnum(OtpPurpose),
});

export const providerLoginPasswordSchema = z.object({
  phone: z.string().regex(INDIAN_MOBILE_REGEX, "Enter a valid 10-digit Indian mobile number"),
  password: z.string().min(1, "Password is required"),
  rememberMe: z.boolean().optional().default(true),
});

export const updatePersonalSchema = z
  .object({
    fullName: z.string().trim().min(2, "Full name must be at least 2 characters").max(120),
    fatherName: z.string().trim().min(2).max(120).optional(),
    gender: z.string().optional(),
    emergencyPhone: z
      .string()
      .regex(INDIAN_MOBILE_REGEX, "Enter a valid 10-digit Indian mobile number for emergency contact")
      .optional()
      .or(z.literal("")),
    avatarUrl: z.string().url("Enter a valid avatar URL").optional().or(z.literal("")),
    ageConfirmed: z.boolean().optional(),
  })
  .strict();

export const updateSkillsSchema = z
  .object({
    experienceYears: z.number().int().min(0).max(60).optional(),
    dailyRate: z.number().positive().optional(),
    hourlyRate: z.number().positive().optional(),
    selectedServiceIds: z.array(z.string().uuid("Invalid service ID format")).min(1, "Select at least one trade service"),
  })
  .strict();

export const updateLocationSchema = z
  .object({
    cityHubId: z.string().uuid("Invalid city hub ID format"),
    serviceAreaIds: z.array(z.string().uuid("Invalid service area ID format")).min(1, "Select at least one service area"),
    workRadiusKm: z.number().int().min(1).max(50).optional(),
  })
  .strict();

export const submitOnboardingSchema = z
  .object({
    agreeTerms: z.literal(true, {
      errorMap: () => ({ message: "You must accept the partner agreement and platform declarations" }),
    }),
  })
  .strict();

export const updateAvailabilitySchema = z
  .object({
    availability: z.nativeEnum(ProviderAvailability),
  })
  .strict();

export class ProviderController {
  /**
   * POST /api/v1/providers/register
   */
  async register(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const validated = providerRegisterSchema.parse(req.body);
      const result = await providerService.registerProvider({
        phone: validated.phone,
        password: validated.password,
        primaryTrade: validated.primaryTrade,
        fullName: validated.fullName,
        email: validated.email || undefined,
        termsAccepted: validated.termsAccepted,
      });

      sendSuccess(
        res,
        result,
        201,
        "Partner registration initiated. Verification OTP sent to mobile number."
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/providers/verify-otp
   */
  async verifyOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const validated = providerVerifyOtpSchema.parse(req.body);
      const result = await providerService.verifyProviderOtp({
        phone: validated.phone,
        otp: validated.otp,
        purpose: validated.purpose,
        clientInfo: {
          ipAddress: req.ip,
          userAgent: req.headers["user-agent"],
        },
      });

      applySessionTransport(req, res, result.refreshToken, 7);

      sendSuccess(
        res,
        {
          accessToken: result.accessToken,
          expiresIn: result.expiresIn,
          user: result.user,
          provider: result.provider,
          onboarding: result.onboarding,
        },
        200,
        "Partner mobile verification successful."
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/providers/resend-otp
   */
  async resendOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const validated = providerResendOtpSchema.parse(req.body);
      const result = await providerService.resendProviderOtp(validated.phone, validated.purpose);

      sendSuccess(res, result, 200, "New verification OTP dispatched to mobile number.");
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/providers/login
   */
  async login(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const validated = providerLoginPasswordSchema.parse(req.body);
      const result = await providerService.loginProviderPassword({
        phone: validated.phone,
        password: validated.password,
        rememberMe: validated.rememberMe,
        clientInfo: {
          ipAddress: req.ip,
          userAgent: req.headers["user-agent"],
        },
      });

      const days = validated.rememberMe ? 30 : 7;
      applySessionTransport(req, res, result.refreshToken, days);

      sendSuccess(
        res,
        {
          accessToken: result.accessToken,
          expiresIn: result.expiresIn,
          user: result.user,
          provider: result.provider,
          onboarding: result.onboarding,
        },
        200,
        "Partner authentication successful."
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/providers/refresh
   */
  async refresh(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawRefreshToken = getRefreshTokenFromRequest(req);

      if (!rawRefreshToken) {
        sendError(res, "REFRESH_TOKEN_REQUIRED", "Refresh token is missing from cookie, header, or body.", 401);
        return;
      }

      const result = await authService.rotateRefreshToken({
        rawRefreshToken,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      applySessionTransport(req, res, result.refreshToken, 7);

      sendSuccess(
        res,
        {
          accessToken: result.accessToken,
          expiresIn: result.expiresIn,
        },
        200,
        "Session successfully refreshed."
      );
    } catch (error) {
      clearRefreshTokenCookie(res);
      next(error);
    }
  }

  /**
   * POST /api/v1/providers/logout
   */
  async logout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawRefreshToken = getRefreshTokenFromRequest(req);
      const rawDeviceToken =
        typeof req.body?.deviceToken === "string" ? req.body.deviceToken : undefined;

      await authService.logout(rawRefreshToken, rawDeviceToken);

      clearRefreshTokenCookie(res);
      sendSuccess(res, null, 200, "Signed out successfully.");
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/providers/profile/me
   */
  async getProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const profile = await providerService.getProviderProfile(req.user.id);
      sendSuccess(res, profile, 200, "Provider profile retrieved.");
    } catch (error) {
      next(error);
    }
  }

  /**
   * PUT /api/v1/providers/profile/personal (Step 2)
   */
  async updatePersonal(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const validated = updatePersonalSchema.parse(req.body);
      const result = await providerService.updatePersonalDetails(req.user.id, {
        fullName: validated.fullName,
        fatherName: validated.fatherName,
        gender: validated.gender,
        emergencyPhone: validated.emergencyPhone || undefined,
        avatarUrl: validated.avatarUrl || undefined,
        ageConfirmed: validated.ageConfirmed,
      });

      sendSuccess(res, result, 200, "Personal details saved successfully.");
    } catch (error) {
      next(error);
    }
  }

  /**
   * PUT /api/v1/providers/profile/skills (Step 3)
   */
  async updateSkills(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const validated = updateSkillsSchema.parse(req.body);
      const result = await providerService.updateSkills(req.user.id, {
        experienceYears: validated.experienceYears,
        dailyRate: validated.dailyRate,
        hourlyRate: validated.hourlyRate,
        selectedServiceIds: validated.selectedServiceIds,
      });

      sendSuccess(res, result, 200, "Trade skills and rates recorded.");
    } catch (error) {
      next(error);
    }
  }

  /**
   * PUT /api/v1/providers/profile/location (Step 4 / Location)
   */
  async updateLocation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const validated = updateLocationSchema.parse(req.body);
      const result = await providerService.updateLocation(req.user.id, {
        cityHubId: validated.cityHubId,
        serviceAreaIds: validated.serviceAreaIds,
        workRadiusKm: validated.workRadiusKm,
      });

      sendSuccess(res, result, 200, "Work location and service localities updated.");
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/providers/onboarding/status
   */
  async getOnboardingStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const status = await providerService.getOnboardingStatus(req.user.id);
      sendSuccess(res, status, 200, "Onboarding status retrieved.");
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/providers/onboarding/submit (Step 5)
   */
  async submitOnboarding(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const validated = submitOnboardingSchema.parse(req.body);
      const result = await providerService.submitOnboarding(req.user.id, validated.agreeTerms);

      sendSuccess(res, result, 200, result.message);
    } catch (error) {
      next(error);
    }
  }

  /**
   * PUT /api/v1/providers/availability
   */
  async updateAvailability(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, "UNAUTHORIZED", "Authentication required.", 401);
        return;
      }

      const validated = updateAvailabilitySchema.parse(req.body);
      const result = await providerService.updateAvailability(req.user.id, validated.availability);

      sendSuccess(res, result, 200, `Availability updated to ${result.availability}.`);
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/providers/dispatch/eligibility
   */
  async checkEligibility(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.provider) {
        sendError(res, "PROVIDER_PROFILE_REQUIRED", "Provider profile required.", 403);
        return;
      }

      const serviceId = typeof req.query.serviceId === "string" ? req.query.serviceId : undefined;
      const serviceAreaId = typeof req.query.serviceAreaId === "string" ? req.query.serviceAreaId : undefined;

      const evaluation = await dispatchEligibilityService.checkProviderEligibility(req.provider.id, {
        serviceId,
        serviceAreaId,
      });

      sendSuccess(res, evaluation, 200, "Dispatch eligibility evaluation complete.");
    } catch (error) {
      next(error);
    }
  }
}

export const providerController = new ProviderController();
