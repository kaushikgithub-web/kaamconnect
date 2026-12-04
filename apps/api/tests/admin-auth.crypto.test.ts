import { describe, it, expect, afterEach } from "vitest";
import { AdminRole, UserRole, UserStatus } from "@prisma/client";
import { env } from "../src/config/env";
import {
  buildTotpUri,
  decodeBase32,
  decryptTotpSecret,
  encodeBase32,
  encryptTotpSecret,
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpSecret,
  verifyRecoveryCode,
  verifyTotpCode,
} from "../src/utils/totp";
import {
  generateAccessToken,
  signAdminAccessToken,
  signAdminChallengeToken,
  verifyAccessToken,
  verifyAdminAccessToken,
  verifyAdminChallengeToken,
} from "../src/utils/jwt";

describe("Admin Authentication Cryptography, TOTP & JWT Utilities", () => {
  describe("Base32 & RFC 6238 TOTP", () => {
    it("should round-trip Base32 encoding/decoding", () => {
      const input = Buffer.from("12345678901234567890", "ascii");
      const encoded = encodeBase32(input);
      expect(encoded).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
      expect(decodeBase32(encoded).equals(input)).toBe(true);
    });

    it("should match RFC 6238 SHA-1 test vector at T=59s (step 1)", () => {
      // RFC 6238 Appendix B: secret = "12345678901234567890", time = 59s -> step = 1 -> 94287082 (8 digits) -> last 6 digits = 287082
      const secretBase32 = encodeBase32(Buffer.from("12345678901234567890", "ascii"));
      const code = generateTotpCode(secretBase32, 1);
      expect(code).toBe("287082");
    });

    it("should verify valid TOTP code within window and reject replay of same or older step", () => {
      const secret = generateTotpSecret();
      const nowMs = 1_700_000_010_000;
      const step = Math.floor(nowMs / 1000 / 30);
      const code = generateTotpCode(secret, step);

      const firstCheck = verifyTotpCode(secret, code, { window: 1, nowMs });
      expect(firstCheck.valid).toBe(true);
      expect(firstCheck.step).toBe(BigInt(step));

      // Replay within the same step must be rejected
      const replayCheck = verifyTotpCode(secret, code, {
        window: 1,
        nowMs,
        lastUsedStep: firstCheck.step,
      });
      expect(replayCheck.valid).toBe(false);
    });

    it("should build valid otpauth:// URI", () => {
      const uri = buildTotpUri({
        secretBase32: "JBSWY3DPEHPK3PXP",
        email: "admin@kaamconnect.com",
      });
      expect(uri.startsWith("otpauth://totp/")).toBe(true);
      expect(uri).toContain("secret=JBSWY3DPEHPK3PXP");
      expect(uri).toContain("algorithm=SHA1");
      expect(uri).toContain("digits=6");
      expect(uri).toContain("period=30");
    });
  });

  describe("AES-256-GCM TOTP Secret Encryption", () => {
    it("should encrypt and decrypt a TOTP secret cleanly", () => {
      const secret = generateTotpSecret();
      const encrypted = encryptTotpSecret(secret);

      expect(encrypted.encrypted).toBeTruthy();
      expect(encrypted.iv).toHaveLength(24); // 12 bytes hex
      expect(encrypted.authTag).toHaveLength(32); // 16 bytes hex
      expect(encrypted.keyVersion).toBe("v1");

      const decrypted = decryptTotpSecret(encrypted);
      expect(decrypted).toBe(secret);
    });

    it("should fail decryption if authTag or ciphertext is tampered with", () => {
      const secret = generateTotpSecret();
      const encrypted = encryptTotpSecret(secret);
      const tamperedTag =
        (encrypted.authTag[0] === "a" ? "b" : "a") + encrypted.authTag.slice(1);

      expect(() =>
        decryptTotpSecret({
          ...encrypted,
          authTag: tamperedTag,
        })
      ).toThrow();

      const tamperedCipher =
        (encrypted.encrypted[0] === "0" ? "1" : "0") + encrypted.encrypted.slice(1);
      expect(() =>
        decryptTotpSecret({
          ...encrypted,
          encrypted: tamperedCipher,
        })
      ).toThrow();
    });

    it("should validate keyVersion strictly, support rotated keys, and reject missing/unknown/wrong versions", () => {
      const originalKeys = env.ADMIN_TOTP_ENCRYPTION_KEYS;
      const originalActiveKey = env.ADMIN_TOTP_ENCRYPTION_KEY;
      const originalActiveVer = env.ADMIN_TOTP_KEY_VERSION;

      try {
        env.ADMIN_TOTP_ENCRYPTION_KEYS = JSON.stringify({
          v1: "1111111111111111111111111111111111111111111111111111111111111111",
          v2: "2222222222222222222222222222222222222222222222222222222222222222",
        });
        env.ADMIN_TOTP_KEY_VERSION = "v2";
        env.ADMIN_TOTP_ENCRYPTION_KEY =
          "2222222222222222222222222222222222222222222222222222222222222222";

        const secret = generateTotpSecret();
        const encV1 = encryptTotpSecret(secret, "v1");
        const encV2 = encryptTotpSecret(secret);

        expect(encV2.keyVersion).toBe("v2");
        // Both previous (v1) and current (v2) decrypt cleanly when registered
        expect(decryptTotpSecret(encV1)).toBe(secret);
        expect(decryptTotpSecret(encV2)).toBe(secret);

        // Wrong keyVersion (v2 key used on v1 ciphertext) must fail, never fall back
        expect(() => decryptTotpSecret({ ...encV1, keyVersion: "v2" })).toThrow();

        // Unknown version must fail
        expect(() => decryptTotpSecret({ ...encV2, keyVersion: "v99" })).toThrow(/Unsupported/);

        // Missing version must fail
        expect(() => decryptTotpSecret({ ...encV2, keyVersion: "" })).toThrow(/Missing/);
      } finally {
        env.ADMIN_TOTP_ENCRYPTION_KEYS = originalKeys;
        env.ADMIN_TOTP_ENCRYPTION_KEY = originalActiveKey;
        env.ADMIN_TOTP_KEY_VERSION = originalActiveVer;
      }
    });
  });

  describe("Recovery Codes", () => {
    it("should generate 10 formatted recovery codes and verify them with Argon2id", async () => {
      const { plaintextCodes, codeHashes } = await generateRecoveryCodes(10);
      expect(plaintextCodes).toHaveLength(10);
      expect(codeHashes).toHaveLength(10);

      for (const code of plaintextCodes) {
        expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      }

      // Verify case-insensitive / dash-stripped verification
      expect(await verifyRecoveryCode(codeHashes[0], plaintextCodes[0])).toBe(true);
      expect(
        await verifyRecoveryCode(codeHashes[0], plaintextCodes[0].toLowerCase().replace(/-/g, ""))
      ).toBe(true);
      expect(await verifyRecoveryCode(codeHashes[0], "ZZZZ-ZZZZ-ZZZZ")).toBe(false);
    });
  });

  describe("Admin JWT Domain Separation", () => {
    it("should sign and verify admin access tokens with <= 600s lifetime", () => {
      const token = signAdminAccessToken({
        sub: "user-1",
        adminProfileId: "admin-1",
        role: AdminRole.SUPER_ADMIN,
        sessionId: "sess-1",
        tokenVersion: 1,
        aal: "AAL2",
      });

      const decoded = verifyAdminAccessToken(token);
      expect(decoded.sub).toBe("user-1");
      expect(decoded.role).toBe(AdminRole.SUPER_ADMIN);
      expect(decoded.exp - decoded.iat).toBe(600);
    });

    it("should reject customer JWTs on admin verifier and admin JWTs on customer verifier", () => {
      const customerToken = generateAccessToken({
        sub: "cust-1",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-c1",
        tokenVersion: 1,
      });

      const adminToken = signAdminAccessToken({
        sub: "adm-1",
        adminProfileId: "prof-1",
        role: AdminRole.KYC_REVIEWER,
        sessionId: "sess-a1",
        tokenVersion: 1,
        aal: "AAL2",
      });

      expect(() => verifyAdminAccessToken(customerToken)).toThrow();
      expect(() => verifyAccessToken(adminToken)).toThrow();
    });

    it("should enforce exact challenge tokenType", () => {
      const enrollment = signAdminChallengeToken({
        sub: "u-1",
        adminProfileId: "p-1",
        tokenType: "admin_mfa_enrollment",
      });

      expect(verifyAdminChallengeToken(enrollment.token, "admin_mfa_enrollment").jti).toBe(
        enrollment.jti
      );
      expect(() =>
        verifyAdminChallengeToken(enrollment.token, "admin_mfa_challenge")
      ).toThrow();
    });
  });
});
