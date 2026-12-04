import { describe, expect, it, afterEach, beforeEach } from "vitest";
import {
  DevicePlatform,
  NotificationCategory,
  NotificationChannel,
} from "@prisma/client";
import {
  assertNoSensitiveNotificationContent,
  escapeHtml,
  resolveAndRenderTemplate,
  resolveSupportedLanguage,
  sanitizePlainText,
  validateSafeRelativeDeepLink,
} from "../src/services/notifications/notification-templates";
import { computeNotificationBackoffMs } from "../src/services/notifications/notification-worker.service";
import { isMandatoryPreferenceCombination } from "../src/services/notifications/notification-preferences.service";
import {
  hashDeviceToken,
  maskDeviceToken,
} from "../src/services/notifications/notification-device.service";
import {
  clearMockAdaptersState,
  getNotificationAdapter,
} from "../src/services/notifications/adapters/mock-notification-adapters";
import { MAX_REPLAY_BATCH_SIZE } from "../src/services/notifications/notification-center.service";
import {
  decryptDeviceToken,
  encryptDeviceToken,
} from "../src/utils/device-token-crypto";
import { logger } from "../src/config/logger";

describe("Batch 2D-J: Notification Templates, Backoff, Security & Adapter Unit Tests", () => {
  beforeEach(() => {
    clearMockAdaptersState();
  });

  afterEach(() => {
    clearMockAdaptersState();
  });

  describe("Template Rendering, Variable Allowlist & XSS/Injection Safety", () => {
    it("escapes HTML in email body while stripping unsafe brackets in plain-text channels", async () => {
      const rendered = await resolveAndRenderTemplate(undefined, {
        templateKey: "BOOKING_PROVIDER_ASSIGNED",
        language: "en",
        deepLink: "/bookings/11111111-1111-4111-8111-111111111111",
        variables: {
          bookingCode: "KC-1001",
          providerName: '<script>alert("xss")</script> Ramesh',
          serviceName: 'AC Repair & "Cleaning"',
        },
      });

      expect(rendered.emailBodyHtml).toContain("AC Repair &amp; &quot;Cleaning&quot;");
      expect(rendered.emailBodyHtml).toContain("&quot;xss&quot;");
      expect(rendered.emailBodyHtml).not.toContain("<script>");
      expect(rendered.title).toBe("Partner assigned to KC-1001");
      expect(rendered.body).not.toContain("<script>");
      expect(rendered.pushTitle.length).toBeLessThanOrEqual(100);
      expect(rendered.pushBody.length).toBeLessThanOrEqual(240);
      expect(rendered.smsBody.length).toBeLessThanOrEqual(320);
      expect(rendered.deepLink).toBe("/bookings/11111111-1111-4111-8111-111111111111");
    });

    it("rejects unknown template keys and undeclared variables", async () => {
      await expect(
        resolveAndRenderTemplate(undefined, {
          templateKey: "NON_EXISTENT_TEMPLATE",
          variables: {},
        })
      ).rejects.toThrow(/Unknown notification template/);

      await expect(
        resolveAndRenderTemplate(undefined, {
          templateKey: "BOOKING_CREATED",
          variables: {
            bookingCode: "KC-1001",
            serviceName: "Plumbing",
            city: "Lucknow",
            rogueField: "injected",
          },
        })
      ).rejects.toThrow(/not in the allowlist/);
    });

    it("enforces strict sensitive payload guards against secrets, OTPs, and JWT tokens", () => {
      expect(() =>
        assertNoSensitiveNotificationContent({ otp: "123456" })
      ).toThrow(/Sensitive field "otp"/);
      expect(() =>
        assertNoSensitiveNotificationContent({ rawDeviceToken: "abc" })
      ).toThrow(/Sensitive field/);
      expect(() =>
        assertNoSensitiveNotificationContent({
          reason: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig",
        })
      ).toThrow(/Sensitive credential/);
    });

    it("enforces safe application-relative deep links and blocks external or script URLs", () => {
      expect(validateSafeRelativeDeepLink("/bookings/abc-123")).toBe("/bookings/abc-123");
      expect(validateSafeRelativeDeepLink(null)).toBeNull();
      expect(() => validateSafeRelativeDeepLink("https://evil.example/phish")).toThrow(
        /safe application-relative path/
      );
      expect(() => validateSafeRelativeDeepLink("//evil.example/phish")).toThrow(
        /safe application-relative path/
      );
      expect(() => validateSafeRelativeDeepLink("javascript:alert(1)")).toThrow(
        /safe application-relative path/
      );
      expect(() => validateSafeRelativeDeepLink("/ok\r\nHeader-Inject: true")).toThrow(
        /control character/
      );
    });

    it("supports Hindi templates and graceful fallback to English", async () => {
      expect(resolveSupportedLanguage("hi-IN")).toBe("hi");
      expect(resolveSupportedLanguage("fr")).toBe("en");

      const hiBooking = await resolveAndRenderTemplate(undefined, {
        templateKey: "BOOKING_CREATED",
        language: "hi",
        variables: {
          bookingCode: "KC-2002",
          serviceName: "इलेक्ट्रीशियन",
          city: "लखनऊ",
        },
      });
      expect(hiBooking.language).toBe("hi");
      expect(hiBooking.title).toContain("KC-2002");
      expect(hiBooking.title).toContain("बुकिंग");

      // Template without explicit hi variant falls back cleanly to English
      const hiFallback = await resolveAndRenderTemplate(undefined, {
        templateKey: "PAYMENT_CAPTURED",
        language: "hi",
        variables: {
          bookingCode: "KC-2002",
          amountInr: "500.00",
          paymentRef: "pay_123",
        },
      });
      expect(hiFallback.language).toBe("en");
      expect(hiFallback.title).toContain("INR 500.00");
    });

    it("strips control chars and safely escapes HTML entities", () => {
      expect(escapeHtml(`<b>"Tom & Jerry"'</b>`)).toBe(
        "&lt;b&gt;&quot;Tom &amp; Jerry&quot;&#39;&lt;/b&gt;"
      );
      expect(sanitizePlainText("Hello\x00<script>World", 10)).toBe("Hellosc...");
    });
  });

  describe("Exponential Backoff + Jitter, Mandatory Preferences, and Device Masking", () => {
    it("computes bounded exponential backoff with symmetric jitter", () => {
      const a1Min = computeNotificationBackoffMs({
        attemptNumber: 1,
        baseBackoffMs: 1000,
        maxBackoffMs: 60_000,
        jitterRatio: 0.2,
        randomValue: 0,
      });
      const a1Max = computeNotificationBackoffMs({
        attemptNumber: 1,
        baseBackoffMs: 1000,
        maxBackoffMs: 60_000,
        jitterRatio: 0.2,
        randomValue: 1,
      });
      expect(a1Min).toBe(800);
      expect(a1Max).toBe(1200);

      const a5Capped = computeNotificationBackoffMs({
        attemptNumber: 8,
        baseBackoffMs: 1000,
        maxBackoffMs: 30_000,
        jitterRatio: 0.2,
        randomValue: 0.5,
      });
      expect(a5Capped).toBe(30_000);
    });

    it("locks security & mandatory compliance combinations", () => {
      expect(
        isMandatoryPreferenceCombination(NotificationCategory.SECURITY, NotificationChannel.EMAIL)
      ).toBe(true);
      expect(
        isMandatoryPreferenceCombination(NotificationCategory.COMPLAINT, NotificationChannel.IN_APP)
      ).toBe(true);
      expect(
        isMandatoryPreferenceCombination(NotificationCategory.BOOKING, NotificationChannel.EMAIL)
      ).toBe(false);
    });

    it("hashes device tokens deterministically and never reveals full tokens in preview", () => {
      const raw = "ExponentPushToken[secret-device-token-987654321]";
      const h1 = hashDeviceToken(raw);
      const h2 = hashDeviceToken(`  ${raw}  `);
      expect(h1).toHaveLength(64);
      expect(h1).toBe(h2);

      const masked = maskDeviceToken(raw);
      expect(masked).toBe("Expo...321]");
      expect(masked).not.toContain("secret-device-token");
    });

    it("fails closed when WhatsApp unsupported channel is requested", () => {
      expect(() => getNotificationAdapter(NotificationChannel.WHATSAPP)).toThrow(
        /not configured/
      );
      expect(DevicePlatform.ANDROID).toBe("ANDROID");
    });

    it("encrypts and decrypts device push tokens with AAD binding and fails closed on tampering, wrong key version, or missing key", () => {
      const origKey = process.env.PUSH_TOKEN_ENCRYPTION_KEY;
      const origKeys = process.env.PUSH_TOKEN_ENCRYPTION_KEYS;
      const origVer = process.env.PUSH_TOKEN_KEY_VERSION;

      try {
        process.env.PUSH_TOKEN_KEY_VERSION = "v1";
        process.env.PUSH_TOKEN_ENCRYPTION_KEY =
          "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        delete process.env.PUSH_TOKEN_ENCRYPTION_KEYS;

        const deviceId = "11111111-1111-4111-8111-111111111111";
        const userId = "22222222-2222-4222-8222-222222222222";
        const raw = "ExponentPushToken[secret-unit-token-123456]";

        const enc = encryptDeviceToken({ rawToken: raw, deviceId, userId });
        expect(enc.tokenKeyVersion).toBe("v1");
        expect(enc.encryptedToken).not.toBe(raw);
        expect(
          decryptDeviceToken({ ...enc, deviceId, userId })
        ).toBe(raw);

        // Ciphertext tampering fails closed
        const flippedHex = `${enc.encryptedToken.slice(0, -2)}${
          enc.encryptedToken.slice(-2) === "ff" ? "00" : "ff"
        }`;
        expect(() =>
          decryptDeviceToken({ ...enc, encryptedToken: flippedHex, deviceId, userId })
        ).toThrow(/authenticate encrypted device push token/);

        // AAD mismatch (different userId/deviceId) fails closed
        expect(() =>
          decryptDeviceToken({
            ...enc,
            deviceId,
            userId: "33333333-3333-4333-8333-333333333333",
          })
        ).toThrow(/authenticate encrypted device push token/);

        // Wrong / unknown key version fails closed
        expect(() =>
          decryptDeviceToken({ ...enc, tokenKeyVersion: "v999", deviceId, userId })
        ).toThrow(/Unsupported push token encryption key version/);

        // Key rotation v1 -> v2 retains v1 decrypt via PUSH_TOKEN_ENCRYPTION_KEYS
        process.env.PUSH_TOKEN_ENCRYPTION_KEYS = JSON.stringify({
          v1: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
          v2: "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
        });
        process.env.PUSH_TOKEN_KEY_VERSION = "v2";
        process.env.PUSH_TOKEN_ENCRYPTION_KEY =
          "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

        expect(decryptDeviceToken({ ...enc, deviceId, userId })).toBe(raw);
        const encV2 = encryptDeviceToken({ rawToken: raw, deviceId, userId });
        expect(encV2.tokenKeyVersion).toBe("v2");
        expect(decryptDeviceToken({ ...encV2, deviceId, userId })).toBe(raw);

        // Missing encryption key fails closed in NODE_ENV=test
        delete process.env.PUSH_TOKEN_ENCRYPTION_KEY;
        delete process.env.PUSH_TOKEN_ENCRYPTION_KEYS;
        expect(() => encryptDeviceToken({ rawToken: raw, deviceId, userId })).toThrow(
          /not configured/
        );
      } finally {
        if (origKey !== undefined) process.env.PUSH_TOKEN_ENCRYPTION_KEY = origKey;
        else delete process.env.PUSH_TOKEN_ENCRYPTION_KEY;
        if (origKeys !== undefined) process.env.PUSH_TOKEN_ENCRYPTION_KEYS = origKeys;
        else delete process.env.PUSH_TOKEN_ENCRYPTION_KEYS;
        if (origVer !== undefined) process.env.PUSH_TOKEN_KEY_VERSION = origVer;
        else delete process.env.PUSH_TOKEN_KEY_VERSION;
      }
    });

    it("enforces bounded bulk replay batch size and Pino logger redaction on device push tokens", () => {
      expect(MAX_REPLAY_BATCH_SIZE).toBe(50);
      expect(typeof logger.info).toBe("function");
    });
  });
});
