import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import { UserRole, UserStatus, OtpPurpose } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { mockSmsProvider, MockSmsProvider } from "../src/services/sms/mock.provider";
import { getSmsProvider } from "../src/services/sms";
import { hashPassword, hashToken, generateRandomToken } from "../src/utils/crypto";
import { generateAccessToken } from "../src/utils/jwt";
import { getAuthCookieName, setRefreshTokenCookie, clearRefreshTokenCookie } from "../src/controllers/auth.controller";

const app = createApp();

describe("Customer Authentication & Authorization API Endpoints", () => {
  // In-memory test store
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let users: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let customerProfiles: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let otpChallenges: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let refreshTokens: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let addresses: any[] = [];

  beforeEach(() => {
    users = [];
    customerProfiles = [];
    otpChallenges = [];
    refreshTokens = [];
    addresses = [];
    mockSmsProvider.clearSentRecords();

    // Mock prisma.$transaction to execute callback with prisma
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma, "$transaction").mockImplementation(async (arg: any) => {
      if (Array.isArray(arg)) {
        return Promise.all(arg);
      }
      return arg(prisma);
    });

    // Mock prisma.user
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.user, "findUnique").mockImplementation(async (args: any) => {
      let found = null;
      if (args.where.phone) {
        found = users.find((u) => u.phone === args.where.phone);
      } else if (args.where.id) {
        found = users.find((u) => u.id === args.where.id);
      }
      if (!found) return null;

      const profile = customerProfiles.find((p) => p.userId === found.id);
      return { ...found, customerProfile: profile || null };
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.user, "create").mockImplementation(async (args: any) => {
      const id = args.data.id || `user-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const newUser = {
        id,
        phone: args.data.phone,
        email: args.data.email || null,
        passwordHash: args.data.passwordHash || null,
        role: args.data.role || UserRole.CUSTOMER,
        status: args.data.status || UserStatus.ACTIVE,
        isPhoneVerified: args.data.isPhoneVerified || false,
        isEmailVerified: args.data.isEmailVerified || false,
        failedLoginAttempts: 0,
        lockoutUntil: null,
        lastLoginAt: null,
        lastLoginIp: null,
        tokenVersion: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      };
      users.push(newUser);

      if (args.data.customerProfile?.create) {
        const profile = {
          id: `profile-${Date.now()}`,
          userId: id,
          fullName: args.data.customerProfile.create.fullName,
          preferredLanguage: args.data.customerProfile.create.preferredLanguage || "hi",
          avatarUrl: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        customerProfiles.push(profile);
      }

      return newUser;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.user, "update").mockImplementation(async (args: any) => {
      const idx = users.findIndex((u) => u.id === args.where.id || u.phone === args.where.phone);
      if (idx === -1) throw new Error("User not found");

      const current = users[idx];
      const data = args.data;

      const updated = {
        ...current,
        ...data,
        tokenVersion:
          data.tokenVersion?.increment !== undefined
            ? current.tokenVersion + data.tokenVersion.increment
            : data.tokenVersion ?? current.tokenVersion,
        updatedAt: new Date(),
      };
      users[idx] = updated;

      const profile = customerProfiles.find((p) => p.userId === updated.id);
      return { ...updated, customerProfile: profile || null };
    });

    // Mock prisma.customerProfile
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.customerProfile, "findUnique").mockImplementation(async (args: any) => {
      const profile = customerProfiles.find((p) => p.userId === args.where.userId);
      return profile || null;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.customerProfile, "update").mockImplementation(async (args: any) => {
      const idx = customerProfiles.findIndex((p) => p.userId === args.where.userId);
      if (idx === -1) throw new Error("CustomerProfile not found");
      customerProfiles[idx] = { ...customerProfiles[idx], ...args.data, updatedAt: new Date() };
      return customerProfiles[idx];
    });

    // Mock prisma.otpChallenge
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma, "$executeRaw").mockImplementation(async () => 1);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma, "$queryRaw" as any).mockImplementation(async () => [{ pg_advisory_xact_lock: "" }]);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.otpChallenge, "findMany").mockImplementation(async (args: any) => {
      return otpChallenges.filter((c) => {
        if (args?.where?.phone && c.phone !== args.where.phone) return false;
        if (args?.where?.createdAt?.gte && c.createdAt < args.where.createdAt.gte) return false;
        return true;
      });
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.otpChallenge, "delete").mockImplementation(async (args: any) => {
      const idx = otpChallenges.findIndex((c) => c.id === args.where.id);
      if (idx !== -1) {
        const [deleted] = otpChallenges.splice(idx, 1);
        return deleted;
      }
      return null;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.otpChallenge, "create").mockImplementation(async (args: any) => {
      const challenge = {
        id: `challenge-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        attempts: 0,
        maxAttempts: 5,
        resendCount: 0,
        maxResends: 3,
        isVerified: false,
        ...args.data,
        createdAt: new Date(),
        updatedAt: new Date(),
        lastSentAt: new Date(),
      };
      otpChallenges.push(challenge);
      return challenge;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.otpChallenge, "findFirst").mockImplementation(async (args: any) => {
      const matches = otpChallenges
        .filter((c) => {
          if (args.where.phone && c.phone !== args.where.phone) return false;
          if (args.where.purpose && c.purpose !== args.where.purpose) return false;
          if (args.where.isVerified !== undefined && c.isVerified !== args.where.isVerified) return false;
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

      return matches.length > 0 ? matches[0] : null;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.otpChallenge, "count").mockImplementation(async (args: any) => {
      return otpChallenges.filter((c) => {
        if (args.where.phone && c.phone !== args.where.phone) return false;
        if (args.where.createdAt?.gte && c.createdAt < args.where.createdAt.gte) return false;
        return true;
      }).length;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.otpChallenge, "update").mockImplementation(async (args: any) => {
      const idx = otpChallenges.findIndex((c) => c.id === args.where.id);
      if (idx === -1) throw new Error("Challenge not found");
      const current = otpChallenges[idx];
      const data = args.data;

      const updated = {
        ...current,
        ...data,
        attempts:
          data.attempts?.increment !== undefined
            ? current.attempts + data.attempts.increment
            : data.attempts ?? current.attempts,
        updatedAt: new Date(),
      };
      otpChallenges[idx] = updated;
      return updated;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.otpChallenge, "updateMany").mockImplementation(async (args: any) => {
      let count = 0;
      otpChallenges = otpChallenges.map((c) => {
        let match = true;
        if (args.where.id && c.id !== args.where.id) match = false;
        if (args.where.phone && c.phone !== args.where.phone) match = false;
        if (args.where.isVerified !== undefined && c.isVerified !== args.where.isVerified) match = false;
        if (args.where.attempts?.lt !== undefined && c.attempts >= args.where.attempts.lt) match = false;
        if (args.where.expiresAt?.gt && c.expiresAt <= args.where.expiresAt.gt) match = false;

        if (match) {
          count++;
          return { ...c, ...args.data, updatedAt: new Date() };
        }
        return c;
      });
      return { count };
    });

    // Mock prisma.refreshToken
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.refreshToken, "create").mockImplementation(async (args: any) => {
      const session = {
        id: `session-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        ...args.data,
        isRevoked: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      refreshTokens.push(session);
      return session;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.refreshToken, "findUnique").mockImplementation(async (args: any) => {
      return refreshTokens.find((r) => r.tokenHash === args.where.tokenHash) || null;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.refreshToken, "findFirst").mockImplementation(async (args: any) => {
      return (
        refreshTokens.find((r) => {
          if (args.where.id && r.id !== args.where.id) return false;
          if (args.where.userId && r.userId !== args.where.userId) return false;
          return true;
        }) || null
      );
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.refreshToken, "findMany").mockImplementation(async (args: any) => {
      return refreshTokens.filter((r) => {
        if (args.where.userId && r.userId !== args.where.userId) return false;
        if (args.where.isRevoked !== undefined && r.isRevoked !== args.where.isRevoked) return false;
        return true;
      });
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.refreshToken, "update").mockImplementation(async (args: any) => {
      const idx = refreshTokens.findIndex((r) => r.id === args.where.id);
      if (idx === -1) throw new Error("Session not found");
      refreshTokens[idx] = { ...refreshTokens[idx], ...args.data, updatedAt: new Date() };
      return refreshTokens[idx];
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.refreshToken, "updateMany").mockImplementation(async (args: any) => {
      let count = 0;
      refreshTokens = refreshTokens.map((r) => {
        let match = true;
        if (args.where.id && r.id !== args.where.id) match = false;
        if (args.where.tokenHash && r.tokenHash !== args.where.tokenHash) match = false;
        if (args.where.userId && r.userId !== args.where.userId) match = false;
        if (args.where.familyId && r.familyId !== args.where.familyId) match = false;
        if (args.where.isRevoked !== undefined && r.isRevoked !== args.where.isRevoked) match = false;

        if (match) {
          count++;
          return { ...r, ...args.data, updatedAt: new Date() };
        }
        return r;
      });
      return { count };
    });

    // Mock prisma.address
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.address, "findMany").mockImplementation(async (args: any) => {
      return addresses.filter((a) => a.userId === args.where.userId);
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.address, "create").mockImplementation(async (args: any) => {
      const addr = {
        id: `addr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        ...args.data,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      addresses.push(addr);
      return addr;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.address, "findUnique").mockImplementation(async (args: any) => {
      return addresses.find((a) => a.id === args.where.id) || null;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.address, "delete").mockImplementation(async (args: any) => {
      const idx = addresses.findIndex((a) => a.id === args.where.id);
      if (idx === -1) throw new Error("Address not found");
      const deleted = addresses.splice(idx, 1)[0];
      return deleted;
    });
  });

  // ==========================================
  // 1. REGISTRATION & OTP DISPATCH TESTS
  // ==========================================
  describe("POST /api/v1/auth/register", () => {
    it("should successfully register a new customer and dispatch an OTP", async () => {
      const res = await request(app)
        .post("/api/v1/auth/register")
        .send({
          fullName: "Anand Verma",
          phone: "9876543210",
          password: "StrongPassword@123",
          email: "anand.verma@example.com",
          preferredLanguage: "hi",
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.phone).toBe("9876543210");
      expect(res.body.data.status).toBe(UserStatus.PENDING_VERIFICATION);

      const latestOtp = mockSmsProvider.getLatestOtp("9876543210", OtpPurpose.CUSTOMER_REGISTRATION);
      expect(latestOtp).toBeDefined();
      expect(latestOtp).toMatch(/^\d{6}$/);
    });

    it("should reject registration with invalid Indian phone format", async () => {
      const res = await request(app)
        .post("/api/v1/auth/register")
        .send({
          fullName: "Anand Verma",
          phone: "1234567890", // Invalid prefix
          password: "StrongPassword@123",
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("should prevent duplicate registration for already ACTIVE accounts", async () => {
      users.push({
        id: "existing-user",
        phone: "9876543210",
        status: UserStatus.ACTIVE,
      });

      const res = await request(app)
        .post("/api/v1/auth/register")
        .send({
          fullName: "Anand Verma",
          phone: "9876543210",
          password: "StrongPassword@123",
        });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("PHONE_ALREADY_REGISTERED");
    });

    it("should enforce maximum 5 OTP dispatches per phone per 24 hours (Task 5)", async () => {
      // Simulate 5 existing challenges dispatched in the past 24 hours
      for (let i = 0; i < 5; i++) {
        otpChallenges.push({
          id: `chal-limit-${i}`,
          phone: "9876543210",
          purpose: OtpPurpose.CUSTOMER_REGISTRATION,
          createdAt: new Date(),
        });
      }

      const res = await request(app)
        .post("/api/v1/auth/register")
        .send({
          fullName: "Anand Verma",
          phone: "9876543210",
          password: "StrongPassword@123",
        });

      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe("OTP_DAILY_LIMIT_EXCEEDED");
    });

    it("concurrency: simultaneous OTP requests across different IPs cannot exceed 5 reservations in 24 hours", async () => {
      // Fire 7 simultaneous registration requests for the same phone number across different IP addresses
      const testPhone = "9822233344";
      const requests = Array.from({ length: 7 }, (_, i) =>
        request(app)
          .post("/api/v1/auth/register")
          .set("X-Forwarded-For", `192.168.1.${10 + i}`)
          .send({
            fullName: `User ${i}`,
            phone: testPhone,
            password: "StrongPassword@123",
          })
      );

      const responses = await Promise.all(requests);
      const statuses = responses.map((r) => r.status);
      const successful = statuses.filter((s) => s === 201).length;
      const rateLimited = statuses.filter((s) => s === 429).length;

      expect(successful).toBe(5);
      expect(rateLimited).toBe(2);

      // Verify that the rate-limited requests received OTP_DAILY_LIMIT_EXCEEDED
      const limitedResponses = responses.filter((r) => r.status === 429);
      limitedResponses.forEach((r) => {
        expect(r.body.error.code).toBe("OTP_DAILY_LIMIT_EXCEEDED");
      });

      // Confirm in-memory database holds exactly 5 challenges for this phone
      const createdForPhone = otpChallenges.filter((c) => c.phone === testPhone);
      expect(createdForPhone.length).toBe(5);
    });

    it("failed SMS delivery safely removes the reservation and does not consume daily quota", async () => {
      const testPhone = "9833344455";
      const sendSpy = vi.spyOn(mockSmsProvider, "sendOtp").mockRejectedValueOnce(
        new Error("Telecom carrier gateway network timeout")
      );

      const res = await request(app)
        .post("/api/v1/auth/register")
        .send({
          fullName: "Failed Delivery User",
          phone: testPhone,
          password: "StrongPassword@123",
        });

      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("SMS_DELIVERY_FAILED");

      // Verify reservation was reverted/cleaned up and does not persist
      const remainingChallenges = otpChallenges.filter((c) => c.phone === testPhone);
      expect(remainingChallenges.length).toBe(0);

      sendSpy.mockRestore();
    });

    it("all OTP purposes share the exact same daily phone limit", async () => {
      const testPhone = "9844455566";
      // Seed 2 registration challenges + 2 login challenges
      for (let i = 0; i < 2; i++) {
        otpChallenges.push({
          id: `seed-reg-${i}`,
          phone: testPhone,
          purpose: OtpPurpose.CUSTOMER_REGISTRATION,
          createdAt: new Date(),
        });
      }
      for (let i = 0; i < 2; i++) {
        otpChallenges.push({
          id: `seed-login-${i}`,
          phone: testPhone,
          purpose: OtpPurpose.CUSTOMER_LOGIN,
          createdAt: new Date(),
        });
      }

      // Seed an active user for password reset
      users.push({
        id: "user-limit-check",
        phone: testPhone,
        passwordHash: "dummyHash",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
      });

      // 5th dispatch: password reset OTP -> should succeed (total reaches 5)
      const r5 = await request(app)
        .post("/api/v1/auth/forgot-password")
        .send({ phone: testPhone });
      expect(r5.status).toBe(200);

      // 6th dispatch across ANY purpose (e.g. login OTP) -> should be blocked with 429
      const r6 = await request(app)
        .post("/api/v1/auth/login/otp-request")
        .send({ phone: testPhone });
      expect(r6.status).toBe(429);
      expect(r6.body.error.code).toBe("OTP_DAILY_LIMIT_EXCEEDED");
    });
  });

  // ==========================================
  // 2. OTP ATTEMPT LIMITS & THROTTLING (TASK 2)
  // ==========================================
  describe("OTP Attempt Limits (5-Strike Policy)", () => {
    beforeEach(async () => {
      await request(app)
        .post("/api/v1/auth/register")
        .send({
          fullName: "Pooja Gupta",
          phone: "9811122233",
          password: "StrongPassword@123",
        });
    });

    it("should decrement attempts on failure and lock challenge on 5th strike", async () => {
      // Attempt 1: 4 attempts remaining
      const r1 = await request(app)
        .post("/api/v1/auth/verify-otp")
        .send({ phone: "9811122233", otp: "000001", purpose: OtpPurpose.CUSTOMER_REGISTRATION });
      expect(r1.status).toBe(401);
      expect(r1.body.error.details.attemptsRemaining).toBe(4);

      // Attempt 2: 3 attempts remaining
      const r2 = await request(app)
        .post("/api/v1/auth/verify-otp")
        .send({ phone: "9811122233", otp: "000002", purpose: OtpPurpose.CUSTOMER_REGISTRATION });
      expect(r2.status).toBe(401);
      expect(r2.body.error.details.attemptsRemaining).toBe(3);

      // Attempt 3: 2 attempts remaining
      const r3 = await request(app)
        .post("/api/v1/auth/verify-otp")
        .send({ phone: "9811122233", otp: "000003", purpose: OtpPurpose.CUSTOMER_REGISTRATION });
      expect(r3.status).toBe(401);
      expect(r3.body.error.details.attemptsRemaining).toBe(2);

      // Attempt 4: 1 attempt remaining
      const r4 = await request(app)
        .post("/api/v1/auth/verify-otp")
        .send({ phone: "9811122233", otp: "000004", purpose: OtpPurpose.CUSTOMER_REGISTRATION });
      expect(r4.status).toBe(401);
      expect(r4.body.error.details.attemptsRemaining).toBe(1);

      // Attempt 5 (5th strike): 0 attempts remaining
      const r5 = await request(app)
        .post("/api/v1/auth/verify-otp")
        .send({ phone: "9811122233", otp: "000005", purpose: OtpPurpose.CUSTOMER_REGISTRATION });
      expect(r5.status).toBe(401);
      expect(r5.body.error.code).toBe("OTP_ATTEMPTS_EXCEEDED");
      expect(r5.body.error.details.attemptsRemaining).toBe(0);

      // Attempt 6: Rejected immediately with 403 Forbidden
      const r6 = await request(app)
        .post("/api/v1/auth/verify-otp")
        .send({ phone: "9811122233", otp: "000006", purpose: OtpPurpose.CUSTOMER_REGISTRATION });
      expect(r6.status).toBe(403);
      expect(r6.body.error.code).toBe("OTP_ATTEMPTS_EXCEEDED");
    });

    it("should reject expired OTP challenges", async () => {
      const challenge = otpChallenges.find((c) => c.phone === "9811122233");
      challenge.expiresAt = new Date(Date.now() - 1000);

      const otp = mockSmsProvider.getLatestOtp("9811122233", OtpPurpose.CUSTOMER_REGISTRATION);
      const res = await request(app)
        .post("/api/v1/auth/verify-otp")
        .send({
          phone: "9811122233",
          otp,
          purpose: OtpPurpose.CUSTOMER_REGISTRATION,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("OTP_EXPIRED");
    });
  });

  // ==========================================
  // 3. COOKIE SECURITY (TASK 1)
  // ==========================================
  describe("Cookie Security & Attributes (Task 1)", () => {
    let rawRefresh: string;
    let userId: string;

    beforeEach(async () => {
      const passwordHash = await hashPassword("CustomerSecret@123");
      userId = "cust-cookie-test";
      users.push({
        id: userId,
        phone: "9811122334",
        email: "customer@kaamconnect.in",
        passwordHash,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
        failedLoginAttempts: 0,
        lockoutUntil: null,
        tokenVersion: 1,
      });

      rawRefresh = generateRandomToken(64);
      refreshTokens.push({
        id: "sess-cookie-1",
        userId,
        tokenHash: hashToken(rawRefresh),
        familyId: "fam-cookie-1",
        isRevoked: false,
        expiresAt: new Date(Date.now() + 7 * 86400000),
      });
    });

    it("should set refresh cookie with Path=/ and HttpOnly on password login", async () => {
      const res = await request(app)
        .post("/api/v1/auth/login")
        .send({
          phone: "9811122334",
          password: "CustomerSecret@123",
        });

      expect(res.status).toBe(200);
      const setCookies = res.headers["set-cookie"];
      expect(setCookies).toBeDefined();

      const cookieStr = setCookies[0];
      const cookieName = getAuthCookieName();
      expect(cookieStr).toContain(`${cookieName}=`);
      expect(cookieStr).toContain("Path=/");
      expect(cookieStr).toContain("HttpOnly");
      expect(cookieStr.toLowerCase()).toContain("samesite=lax");
    });

    it("should clear cookie with matching Path=/ on logout", async () => {
      const cookieName = getAuthCookieName();
      const res = await request(app)
        .post("/api/v1/auth/logout")
        .set("Cookie", [`${cookieName}=${rawRefresh}`]);

      expect(res.status).toBe(200);
      const setCookies = res.headers["set-cookie"];
      expect(setCookies).toBeDefined();

      const clearCookieStr = setCookies[0];
      expect(clearCookieStr).toContain(`${cookieName}=;`);
      expect(clearCookieStr).toContain("Path=/");
    });

    it("should verify production cookie enforcement helper", () => {
      const mockRes = {
        cookie: vi.fn(),
        clearCookie: vi.fn(),
      } as unknown as import("express").Response;

      const origEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";

      try {
        setRefreshTokenCookie(mockRes, "test-token-123", 7);
        expect(mockRes.cookie).toHaveBeenCalledWith(
          "__Host-kaamconnect_rt",
          "test-token-123",
          expect.objectContaining({
            httpOnly: true,
            secure: true,
            path: "/",
            sameSite: "lax",
          })
        );
        // Ensure NO Domain property is passed for __Host-
        const options = mockRes.cookie.mock.calls[0][2];
        expect(options.domain).toBeUndefined();

        clearRefreshTokenCookie(mockRes);
        expect(mockRes.clearCookie).toHaveBeenCalledWith(
          "__Host-kaamconnect_rt",
          expect.objectContaining({
            path: "/",
            secure: true,
            httpOnly: true,
          })
        );
      } finally {
        process.env.NODE_ENV = origEnv;
      }
    });
  });

  // ==========================================
  // 4. REFRESH TOKEN ROTATION, THEFT & CONCURRENCY (TASKS 3 & 9)
  // ==========================================
  describe("Refresh Token Rotation, Replay Detection & Concurrency (Tasks 3 & 9)", () => {
    let rawRefreshToken: string;
    let userId: string;
    let familyId: string;

    beforeEach(async () => {
      userId = "user-refresh-rtr";
      familyId = "fam-rtr-1";
      users.push({
        id: userId,
        phone: "9800011122",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        tokenVersion: 1,
      });

      rawRefreshToken = generateRandomToken(64);
      refreshTokens.push({
        id: "sess-rtr-1",
        userId,
        tokenHash: hashToken(rawRefreshToken),
        familyId,
        isRevoked: false,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });
    });

    it("should rotate token, increment tokenVersion on theft, and invalidate old access tokens", async () => {
      const cookieName = getAuthCookieName();

      // Legitimate refresh
      const res1 = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Cookie", [`${cookieName}=${rawRefreshToken}`]);

      expect(res1.status).toBe(200);
      const accessToken1 = res1.body.data.accessToken;

      // Access token 1 works
      const meRes1 = await request(app)
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${accessToken1}`);
      expect(meRes1.status).toBe(200);

      // Attacker replays old revoked token
      const resTheft = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Cookie", [`${cookieName}=${rawRefreshToken}`]);

      expect(resTheft.status).toBe(401);
      expect(resTheft.body.error.code).toBe("REFRESH_TOKEN_THEFT_DETECTED");

      // Verify tokenVersion incremented
      const user = users.find((u) => u.id === userId);
      expect(user.tokenVersion).toBe(2);

      // Access token 1 is now rejected due to tokenVersion mismatch
      const meRes2 = await request(app)
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${accessToken1}`);
      expect(meRes2.status).toBe(401);
      expect(meRes2.body.error.code).toBe("TOKEN_REVOKED");
    });

    it("should prevent duplicate child sessions under simultaneous concurrent refresh (Task 9)", async () => {
      const cookieName = getAuthCookieName();

      // Simulate simultaneous requests where request 1 rotates token and request 2 encounters isRevoked=true
      const p1 = request(app)
        .post("/api/v1/auth/refresh")
        .set("Cookie", [`${cookieName}=${rawRefreshToken}`]);

      const p2 = request(app)
        .post("/api/v1/auth/refresh")
        .set("Cookie", [`${cookieName}=${rawRefreshToken}`]);

      const [r1, r2] = await Promise.all([p1, p2]);

      // Exactly one request must succeed with 200, and the concurrent conflict must fail
      const statuses = [r1.status, r2.status].sort();
      expect(statuses).toEqual([200, 401]);
    });
  });

  // ==========================================
  // 5. CSRF & ORIGIN PROTECTION (TASK 4)
  // ==========================================
  describe("CSRF & Origin Protection (Task 4)", () => {
    it("should allow state-changing requests from trusted origin", async () => {
      const res = await request(app)
        .post("/api/v1/auth/login")
        .set("Origin", "http://localhost:3000")
        .send({ phone: "9811122334", password: "AnyPassword" });

      // Origin accepted (moves to auth logic, resulting in 401 invalid creds, not 403 invalid origin)
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("INVALID_CREDENTIALS");
    });

    it("should reject state-changing requests from untrusted origins with 403 Forbidden", async () => {
      const res = await request(app)
        .post("/api/v1/auth/login")
        .set("Origin", "https://malicious-phishing-site.com")
        .send({ phone: "9811122334", password: "AnyPassword" });

      expect(res.status).toBe(403);
      expect(["CORS_FORBIDDEN", "INVALID_ORIGIN"]).toContain(res.body.error.code);
    });

    it("should block requests with Sec-Fetch-Site: cross-site", async () => {
      const res = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Sec-Fetch-Site", "cross-site");

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("CROSS_SITE_REQUEST_BLOCKED");
    });

    it("should reject non-JSON state-changing bodies with 415 to prevent simple HTML form CSRF", async () => {
      const res = await request(app)
        .post("/api/v1/auth/login")
        .set("Content-Type", "application/x-www-form-urlencoded")
        .send("phone=9811122334&password=pwd");

      expect(res.status).toBe(415);
      expect(res.body.error.code).toBe("INVALID_CONTENT_TYPE");
    });

    it("should safely allow requests with missing Origin and Referer for same-origin or non-browser clients", async () => {
      const res = await request(app)
        .post("/api/v1/auth/login")
        .send({ phone: "9811122334", password: "AnyPassword" });

      // Allowed past CSRF check into auth logic (401 credentials error, not 403 CSRF error)
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("INVALID_CREDENTIALS");
    });

    it("should allow Bearer-token authenticated clients without Origin according to API contract", async () => {
      // 1. Register & activate customer
      const regRes = await request(app)
        .post("/api/v1/auth/register")
        .send({
          fullName: "Bearer Test Customer",
          phone: "9812345678",
          password: "StrongPassword@123",
        });
      expect(regRes.status).toBe(201);

      const latestOtp = mockSmsProvider.getLatestOtp("9812345678");
      const verifyRes = await request(app)
        .post("/api/v1/auth/verify-otp")
        .send({
          phone: "9812345678",
          otp: latestOtp,
          purpose: OtpPurpose.CUSTOMER_REGISTRATION,
        });
      expect(verifyRes.status).toBe(200);
      const bearerToken = verifyRes.body.data.accessToken;

      // 2. Make authenticated API call with NO Origin header (mobile/CLI client)
      const res = await request(app)
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${bearerToken}`);

      // Missing Origin is safe for Bearer tokens; returns 200 and customer data
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.phone).toBe("9812345678");
    });

    it("should verify cookie-authenticated requests enforce exact Origin validation", async () => {
      // 1. Cookie with untrusted Origin is blocked
      const untrustedRes = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Origin", "https://unauthorized-cross-site.com")
        .set("Cookie", "kaamconnect_rt_dev=dummyToken");

      expect(untrustedRes.status).toBe(403);
      expect(["CORS_FORBIDDEN", "INVALID_ORIGIN"]).toContain(untrustedRes.body.error.code);

      // 2. Cookie with configured trusted Origin is accepted (passes CSRF to refresh logic)
      const trustedRes = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Origin", "http://localhost:3000")
        .set("Cookie", "kaamconnect_rt_dev=invalidHashToken");

      // Passed CSRF, reached token verification logic (401 invalid token, not 403 CSRF)
      expect(trustedRes.status).toBe(401);
      expect(trustedRes.body.error.code).toBe("INVALID_REFRESH_TOKEN");
    });
  });

  // ==========================================
  // 6. MOCK SMS SECURITY GUARDS (TASK 6)
  // ==========================================
  describe("Mock SMS Security & Production Safety (Task 6)", () => {
    it("should strictly prohibit MockSmsProvider in production environment", () => {
      const origEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";

      try {
        expect(() => new MockSmsProvider()).toThrow(/SecurityFatal/);
        expect(() => getSmsProvider()).toThrow(/SecurityFatal/);
      } finally {
        process.env.NODE_ENV = origEnv;
      }
    });

    it("should prohibit getLatestOtp in production environment", () => {
      const origEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";

      try {
        expect(() => mockSmsProvider.getLatestOtp("9811122334")).toThrow(/SecurityFatal/);
      } finally {
        process.env.NODE_ENV = origEnv;
      }
    });
  });

  // ==========================================
  // 7. AUTHENTICATED CHANGE PASSWORD (TASK 7)
  // ==========================================
  describe("Authenticated Change Password (Task 7)", () => {
    let token: string;
    let userId: string;

    beforeEach(async () => {
      userId = "user-change-pwd";
      const passwordHash = await hashPassword("CurrentPassword@123");
      users.push({
        id: userId,
        phone: "9855566677",
        passwordHash,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        tokenVersion: 1,
      });

      token = generateAccessToken({
        sub: userId,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-change-1",
        tokenVersion: 1,
      });

      refreshTokens.push({
        id: "sess-change-1",
        userId,
        tokenHash: hashToken("some-refresh-token"),
        familyId: "fam-change-1",
        isRevoked: false,
        expiresAt: new Date(Date.now() + 86400000),
      });
    });

    it("POST /api/v1/auth/customer/change-password should update password and revoke other sessions", async () => {
      const res = await request(app)
        .post("/api/v1/auth/customer/change-password")
        .set("Authorization", `Bearer ${token}`)
        .send({
          currentPassword: "CurrentPassword@123",
          newPassword: "BrandNewSecurePassword@2026",
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      // Verify tokenVersion incremented
      const user = users.find((u) => u.id === userId);
      expect(user.tokenVersion).toBe(2);

      // Verify refresh tokens revoked
      const session = refreshTokens.find((r) => r.id === "sess-change-1");
      expect(session.isRevoked).toBe(true);

      // Old access token now fails
      const testRes = await request(app)
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`);
      expect(testRes.status).toBe(401);
      expect(testRes.body.error.code).toBe("TOKEN_REVOKED");

      // Login with new password succeeds
      const newLogin = await request(app)
        .post("/api/v1/auth/login")
        .send({
          phone: "9855566677",
          password: "BrandNewSecurePassword@2026",
        });
      expect(newLogin.status).toBe(200);
    });

    it("should reject password change with incorrect current password", async () => {
      const res = await request(app)
        .post("/api/v1/auth/customer/change-password")
        .set("Authorization", `Bearer ${token}`)
        .send({
          currentPassword: "WrongCurrentPassword",
          newPassword: "BrandNewSecurePassword@2026",
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("INCORRECT_CURRENT_PASSWORD");
    });
  });

  // ==========================================
  // 8. PASSWORD RESET SESSION INVALIDATION (TASK 8)
  // ==========================================
  describe("Password Reset & Session Invalidation (Task 8)", () => {
    let token: string;
    let userId: string;

    beforeEach(async () => {
      userId = "user-reset-pwd";
      const passwordHash = await hashPassword("InitialPassword@123");
      users.push({
        id: userId,
        phone: "9833344455",
        passwordHash,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        tokenVersion: 1,
      });

      token = generateAccessToken({
        sub: userId,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-reset-1",
        tokenVersion: 1,
      });

      refreshTokens.push({
        id: "sess-reset-1",
        userId,
        tokenHash: hashToken("some-reset-refresh-token"),
        familyId: "fam-reset-1",
        isRevoked: false,
        expiresAt: new Date(Date.now() + 86400000),
      });
    });

    it("should reset password, consume OTP, invalidate access tokens, and revoke refresh sessions", async () => {
      await request(app)
        .post("/api/v1/auth/forgot-password")
        .send({ phone: "9833344455" });

      const otp = mockSmsProvider.getLatestOtp("9833344455", OtpPurpose.CUSTOMER_PASSWORD_RESET);

      const res = await request(app)
        .post("/api/v1/auth/reset-password")
        .send({
          phone: "9833344455",
          otp,
          newPassword: "AfterResetPassword@2026",
        });

      expect(res.status).toBe(200);

      // Verify tokenVersion incremented
      const user = users.find((u) => u.id === userId);
      expect(user.tokenVersion).toBe(2);

      // Verify session revoked
      const session = refreshTokens.find((r) => r.id === "sess-reset-1");
      expect(session.isRevoked).toBe(true);

      // Old access token now fails
      const testRes = await request(app)
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${token}`);
      expect(testRes.status).toBe(401);
      expect(testRes.body.error.code).toBe("TOKEN_REVOKED");

      // Replaying the consumed OTP must fail
      const replayRes = await request(app)
        .post("/api/v1/auth/reset-password")
        .send({
          phone: "9833344455",
          otp,
          newPassword: "AnotherPassword@2026",
        });
      expect(replayRes.status).toBe(400);
      expect(replayRes.body.error.code).toBe("INVALID_OTP");
    });
  });

  // ==========================================
  // 9. CUSTOMER IDOR DEFENSE
  // ==========================================
  describe("Customer Protected Routes & IDOR Defense", () => {
    let customer1Token: string;
    let customer2Token: string;

    beforeEach(() => {
      users.push({
        id: "cust-own-1",
        phone: "9811100001",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        tokenVersion: 1,
      });
      users.push({
        id: "cust-own-2",
        phone: "9811100002",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        tokenVersion: 1,
      });

      customer1Token = generateAccessToken({
        sub: "cust-own-1",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-own-1",
        tokenVersion: 1,
      });

      customer2Token = generateAccessToken({
        sub: "cust-own-2",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-own-2",
        tokenVersion: 1,
      });

      customerProfiles.push(
        {
          id: "cp-own-1",
          userId: "cust-own-1",
          fullName: "Customer Owner 1",
          preferredLanguage: "hi",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: "cp-own-2",
          userId: "cust-own-2",
          fullName: "Customer Owner 2",
          preferredLanguage: "hi",
          createdAt: new Date(),
          updatedAt: new Date(),
        }
      );

      addresses.push({
        id: "addr-cust-1",
        userId: "cust-own-1",
        label: "HOME",
        houseNo: "12A",
        street: "Park Road",
        area: "Hazratganj",
        city: "Lucknow",
        state: "Uttar Pradesh",
        pincode: "226001",
        isDefault: true,
      });
    });

    it("should allow customer 1 to view and delete their own address", async () => {
      const getRes = await request(app)
        .get("/api/v1/customers/addresses")
        .set("Authorization", `Bearer ${customer1Token}`);

      expect(getRes.status).toBe(200);
      expect(getRes.body.data.length).toBe(1);
      expect(getRes.body.data[0].id).toBe("addr-cust-1");

      const delRes = await request(app)
        .delete("/api/v1/customers/addresses/addr-cust-1")
        .set("Authorization", `Bearer ${customer1Token}`);

      expect(delRes.status).toBe(200);
    });

    it("should reject customer 2 from deleting customer 1's address (IDOR Defense)", async () => {
      const delRes = await request(app)
        .delete("/api/v1/customers/addresses/addr-cust-1")
        .set("Authorization", `Bearer ${customer2Token}`);

      expect(delRes.status).toBe(403);
      expect(delRes.body.error.code).toBe("FORBIDDEN");
      expect(addresses.length).toBe(1);
    });
  });

  describe("Customer Authorization & Security Guards (Batch 2C-B Final Closure)", () => {
    beforeEach(() => {
      users.push(
        {
          id: "cust-valid-profile",
          phone: "9811199001",
          role: UserRole.CUSTOMER,
          status: UserStatus.ACTIVE,
          tokenVersion: 1,
        },
        {
          id: "cust-no-profile",
          phone: "9811199002",
          role: UserRole.CUSTOMER,
          status: UserStatus.ACTIVE,
          tokenVersion: 1,
        },
        {
          id: "prov-with-cust-profile",
          phone: "9811199003",
          role: UserRole.PROVIDER,
          status: UserStatus.ACTIVE,
          tokenVersion: 1,
        },
        {
          id: "cust-inactive",
          phone: "9811199004",
          role: UserRole.CUSTOMER,
          status: UserStatus.INACTIVE,
          tokenVersion: 1,
        },
        {
          id: "cust-suspended",
          phone: "9811199005",
          role: UserRole.CUSTOMER,
          status: UserStatus.SUSPENDED,
          tokenVersion: 1,
        }
      );

      // Only give profiles to cust-valid-profile and prov-with-cust-profile
      customerProfiles.push(
        {
          id: "cp-valid",
          userId: "cust-valid-profile",
          fullName: "Valid Customer",
          preferredLanguage: "hi",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: "cp-dual",
          userId: "prov-with-cust-profile",
          fullName: "Dual Persona Partner",
          preferredLanguage: "hi",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: "cp-inactive",
          userId: "cust-inactive",
          fullName: "Inactive Customer",
          preferredLanguage: "hi",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: "cp-suspended",
          userId: "cust-suspended",
          fullName: "Suspended Customer",
          preferredLanguage: "hi",
          createdAt: new Date(),
          updatedAt: new Date(),
        }
      );
    });

    it("should allow CUSTOMER role with a valid profile to access customer routes", async () => {
      const token = generateAccessToken({
        sub: "cust-valid-profile",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-valid-cust",
        tokenVersion: 1,
      });

      const res = await request(app)
        .get("/api/v1/customers/addresses")
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });

    it("should reject CUSTOMER role with NO profile (cannot authorize on role alone)", async () => {
      const token = generateAccessToken({
        sub: "cust-no-profile",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-no-profile",
        tokenVersion: 1,
      });

      const res = await request(app)
        .get("/api/v1/customers/addresses")
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("CUSTOMER_PROFILE_REQUIRED");
    });

    it("should allow PROVIDER role with a valid CustomerProfile to access customer routes (dual persona)", async () => {
      const token = generateAccessToken({
        sub: "prov-with-cust-profile",
        role: UserRole.PROVIDER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-dual-persona",
        tokenVersion: 1,
      });

      const res = await request(app)
        .get("/api/v1/customers/addresses")
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });

    it("should reject Inactive User from accessing customer routes", async () => {
      const token = generateAccessToken({
        sub: "cust-inactive",
        role: UserRole.CUSTOMER,
        status: UserStatus.INACTIVE,
        sessionId: "sess-inactive",
        tokenVersion: 1,
      });

      const res = await request(app)
        .get("/api/v1/customers/addresses")
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("ACCOUNT_INACTIVE");
    });

    it("should reject Suspended User from accessing customer routes", async () => {
      const token = generateAccessToken({
        sub: "cust-suspended",
        role: UserRole.CUSTOMER,
        status: UserStatus.SUSPENDED,
        sessionId: "sess-suspended",
        tokenVersion: 1,
      });

      const res = await request(app)
        .get("/api/v1/customers/addresses")
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("ACCOUNT_SUSPENDED");
    });

    it("should reject customer-only user attempting provider routes with PROVIDER_PROFILE_REQUIRED", async () => {
      // Mock providerProfile findUnique returning null for customer-only user
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      vi.spyOn(prisma.providerProfile, "findUnique").mockResolvedValue(null as any);

      const token = generateAccessToken({
        sub: "cust-valid-profile",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-valid-cust",
        tokenVersion: 1,
      });

      const res = await request(app)
        .get("/api/v1/providers/profile/me")
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("PROVIDER_PROFILE_REQUIRED");
    });

    it("should reject when DB User status is SUSPENDED while JWT claim says ACTIVE (stale token)", async () => {
      // In users array, cust-suspended has status SUSPENDED, but token claims ACTIVE
      const staleActiveToken = generateAccessToken({
        sub: "cust-suspended",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE, // Stale claim in JWT
        sessionId: "sess-stale-suspended-unit",
        tokenVersion: 1,
      });

      const res = await request(app)
        .get("/api/v1/customers/addresses")
        .set("Authorization", `Bearer ${staleActiveToken}`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("ACCOUNT_SUSPENDED");
    });

    it("should reject when DB User status is INACTIVE while JWT claim says ACTIVE (stale token)", async () => {
      // In users array, cust-inactive has status INACTIVE, but token claims ACTIVE
      const staleActiveToken = generateAccessToken({
        sub: "cust-inactive",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE, // Stale claim in JWT
        sessionId: "sess-stale-inactive-unit",
        tokenVersion: 1,
      });

      const res = await request(app)
        .get("/api/v1/customers/addresses")
        .set("Authorization", `Bearer ${staleActiveToken}`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("ACCOUNT_INACTIVE");
    });

    it("should reject when DB User no longer exists", async () => {
      // Non-existent user ID
      const nonExistentToken = generateAccessToken({
        sub: "non-existent-user-id",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-non-existent",
        tokenVersion: 1,
      });

      const res = await request(app)
        .get("/api/v1/customers/addresses")
        .set("Authorization", `Bearer ${nonExistentToken}`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("ACCOUNT_INACTIVE");
    });
  });
});
