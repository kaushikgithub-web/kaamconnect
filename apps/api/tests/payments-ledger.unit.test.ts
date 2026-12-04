import { describe, it, expect, afterEach } from "vitest";
import { AdminRole, PaymentStatus, RefundStatus, SettlementStatus } from "@prisma/client";
import {
  AdminPermission,
  hasAdminPermission,
} from "../src/security/admin-permissions";
import {
  bpsToPercentString,
  calculateCommissionSplit,
  calculateRefundReversalSplit,
  decimalToPaise,
  divideRoundHalfEven,
  paiseToDecimalString,
  percentToBps,
} from "../src/utils/money";
import { assertPaymentTransitionAllowed } from "../src/services/payment-lifecycle.service";
import { assertRefundTransitionAllowed } from "../src/services/refund-lifecycle.service";
import { assertSettlementTransitionAllowed } from "../src/services/settlement.service";
import {
  getPaymentGatewayAdapter,
  mockPaymentGatewayAdapter,
  signMockWebhookPayload,
} from "../src/services/payment-gateway";

describe("Batch 2D-H Unit Tests: Money Math, State Machines, Gateway Adapter & Financial RBAC", () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalGatewayProvider = process.env.PAYMENT_GATEWAY_PROVIDER;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    process.env.PAYMENT_GATEWAY_PROVIDER = originalGatewayProvider;
  });

  describe("Integer Paise & Commission Arithmetic (Zero Float Drift)", () => {
    it("converts decimals and percentages deterministically without floating point drift", () => {
      expect(decimalToPaise("19.99")).toBe(1999);
      expect(decimalToPaise("100.5")).toBe(10050);
      expect(decimalToPaise("500")).toBe(50000);
      expect(paiseToDecimalString(1999)).toBe("19.99");
      expect(paiseToDecimalString(-250)).toBe("-2.50");
      expect(percentToBps("12.50")).toBe(1250);
      expect(bpsToPercentString(1250)).toBe("12.50");

      expect(() => decimalToPaise("10.123")).toThrow(/sub-paisa/);
      expect(() => percentToBps("101.00")).toThrow(/between 0.00% and 100.00%/);
    });

    it("applies Banker's rounding (HALF_EVEN) on boundary cases and conserves total paise", () => {
      expect(divideRoundHalfEven(25n, 10n)).toBe(2); // 2.5 -> 2 (even)
      expect(divideRoundHalfEven(35n, 10n)).toBe(4); // 3.5 -> 4 (even)
      expect(divideRoundHalfEven(26n, 10n)).toBe(3);

      // 10505 paise * 1250 bps / 10000 = 1313.125 -> 1313; check exact sum conservation
      const split1 = calculateCommissionSplit({
        capturedAmountPaise: 10505,
        commissionRateBps: 1250,
      });
      expect(split1.commissionAmountPaise).toBe(1313);
      expect(split1.netProviderEarningsPaise).toBe(9192);
      expect(
        split1.commissionAmountPaise +
          split1.netProviderEarningsPaise +
          split1.platformFeePaise +
          split1.taxAmountPaise
      ).toBe(10505);

      // Explicit fee & tax components reduce commissionable base while preserving conservation
      const splitWithFee = calculateCommissionSplit({
        capturedAmountPaise: 10000,
        platformFeePaise: 500,
        taxAmountPaise: 0,
        commissionRateBps: 1000,
      });
      expect(splitWithFee.commissionBasePaise).toBe(9500);
      expect(splitWithFee.commissionAmountPaise).toBe(950);
      expect(splitWithFee.netProviderEarningsPaise).toBe(8550);
    });

    it("computes deterministic partial and residual full refund reversal splits", () => {
      const partial1 = calculateRefundReversalSplit({
        refundAmountPaise: 3333,
        remainingCapturedPaise: 10000,
        remainingCommissionPaise: 1000,
        remainingProviderPaise: 9000,
        remainingPlatformFeePaise: 0,
        remainingTaxPaise: 0,
      });
      expect(partial1.commissionReversalPaise + partial1.providerDeductionPaise).toBe(3333);

      const finalFull = calculateRefundReversalSplit({
        refundAmountPaise: 10000 - 3333,
        remainingCapturedPaise: 10000 - 3333,
        remainingCommissionPaise: 1000 - partial1.commissionReversalPaise,
        remainingProviderPaise: 9000 - partial1.providerDeductionPaise,
        remainingPlatformFeePaise: 0,
        remainingTaxPaise: 0,
      });
      expect(
        partial1.commissionReversalPaise + finalFull.commissionReversalPaise
      ).toBe(1000);
      expect(
        partial1.providerDeductionPaise + finalFull.providerDeductionPaise
      ).toBe(9000);
    });
  });

  describe("Financial State Machines", () => {
    it("enforces Payment, Refund, and Settlement transition rules", () => {
      expect(() =>
        assertPaymentTransitionAllowed(PaymentStatus.PENDING, PaymentStatus.CAPTURED)
      ).not.toThrow();
      expect(() =>
        assertPaymentTransitionAllowed(PaymentStatus.FAILED, PaymentStatus.CAPTURED)
      ).toThrow(/Invalid payment state transition/);
      expect(() =>
        assertPaymentTransitionAllowed(PaymentStatus.CANCELLED, PaymentStatus.CAPTURED)
      ).toThrow(/Invalid payment state transition/);

      expect(() =>
        assertRefundTransitionAllowed(RefundStatus.REQUESTED, RefundStatus.PROCESSED)
      ).toThrow(/Invalid refund state transition/);
      expect(() =>
        assertRefundTransitionAllowed(RefundStatus.APPROVED, RefundStatus.PROCESSING)
      ).not.toThrow();

      expect(() =>
        assertSettlementTransitionAllowed(SettlementStatus.REQUESTED, SettlementStatus.SETTLED)
      ).toThrow(/Invalid settlement state transition/);
      expect(() =>
        assertSettlementTransitionAllowed(SettlementStatus.APPROVED, SettlementStatus.SETTLED)
      ).not.toThrow();
    });
  });

  describe("Gateway Adapter Boundary & Production Fail-Closed", () => {
    it("fails closed in production when mock payment adapter is configured", () => {
      process.env.NODE_ENV = "production";
      process.env.PAYMENT_GATEWAY_PROVIDER = "mock";
      expect(() => getPaymentGatewayAdapter()).toThrow(/SecurityFatal/);
    });

    it("rejects unimplemented live Razorpay adapter cleanly until gateway batch", () => {
      expect(() => getPaymentGatewayAdapter("razorpay")).toThrow(/not enabled/);
    });

    it("verifies valid vs invalid HMAC webhook signatures cleanly", () => {
      const payload = JSON.stringify({ eventId: "evt_1", eventType: "payment.captured" });
      const sig = signMockWebhookPayload(payload);

      expect(
        mockPaymentGatewayAdapter.verifyWebhookSignature({
          rawBody: payload,
          headers: { "x-webhook-signature": sig },
        }).valid
      ).toBe(true);

      expect(
        mockPaymentGatewayAdapter.verifyWebhookSignature({
          rawBody: payload,
          headers: { "x-webhook-signature": "0".repeat(64) },
        }).valid
      ).toBe(false);
    });
  });

  describe("Financial RBAC Separation & Least Privilege", () => {
    it("grants financial mutations to FINANCE_ADMIN while separating ADMIN approval from execution", () => {
      expect(hasAdminPermission(AdminRole.FINANCE_ADMIN, AdminPermission.REFUNDS_APPROVE)).toBe(true);
      expect(hasAdminPermission(AdminRole.FINANCE_ADMIN, AdminPermission.REFUNDS_EXECUTE)).toBe(true);
      expect(hasAdminPermission(AdminRole.FINANCE_ADMIN, AdminPermission.SETTLEMENTS_PROCESS)).toBe(true);
      expect(
        hasAdminPermission(AdminRole.FINANCE_ADMIN, AdminPermission.FINANCIAL_ADJUSTMENTS_CREATE)
      ).toBe(true);

      // ADMIN can read & approve, but cannot execute payouts/refunds or mutate ledger config
      expect(hasAdminPermission(AdminRole.ADMIN, AdminPermission.REFUNDS_APPROVE)).toBe(true);
      expect(hasAdminPermission(AdminRole.ADMIN, AdminPermission.SETTLEMENTS_APPROVE)).toBe(true);
      expect(hasAdminPermission(AdminRole.ADMIN, AdminPermission.PAYMENTS_RECONCILE)).toBe(true);
      expect(hasAdminPermission(AdminRole.ADMIN, AdminPermission.REFUNDS_EXECUTE)).toBe(false);
      expect(hasAdminPermission(AdminRole.ADMIN, AdminPermission.SETTLEMENTS_PROCESS)).toBe(false);
      expect(
        hasAdminPermission(AdminRole.ADMIN, AdminPermission.FINANCIAL_ADJUSTMENTS_CREATE)
      ).toBe(false);

      // Non-financial roles receive zero financial permissions
      for (const role of [
        AdminRole.OPERATIONS_ADMIN,
        AdminRole.KYC_REVIEWER,
        AdminRole.SUPPORT_ADMIN,
      ]) {
        expect(hasAdminPermission(role, AdminPermission.PAYMENTS_READ)).toBe(false);
        expect(hasAdminPermission(role, AdminPermission.REFUNDS_APPROVE)).toBe(false);
        expect(hasAdminPermission(role, AdminPermission.SETTLEMENTS_PROCESS)).toBe(false);
        expect(hasAdminPermission(role, AdminPermission.FINANCIAL_ADJUSTMENTS_CREATE)).toBe(false);
      }
    });
  });
});
