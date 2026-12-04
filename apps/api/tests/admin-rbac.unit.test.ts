import { describe, it, expect } from "vitest";
import { AdminRole, ProviderAvailability, UserStatus, VerificationStatus } from "@prisma/client";
import {
  AdminPermission,
  assertAdminPermission,
  assertCanManageAdminAccount,
  getPermissionsForRole,
  hasAdminPermission,
} from "../src/security/admin-permissions";
import {
  classifyProviderDossierRisk,
  classifyServiceRisk,
} from "../src/security/kyc-risk-matrix";
import {
  evaluateDispatchEligibility,
  evaluateOnlineReadiness,
} from "../src/services/dispatch-eligibility.service";

describe("Batch 2D-D: Admin RBAC, Risk Classification & Dispatch Eligibility Unit Tests", () => {
  describe("Central Permission Registry & Deny-by-Default", () => {
    it("grants all permissions to SUPER_ADMIN and denies unknown roles/permissions", () => {
      const superPerms = getPermissionsForRole(AdminRole.SUPER_ADMIN);
      expect(superPerms.length).toBe(Object.values(AdminPermission).length);

      expect(hasAdminPermission("UNKNOWN_ROLE", AdminPermission.KYC_QUEUE_READ)).toBe(false);
      expect(hasAdminPermission(AdminRole.SUPER_ADMIN, "NON_EXISTENT_PERMISSION")).toBe(false);
      expect(hasAdminPermission(null, AdminPermission.ADMIN_USERS_READ)).toBe(false);
      expect(hasAdminPermission(undefined, undefined)).toBe(false);
    });

    it("enforces Four-Eyes separation between KYC_REVIEWER and OPERATIONS_ADMIN", () => {
      expect(hasAdminPermission(AdminRole.KYC_REVIEWER, AdminPermission.KYC_ENDORSE_STAGE1)).toBe(true);
      expect(hasAdminPermission(AdminRole.KYC_REVIEWER, AdminPermission.KYC_DECIDE_STAGE2)).toBe(false);

      expect(hasAdminPermission(AdminRole.OPERATIONS_ADMIN, AdminPermission.KYC_DECIDE_STAGE2)).toBe(true);
      expect(hasAdminPermission(AdminRole.OPERATIONS_ADMIN, AdminPermission.KYC_ENDORSE_STAGE1)).toBe(false);
    });

    it("restricts SUPPORT_ADMIN and FINANCE_ADMIN from KYC decisions and admin management", () => {
      expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.KYC_QUEUE_READ)).toBe(false);
      expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.ADMIN_INVITATIONS_CREATE)).toBe(false);
      expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.SUPPORT_BOOKINGS_READ)).toBe(true);

      expect(hasAdminPermission(AdminRole.FINANCE_ADMIN, AdminPermission.KYC_REVIEW_SUBMIT)).toBe(false);
      expect(hasAdminPermission(AdminRole.FINANCE_ADMIN, AdminPermission.FINANCE_LEDGERS_READ)).toBe(true);
    });

    it("throws 403 FORBIDDEN on assertAdminPermission failure", () => {
      expect(() =>
        assertAdminPermission({ role: AdminRole.FINANCE_ADMIN }, AdminPermission.KYC_DOCUMENT_VIEW)
      ).toThrow(/lacks required permission/);
    });

    it("blocks self-deactivation and SUPER_ADMIN target modification in assertCanManageAdminAccount", () => {
      expect(() =>
        assertCanManageAdminAccount(
          { adminProfileId: "admin-1", role: AdminRole.SUPER_ADMIN },
          { id: "admin-1", role: AdminRole.SUPER_ADMIN }
        )
      ).toThrow(/own account/);

      expect(() =>
        assertCanManageAdminAccount(
          { adminProfileId: "admin-1", role: AdminRole.SUPER_ADMIN },
          { id: "admin-2", role: AdminRole.SUPER_ADMIN }
        )
      ).toThrow(/dual authorization/);

      expect(() =>
        assertCanManageAdminAccount(
          { adminProfileId: "admin-1", role: AdminRole.SUPER_ADMIN },
          { id: "admin-2", role: AdminRole.KYC_REVIEWER }
        )
      ).not.toThrow();
    });
  });

  describe("Service-Level Risk Classification (Fail-Closed)", () => {
    it("classifies explicit standard services as STANDARD", () => {
      const res = classifyServiceRisk({ slug: "faucet-tap-shower-repair", nameEn: "Faucet Repair" });
      expect(res.riskTier).toBe("STANDARD");
      expect(res.requiresFourEyes).toBe(false);
    });

    it("classifies explicit high-liability services as HIGH_LIABILITY", () => {
      const res = classifyServiceRisk({ slug: "main-distribution-board-3-phase", nameEn: "DB 3-Phase" });
      expect(res.riskTier).toBe("HIGH_LIABILITY");
      expect(res.requiresFourEyes).toBe(true);
    });

    it("fails closed to HIGH_LIABILITY for unknown, missing, or empty services", () => {
      expect(classifyServiceRisk({ slug: "unclassified-custom-service" }).requiresFourEyes).toBe(true);
      expect(classifyServiceRisk(null).requiresFourEyes).toBe(true);
      expect(classifyProviderDossierRisk([]).requiresFourEyes).toBe(true);
      expect(
        classifyProviderDossierRisk([
          { slug: "faucet-tap-shower-repair" },
          { slug: "solar-inverter-grid-tie-in" },
        ]).requiresFourEyes
      ).toBe(true);
    });
  });

  describe("Dispatch Eligibility Integration", () => {
    it("requires VERIFIED, ACTIVE, not suspended, ONLINE, active service, active area/hub, and emergency phone", () => {
      const readiness = evaluateOnlineReadiness({
        verificationStatus: VerificationStatus.VERIFIED,
        isSuspended: false,
        userStatus: UserStatus.ACTIVE,
        emergencyPhone: "9876543210",
        activeServiceCount: 1,
        activeServiceAreaCountWithActiveHub: 1,
      });
      expect(readiness.canGoOnline).toBe(true);

      // VERIFIED but OFFLINE is NOT dispatch-eligible
      const offlineDispatch = evaluateDispatchEligibility(
        {
          providerId: "p1",
          verificationStatus: VerificationStatus.VERIFIED,
          isSuspended: false,
          userStatus: UserStatus.ACTIVE,
          availability: ProviderAvailability.OFFLINE,
          emergencyPhone: "9876543210",
          approvedServiceIds: ["s1"],
          approvedServiceAreaIds: ["a1"],
        },
        { serviceId: "s1", serviceAreaId: "a1", isCityHubActive: true }
      );
      expect(offlineDispatch.eligible).toBe(false);
      expect(offlineDispatch.failedConditions).toContain("CONDITION_3_NOT_ONLINE");
    });
  });
});
