import { Router } from "express";
import rateLimit from "express-rate-limit";
import { providerController } from "../controllers/provider.controller";
import { providerDocumentController } from "../controllers/provider-document.controller";
import { providerBookingController } from "../controllers/provider-booking.controller";
import { providerComplaintController } from "../controllers/provider-complaint.controller";
import { providerFinanceController } from "../controllers/provider-finance.controller";
import { providerPricingIntegrityController } from "../controllers/provider-pricing-integrity.controller";
import { notificationController } from "../controllers/notification.controller";
import { authenticate } from "../middleware/auth.middleware";
import { requireProvider, requireVerifiedProvider } from "../middleware/provider.middleware";
import { csrfProtection } from "../middleware/csrf.middleware";
import { sendError } from "../utils/response";

export const providerRouter = Router();

const isTest = process.env.NODE_ENV === "test";

// Rate Limiters
const documentUploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: isTest ? 1000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    sendError(
      res,
      "TOO_MANY_REQUESTS",
      "Too many document upload requests. Please try again after an hour.",
      429
    );
  },
});
const providerLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 1000 : 10,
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

const providerOtpLimiter = rateLimit({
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

const providerRegisterLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: isTest ? 1000 : 15,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    sendError(
      res,
      "TOO_MANY_REQUESTS",
      "Too many partner registration attempts. Please try again later.",
      429
    );
  },
});

// CSRF & Origin defense across state-changing endpoints
providerRouter.use(csrfProtection);

// ==========================================
// 1. Public Authentication Endpoints
// ==========================================
providerRouter.post("/register", providerRegisterLimiter, (req, res, next) =>
  providerController.register(req, res, next)
);

providerRouter.post("/verify-otp", providerOtpLimiter, (req, res, next) =>
  providerController.verifyOtp(req, res, next)
);

providerRouter.post("/resend-otp", providerOtpLimiter, (req, res, next) =>
  providerController.resendOtp(req, res, next)
);

providerRouter.post("/login", providerLoginLimiter, (req, res, next) =>
  providerController.login(req, res, next)
);

providerRouter.post("/refresh", (req, res, next) =>
  providerController.refresh(req, res, next)
);

providerRouter.post("/logout", (req, res, next) =>
  providerController.logout(req, res, next)
);

// ==========================================
// 2. Authenticated Provider Endpoints
// (Requires both active Bearer JWT and verified ProviderProfile)
// ==========================================
providerRouter.get(
  "/profile/me",
  authenticate,
  requireProvider,
  (req, res, next) => providerController.getProfile(req, res, next)
);

providerRouter.put(
  "/profile/personal",
  authenticate,
  requireProvider,
  (req, res, next) => providerController.updatePersonal(req, res, next)
);

providerRouter.put(
  "/profile/skills",
  authenticate,
  requireProvider,
  (req, res, next) => providerController.updateSkills(req, res, next)
);

providerRouter.put(
  "/profile/location",
  authenticate,
  requireProvider,
  (req, res, next) => providerController.updateLocation(req, res, next)
);

providerRouter.get(
  "/onboarding/status",
  authenticate,
  requireProvider,
  (req, res, next) => providerController.getOnboardingStatus(req, res, next)
);

providerRouter.post(
  "/onboarding/submit",
  authenticate,
  requireProvider,
  (req, res, next) => providerController.submitOnboarding(req, res, next)
);

providerRouter.put(
  "/availability",
  authenticate,
  requireProvider,
  (req, res, next) => providerController.updateAvailability(req, res, next)
);

providerRouter.get(
  "/dispatch/eligibility",
  authenticate,
  requireProvider,
  (req, res, next) => providerController.checkEligibility(req, res, next)
);

// ==========================================
// 3. KYC Document Management & Private Storage Endpoints (Batch 2C-C)
// ==========================================
providerRouter.post(
  "/documents/upload-intent",
  documentUploadLimiter,
  authenticate,
  requireProvider,
  (req, res, next) => providerDocumentController.requestUploadIntent(req, res, next)
);

providerRouter.post(
  "/documents/confirm",
  documentUploadLimiter,
  authenticate,
  requireProvider,
  (req, res, next) => providerDocumentController.confirmUpload(req, res, next)
);

