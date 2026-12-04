import { Router } from "express";
import rateLimit from "express-rate-limit";
import { adminInvitationController } from "../controllers/admin-invitation.controller";
import { adminAuthController } from "../controllers/admin-auth.controller";
import { adminDirectoryController } from "../controllers/admin-directory.controller";
import { adminKycController } from "../controllers/admin-kyc.controller";
import { adminProviderOpsController } from "../controllers/admin-provider-ops.controller";
import { adminCatalogueController } from "../controllers/admin-catalogue.controller";
import { adminGeographyController } from "../controllers/admin-geography.controller";
import { adminBookingController } from "../controllers/admin-booking.controller";
import { adminComplaintController } from "../controllers/admin-complaint.controller";
import { adminFinanceController } from "../controllers/admin-finance.controller";
import { adminIntegrityController } from "../controllers/admin-integrity.controller";
import { adminNotificationController } from "../controllers/admin-notification.controller";
import {
  requireAdminAuth,
  requireAdminPermission,
} from "../middleware/admin-auth.middleware";
import { adminCsrfProtection } from "../middleware/csrf.middleware";
import { AdminPermission } from "../security/admin-permissions";
import { sendError } from "../utils/response";

export const adminRouter = Router();

const isTest = process.env.NODE_ENV === "test";

const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: isTest ? 1000 : 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    sendError(
      res,
      "TOO_MANY_REQUESTS",
      "Too many administrative login attempts. Please try again after 15 minutes.",
      429
    );
  },
});

const adminMfaLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 1000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    sendError(
      res,
      "TOO_MANY_REQUESTS",
      "Too many MFA verification attempts. Please try again later.",
      429
    );
  },
});

// Apply CSRF & Origin protection across all state-changing admin routes
adminRouter.use(adminCsrfProtection);

// ==========================================
// 1. Admin Invitations (Batch 2D-B2 + 2D-D)
// ==========================================
adminRouter.get(
  "/invitations",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.ADMIN_INVITATIONS_READ),
  (req, res, next) => adminDirectoryController.listInvitations(req, res, next)
);

adminRouter.post(
  "/invitations",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.ADMIN_INVITATIONS_CREATE),
  (req, res, next) => adminInvitationController.create(req, res, next)
);

adminRouter.post(
  "/invitations/:id/resend",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.ADMIN_INVITATIONS_RESEND),
  (req, res, next) => adminInvitationController.resend(req, res, next)
);

adminRouter.post(
  "/invitations/:id/revoke",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.ADMIN_INVITATIONS_REVOKE),
  (req, res, next) => adminInvitationController.revoke(req, res, next)
);

adminRouter.delete(
  "/invitations/:id",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.ADMIN_INVITATIONS_REVOKE),
  (req, res, next) => adminInvitationController.revoke(req, res, next)
);

// ==========================================
// 2. Admin Onboarding & Authentication (Batch 2D-B2)
// ==========================================
adminRouter.post(
  "/auth/invitation/accept",
  adminMfaLimiter,
  (req, res, next) => adminInvitationController.accept(req, res, next)
);

adminRouter.post(
  "/auth/complete-mfa",
  adminMfaLimiter,
  (req, res, next) => adminAuthController.completeMfa(req, res, next)
);

adminRouter.post(
  "/auth/login-initiate",
  adminLoginLimiter,
  (req, res, next) => adminAuthController.loginInitiate(req, res, next)
);

adminRouter.post(
  "/auth/login-verify-mfa",
  adminMfaLimiter,
  (req, res, next) => adminAuthController.loginVerifyMfa(req, res, next)
);

adminRouter.post(
  "/auth/refresh",
  adminMfaLimiter,
  (req, res, next) => adminAuthController.refresh(req, res, next)
);

adminRouter.post(
  "/auth/logout",
  (req, res, next) => adminAuthController.logout(req, res, next)
);

