import {
  AdminRole,
  BookingStatus,
  ComplaintStatus,
  ComplaintVisibility,
} from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  AdminPermission,
  hasAdminPermission,
} from "../src/security/admin-permissions";
import { assertBookingTransitionAllowed } from "../src/services/booking-lifecycle.service";
import {
  assertAdminComplaintTransition,
  getAllowedVisibilitiesForActor,
} from "../src/services/complaint-lifecycle.service";

describe("Batch 2D-G Unit Tests: Complaint Lifecycle, Visibility & Admin RBAC", () => {
  it("enforces least-privilege complaint RBAC across AdminRoles", () => {
    expect(hasAdminPermission(AdminRole.OPERATIONS_ADMIN, AdminPermission.COMPLAINTS_RESOLVE)).toBe(true);
    expect(hasAdminPermission(AdminRole.OPERATIONS_ADMIN, AdminPermission.COMPLAINTS_REOPEN_BOOKING)).toBe(true);

    expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.COMPLAINTS_READ)).toBe(true);
    expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.COMPLAINTS_INVESTIGATE)).toBe(true);
    expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.COMPLAINTS_ASSIGN)).toBe(false);
    expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.COMPLAINTS_RESOLVE)).toBe(false);
    expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.COMPLAINTS_REOPEN_BOOKING)).toBe(false);

    expect(hasAdminPermission(AdminRole.FINANCE_ADMIN, AdminPermission.COMPLAINTS_READ)).toBe(true);
    expect(hasAdminPermission(AdminRole.FINANCE_ADMIN, AdminPermission.COMPLAINTS_INVESTIGATE)).toBe(false);

    expect(hasAdminPermission(AdminRole.KYC_REVIEWER, AdminPermission.COMPLAINTS_READ)).toBe(false);
  });

  it("enforces complaint state machine transitions and blocks terminal modifications", () => {
    expect(() =>
      assertAdminComplaintTransition(ComplaintStatus.SUBMITTED, ComplaintStatus.INVESTIGATING)
    ).not.toThrow();

    expect(() =>
      assertAdminComplaintTransition(ComplaintStatus.RESOLVED, ComplaintStatus.CLOSED)
    ).not.toThrow();

    expect(() =>
      assertAdminComplaintTransition(ComplaintStatus.CLOSED, ComplaintStatus.INVESTIGATING)
    ).toThrowError(/Invalid complaint status transition/);

    expect(() =>
      assertAdminComplaintTransition(ComplaintStatus.RESOLVED, ComplaintStatus.REOPEN_WORK_REQUESTED)
    ).toThrowError(/Invalid complaint status transition/);
  });

  it("separates activity visibility strictly per actor type", () => {
    expect(getAllowedVisibilitiesForActor("CUSTOMER")).not.toContain(ComplaintVisibility.ADMIN_ONLY);
    expect(getAllowedVisibilitiesForActor("CUSTOMER")).not.toContain(ComplaintVisibility.PROVIDER_ONLY);
    expect(getAllowedVisibilitiesForActor("PROVIDER")).not.toContain(ComplaintVisibility.ADMIN_ONLY);
    expect(getAllowedVisibilitiesForActor("PROVIDER")).not.toContain(ComplaintVisibility.CUSTOMER_ONLY);
    expect(getAllowedVisibilitiesForActor("ADMIN")).toContain(ComplaintVisibility.ADMIN_ONLY);
  });

  it("restricts ADMIN_REOPEN_BOOKING to ADMIN on completed bookings", () => {
    expect(
      assertBookingTransitionAllowed(
        BookingStatus.WORK_COMPLETED,
        "ADMIN_REOPEN_BOOKING",
        "ADMIN"
      ).toStatus
    ).toBe(BookingStatus.PROVIDER_ASSIGNMENT_PENDING);

    expect(() =>
      assertBookingTransitionAllowed(
        BookingStatus.WORK_COMPLETED,
        "ADMIN_REOPEN_BOOKING",
        "CUSTOMER"
      )
    ).toThrowError(/not authorized/);

    expect(() =>
      assertBookingTransitionAllowed(
        BookingStatus.CANCELLED,
        "ADMIN_REOPEN_BOOKING",
        "ADMIN"
      )
    ).toThrowError(/Cannot perform/);
  });
});
