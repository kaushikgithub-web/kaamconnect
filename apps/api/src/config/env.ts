import dotenv from "dotenv";
import { z } from "zod";

// Load local .env if present
dotenv.config();

export const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(5000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PREFIX: z
    .string()
    .regex(/^\/[a-zA-Z0-9_\-/]*$/, "API_PREFIX must start with /")
    .default("/api/v1"),
  FRONTEND_URL: z.string().min(1).default("http://localhost:3000"),
  LOG_LEVEL: z
    .enum(["trace", "debug", "info", "warn", "error", "fatal"])
    .default("info"),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  TRUST_PROXY: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .default(false)
    .transform((val) => val === true || val === "true" || val === "1"),
  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required")
    .refine(
      (url) => url.startsWith("postgresql://") || url.startsWith("postgres://"),
      "DATABASE_URL must be a valid PostgreSQL connection string starting with postgresql:// or postgres://"
    )
    .default("postgresql://postgres:postgres@localhost:5432/kaamconnect_dev?schema=public"),
  
  // Authentication & Security (Batch 2B)
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, "JWT_ACCESS_SECRET must be at least 32 characters for security")
    .default("kaamconnect-dev-access-secret-32-chars-minimum-key!"),
  OTP_SECRET_KEY: z
    .string()
    .min(16, "OTP_SECRET_KEY must be at least 16 characters for HMAC-SHA256")
    .default("kaamconnect-dev-otp-secret-key-16!"),
  ACCESS_TOKEN_EXPIRES_IN: z.string().default("15m"),
  REFRESH_TOKEN_EXPIRES_IN_DAYS: z.coerce.number().int().positive().default(7),
  REFRESH_TOKEN_REMEMBER_DAYS: z.coerce.number().int().positive().default(30),
  OTP_EXPIRES_IN_MINUTES: z.coerce.number().int().positive().default(10),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().positive().default(60),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  OTP_MAX_RESENDS: z.coerce.number().int().positive().default(3),
  COMPLETION_OTP_SECRET_KEY: z
    .string()
    .min(32, "COMPLETION_OTP_SECRET_KEY must be at least 32 characters for HMAC-SHA256")
    .default("kaamconnect-dev-completion-otp-secret-32-chars!!"),
  COMPLETION_OTP_EXPIRES_IN_MINUTES: z.coerce.number().int().positive().default(5),
  COMPLETION_OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().positive().default(60),
  COMPLETION_OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  COMPLETION_OTP_MAX_RESENDS: z.coerce.number().int().positive().default(3),
  COMPLAINT_SUBMISSION_WINDOW_DAYS: z.coerce.number().int().positive().default(14),
  AUTH_COOKIE_NAME: z.string().default("kc_refresh_token"),
  AUTH_COOKIE_DOMAIN: z.string().optional(),
  SMS_PROVIDER: z.enum(["mock", "fast2sms", "msg91", "twilio"]).default("mock"),

  // Payment Gateway & Webhooks (Batch 2D-H)
  PAYMENT_GATEWAY_PROVIDER: z.enum(["mock", "razorpay"]).default("mock"),
  PAYMENT_WEBHOOK_SECRET: z
    .string()
    .min(32, "PAYMENT_WEBHOOK_SECRET must be at least 32 characters for HMAC verification")
    .default("kaamconnect-dev-payment-webhook-secret-32!!"),

  // Admin Authentication & MFA (Batch 2D-B2)
  ADMIN_JWT_ACCESS_SECRET: z
    .string()
    .min(32, "ADMIN_JWT_ACCESS_SECRET must be at least 32 characters for security")
    .default("kaamconnect-dev-admin-access-secret-32-chars-min!"),
  ADMIN_JWT_MFA_SECRET: z
    .string()
    .min(32, "ADMIN_JWT_MFA_SECRET must be at least 32 characters for security")
    .default("kaamconnect-dev-admin-mfa-secret-32-chars-minimum!"),
  ADMIN_TOTP_ENCRYPTION_KEY: z
    .string()
    .min(32, "ADMIN_TOTP_ENCRYPTION_KEY must be at least 32 characters")
    .default("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
  ADMIN_TOTP_KEY_VERSION: z.string().min(1).max(50).default("v1"),
  ADMIN_TOTP_ENCRYPTION_KEYS: z.string().optional(),
  ADMIN_OUTBOX_ENCRYPTION_KEY: z
    .string()
    .min(32, "ADMIN_OUTBOX_ENCRYPTION_KEY must be at least 32 characters")
    .default("fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"),
  ADMIN_OUTBOX_KEY_VERSION: z.string().min(1).max(50).default("v1"),
  ADMIN_OUTBOX_ENCRYPTION_KEYS: z.string().optional(),
  PUSH_TOKEN_ENCRYPTION_KEY: z.string().min(32).optional(),
  PUSH_TOKEN_KEY_VERSION: z.string().min(1).max(50).default("v1"),
  PUSH_TOKEN_ENCRYPTION_KEYS: z.string().optional(),
  ADMIN_ACCESS_TOKEN_EXPIRES_IN: z.string().default("10m"),
  ADMIN_REFRESH_TOKEN_EXPIRES_IN_HOURS: z.coerce.number().int().positive().default(8),
  ADMIN_REFRESH_COOKIE_NAME: z.string().default("kaamconnect_admin_refresh_dev"),
  EMAIL_PROVIDER: z.enum(["mock"]).default("mock"),
  ADMIN_FRONTEND_URL: z.string().optional(),

  // Storage & Ingestion (Batch 2C-C)
  STORAGE_PROVIDER: z.enum(["memory", "local", "s3"]).default("memory"),
  STORAGE_BUCKET_NAME: z.string().default("assets"),
  STORAGE_REGION: z.string().default("ap-south-1"),
  STORAGE_ENDPOINT: z.string().optional(),
  STORAGE_ENABLE_ACL: z
    .preprocess((val) => val === "true" || val === true, z.boolean())
    .default(false),
  KYC_DOCUMENT_MAX_SIZE_BYTES: z.coerce.number().int().positive().default(5242880), // 5 MB
  KYC_DOCUMENT_MIN_SIZE_BYTES: z.coerce.number().int().positive().default(20480),   // 20 KB
  PRESIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().default(900),       // 15 minutes
  MALWARE_SCANNER_PROVIDER: z.enum(["mock", "clamav"]).default("mock"),
  CLAMAV_HOST: z.string().default("localhost"),
  CLAMAV_PORT: z.coerce.number().int().positive().default(3310),
  CLAMAV_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),

  // Neon Services Configuration
  DATABASE_URL_UNPOOLED: z.string().optional(),
  NEON_BRANCH: z.string().optional(),
  NEON_BRANCH_ID: z.string().optional(),
  NEON_FUNCTION_HOST_SUFFIX: z.string().optional(),
  NEON_AUTH_BASE_URL: z.string().optional(),
  NEON_AUTH_JWKS_URL: z.string().optional(),
  NEON_REALTIME_URL: z.string().optional(),
  NEON_REALTIME_SECRET: z.string().optional(),
  NEON_AI_GATEWAY_TOKEN: z.string().optional(),
  NEON_AI_GATEWAY_BASE_URL: z.string().optional(),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  AWS_ENDPOINT_URL_S3: z.string().optional(),
  AWS_REGION: z.string().optional(),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function parseEnv(rawEnv: Record<string, unknown> = process.env): EnvConfig {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const formattedErrors = result.error.format();
    throw new Error(
      `[EnvValidationError] Invalid backend configuration:\n${JSON.stringify(
        formattedErrors,
        null,
        2
      )}`
    );
  }
  if (result.data.NODE_ENV === "production") {
    if (
      !rawEnv.COMPLETION_OTP_SECRET_KEY ||
      result.data.COMPLETION_OTP_SECRET_KEY.startsWith("kaamconnect-dev-")
    ) {
      throw new Error(
        "[EnvValidationError] COMPLETION_OTP_SECRET_KEY must be explicitly configured with a production secret in production."
      );
    }
    if (result.data.SMS_PROVIDER === "mock") {
      throw new Error(
        "[EnvValidationError] Mock SMS_PROVIDER is strictly forbidden in production."
      );
    }
  }
  return result.data;
}

export const env = parseEnv(process.env);