adminRouter.get(
  "/auth/me",
  requireAdminAuth,
  (req, res) => adminAuthController.me(req, res)
);

adminRouter.post(
  "/auth/mfa/totp/replace-initiate",
  requireAdminAuth,
  adminMfaLimiter,
  (req, res, next) => adminAuthController.initiateTotpReplace(req, res, next)
);

adminRouter.post(
  "/auth/mfa/totp/replace-confirm",
  requireAdminAuth,
  adminMfaLimiter,
  (req, res, next) => adminAuthController.confirmTotpReplace(req, res, next)
);

adminRouter.post(
  "/auth/mfa/recovery-codes/regenerate",
  requireAdminAuth,
  adminMfaLimiter,
  (req, res, next) => adminAuthController.regenerateRecoveryCodes(req, res, next)
);

// ==========================================
// 3. Admin Session & Profile (Stage B)
// ==========================================
adminRouter.get(
  "/me",
  requireAdminAuth,
  (req, res, next) => adminDirectoryController.getMe(req, res, next)
);

adminRouter.get(
  "/sessions",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.ADMIN_SESSIONS_SELF),
  (req, res, next) => adminDirectoryController.listSessions(req, res, next)
);

adminRouter.post(
  "/sessions/:sessionId/revoke",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.ADMIN_SESSIONS_SELF),
  (req, res, next) => adminDirectoryController.revokeSession(req, res, next)
);

adminRouter.post(
  "/logout-all",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.ADMIN_SESSIONS_SELF),
  (req, res, next) => adminDirectoryController.logoutAll(req, res, next)
);

// ==========================================
// 4. Admin Directory (Stage B)
// ==========================================
adminRouter.get(
  "/users",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.ADMIN_USERS_READ),
  (req, res, next) => adminDirectoryController.listAdminUsers(req, res, next)
);

adminRouter.get(
  "/users/:id",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.ADMIN_USERS_READ),
  (req, res, next) => adminDirectoryController.getAdminUser(req, res, next)
);

adminRouter.get(
  "/users/:id/activity",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.ADMIN_AUDIT_READ),
  (req, res, next) => adminDirectoryController.getAdminActivity(req, res, next)
);

adminRouter.post(
  "/users/:id/deactivate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.ADMIN_USERS_MANAGE),
  (req, res, next) => adminDirectoryController.deactivateAdmin(req, res, next)
);

adminRouter.post(
  "/users/:id/reactivate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.ADMIN_USERS_MANAGE),
  (req, res, next) => adminDirectoryController.reactivateAdmin(req, res, next)
);

// ==========================================
// 5. Provider Operations (Stages B & F)
// ==========================================
adminRouter.get(
  "/providers",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_READ),
  (req, res, next) => adminDirectoryController.listProviders(req, res, next)
);

adminRouter.get(
  "/providers/:id",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_READ),
  (req, res, next) => adminDirectoryController.getProvider(req, res, next)
);

adminRouter.get(
  "/providers/:id/verification",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_READ),
  (req, res, next) => adminDirectoryController.getProviderVerification(req, res, next)
);

adminRouter.get(
  "/providers/:id/documents",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_READ),
  (req, res, next) => adminDirectoryController.getProviderDocuments(req, res, next)
);

adminRouter.get(
  "/providers/:id/review-history",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.KYC_HISTORY_READ),
  (req, res, next) => adminDirectoryController.getProviderReviewHistory(req, res, next)
);

adminRouter.post(
  "/providers/:id/suspend",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_SUSPEND),
  (req, res, next) => adminKycController.suspendProvider(req, res, next)
);

adminRouter.post(
  "/providers/:id/reactivate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_REACTIVATE),
  (req, res, next) => adminKycController.reactivateProvider(req, res, next)
);

adminRouter.post(
  "/providers/:id/legal-hold",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.KYC_LEGAL_HOLD_MANAGE),
  (req, res, next) => adminKycController.setLegalHold(req, res, next, true)
);

