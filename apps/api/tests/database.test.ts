import { describe, it, expect } from "vitest";
import { Prisma } from "@prisma/client";
import { sanitizeDatabaseUrl, checkDatabaseHealth, connectDatabase, disconnectDatabase } from "../src/config/database";
import { prisma } from "../src/lib/prisma";

describe("Database Foundation & Prisma Configuration", () => {
  it("should sanitize database URLs and redact sensitive passwords", () => {
    const rawUrl = "postgresql://kaam_admin:superSecretPassword123@db.internal.net:5432/kaamconnect?schema=public";
    const sanitized = sanitizeDatabaseUrl(rawUrl);

    expect(sanitized).not.toContain("superSecretPassword123");
    expect(sanitized).toBe("postgresql://kaam_admin:****@db.internal.net:5432/kaamconnect?schema=public");
  });

  it("should handle already-sanitized or malformed URLs safely", () => {
    expect(sanitizeDatabaseUrl("invalid_uri")).toBe("invalid_uri");
    expect(sanitizeDatabaseUrl("postgresql://localhost:5432/db")).toBe("postgresql://localhost:5432/db");
  });

  it("should export a configured PrismaClient singleton with all Batch 1A domain models", () => {
    expect(prisma).toBeDefined();
    // Verify core identity models are registered on the generated client
    expect(prisma.user).toBeDefined();
    expect(prisma.customerProfile).toBeDefined();
    expect(prisma.providerProfile).toBeDefined();
    expect(prisma.refreshToken).toBeDefined();
    expect(prisma.otpChallenge).toBeDefined();
    expect(prisma.address).toBeDefined();

    // Verify catalogue models
    expect(prisma.cityHub).toBeDefined();
    expect(prisma.serviceArea).toBeDefined();
    expect(prisma.serviceCategory).toBeDefined();
    expect(prisma.service).toBeDefined();

    // Verify booking models
    expect(prisma.booking).toBeDefined();
    expect(prisma.bookingPhoto).toBeDefined();
    expect(prisma.bookingStatusHistory).toBeDefined();
    expect(prisma.providerAssignment).toBeDefined();
    expect(prisma.quotation).toBeDefined();
    expect(prisma.quotationItem).toBeDefined();
    expect(prisma.bookingCancellation).toBeDefined();

    // Verify finance models
    expect(prisma.payment).toBeDefined();
    expect(prisma.refund).toBeDefined();
    expect(prisma.commission).toBeDefined();
    expect(prisma.settlement).toBeDefined();
    expect(prisma.coupon).toBeDefined();

    // Verify governance & support models
    expect(prisma.review).toBeDefined();
    expect(prisma.complaint).toBeDefined();
    expect(prisma.notification).toBeDefined();
    expect(prisma.adminActivityLog).toBeDefined();
  });

  it("should configure models with explicit UUIDv7 default generator", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const models = (Prisma as any).dmmf.datamodel.models;
    const userModel = models.find((m: { name: string }) => m.name === "User");
    const idField = userModel.fields.find((f: { name: string }) => f.name === "id");

    // Confirms Prisma 6.4.1 schema parsed @default(uuid(7))
    expect(idField.default).toEqual({ name: "uuid", args: [7] });

    // Verify booking model also uses uuid(7)
    const bookingModel = models.find((m: { name: string }) => m.name === "Booking");
    const bookingIdField = bookingModel.fields.find((f: { name: string }) => f.name === "id");
    expect(bookingIdField.default).toEqual({ name: "uuid", args: [7] });
  });

  it("should verify hardened OTP security and commission rate override fields in schema DMMF", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const models = (Prisma as any).dmmf.datamodel.models;
    const bookingModel = models.find((m: { name: string }) => m.name === "Booking");
    const fieldNames = bookingModel.fields.map((f: { name: string }) => f.name);

    expect(fieldNames).toContain("startOtpHash");
    expect(fieldNames).toContain("endOtpHash");
    expect(fieldNames).toContain("startOtpExpiresAt");
    expect(fieldNames).toContain("endOtpExpiresAt");
    expect(fieldNames).toContain("startOtpAttempts");
    expect(fieldNames).toContain("endOtpAttempts");
    expect(fieldNames).toContain("maxOtpAttempts");
    expect(fieldNames).toContain("isStartOtpVerified");
    expect(fieldNames).toContain("isEndOtpVerified");

    // Verify Service custom commission rate override field
    const serviceModel = models.find((m: { name: string }) => m.name === "Service");
    const serviceFieldNames = serviceModel.fields.map((f: { name: string }) => f.name);
    expect(serviceFieldNames).toContain("customCommissionRatePercent");
  });

  it("should configure neutral platform fees and dedicated CommissionStatus lifecycle", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dmmf = (Prisma as any).dmmf.datamodel;
    const models = dmmf.models;
    const enums = dmmf.enums;

    // Verify CommissionStatus enum exists and contains decoupled lifecycle states
    const commissionStatusEnum = enums.find((e: { name: string }) => e.name === "CommissionStatus");
    expect(commissionStatusEnum).toBeDefined();
    const statusValues = commissionStatusEnum.values.map((v: { name: string }) => v.name);
    expect(statusValues).toEqual([
      "CALCULATED",
      "PENDING",
      "ELIGIBLE_FOR_SETTLEMENT",
      "SETTLED",
      "CANCELLED",
      "REFUNDED",
    ]);

    // Verify Commission model uses CommissionStatus and neutral 0.00 platform fee default
    const commissionModel = models.find((m: { name: string }) => m.name === "Commission");
    const commissionStatusField = commissionModel.fields.find((f: { name: string }) => f.name === "status");
    expect(commissionStatusField.type).toBe("CommissionStatus");
    expect(commissionStatusField.default).toBe("CALCULATED");

    const commissionFeeField = commissionModel.fields.find((f: { name: string }) => f.name === "platformFee");
    expect(Number(commissionFeeField.default)).toBe(0);

    // Verify Booking model platformFee has neutral 0.00 default (not unapproved hardcoded ₹29)
    const bookingModel = models.find((m: { name: string }) => m.name === "Booking");
    const bookingFeeField = bookingModel.fields.find((f: { name: string }) => f.name === "platformFee");
    expect(Number(bookingFeeField.default)).toBe(0);

    // Verify ServiceCategory model has configurable optional platformFee
    const categoryModel = models.find((m: { name: string }) => m.name === "ServiceCategory");
    const categoryFeeField = categoryModel.fields.find((f: { name: string }) => f.name === "platformFee");
    expect(categoryFeeField).toBeDefined();
    expect(categoryFeeField.isRequired).toBe(false);
  });

  it("should report database health status safely without unhandled exceptions when offline", async () => {
    // When no PostgreSQL instance is running, checkDatabaseHealth returns connected: false
    const health = await checkDatabaseHealth();
    expect(health).toHaveProperty("connected");
    expect(health).toHaveProperty("latencyMs");
    expect(typeof health.latencyMs).toBe("number");
    if (!health.connected) {
      expect(health.error).toBeDefined();
    }
  });

  it("should attempt connection gracefully without throwing fatal errors", async () => {
    const isConnected = await connectDatabase();
    expect(typeof isConnected).toBe("boolean");
  });

  it("should disconnect cleanly without throwing errors", async () => {
    await expect(disconnectDatabase()).resolves.not.toThrow();
  });
});
