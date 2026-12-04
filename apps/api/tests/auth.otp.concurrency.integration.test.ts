import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { PrismaClient, UserRole, UserStatus } from "@prisma/client";
import { createApp } from "../src/app";

const app = createApp();
const realPrisma = new PrismaClient();

describe("PostgreSQL Integration: Atomic OTP Daily-Limit Concurrency Protection", () => {
  const cleanPhone1 = "9900011001"; // First-ever request, 0 rows in DB
  const cleanPhone2 = "9900011002"; // Multi-IP concurrency
  const cleanPhone3 = "9900011003"; // Cross-purpose concurrency

  const allTestPhones = [cleanPhone1, cleanPhone2, cleanPhone3];

  let pgVersion = "";

  beforeAll(async () => {
    // 1. Verify live connection to real PostgreSQL server
    const versionResult = await realPrisma.$queryRawUnsafe<Array<{ version: string }>>(
      "SELECT version()"
    );
    pgVersion = versionResult[0]?.version || "Unknown";
    expect(pgVersion.toLowerCase()).toContain("postgresql");

    // 2. Clean up any previous test data
    await realPrisma.otpChallenge.deleteMany({
      where: { phone: { in: allTestPhones } },
    });
    await realPrisma.customerProfile.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await realPrisma.refreshToken.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await realPrisma.user.deleteMany({
      where: { phone: { in: allTestPhones } },
    });
  });

  afterAll(async () => {
    // Clean up test data after execution
    await realPrisma.otpChallenge.deleteMany({
      where: { phone: { in: allTestPhones } },
    });
    await realPrisma.customerProfile.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await realPrisma.refreshToken.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await realPrisma.user.deleteMany({
      where: { phone: { in: allTestPhones } },
    });
    await realPrisma.$disconnect();
  });

  it("should confirm running against real PostgreSQL server (15+)", () => {
    expect(pgVersion).toMatch(/PostgreSQL (1[5-9]|[2-9][0-9])/);
  });

  it("concurrency: first-ever OTP request for a brand-new phone number (0 rows) with 6 simultaneous requests", async () => {
    // Verify 0 rows exist initially
    const initialCount = await realPrisma.otpChallenge.count({
      where: { phone: cleanPhone1 },
    });
    expect(initialCount).toBe(0);

    // Launch 6 simultaneous registration requests
    const promises = Array.from({ length: 6 }, (_, i) =>
      request(app)
        .post("/api/v1/auth/register")
        .send({
          fullName: `Concurrency User ${i}`,
          phone: cleanPhone1,
          password: "SecurePassword@2026",
          email: `concurrency${i}_${Date.now()}@example.com`,
        })
    );

    const responses = await Promise.all(promises);
    const statuses = responses.map((r) => r.status);
    const successCount = statuses.filter((s) => s === 201).length;
    const rateLimitedCount = statuses.filter((s) => s === 429).length;

    // EXACTLY 5 reservations succeed, EXACTLY 1 is rejected with 429
    expect(successCount).toBe(5);
    expect(rateLimitedCount).toBe(1);

    const rateLimitedRes = responses.find((r) => r.status === 429);
    expect(rateLimitedRes?.body.error.code).toBe("OTP_DAILY_LIMIT_EXCEEDED");

    // Verify exactly 5 reservations exist in the real database
    const dbChallenges = await realPrisma.otpChallenge.findMany({
      where: { phone: cleanPhone1 },
    });
    expect(dbChallenges.length).toBe(5);
  });

  it("concurrency: 6 simultaneous requests across different IP addresses cannot exceed 5 reservations", async () => {
    // Launch 6 simultaneous requests with distinct client IP addresses
    const simulatedIps = [
      "10.0.1.10",
      "10.0.1.11",
      "10.0.1.12",
      "10.0.1.13",
      "10.0.1.14",
      "10.0.1.15",
    ];

    const promises = simulatedIps.map((ip, i) =>
      request(app)
        .post("/api/v1/auth/register")
        .set("X-Forwarded-For", ip)
        .send({
          fullName: `IP User ${i}`,
          phone: cleanPhone2,
          password: "SecurePassword@2026",
          email: `ip_concurrency${i}_${Date.now()}@example.com`,
        })
    );

    const responses = await Promise.all(promises);
    const statuses = responses.map((r) => r.status);
    const successCount = statuses.filter((s) => s === 201).length;
    const rateLimitedCount = statuses.filter((s) => s === 429).length;

    // IP spoofing/different IPs cannot bypass the daily phone quota
    expect(successCount).toBe(5);
    expect(rateLimitedCount).toBe(1);

    const limited = responses.find((r) => r.status === 429);
    expect(limited?.body.error.code).toBe("OTP_DAILY_LIMIT_EXCEEDED");

    const countInDb = await realPrisma.otpChallenge.count({
      where: { phone: cleanPhone2 },
    });
    expect(countInDb).toBe(5);
  });

  it("concurrency: all OTP purposes share the exact same daily 5-reservation limit", async () => {
    // Pre-create an active user for cleanPhone3 to support forgot-password
    await realPrisma.user.create({
      data: {
        phone: cleanPhone3,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
        passwordHash: "$argon2id$v=19$m=65536,t=3,p=4$dummyhash",
        customerProfile: {
          create: {
            fullName: "Cross Purpose User",
            preferredLanguage: "en",
          },
        },
      },
    });

    // Launch 6 simultaneous requests mixing different OTP purposes:
    // - 2 forgot-password requests (CUSTOMER_PASSWORD_RESET)
    // - 2 passwordless login requests (CUSTOMER_LOGIN)
    // - 2 registration/resend requests
    const promises = [
      request(app).post("/api/v1/auth/forgot-password").send({ phone: cleanPhone3 }),
      request(app).post("/api/v1/auth/forgot-password").send({ phone: cleanPhone3 }),
      request(app).post("/api/v1/auth/login/otp-request").send({ phone: cleanPhone3 }),
      request(app).post("/api/v1/auth/login/otp-request").send({ phone: cleanPhone3 }),
      request(app).post("/api/v1/auth/forgot-password").send({ phone: cleanPhone3 }),
      request(app).post("/api/v1/auth/login/otp-request").send({ phone: cleanPhone3 }),
    ];

    const responses = await Promise.all(promises);
    const statuses = responses.map((r) => r.status);
    const successCount = statuses.filter((s) => s === 200).length;
    const rateLimitedCount = statuses.filter((s) => s === 429).length;

    // Across all OTP purposes combined, exactly 5 reservations succeed, exactly 1 gets 429
    expect(successCount).toBe(5);
    expect(rateLimitedCount).toBe(1);

    const totalCreatedInDb = await realPrisma.otpChallenge.count({
      where: { phone: cleanPhone3 },
    });
    expect(totalCreatedInDb).toBe(5);
  });
});