adminRouter.delete(
  "/providers/:id/legal-hold",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.KYC_LEGAL_HOLD_MANAGE),
  (req, res, next) => adminKycController.setLegalHold(req, res, next, false)
);

// ==========================================
// 6. Provider KYC Review & Four-Eyes Workflow (Stages C, D, E)
// ==========================================
adminRouter.get(
  "/kyc/queue",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.KYC_QUEUE_READ),
  (req, res, next) => adminKycController.getQueue(req, res, next)
);

adminRouter.get(
  "/kyc/providers/:providerId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.KYC_PROVIDER_READ),
  (req, res, next) => adminKycController.getProviderDossier(req, res, next)
);

adminRouter.get(
  "/kyc/providers/:providerId/documents",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.KYC_PROVIDER_READ),
  (req, res, next) => adminKycController.getEligibleDocuments(req, res, next)
);

adminRouter.post(
  "/kyc/providers/:providerId/documents/:docId/view-url",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.KYC_DOCUMENT_VIEW),
  (req, res, next) => adminKycController.generateDocumentViewUrl(req, res, next)
);

adminRouter.post(
  "/kyc/providers/:providerId/reviews",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.KYC_PROVIDER_READ),
  (req, res, next) => adminKycController.submitReview(req, res, next)
);

adminRouter.get(
  "/kyc/providers/:providerId/reviews",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.KYC_HISTORY_READ),
  (req, res, next) => adminKycController.listProviderReviews(req, res, next)
);

adminRouter.post(
  "/kyc/reviews/:reviewId/endorse",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.KYC_DECIDE_STAGE2),
  (req, res, next) => adminKycController.endorseStage2(req, res, next)
);

adminRouter.post(
  "/kyc/reviews/:reviewId/reject",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.KYC_DECIDE_STAGE2),
  (req, res, next) => adminKycController.rejectStage2(req, res, next)
);

adminRouter.post(
  "/kyc/reviews/:reviewId/escalate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.KYC_ESCALATE),
  (req, res, next) => adminKycController.escalateReview(req, res, next)
);

// ==========================================
// 7. Provider Operational Controls & Associations (Batch 2D-E, Stage A)
// ==========================================
adminRouter.get(
  "/providers/:id/eligibility",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_READ),
  (req, res, next) => adminProviderOpsController.getEligibility(req, res, next)
);

adminRouter.post(
  "/providers/:id/deactivate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_OPERATIONS_MANAGE),
  (req, res, next) => adminProviderOpsController.deactivate(req, res, next)
);

adminRouter.post(
  "/providers/:id/activate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_OPERATIONS_MANAGE),
  (req, res, next) => adminProviderOpsController.activate(req, res, next)
);

adminRouter.patch(
  "/providers/:id/availability",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_OPERATIONS_MANAGE),
  (req, res, next) => adminProviderOpsController.updateAvailability(req, res, next)
);

adminRouter.get(
  "/providers/:id/services",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_READ),
  (req, res, next) => adminProviderOpsController.getServices(req, res, next)
);

adminRouter.put(
  "/providers/:id/services",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_CATALOGUE_MANAGE),
  (req, res, next) => adminProviderOpsController.replaceServices(req, res, next)
);

adminRouter.get(
  "/providers/:id/areas",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_READ),
  (req, res, next) => adminProviderOpsController.getAreas(req, res, next)
);

adminRouter.put(
  "/providers/:id/areas",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_CATALOGUE_MANAGE),
  (req, res, next) => adminProviderOpsController.replaceAreas(req, res, next)
);

// ==========================================
// 8. Service Categories & Catalogue Administration (Batch 2D-E, Stage B)
// ==========================================
adminRouter.get(
  "/service-categories",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.CATALOGUE_READ),
  (req, res, next) => adminCatalogueController.listCategories(req, res, next)
);

adminRouter.post(
  "/service-categories",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.CATALOGUE_WRITE),
  (req, res, next) => adminCatalogueController.createCategory(req, res, next)
);