providerRouter.get(
  "/documents",
  authenticate,
  requireProvider,
  (req, res, next) => providerDocumentController.listDocuments(req, res, next)
);

providerRouter.get(
  "/documents/:documentId/status",
  authenticate,
  requireProvider,
  (req, res, next) => providerDocumentController.getDocumentStatus(req, res, next)
);

providerRouter.get(
  "/documents/:documentId/view",
  authenticate,
  requireProvider,
  (req, res, next) => providerDocumentController.getSecureViewUrl(req, res, next)
);

providerRouter.delete(
  "/documents/:documentId",
  authenticate,
  requireProvider,
  (req, res, next) => providerDocumentController.deleteDocument(req, res, next)
);

// ==========================================
// 4. Provider Booking Lifecycle & Evidence Endpoints (Batch 2D-F)
// ==========================================
providerRouter.get(
  "/bookings",
  authenticate,
  requireProvider,
  (req, res, next) => providerBookingController.listBookings(req, res, next)
);

providerRouter.get(
  "/bookings/:bookingId",
  authenticate,
  requireProvider,
  (req, res, next) => providerBookingController.getBooking(req, res, next)
);

providerRouter.get(
  "/bookings/:bookingId/timeline",
  authenticate,
  requireProvider,
  (req, res, next) => providerBookingController.getTimeline(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/accept",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerBookingController.accept(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/reject",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerBookingController.reject(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/on-the-way",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerBookingController.markOnTheWay(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/start",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerBookingController.startWork(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/progress",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerBookingController.recordProgress(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/evidence/upload-intent",
  documentUploadLimiter,
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerBookingController.requestEvidenceUploadIntent(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/evidence/:photoId/confirm",
  documentUploadLimiter,
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerBookingController.confirmEvidenceUpload(req, res, next)
);

providerRouter.get(
  "/bookings/:bookingId/evidence/:photoId/view",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerBookingController.getEvidenceViewUrl(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/completion-request",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerBookingController.requestCompletion(req, res, next)
);

// ==========================================
// 5. Provider Complaints & Evidence (Batch 2D-G)
// ==========================================
providerRouter.get(
  "/complaints",
  authenticate,
  requireProvider,
  (req, res, next) => providerComplaintController.list(req, res, next)
);

providerRouter.get(
  "/complaints/:complaintId",
  authenticate,
  requireProvider,
  (req, res, next) => providerComplaintController.get(req, res, next)
);

providerRouter.get(
  "/complaints/:complaintId/timeline",
  authenticate,
  requireProvider,
  (req, res, next) => providerComplaintController.getTimeline(req, res, next)
);

providerRouter.post(
  "/complaints/:complaintId/responses",
  authenticate,
  requireProvider,
  (req, res, next) => providerComplaintController.submitResponse(req, res, next)
);

providerRouter.post(
  "/complaints/:complaintId/evidence/upload-intent",
  documentUploadLimiter,
  authenticate,
  requireProvider,
  (req, res, next) => providerComplaintController.requestEvidenceUploadIntent(req, res, next)
);

providerRouter.post(
  "/complaints/:complaintId/evidence/:evidenceId/confirm",
  documentUploadLimiter,
  authenticate,
  requireProvider,
  (req, res, next) => providerComplaintController.confirmEvidenceUpload(req, res, next)
);

providerRouter.get(
  "/complaints/:complaintId/evidence/:evidenceId/view",
  authenticate,
  requireProvider,
  (req, res, next) => providerComplaintController.getEvidenceViewUrl(req, res, next)
);

// ==========================================
// 6. Provider Earnings & Settlements (Batch 2D-H)
// ==========================================
providerRouter.get(
  "/earnings/summary",
  authenticate,
  requireProvider,
  (req, res, next) => providerFinanceController.getEarningsSummary(req, res, next)
);

providerRouter.get(
  "/earnings",
  authenticate,
  requireProvider,
  (req, res, next) => providerFinanceController.listEarnings(req, res, next)
);

providerRouter.get(
  "/settlements",
  authenticate,
  requireProvider,
  (req, res, next) => providerFinanceController.listSettlements(req, res, next)
);

providerRouter.get(
  "/settlements/:settlementId",
  authenticate,
  requireProvider,
  (req, res, next) => providerFinanceController.getSettlement(req, res, next)
);

providerRouter.post(
  "/settlements",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerFinanceController.requestSettlement(req, res, next)
);

// ==========================================
// 7. Hybrid Pricing, Quotations, Integrity & Code of Conduct (Batch 2D-I)
// ==========================================
providerRouter.get(
  "/services/:serviceId/pricing",
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.getServicePricing(req, res, next)
);

providerRouter.get(
  "/bookings/:bookingId/invoice",
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.getBookingInvoice(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/cancel",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerBookingController.cancelBooking(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/inspection",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerPricingIntegrityController.recordInspection(req, res, next)
);

providerRouter.get(
  "/bookings/:bookingId/quotations",
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.listQuotations(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/quotations",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerPricingIntegrityController.createQuotation(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/quotations/:quotationId/revise",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerPricingIntegrityController.reviseQuotation(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/quotations/:quotationId/start-additional-work",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerPricingIntegrityController.startAdditionalWork(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/quotations/:quotationId/complete-additional-work",
  authenticate,
  requireProvider,
  requireVerifiedProvider,
  (req, res, next) => providerPricingIntegrityController.completeAdditionalWork(req, res, next)
);

providerRouter.post(
  "/bookings/:bookingId/integrity-reports",
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.createIntegrityReport(req, res, next)
);

providerRouter.get(
  "/integrity-reports",
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.listIntegrityReports(req, res, next)
);

providerRouter.get(
  "/integrity-reports/:reportId",
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.getIntegrityReport(req, res, next)
);

providerRouter.post(
  "/integrity-reports/:reportId/evidence/upload-intent",
  documentUploadLimiter,
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.requestEvidenceUploadIntent(req, res, next)
);

providerRouter.post(
  "/integrity-reports/:reportId/evidence/:evidenceId/confirm",
  documentUploadLimiter,
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.confirmEvidenceUpload(req, res, next)
);

providerRouter.get(
  "/integrity-reports/:reportId/evidence/:evidenceId/view",
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.getEvidenceViewUrl(req, res, next)
);

providerRouter.get(
  "/integrity-cases",
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.listIntegrityCases(req, res, next)
);

providerRouter.get(
  "/integrity-cases/:caseId",
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.getIntegrityCase(req, res, next)
);

providerRouter.post(
  "/integrity-cases/:caseId/response",
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.submitCaseResponse(req, res, next)
);

providerRouter.post(
  "/integrity-cases/:caseId/appeal",
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.submitCaseAppeal(req, res, next)
);

providerRouter.get(
  "/code-of-conduct",
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.getCodeOfConduct(req, res, next)
);

providerRouter.post(
  "/code-of-conduct/acknowledge",
  authenticate,
  requireProvider,
  (req, res, next) => providerPricingIntegrityController.acknowledgeCodeOfConduct(req, res, next)
);

// ==========================================
// Partner Notification Center & Preferences (Batch 2D-J)
// ==========================================
providerRouter.get(
  "/notifications",
  authenticate,
  requireProvider,
  (req, res, next) => notificationController.listProviderNotifications(req, res, next)
);

providerRouter.get(
  "/notifications/unread-count",
  authenticate,
  requireProvider,
  (req, res, next) => notificationController.getProviderUnreadCount(req, res, next)
);

providerRouter.post(
  "/notifications/read-all",
  authenticate,
  requireProvider,
  (req, res, next) => notificationController.markAllProviderNotificationsRead(req, res, next)
);

providerRouter.patch(
  "/notifications/:notificationId/read",
  authenticate,
  requireProvider,
  (req, res, next) => notificationController.markProviderNotificationRead(req, res, next)
);

providerRouter.get(
  "/notification-preferences",
  authenticate,
  requireProvider,
  (req, res, next) => notificationController.getPreferences(req, res, next)
);

providerRouter.patch(
  "/notification-preferences",
  authenticate,
  requireProvider,
  (req, res, next) => notificationController.updatePreferences(req, res, next)
);
