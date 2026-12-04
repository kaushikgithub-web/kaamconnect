import { describe, it, expect, vi } from "vitest";
import pino from "pino";
import { MockSmsProvider } from "../src/services/sms/mock.provider";
import { OtpPurpose } from "@prisma/client";

describe("OTP Security: Zero Plaintext Log Leakage", () => {
  it("should verify Pino redacts otp, req.body.otp, and otpHash from output logs", () => {
    let capturedLog = "";
    const testLogger = pino(
      {
        level: "info",
        redact: {
          paths: [
            "req.body.otp",
            "req.body.password",
            "otp",
            "otpHash",
            "password",
          ],
          censor: "[REDACTED]",
        },
      },
      {
        write: (msg: string) => {
          capturedLog += msg;
        },
      }
    );

    const secretOtp = "849201";
    const secretHash = "a3f5c9e2d1b0";

    testLogger.info(
      {
        phone: "9876543210",
        otp: secretOtp,
        otpHash: secretHash,
        req: {
          body: {
            otp: secretOtp,
            password: "MySecretPassword123!",
          },
        },
      },
      "OTP dispatch and verification event"
    );

    // Verify plaintext OTP is NEVER leaked into the log output
    expect(capturedLog).not.toContain(secretOtp);
    expect(capturedLog).not.toContain(secretHash);
    expect(capturedLog).not.toContain("MySecretPassword123!");

    // Verify redaction censor is present
    expect(capturedLog).toContain("[REDACTED]");
  });

  it("should verify MockSmsProvider does not log OTP to console or stdout", async () => {
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const consoleInfoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const provider = new MockSmsProvider();
      const testOtp = "998877";

      const result = await provider.sendOtp({
        phone: "9812345678",
        otp: testOtp,
        purpose: OtpPurpose.CUSTOMER_REGISTRATION,
      });

      expect(result.success).toBe(true);

      // Verify no console method was called containing the plaintext OTP
      [consoleLogSpy, consoleInfoSpy, consoleWarnSpy, consoleErrorSpy].forEach(
        (spy) => {
          spy.mock.calls.forEach((args) => {
            const joined = args.map(String).join(" ");
            expect(joined).not.toContain(testOtp);
          });
        }
      );
    } finally {
      consoleLogSpy.mockRestore();
      consoleInfoSpy.mockRestore();
      consoleWarnSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    }
  });

  it("should ensure mock SMS provider is strictly prohibited in production", () => {
    const origEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";

    try {
      expect(() => new MockSmsProvider()).toThrow(/SecurityFatal/);
    } finally {
      process.env.NODE_ENV = origEnv;
    }
  });
});