adminRouter.get(
  "/service-categories/:categoryId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.CATALOGUE_READ),
  (req, res, next) => adminCatalogueController.getCategory(req, res, next)
);

adminRouter.patch(
  "/service-categories/:categoryId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.CATALOGUE_WRITE),
  (req, res, next) => adminCatalogueController.updateCategory(req, res, next)
);

adminRouter.post(
  "/service-categories/:categoryId/activate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.CATALOGUE_WRITE),
  (req, res, next) => adminCatalogueController.setCategoryActive(req, res, next, true)
);

adminRouter.post(
  "/service-categories/:categoryId/deactivate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.CATALOGUE_WRITE),
  (req, res, next) => adminCatalogueController.setCategoryActive(req, res, next, false)
);

adminRouter.get(
  "/services",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.CATALOGUE_READ),
  (req, res, next) => adminCatalogueController.listServices(req, res, next)
);

adminRouter.post(
  "/services",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.CATALOGUE_WRITE),
  (req, res, next) => adminCatalogueController.createService(req, res, next)
);

adminRouter.get(
  "/services/:serviceId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.CATALOGUE_READ),
  (req, res, next) => adminCatalogueController.getService(req, res, next)
);

adminRouter.patch(
  "/services/:serviceId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.CATALOGUE_WRITE),
  (req, res, next) => adminCatalogueController.updateService(req, res, next)
);

adminRouter.post(
  "/services/:serviceId/activate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.CATALOGUE_WRITE),
  (req, res, next) => adminCatalogueController.setServiceActive(req, res, next, true)
);

adminRouter.post(
  "/services/:serviceId/deactivate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.CATALOGUE_WRITE),
  (req, res, next) => adminCatalogueController.setServiceActive(req, res, next, false)
);

// ==========================================
// 9. CityHub & Service-Area Administration (Batch 2D-E, Stage C)
// ==========================================
adminRouter.get(
  "/city-hubs",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.GEOGRAPHY_READ),
  (req, res, next) => adminGeographyController.listCityHubs(req, res, next)
);

adminRouter.post(
  "/city-hubs",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.GEOGRAPHY_WRITE),
  (req, res, next) => adminGeographyController.createCityHub(req, res, next)
);

adminRouter.get(
  "/city-hubs/:cityHubId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.GEOGRAPHY_READ),
  (req, res, next) => adminGeographyController.getCityHub(req, res, next)
);

adminRouter.patch(
  "/city-hubs/:cityHubId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.GEOGRAPHY_WRITE),
  (req, res, next) => adminGeographyController.updateCityHub(req, res, next)
);

adminRouter.post(
  "/city-hubs/:cityHubId/activate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.GEOGRAPHY_WRITE),
  (req, res, next) => adminGeographyController.setCityHubActive(req, res, next, true)
);

adminRouter.post(
  "/city-hubs/:cityHubId/deactivate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.GEOGRAPHY_WRITE),
  (req, res, next) => adminGeographyController.setCityHubActive(req, res, next, false)
);

adminRouter.get(
  "/city-hubs/:cityHubId/areas",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.GEOGRAPHY_READ),
  (req, res, next) => adminGeographyController.listServiceAreas(req, res, next)
);

adminRouter.post(
  "/city-hubs/:cityHubId/areas",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.GEOGRAPHY_WRITE),
  (req, res, next) => adminGeographyController.createServiceArea(req, res, next)
);

adminRouter.patch(
  "/service-areas/:areaId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.GEOGRAPHY_WRITE),
  (req, res, next) => adminGeographyController.updateServiceArea(req, res, next)
);

adminRouter.post(
  "/service-areas/:areaId/activate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.GEOGRAPHY_WRITE),
  (req, res, next) => adminGeographyController.setServiceAreaActive(req, res, next, true)
);

adminRouter.post(
  "/service-areas/:areaId/deactivate",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.GEOGRAPHY_WRITE),
  (req, res, next) => adminGeographyController.setServiceAreaActive(req, res, next, false)
);

