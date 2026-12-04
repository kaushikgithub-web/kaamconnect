import { Router } from "express";
import rateLimit from "express-rate-limit";
import { authController } from "../controllers/auth.controller";
import { authenticate, requireActiveAccount } from "../middleware/auth.middleware";
import { csrfProtection } from "../middleware/csrf.middleware";
import { sendError } from "../utils/response";

export const authRouter = Router();

const isTest = process.env.NODE_ENV === "test";

// Specialized Rate Limiters
const authLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: isTest ? 1000 : 10, // Generous in test mode to prevent suite cross-interference
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    sendError(
      res,
      "TOO_MANY_REQUESTS",
      "Too many login attempts. Please try again after 15 minutes.",
      429
    );
  },
});

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 1000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    sendError(
      res,
      "TOO_MANY_REQUESTS",
      "Too many OTP requests from this IP. Please try again later.",
      429
    );
  },
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: isTest ? 1000 : 15, // 15 registrations per hour per IP
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    sendError(
      res,
      "TOO_MANY_REQUESTS",
      "Too many registration attempts. Please try again later.",
      429
    );
  },
});

// Apply CSRF & Origin protection across all state-changing auth endpoints
authRouter.use(csrfProtection);

// ==========================================
// Public Auth Endpoints (Dual mount: direct & /customer/*)
// ==========================================
authRouter.post(["/register", "/customer/register"], registerLimiter, (req, res, next) =>
  authController.register(req, res, next)
);

authRouter.post(["/verify-otp", "/customer/verify-otp"], otpLimiter, (req, res, next) =>
  authController.verifyOtp(req, res, next)
);

authRouter.post(["/resend-otp", "/customer/resend-otp"], otpLimiter, (req, res, next) =>
  authController.resendOtp(req, res, next)
);

authRouter.post(["/login", "/customer/login"], authLoginLimiter, (req, res, next) =>
  authController.login(req, res, next)
);

authRouter.post(
  ["/login/otp-request", "/customer/login/otp-request"],
  otpLimiter,
  (req, res, next) => authController.requestLoginOtp(req, res, next)
);

authRouter.post(
  ["/login/otp-verify", "/customer/login/otp-verify"],
  otpLimiter,
  (req, res, next) => authController.verifyLoginOtp(req, res, next)
);

authRouter.post(["/refresh", "/customer/refresh"], (req, res, next) =>
  authController.refresh(req, res, next)
);

authRouter.post(["/logout", "/customer/logout"], (req, res, next) =>
  authController.logout(req, res, next)
);

authRouter.post(["/forgot-password", "/customer/forgot-password"], otpLimiter, (req, res, next) =>
  authController.forgotPassword(req, res, next)
);

authRouter.post(["/reset-password", "/customer/reset-password"], (req, res, next) =>
  authController.resetPassword(req, res, next)
);

// ==========================================
// Authenticated Customer Endpoints
// ==========================================
authRouter.get(["/me", "/customer/me"], authenticate, (req, res, next) =>
  authController.getMe(req, res, next)
);

authRouter.post(["/logout-all", "/customer/logout-all"], authenticate, (req, res, next) =>
  authController.logoutAll(req, res, next)
);

// Authenticated Change Password (supports POST and PUT, with and without /customer/)
authRouter.post(
  ["/change-password", "/customer/change-password"],
  authenticate,
  (req, res, next) => authController.changePassword(req, res, next)
);
authRouter.put(
  ["/change-password", "/customer/change-password"],
  authenticate,
  (req, res, next) => authController.changePassword(req, res, next)
);

authRouter.get(["/sessions", "/customer/sessions"], authenticate, (req, res, next) =>
  authController.getSessions(req, res, next)
);

authRouter.delete(
  ["/sessions/:sessionId", "/customer/sessions/:sessionId"],
  authenticate,
  (req, res, next) => authController.revokeSession(req, res, next)
);

// ==========================================
// Shared Identity Context & Persona Switching (Batch 2D-K)
// ==========================================
authRouter.get(
  ["/context", "/customer/context"],
  authenticate,
  (req, res, next) => authController.getContext(req, res, next)
);

authRouter.post(
  ["/persona/switch", "/customer/persona/switch"],
  authenticate,
  requireActiveAccount,
  (req, res, next) => authController.switchPersona(req, res, next)
);

authRouter.post(
  ["/personas/partner/enable", "/customer/personas/partner/enable"],
  authenticate,
  requireActiveAccount,
  (req, res, next) => authController.enablePartnerPersona(req, res, next)
);

authRouter.post(
  ["/personas/customer/enable", "/customer/personas/customer/enable"],
  authenticate,
  requireActiveAccount,
  (req, res, next) => authController.enableCustomerPersona(req, res, next)
);
