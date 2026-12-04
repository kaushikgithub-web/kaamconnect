import { BookingStatus } from "@prisma/client";
import { afterEach, describe, expect, it } from "vitest";
import { parseEnv } from "../src/config/env";
import { assertBookingTransitionAllowed } from "../src/services/booking-lifecycle.service";
import {
  getCompletionOtpDeliveryProvider,
  mockCompletionOtpDeliveryProvider,
} from "../src/services/sms/completion-otp-delivery";
import {
  generateCompletionOtp,
  hashCompletionOtp,
  verifyCompletionOtpHash,
} from "../src/utils/completion-otp";

describe("Batch 2D-F Unit Tests: Booking Lifecycle State Machine & Completion OTP Security", () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalSmsProvider = process.env.SMS_PROVIDER;
  const originalSecret = process.env.COMPLETION_OTP_SECRET_KEY;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    process.env.SMS_PROVIDER = originalSmsProvider;
    process.env.COMPLETION_OTP_SECRET_KEY = originalSecret;
  });

  describe("Booking Lifecycle State Machine", () => {
    it("allows valid provider and customer transitions", () => {
      expect(
        assertBookingTransitionAllowed(
          BookingStatus.PROVIDER_ASSIGNED,
          "PROVIDER_ACCEPT",
          "PROVIDER"
        ).toStatus
      ).toBe(BookingStatus.PROVIDER_ACCEPTED);

      expect(
        assertBookingTransitionAllowed(
          BookingStatus.PROVIDER_ACCEPTED,
          "PROVIDER_TRAVEL",
          "PROVIDER"
        ).toStatus
      ).toBe(BookingStatus.ON_THE_WAY);

      expect(
        assertBookingTransitionAllowed(
          BookingStatus.ON_THE_WAY,
          "PROVIDER_START_WORK",
          "PROVIDER"
        ).toStatus
      ).toBe(BookingStatus.WORK_STARTED);

      expect(
        assertBookingTransitionAllowed(
          BookingStatus.WORK_STARTED,
          "PROVIDER_REQUEST_COMPLETION",
          "PROVIDER"
        ).toStatus
      ).toBe(BookingStatus.COMPLETION_REQUESTED);

      expect(
        assertBookingTransitionAllowed(
          BookingStatus.COMPLETION_REQUESTED,
          "CUSTOMER_CONFIRM_COMPLETION",
          "CUSTOMER"
        ).toStatus
      ).toBe(BookingStatus.WORK_COMPLETED);
    });

    it("blocks invalid, out-of-order, and cross-actor transitions", () => {
      // Cannot start before acceptance
      expect(() =>
        assertBookingTransitionAllowed(
          BookingStatus.PROVIDER_ASSIGNED,
          "PROVIDER_START_WORK",
          "PROVIDER"
        )
      ).toThrowError(/INVALID_BOOKING_TRANSITION|Cannot perform/);

      // Cannot request completion before work starts
      expect(() =>
        assertBookingTransitionAllowed(
          BookingStatus.PROVIDER_ACCEPTED,
          "PROVIDER_REQUEST_COMPLETION",
          "PROVIDER"
        )
      ).toThrowError(/Cannot perform/);

      // Provider cannot self-confirm completion
      expect(() =>
        assertBookingTransitionAllowed(
          BookingStatus.COMPLETION_REQUESTED,
          "CUSTOMER_CONFIRM_COMPLETION",
          "PROVIDER"
        )
      ).toThrowError(/not authorized/);

      // Customer cannot cancel after work started or completed
      expect(() =>
        assertBookingTransitionAllowed(BookingStatus.WORK_STARTED, "CUSTOMER_CANCEL", "CUSTOMER")
      ).toThrowError(/Cannot perform/);

      expect(() =>
        assertBookingTransitionAllowed(BookingStatus.WORK_COMPLETED, "CUSTOMER_CANCEL", "CUSTOMER")
      ).toThrowError(/Cannot perform/);
    });
  });

  describe("Completion OTP Cryptography & Production Safeguards", () => {
    it("generates 6-digit OTPs and binds HMAC-SHA256 to bookingId and challengeId", () => {
      const otp = generateCompletionOtp();
      expect(otp).toMatch(/^\d{6}$/);

      const hash = hashCompletionOtp(otp, "booking-1", "challenge-1");
      expect(verifyCompletionOtpHash(otp, "booking-1", "challenge-1", hash)).toBe(true);
      expect(verifyCompletionOtpHash("000000", "booking-1", "challenge-1", hash)).toBe(false);
      expect(verifyCompletionOtpHash(otp, "booking-2", "challenge-1", hash)).toBe(false);
      expect(verifyCompletionOtpHash(otp, "booking-1", "challenge-2", hash)).toBe(false);
    });

    it("fails closed in production for default secret and mock OTP delivery", () => {
      expect(() =>
        parseEnv({
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
          SMS_PROVIDER: "mock",
        })
      ).toThrowError(/COMPLETION_OTP_SECRET_KEY/);

      expect(() =>
        parseEnv({
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
          COMPLETION_OTP_SECRET_KEY: "a".repeat(32),
          SMS_PROVIDER: "mock",
        })
      ).toThrowError(/Mock SMS_PROVIDER is strictly forbidden in production/);

      process.env.NODE_ENV = "production";
      process.env.SMS_PROVIDER = "mock";
      expect(() => getCompletionOtpDeliveryProvider()).toThrowError(/forbidden in production/);
      expect(() => mockCompletionOtpDeliveryProvider.getLatestOtpForBooking("b1")).toThrowError(
        /forbidden in production/
      );
    });
  });
});