// ==========================================
// 10. Booking Administration & Manual Assignment (Batch 2D-E, Stage D)
// ==========================================
adminRouter.get(
  "/bookings",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.BOOKINGS_READ),
  (req, res, next) => adminBookingController.listBookings(req, res, next)
);

adminRouter.get(
  "/bookings/:bookingId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.BOOKINGS_READ),
  (req, res, next) => adminBookingController.getBooking(req, res, next)
);

adminRouter.post(
  "/bookings/:bookingId/assign-provider",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.BOOKINGS_ASSIGN),
  (req, res, next) => adminBookingController.assignProvider(req, res, next)
);

// ==========================================
// 11. Complaints, Disputes & Controlled Reopening (Batch 2D-G)
// ==========================================
adminRouter.get(
  "/complaints",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.COMPLAINTS_READ),
  (req, res, next) => adminComplaintController.list(req, res, next)
);

adminRouter.get(
  "/complaints/:complaintId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.COMPLAINTS_READ),
  (req, res, next) => adminComplaintController.get(req, res, next)
);

adminRouter.get(
  "/complaints/:complaintId/timeline",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.COMPLAINTS_READ),
  (req, res, next) => adminComplaintController.getTimeline(req, res, next)
);

adminRouter.get(
  "/complaints/:complaintId/evidence/:evidenceId/view",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.COMPLAINTS_READ),
  (req, res, next) => adminComplaintController.getEvidenceViewUrl(req, res, next)
);

adminRouter.post(
  "/complaints/:complaintId/assign",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.COMPLAINTS_ASSIGN),
  (req, res, next) => adminComplaintController.assign(req, res, next)
);

adminRouter.patch(
  "/complaints/:complaintId/priority",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.COMPLAINTS_INVESTIGATE),
  (req, res, next) => adminComplaintController.updatePriority(req, res, next)
);

adminRouter.post(
  "/complaints/:complaintId/notes",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.COMPLAINTS_INVESTIGATE),
  (req, res, next) => adminComplaintController.addInternalNote(req, res, next)
);

adminRouter.post(
  "/complaints/:complaintId/request-information",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.COMPLAINTS_INVESTIGATE),
  (req, res, next) => adminComplaintController.requestInformation(req, res, next)
);

adminRouter.post(
  "/complaints/:complaintId/resolutions",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.COMPLAINTS_RESOLVE),
  (req, res, next) => adminComplaintController.recordResolution(req, res, next)
);

adminRouter.post(
  "/complaints/:complaintId/reopen-booking",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.COMPLAINTS_REOPEN_BOOKING),
  (req, res, next) => adminComplaintController.reopenBooking(req, res, next)
);

adminRouter.post(
  "/complaints/:complaintId/close",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.COMPLAINTS_RESOLVE),
  (req, res, next) => adminComplaintController.close(req, res, next)
);

// ==========================================
// 12. Payments, Refunds, Commissions, Settlements & Reconciliation (Batch 2D-H)
// ==========================================
adminRouter.get(
  "/payments",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PAYMENTS_READ),
  (req, res, next) => adminFinanceController.listPayments(req, res, next)
);

adminRouter.get(
  "/payments/:paymentId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PAYMENTS_READ),
  (req, res, next) => adminFinanceController.getPayment(req, res, next)
);

adminRouter.post(
  "/payments/:paymentId/refunds",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.REFUNDS_APPROVE),
  (req, res, next) => adminFinanceController.createRefund(req, res, next)
);

adminRouter.get(
  "/refunds",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.REFUNDS_READ),
  (req, res, next) => adminFinanceController.listRefunds(req, res, next)
);

adminRouter.get(
  "/refunds/:refundId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.REFUNDS_READ),
  (req, res, next) => adminFinanceController.getRefund(req, res, next)
);

