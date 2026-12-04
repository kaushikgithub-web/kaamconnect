import {
  AdminRole,
  ProviderAvailability,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { describe, it, expect } from "vitest";
import {
  AdminPermission,
  assertAdminPermission,
  hasAdminPermission,
} from "../src/security/admin-permissions";
import {
  evaluateDispatchEligibility,
  evaluateOnlineReadiness,
} from "../src/services/dispatch-eligibility.service";
import {
  maskPhoneNumber,
  safeTextSchema,
  slugSchema,
} from "../src/utils/admin-validation";
import { canonicalizeAuditPayload } from "../src/services/admin-audit.service";

describe("Batch 2D-E Unit Tests: RBAC, Validation, Eligibility & Audit", () => {
  describe("RBAC Permission Matrix", () => {
    it("grants operational permissions to OPERATIONS_ADMIN and ADMIN, and denies unknown roles", () => {
      expect(hasAdminPermission(AdminRole.OPERATIONS_ADMIN, AdminPermission.BOOKINGS_ASSIGN)).toBe(true);
      expect(hasAdminPermission(AdminRole.OPERATIONS_ADMIN, AdminPermission.BOOKINGS_REASSIGN)).toBe(true);
      expect(hasAdminPermission(AdminRole.OPERATIONS_ADMIN, AdminPermission.CATALOGUE_WRITE)).toBe(true);
      expect(hasAdminPermission(AdminRole.OPERATIONS_ADMIN, AdminPermission.GEOGRAPHY_WRITE)).toBe(true);
      expect(hasAdminPermission(AdminRole.OPERATIONS_ADMIN, AdminPermission.PROVIDERS_OPERATIONS_MANAGE)).toBe(true);
      expect(hasAdminPermission(AdminRole.OPERATIONS_ADMIN, AdminPermission.PROVIDERS_CATALOGUE_MANAGE)).toBe(true);
      expect(hasAdminPermission(AdminRole.OPERATIONS_ADMIN, AdminPermission.ADMIN_USERS_MANAGE)).toBe(false);

      expect(hasAdminPermission(AdminRole.ADMIN, AdminPermission.BOOKINGS_ASSIGN)).toBe(true);
      expect(hasAdminPermission(AdminRole.ADMIN, AdminPermission.ADMIN_INVITATIONS_CREATE)).toBe(false);

      expect(hasAdminPermission("UNKNOWN_ROLE", AdminPermission.BOOKINGS_READ)).toBe(false);
      expect(hasAdminPermission(AdminRole.SUPER_ADMIN, "UNKNOWN_PERMISSION")).toBe(false);
    });

    it("restricts SUPPORT_ADMIN, KYC_REVIEWER, and FINANCE_ADMIN to least-privilege read access", () => {
      expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.BOOKINGS_READ)).toBe(true);
      expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.CATALOGUE_READ)).toBe(true);
      expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.GEOGRAPHY_READ)).toBe(true);
      expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.BOOKINGS_ASSIGN)).toBe(false);
      expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.CATALOGUE_WRITE)).toBe(false);

      expect(hasAdminPermission(AdminRole.KYC_REVIEWER, AdminPermission.CATALOGUE_READ)).toBe(true);
      expect(hasAdminPermission(AdminRole.KYC_REVIEWER, AdminPermission.BOOKINGS_ASSIGN)).toBe(false);

      expect(hasAdminPermission(AdminRole.FINANCE_ADMIN, AdminPermission.BOOKINGS_READ)).toBe(true);
      expect(hasAdminPermission(AdminRole.FINANCE_ADMIN, AdminPermission.GEOGRAPHY_WRITE)).toBe(false);

      expect(() =>
        assertAdminPermission({ role: AdminRole.SUPPORT_ADMIN }, AdminPermission.BOOKINGS_ASSIGN)
      ).toThrowError(/lacks required permission/i);
    });
  });

  describe("Input Validation & PII Masking", () => {
    it("rejects HTML/script payloads and normalizes slugs", () => {
      expect(safeTextSchema(2, 100).safeParse("Plumbing Repair").success).toBe(true);
      expect(safeTextSchema(2, 100).safeParse("<script>alert(1)</script>").success).toBe(false);
      expect(safeTextSchema(2, 100).safeParse("javascript:void(0)").success).toBe(false);

      expect(slugSchema.parse("  AC-Repair-2026  ")).toBe("ac-repair-2026");
      expect(slugSchema.safeParse("bad slug!").success).toBe(false);
    });

    it("masks phone numbers to last 4 digits", () => {
      expect(maskPhoneNumber("9876543210")).toBe("******3210");
      expect(maskPhoneNumber("+919876543210")).toBe("********3210");
      expect(maskPhoneNumber(null)).toBeNull();
    });
  });

  describe("Centralized Dispatch Eligibility & Online Readiness", () => {
    const baseContext = {
      providerId: "prov-1",
      verificationStatus: VerificationStatus.VERIFIED,
      isSuspended: false,
      userStatus: UserStatus.ACTIVE,
      availability: ProviderAvailability.ONLINE,
      emergencyPhone: "9876543210",
      approvedServiceIds: ["svc-1"],
      approvedServiceAreaIds: ["area-1"],
    };

    const baseBooking = {
      serviceId: "svc-1",
      serviceAreaId: "area-1",
      isCityHubActive: true,
    };

    it("allows fully verified, active, online, mapped provider", () => {
      const res = evaluateDispatchEligibility(baseContext, baseBooking);
      expect(res.eligible).toBe(true);
      expect(res.failedConditions).toEqual([]);
    });

    it("blocks unverified, suspended, inactive, or offline providers", () => {
      expect(
        evaluateDispatchEligibility(
          { ...baseContext, verificationStatus: VerificationStatus.PENDING },
          baseBooking
        ).failedConditions
      ).toContain("CONDITION_1_NOT_VERIFIED");

      expect(
        evaluateDispatchEligibility({ ...baseContext, isSuspended: true }, baseBooking)
          .failedConditions
      ).toContain("CONDITION_2_NOT_ACTIVE_OR_SUSPENDED");

      expect(
        evaluateDispatchEligibility({ ...baseContext, userStatus: UserStatus.INACTIVE }, baseBooking)
          .failedConditions
      ).toContain("CONDITION_2_NOT_ACTIVE_OR_SUSPENDED");

      expect(
        evaluateDispatchEligibility(
          { ...baseContext, availability: ProviderAvailability.OFFLINE },
          baseBooking
        ).failedConditions
      ).toContain("CONDITION_3_NOT_ONLINE");
    });

    it("blocks unmapped service, unmapped area, inactive hub, or missing emergency phone", () => {
      expect(
        evaluateDispatchEligibility(baseContext, { ...baseBooking, serviceId: "svc-other" })
          .failedConditions
      ).toContain("CONDITION_4_SERVICE_NOT_MAPPED");

      expect(
        evaluateDispatchEligibility(baseContext, { ...baseBooking, serviceAreaId: "area-other" })
          .failedConditions
      ).toContain("CONDITION_5_SERVICE_AREA_NOT_MAPPED");

      expect(
        evaluateDispatchEligibility(baseContext, { ...baseBooking, isCityHubActive: false })
          .failedConditions
      ).toContain("CONDITION_6_CITY_HUB_INACTIVE");

      expect(
        evaluateOnlineReadiness({
          verificationStatus: VerificationStatus.VERIFIED,
          isSuspended: false,
          userStatus: UserStatus.ACTIVE,
          emergencyPhone: null,
          activeServiceCount: 1,
          activeServiceAreaCountWithActiveHub: 1,
        }).failedPrerequisites
      ).toContain("PREREQUISITE_3_EMERGENCY_CONTACT_MISSING");
    });
  });

  describe("Audit Payload Canonicalization", () => {
    it("produces deterministic RFC 8785 canonical JSON regardless of key order", () => {
      const a = canonicalizeAuditPayload({ b: 2, a: 1, nested: { z: true, y: false } });
      const b = canonicalizeAuditPayload({ nested: { y: false, z: true }, a: 1, b: 2 });
      expect(a).toBe(b);
    });
  });
});
