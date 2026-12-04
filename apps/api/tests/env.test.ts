import { describe, it, expect } from "vitest";
import { parseEnv, envSchema } from "../src/config/env";

describe("Environment Configuration & Validation", () => {
  it("should accept valid environment parameters", () => {
    const validConfig = {
      PORT: "8080",
      NODE_ENV: "production",
      API_PREFIX: "/api/v1",
      FRONTEND_URL: "https://kaamconnect.in",
      LOG_LEVEL: "warn",
      DATABASE_URL: "postgresql://custom_user:custom_pass@postgres-host:5432/kaamconnect_prod?schema=public",
      COMPLETION_OTP_SECRET_KEY: "prod-completion-otp-secret-key-32-bytes-minimum!",
      SMS_PROVIDER: "msg91",
    };

    const parsed = parseEnv(validConfig);
    expect(parsed.PORT).toBe(8080);
    expect(parsed.NODE_ENV).toBe("production");
    expect(parsed.API_PREFIX).toBe("/api/v1");
    expect(parsed.FRONTEND_URL).toBe("https://kaamconnect.in");
    expect(parsed.LOG_LEVEL).toBe("warn");
    expect(parsed.DATABASE_URL).toBe("postgresql://custom_user:custom_pass@postgres-host:5432/kaamconnect_prod?schema=public");
  });

  it("should provide safe sensible defaults when values are omitted", () => {
    const parsed = parseEnv({});
    expect(parsed.PORT).toBe(5000);
    expect(parsed.NODE_ENV).toBe("development");
    expect(parsed.API_PREFIX).toBe("/api/v1");
    expect(parsed.FRONTEND_URL).toBe("http://localhost:3000");
    expect(parsed.LOG_LEVEL).toBe("info");
    expect(parsed.DATABASE_URL).toContain("postgresql://");
  });

  it("should reject invalid NODE_ENV values", () => {
    expect(() => {
      parseEnv({ NODE_ENV: "invalid-environment" });
    }).toThrow("[EnvValidationError]");
  });

  it("should reject negative or zero ports", () => {
    expect(() => {
      parseEnv({ PORT: "-50" });
    }).toThrow("[EnvValidationError]");
  });

  it("should reject API_PREFIX that does not begin with /", () => {
    expect(() => {
      parseEnv({ API_PREFIX: "v1/api" });
    }).toThrow("[EnvValidationError]");
  });

  it("should validate DATABASE_URL schema shape and PostgreSQL protocol requirement", () => {
    expect(envSchema.shape).toHaveProperty("DATABASE_URL");

    expect(() => {
      parseEnv({ DATABASE_URL: "mysql://user:pass@localhost:3306/db" });
    }).toThrow("[EnvValidationError]");

    expect(() => {
      parseEnv({ DATABASE_URL: "mongodb://localhost:27017/db" });
    }).toThrow("[EnvValidationError]");
  });
});