adminRouter.post(
  "/refunds/:refundId/approve",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.REFUNDS_APPROVE),
  (req, res, next) => adminFinanceController.approveRefund(req, res, next)
);

adminRouter.post(
  "/refunds/:refundId/reject",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.REFUNDS_APPROVE),
  (req, res, next) => adminFinanceController.rejectRefund(req, res, next)
);

adminRouter.post(
  "/refunds/:refundId/execute",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.REFUNDS_EXECUTE),
  (req, res, next) => adminFinanceController.executeRefund(req, res, next)
);

adminRouter.get(
  "/commissions",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.COMMISSION_READ),
  (req, res, next) => adminFinanceController.listCommissions(req, res, next)
);

adminRouter.patch(
  "/commissions/config",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.COMMISSION_CONFIGURE),
  (req, res, next) => adminFinanceController.updateCommissionConfig(req, res, next)
);

adminRouter.get(
  "/settlements",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.SETTLEMENTS_READ),
  (req, res, next) => adminFinanceController.listSettlements(req, res, next)
);

adminRouter.get(
  "/settlements/:settlementId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.SETTLEMENTS_READ),
  (req, res, next) => adminFinanceController.getSettlement(req, res, next)
);

adminRouter.post(
  "/settlements/:settlementId/approve",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.SETTLEMENTS_APPROVE),
  (req, res, next) => adminFinanceController.approveSettlement(req, res, next)
);

adminRouter.post(
  "/settlements/:settlementId/reject",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.SETTLEMENTS_APPROVE),
  (req, res, next) => adminFinanceController.rejectSettlement(req, res, next)
);

adminRouter.post(
  "/settlements/:settlementId/mark-paid",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.SETTLEMENTS_PROCESS),
  (req, res, next) => adminFinanceController.markSettlementPaid(req, res, next)
);

adminRouter.post(
  "/settlements/:settlementId/fail",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.SETTLEMENTS_PROCESS),
  (req, res, next) => adminFinanceController.markSettlementFailed(req, res, next)
);

adminRouter.get(
  "/financial-reconciliation",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PAYMENTS_RECONCILE),
  (req, res, next) => adminFinanceController.runReconciliation(req, res, next)
);

adminRouter.get(
  "/financial-reconciliation/adjustments",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.FINANCE_LEDGERS_READ),
  (req, res, next) => adminFinanceController.listAdjustments(req, res, next)
);

adminRouter.post(
  "/financial-reconciliation/adjustments",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.FINANCIAL_ADJUSTMENTS_CREATE),
  (req, res, next) => adminFinanceController.createAdjustment(req, res, next)
);

// ==========================================
// 13. Hybrid Pricing, Quotations, Anti-Bypass & Code of Conduct (Batch 2D-I)
// ==========================================
adminRouter.get(
  "/bookings/:bookingId/pricing-snapshot",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PRICING_READ),
  (req, res, next) => adminIntegrityController.getBookingPricingSnapshot(req, res, next)
);

adminRouter.get(
  "/bookings/:bookingId/quotations",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.QUOTATIONS_READ),
  (req, res, next) => adminIntegrityController.getBookingQuotations(req, res, next)
);

adminRouter.get(
  "/quotations",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.QUOTATIONS_READ),
  (req, res, next) => adminIntegrityController.listQuotations(req, res, next)
);

adminRouter.get(
  "/cancellations",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_REPORTS_READ),
  (req, res, next) => adminIntegrityController.listCancellations(req, res, next)
);

adminRouter.get(
  "/integrity-events",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_REPORTS_READ),
  (req, res, next) => adminIntegrityController.listIntegrityEvents(req, res, next)
);

adminRouter.get(
  "/integrity-reports",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_REPORTS_READ),
  (req, res, next) => adminIntegrityController.listReports(req, res, next)
);

adminRouter.post(
  "/integrity-reports",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_INVESTIGATE),
  (req, res, next) => adminIntegrityController.createReport(req, res, next)
);

