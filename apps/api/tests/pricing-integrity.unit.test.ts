import { describe, it, expect } from "vitest";
import {
  AdminRole,
  BookingStatus,
  PricingModel,
  PricingType,
  ProviderAvailability,
  QuotationItemType,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { AdminPermission, hasAdminPermission } from "../src/security/admin-permissions";
import { assertBookingTransitionAllowed } from "../src/services/booking-lifecycle.service";
import { evaluateDispatchEligibility } from "../src/services/dispatch-eligibility.service";
import {
  buildCancellationPolicySummary,
  resolvePricingModel,
} from "../src/services/pricing-snapshot.service";
import { computeQuotationBreakdown } from "../src/services/quotation.service";
import { computePolicyHash } from "../src/services/conduct-policy.service";

describe("Batch 2D-I Unit Tests: Hybrid Pricing, Quotations, Integrity RBAC & Dispatch Restrictions", () => {
  describe("Pricing Model Resolution & Policy Disclosures", () => {
    it("maps catalogue PricingType deterministically to PricingModel", () => {
      expect(resolvePricingModel(PricingType.FIXED)).toBe(PricingModel.FIXED_PRICE);
      expect(resolvePricingModel(PricingType.DAILY_WAGE)).toBe(PricingModel.FIXED_PRICE);
      expect(resolvePricingModel(PricingType.QUOTE)).toBe(PricingModel.INSPECTION_QUOTE);
    });

    it("builds clear pre-booking cancellation & inspection-fee refundability disclosures", () => {
      const fixedSummary = buildCancellationPolicySummary({
        pricingModel: PricingModel.FIXED_PRICE,
        inspectionFeePaise: 0,
        inspectionFeeRefundable: true,
      });
      expect(fixedSummary).toContain("Free cancellation prior to work start");
      expect(fixedSummary).toContain("bypass");

      const refundableQuote = buildCancellationPolicySummary({
        pricingModel: PricingModel.INSPECTION_QUOTE,
        inspectionFeePaise: 19900,
        inspectionFeeRefundable: true,
      });
      expect(refundableQuote).toContain("199.00");
      expect(refundableQuote).toContain("refundable if you reject");

      const nonRefundableQuote = buildCancellationPolicySummary({
        pricingModel: PricingModel.INSPECTION_QUOTE,
        inspectionFeePaise: 24900,
        inspectionFeeRefundable: false,
      });
      expect(nonRefundableQuote).toContain("249.00");
      expect(nonRefundableQuote).toContain("non-refundable once inspection is completed");
    });
  });

  describe("Integer Paise Quotation Breakdown (Zero Float Drift)", () => {
    it("computes labour, material, transport, equipment, tax, and discount accurately in paise", () => {
      const res = computeQuotationBreakdown([
        {
          itemType: QuotationItemType.LABOUR,
          itemDescription: "Split AC Compressor Overhaul",
          quantity: "1.50",
          unit: "hour",
          unitPricePaise: 50000, // 500.00 INR/hr * 1.5 = 75000
          taxAmountPaise: 13500, // 18% GST = 135.00 INR
        },
        {
          itemType: QuotationItemType.MATERIAL,
          itemDescription: "Copper Pipe 2m",
          quantity: 2,
          unit: "meter",
          unitPricePaise: 25000, // 50000
        },
        {
          itemType: QuotationItemType.TRANSPORT,
          itemDescription: "Heavy ladder transport",
          quantity: 1,
          unit: "trip",
          unitPricePaise: 15000, // 15000
          discountAmountPaise: 5000, // 50.00 discount
        },
        {
          itemType: QuotationItemType.EQUIPMENT,
          itemDescription: "Vacuum pump rental",
          quantity: 1,
          unit: "job",
          unitPricePaise: 10000, // 10000
        },
        {
          itemType: QuotationItemType.DISCOUNT,
          itemDescription: "Goodwill flat discount",
          quantity: 1,
          unit: "flat",
          unitPricePaise: 2500, // 25.00 extra discount
        },
      ]);

      expect(res.laborChargesPaise).toBe(75000);
      expect(res.materialChargesPaise).toBe(50000);
      expect(res.transportChargesPaise).toBe(15000);
      expect(res.otherChargesPaise).toBe(25000); // 15000 transport + 10000 equipment
      expect(res.subtotalPaise).toBe(150000); // 75000 + 50000 + 15000 + 10000
      expect(res.taxTotalPaise).toBe(13500);
      expect(res.discountTotalPaise).toBe(7500); // 5000 + 2500
      expect(res.totalAmountPaise).toBe(156000); // 150000 + 13500 - 7500
    });

    it("rejects empty items, negative prices, sub-paisa quantities, and non-positive net totals", () => {
      expect(() => computeQuotationBreakdown([])).toThrow(/at least one/);
      expect(() =>
        computeQuotationBreakdown([
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "Free work",
            quantity: 1,
            unit: "job",
            unitPricePaise: 0,
          },
        ])
      ).toThrow(/positive integer/);
      expect(() =>
        computeQuotationBreakdown([
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "Sub-paisa fractional quantity",
            quantity: "1.234",
            unit: "unit",
            unitPricePaise: 1000,
          },
        ])
      ).toThrow(/sub-paisa/);
      expect(() =>
        computeQuotationBreakdown([
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "Over-discounted line",
            quantity: 1,
            unit: "job",
            unitPricePaise: 10000,
            discountAmountPaise: 12000,
          },
        ])
      ).toThrow(/cannot exceed base/);
    });
  });

  describe("Inspection & Quotation Lifecycle Transitions", () => {
    it("allows valid inspection, quotation submission, approval, rejection, and quotation-stage cancellation", () => {
      expect(
        assertBookingTransitionAllowed(
          BookingStatus.ON_THE_WAY,
          "PROVIDER_RECORD_INSPECTION",
          "PROVIDER"
        ).toStatus
      ).toBe(BookingStatus.QUOTATION_PENDING);

      expect(
        assertBookingTransitionAllowed(
          BookingStatus.QUOTATION_PENDING,
          "PROVIDER_SUBMIT_QUOTATION",
          "PROVIDER"
        ).toStatus
      ).toBe(BookingStatus.QUOTATION_SUBMITTED);

      expect(
        assertBookingTransitionAllowed(
          BookingStatus.QUOTATION_SUBMITTED,
          "CUSTOMER_APPROVE_QUOTATION",
          "CUSTOMER"
        ).toStatus
      ).toBe(BookingStatus.QUOTATION_APPROVED);

      expect(
        assertBookingTransitionAllowed(
          BookingStatus.QUOTATION_SUBMITTED,
          "CUSTOMER_REJECT_QUOTATION",
          "CUSTOMER"
        ).toStatus
      ).toBe(BookingStatus.QUOTATION_PENDING);

      expect(
        assertBookingTransitionAllowed(
          BookingStatus.QUOTATION_SUBMITTED,
          "CUSTOMER_CANCEL",
          "CUSTOMER"
        ).toStatus
      ).toBe(BookingStatus.CANCELLED);

      expect(
        assertBookingTransitionAllowed(
          BookingStatus.QUOTATION_PENDING,
          "PROVIDER_CANCEL",
          "PROVIDER"
        ).toStatus
      ).toBe(BookingStatus.CANCELLED);
    });

    it("blocks provider cancellation once work has started", () => {
      expect(() =>
        assertBookingTransitionAllowed(BookingStatus.WORK_STARTED, "PROVIDER_CANCEL", "PROVIDER")
      ).toThrow(/Cannot perform/);
    });
  });

  describe("Central Dispatch Eligibility & Integrity Restrictions", () => {
    it("blocks providers with active integrityRestrictedUntil and restores eligibility once expired", () => {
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
      const reqBooking = { serviceId: "svc-1", serviceAreaId: "area-1", isCityHubActive: true };

      const blocked = evaluateDispatchEligibility(
        {
          ...baseContext,
          integrityRestrictedUntil: new Date(Date.now() + 3600_000),
        },
        reqBooking
      );
      expect(blocked.eligible).toBe(false);
      expect(blocked.failedConditions).toContain("CONDITION_8_INTEGRITY_RESTRICTED");

      const expired = evaluateDispatchEligibility(
        {
          ...baseContext,
          integrityRestrictedUntil: new Date(Date.now() - 1000),
        },
        reqBooking
      );
      expect(expired.eligible).toBe(true);
    });
  });

  describe("Batch 2D-I Admin RBAC & Conduct Policy Hashing", () => {
    it("enforces conservative separation between investigation, enforcement, and appeal review", () => {
      expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.INTEGRITY_INVESTIGATE)).toBe(true);
      expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.INTEGRITY_ENFORCE)).toBe(false);
      expect(hasAdminPermission(AdminRole.SUPPORT_ADMIN, AdminPermission.INTEGRITY_APPEAL_REVIEW)).toBe(false);

      expect(hasAdminPermission(AdminRole.OPERATIONS_ADMIN, AdminPermission.INTEGRITY_ENFORCE)).toBe(true);
      expect(hasAdminPermission(AdminRole.OPERATIONS_ADMIN, AdminPermission.INTEGRITY_APPEAL_REVIEW)).toBe(false);

      expect(hasAdminPermission(AdminRole.ADMIN, AdminPermission.INTEGRITY_APPEAL_REVIEW)).toBe(true);
      expect(hasAdminPermission(AdminRole.ADMIN, AdminPermission.INTEGRITY_ENFORCE)).toBe(false);

      expect(hasAdminPermission(AdminRole.FINANCE_ADMIN, AdminPermission.PRICING_READ)).toBe(true);
      expect(hasAdminPermission(AdminRole.FINANCE_ADMIN, AdminPermission.INTEGRITY_ENFORCE)).toBe(false);
    });

    it("computes deterministic SHA-256 policy hash for conduct policy versions", () => {
      const h1 = computePolicyHash({
        versionNumber: 1,
        title: "Partner Anti-Bypass Policy",
        contentMarkdown: "Do not solicit direct cash.",
      });
      const h2 = computePolicyHash({
        versionNumber: 1,
        title: "Partner Anti-Bypass Policy",
        contentMarkdown: "Do not solicit direct cash.",
      });
      const h3 = computePolicyHash({
        versionNumber: 2,
        title: "Partner Anti-Bypass Policy",
        contentMarkdown: "Do not solicit direct cash.",
      });
      expect(h1).toHaveLength(64);
      expect(h1).toBe(h2);
      expect(h1).not.toBe(h3);
    });
  });
});
