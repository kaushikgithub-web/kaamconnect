import { describe, it, expect } from "vitest";
import { UserRole, UserStatus } from "@prisma/client";
import {
  ARGON2_OPTIONS,
  hashPassword,
  verifyPassword,
  dummyVerifyPassword,
  generateOtp,
  hashOtp,
  verifyOtpHash,
  generateRandomToken,
  hashToken,
} from "../src/utils/crypto";
import { generateAccessToken, verifyAccessToken } from "../src/utils/jwt";
import { AppError } from "../src/types";

describe("Authentication Cryptography & Token Utilities", () => {
  describe("Argon2id Password Hashing", () => {
    it("should hash passwords using Argon2id format with $argon2id$v=19$m=65536,t=3,p=4", async () => {
      const password = "StrongPassword@2026!";
      const hash = await hashPassword(password);

      expect(hash).toBeDefined();
      expect(hash.startsWith("$argon2id$v=19$m=65536,t=3,p=4")).toBe(true);
    });

    it("should generate distinct unique salts for identical passwords", async () => {
      const password = "IdenticalPassword@123";
      const hash1 = await hashPassword(password);
      const hash2 = await hashPassword(password);

      expect(hash1).not.toBe(hash2);
      expect(await verifyPassword(hash1, password)).toBe(true);
      expect(await verifyPassword(hash2, password)).toBe(true);
    });

    it("should reject incorrect passwords", async () => {
      const hash = await hashPassword("CorrectPassword@123");
      const isValid = await verifyPassword(hash, "WrongPassword@123");

      expect(isValid).toBe(false);
    });

    it("should enforce unified Argon2id configuration with memoryCost=65536, timeCost=3, parallelism=4 across all modules", () => {
      expect(ARGON2_OPTIONS.memoryCost).toBe(65536);
      expect(ARGON2_OPTIONS.timeCost).toBe(3);
      expect(ARGON2_OPTIONS.parallelism).toBe(4);
      expect(ARGON2_OPTIONS.hashLength).toBe(32);
    });

    it("should execute dummy verification safely without throwing exceptions", async () => {
      await expect(dummyVerifyPassword("RandomProbe@123")).resolves.not.toThrow();
    });
  });

  describe("OTP Generation & HMAC-SHA256 Hashing", () => {
    it("should generate 6-digit numeric OTPs", () => {
      for (let i = 0; i < 20; i++) {
        const otp = generateOtp();
        expect(otp).toMatch(/^\d{6}$/);
        expect(Number(otp)).toBeGreaterThanOrEqual(100000);
        expect(Number(otp)).toBeLessThanOrEqual(999999);
      }
    });

    it("should generate verifiable HMAC-SHA256 OTP hashes", () => {
      const phone = "9811122334";
      const purpose = "CUSTOMER_REGISTRATION";
      const otp = "482910";

      const hash = hashOtp(otp, phone, purpose);
      expect(hash).toBeDefined();
      expect(hash.length).toBe(64); // 256 bits hex

      expect(verifyOtpHash(otp, phone, purpose, hash)).toBe(true);
      expect(verifyOtpHash("000000", phone, purpose, hash)).toBe(false);
      expect(verifyOtpHash(otp, "9811199999", purpose, hash)).toBe(false);
      expect(verifyOtpHash(otp, phone, "CUSTOMER_LOGIN", hash)).toBe(false);
    });
  });

  describe("Opaque Tokens & One-Way SHA-256 Hashing", () => {
    it("should generate 64-byte high-entropy CSPRNG tokens", () => {
      const token1 = generateRandomToken(64);
      const token2 = generateRandomToken(64);

      expect(token1.length).toBe(128); // 64 bytes in hex
      expect(token1).not.toBe(token2);
    });

    it("should hash tokens deterministically using SHA-256 for zero-plaintext storage", () => {
      const token = generateRandomToken(64);
      const hash1 = hashToken(token);
      const hash2 = hashToken(token);

      expect(hash1).toBe(hash2);
      expect(hash1.length).toBe(64);
      expect(hash1).not.toBe(token);
    });
  });

  describe("JWT Access Token Lifecycle & Verification", () => {
    it("should generate and decode valid 15-minute access JWTs", () => {
      const payload = {
        sub: "018f6c42-8921-789a-b456-7890abcdef12",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "018f6c42-8921-789a-b456-1111abcdef11",
        tokenVersion: 1,
      };

      const token = generateAccessToken(payload);
      expect(typeof token).toBe("string");

      const decoded = verifyAccessToken(token);
      expect(decoded.sub).toBe(payload.sub);
      expect(decoded.role).toBe(payload.role);
      expect(decoded.status).toBe(payload.status);
      expect(decoded.sessionId).toBe(payload.sessionId);
      expect(decoded.tokenVersion).toBe(payload.tokenVersion);
      expect(decoded.iss).toBe("kaamconnect-auth-service");
      expect(decoded.aud).toBe("kaamconnect-api");
      expect(decoded.exp - decoded.iat).toBe(900); // 15 mins
    });

    it("should reject tampered or invalid JWT signatures", () => {
      const payload = {
        sub: "018f6c42-8921-789a-b456-7890abcdef12",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "018f6c42-8921-789a-b456-1111abcdef11",
        tokenVersion: 1,
      };

      const validToken = generateAccessToken(payload);
      const tamperedToken = validToken.substring(0, validToken.length - 5) + "abcde";

      expect(() => verifyAccessToken(tamperedToken)).toThrow(AppError);
    });
  });
});