adminRouter.get(
  "/integrity-reports/:reportId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_REPORTS_READ),
  (req, res, next) => adminIntegrityController.getReport(req, res, next)
);

adminRouter.get(
  "/integrity-reports/:reportId/evidence/:evidenceId/view",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_REPORTS_READ),
  (req, res, next) => adminIntegrityController.getReportEvidenceViewUrl(req, res, next)
);

adminRouter.get(
  "/integrity-cases",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_REPORTS_READ),
  (req, res, next) => adminIntegrityController.listCases(req, res, next)
);

adminRouter.post(
  "/integrity-cases",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_INVESTIGATE),
  (req, res, next) => adminIntegrityController.openCase(req, res, next)
);

adminRouter.get(
  "/integrity-cases/:caseId",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_REPORTS_READ),
  (req, res, next) => adminIntegrityController.getCase(req, res, next)
);

adminRouter.post(
  "/integrity-cases/:caseId/assign",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_CASE_ASSIGN),
  (req, res, next) => adminIntegrityController.assignCase(req, res, next)
);

adminRouter.post(
  "/integrity-cases/:caseId/notes",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_INVESTIGATE),
  (req, res, next) => adminIntegrityController.addInternalNote(req, res, next)
);

adminRouter.post(
  "/integrity-cases/:caseId/request-provider-response",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_INVESTIGATE),
  (req, res, next) => adminIntegrityController.requestProviderResponse(req, res, next)
);

adminRouter.post(
  "/integrity-cases/:caseId/request-customer-clarification",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_INVESTIGATE),
  (req, res, next) => adminIntegrityController.requestCustomerClarification(req, res, next)
);

adminRouter.post(
  "/integrity-cases/:caseId/decide",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_ENFORCE),
  (req, res, next) => adminIntegrityController.decideCase(req, res, next)
);

adminRouter.post(
  "/integrity-cases/:caseId/appeal-decide",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_APPEAL_REVIEW),
  (req, res, next) => adminIntegrityController.decideAppeal(req, res, next)
);

adminRouter.post(
  "/integrity-cases/:caseId/close",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.INTEGRITY_ENFORCE),
  (req, res, next) => adminIntegrityController.closeCase(req, res, next)
);

adminRouter.get(
  "/conduct-policies",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_READ),
  (req, res, next) => adminIntegrityController.listConductPolicies(req, res, next)
);

adminRouter.post(
  "/conduct-policies",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.PROVIDERS_OPERATIONS_MANAGE),
  (req, res, next) => adminIntegrityController.publishConductPolicy(req, res, next)
);

// ==========================================
// 11. Admin Notifications & Delivery Operations (Batch 2D-J)
// ==========================================
adminRouter.get(
  "/notifications",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.NOTIFICATIONS_READ),
  (req, res, next) => adminNotificationController.listInbox(req, res, next)
);

adminRouter.patch(
  "/notifications/:notificationId/read",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.NOTIFICATIONS_READ),
  (req, res, next) => adminNotificationController.markRead(req, res, next)
);

adminRouter.get(
  "/notifications/deliveries/summary",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.NOTIFICATIONS_READ),
  (req, res, next) => adminNotificationController.getDeliveriesSummary(req, res, next)
);

adminRouter.get(
  "/notifications/deliveries",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.NOTIFICATIONS_READ),
  (req, res, next) => adminNotificationController.listDeliveries(req, res, next)
);

adminRouter.post(
  "/notifications/deliveries/:deliveryId/retry",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.NOTIFICATIONS_OPERATIONS_MANAGE),
  (req, res, next) => adminNotificationController.retryDelivery(req, res, next)
);

adminRouter.post(
  "/notifications/deliveries/replay-dead-letters",
  requireAdminAuth,
  requireAdminPermission(AdminPermission.NOTIFICATIONS_OPERATIONS_MANAGE),
  (req, res, next) => adminNotificationController.replayDeadLetters(req, res, next)
);
