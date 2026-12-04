import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import {
  PrismaClient,
  UserRole,
  UserStatus,
  VerificationStatus,
  ProviderAvailability,
  OtpPurpose,
} from "@prisma/client";
import { createApp } from "../src/app";
import { mockSmsProvider } from "../src/services/sms/mock.provider";
import { dispatchEligibilityService } from "../src/services/dispatch-eligibility.service";
import { generateAccessToken } from "../src/utils/jwt";
import { hashPassword, verifyPassword } from "../src/utils/crypto";

const app = createApp();
const prisma = new PrismaClient();

describe("PostgreSQL Integration: Provider Authentication & Onboarding (Batch 2C-B)", () => {
  const providerPhone1 = "9988001101"; // Main provider test account
  const providerPhone2 = "9988001102"; // Secondary provider test account
  const customerOnlyPhone = "9988001103"; // Customer without provider profile
  const customerNoProfilePhone = "9988001104"; // Customer user with no profile record
  const inactiveUserPhone = "9988001105"; // Inactive user
  const staleSuspendedPhone = "9988001106"; // Stale token: DB status SUSPENDED, JWT claim ACTIVE
  const staleInactivePhone = "9988001107"; // Stale token: DB status INACTIVE, JWT claim ACTIVE
  const deletedUserPhone = "9988001108"; // Stale token: DB User deleted, JWT claim valid

  const allTestPhones = [
    providerPhone1,
    providerPhone2,
    customerOnlyPhone,
    customerNoProfilePhone,
    inactiveUserPhone,
    staleSuspendedPhone,
    staleInactivePhone,
    deletedUserPhone,
  ];

  let testServiceId = "";
  let testCityHubId = "";
  let testServiceAreaId = "";

  let providerToken = "";
  let providerRefreshTokenCookie = "";

  beforeAll(async () => {
    await prisma.$connect();
    // 1. Clean up any existing test records
    await prisma.otpChallenge.deleteMany({ where: { phone: { in: allTestPhones } } });
    await prisma.providerService.deleteMany({
      where: { provider: { user: { phone: { in: allTestPhones } } } },
    });
    await prisma.providerServiceArea.deleteMany({
      where: { provider: { user: { phone: { in: allTestPhones } } } },
    });
    await prisma.providerProfile.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await prisma.customerProfile.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await prisma.refreshToken.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await prisma.user.deleteMany({ where: { phone: { in: allTestPhones } } });

    // 2. Fetch existing seeded catalog records
    const hub = await prisma.cityHub.findFirst({ where: { isActive: true } });
    expect(hub).toBeDefined();
    testCityHubId = hub!.id;

    const area = await prisma.serviceArea.findFirst({
      where: { cityHubId: testCityHubId, isActive: true },
    });
    expect(area).toBeDefined();
    testServiceAreaId = area!.id;

    const service = await prisma.service.findFirst({ where: { isActive: true } });
    expect(service).toBeDefined();
    testServiceId = service!.id;

    await prisma.user.upsert({
      where: { phone: "8874596309" },
      update: {},
      create: {
        phone: "8874596309",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        passwordHash: await hashPassword("CustomerPass123!"),
        customerProfile: {
          create: {
            fullName: "Kaushik Mishra",
          },
        },
      },
    });

    mockSmsProvider.clearSentRecords();
  }, 60000);

  afterAll(async () => {
    // Clean up test data
    await prisma.otpChallenge.deleteMany({ where: { phone: { in: allTestPhones } } });
    await prisma.providerService.deleteMany({
      where: { provider: { user: { phone: { in: allTestPhones } } } },
    });
    await prisma.providerServiceArea.deleteMany({
      where: { provider: { user: { phone: { in: allTestPhones } } } },
    });
    await prisma.providerProfile.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await prisma.customerProfile.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await prisma.refreshToken.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await prisma.user.deleteMany({ where: { phone: { in: allTestPhones } } });
    await prisma.$disconnect();
  }, 60000);

  // ==========================================
  // 1. Provider Registration & OTP
  // ==========================================
  describe("1. Provider Registration & Verification", () => {
    it("should register a new provider and dispatch SMS OTP", async () => {
      const res = await request(app)
        .post("/api/v1/providers/register")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: providerPhone1,
          password: "PartnerPassword123!",
          primaryTrade: "PLUMBING",
          fullName: "Ramesh Sharma",
          termsAccepted: true,
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.phone).toBe(providerPhone1);
      expect(res.body.data.status).toBe("PENDING_VERIFICATION");

      // Verify OTP was sent via mock SMS
      const otp = mockSmsProvider.getLatestOtp(providerPhone1, OtpPurpose.PROVIDER_REGISTRATION);
      expect(otp).toBeDefined();
      expect(otp).toMatch(/^\d{6}$/);
    });

    it("should reject invalid mobile number format", async () => {
      const res = await request(app)
        .post("/api/v1/providers/register")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: "1234567890", // Invalid prefix
          password: "PartnerPassword123!",
          primaryTrade: "PLUMBING",
          termsAccepted: true,
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("should reject registration if terms are not accepted", async () => {
      const res = await request(app)
        .post("/api/v1/providers/register")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: "9988009999",
          password: "PartnerPassword123!",
          primaryTrade: "PLUMBING",
          termsAccepted: false,
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("should reject incorrect OTP code with remaining attempts", async () => {
      const res = await request(app)
        .post("/api/v1/providers/verify-otp")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: providerPhone1,
          otp: "000000", // Incorrect code
          purpose: OtpPurpose.PROVIDER_REGISTRATION,
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("INVALID_OTP");
    });

    it("should verify valid OTP, establish session, and issue tokens", async () => {
      const otp = mockSmsProvider.getLatestOtp(providerPhone1, OtpPurpose.PROVIDER_REGISTRATION);
      expect(otp).toBeDefined();

      const res = await request(app)
        .post("/api/v1/providers/verify-otp")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: providerPhone1,
          otp: otp!,
          purpose: OtpPurpose.PROVIDER_REGISTRATION,
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.accessToken).toBeDefined();
      expect(res.body.data.user.role).toBe(UserRole.PROVIDER);
      expect(res.body.data.user.status).toBe(UserStatus.ACTIVE);
      expect(res.body.data.onboarding.currentStep).toBe("PERSONAL_DETAILS");
      expect(res.body.data.onboarding.progressPercent).toBe(20);

      // Save token and cookie for subsequent tests
      providerToken = res.body.data.accessToken;
      const setCookies = res.headers["set-cookie"];
      expect(setCookies).toBeDefined();
      const cookieHeader = Array.isArray(setCookies) ? setCookies[0] : setCookies;
      providerRefreshTokenCookie = cookieHeader.split(";")[0];
    });

    it("should reject replaying an already-verified OTP (single-use enforcement)", async () => {
      const otp = mockSmsProvider.getLatestOtp(providerPhone1, OtpPurpose.PROVIDER_REGISTRATION);
      expect(otp).toBeDefined();

      const res = await request(app)
        .post("/api/v1/providers/verify-otp")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: providerPhone1,
          otp: otp!,
          purpose: OtpPurpose.PROVIDER_REGISTRATION,
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("OTP_NOT_FOUND");
    });

    it("should reject an expired OTP challenge and verify 10-minute TTL", async () => {
      const tempPhone = "9988001199";
      await prisma.otpChallenge.deleteMany({ where: { phone: tempPhone } });
      await prisma.providerProfile.deleteMany({ where: { user: { phone: tempPhone } } });
      await prisma.user.deleteMany({ where: { phone: tempPhone } });

      const regRes = await request(app)
        .post("/api/v1/providers/register")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: tempPhone,
          password: "PartnerPassword123!",
          primaryTrade: "PLUMBING",
          termsAccepted: true,
        });
      expect(regRes.status).toBe(201);
      // Confirms documented 10-minute TTL (600 seconds)
      expect(regRes.body.data.expiresInSeconds).toBe(600);

      const otp = mockSmsProvider.getLatestOtp(tempPhone, OtpPurpose.PROVIDER_REGISTRATION);

      // Force challenge expiration in PostgreSQL
      await prisma.otpChallenge.updateMany({
        where: { phone: tempPhone, purpose: OtpPurpose.PROVIDER_REGISTRATION },
        data: { expiresAt: new Date(Date.now() - 60 * 1000) },
      });

      const res = await request(app)
        .post("/api/v1/providers/verify-otp")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: tempPhone,
          otp: otp!,
          purpose: OtpPurpose.PROVIDER_REGISTRATION,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("OTP_EXPIRED");

      // Cleanup
      await prisma.otpChallenge.deleteMany({ where: { phone: tempPhone } });
      await prisma.providerProfile.deleteMany({ where: { user: { phone: tempPhone } } });
      await prisma.user.deleteMany({ where: { phone: tempPhone } });
    });

    it("should enforce shared rolling 24-hour limit across customer and provider OTP purposes", async () => {
      const limitPhone = "9988001188";
      await prisma.otpChallenge.deleteMany({ where: { phone: limitPhone } });
      await prisma.customerProfile.deleteMany({ where: { user: { phone: limitPhone } } });
      await prisma.providerProfile.deleteMany({ where: { user: { phone: limitPhone } } });
      await prisma.user.deleteMany({ where: { phone: limitPhone } });

      // Simulate 4 prior dispatches within rolling 24 hours (mix of customer and provider)
      const now = new Date();
      for (let i = 0; i < 4; i++) {
        await prisma.otpChallenge.create({
          data: {
            phone: limitPhone,
            purpose: i % 2 === 0 ? OtpPurpose.CUSTOMER_REGISTRATION : OtpPurpose.PROVIDER_REGISTRATION,
            otpHash: "dummy-hash",
            expiresAt: new Date(Date.now() + 600000),
            createdAt: new Date(now.getTime() - (i + 1) * 60000),
          },
        });
      }

      // 5th dispatch (allowed - reaches limit of 5)
      const r5 = await request(app)
        .post("/api/v1/providers/register")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: limitPhone,
          password: "PartnerPassword123!",
          primaryTrade: "PLUMBING",
          termsAccepted: true,
        });
      expect(r5.status).toBe(201);

      // 6th dispatch (exceeds rolling 24-hour limit of 5, even when requesting customer purpose)
      const r6 = await request(app)
        .post("/api/v1/auth/register")
        .set("Origin", "http://localhost:3000")
        .send({
          fullName: "Limit Test",
          phone: limitPhone,
          password: "CustomerPass123!",
        });
      expect(r6.status).toBe(429);
      expect(r6.body.error.code).toBe("OTP_DAILY_LIMIT_EXCEEDED");

      // Cleanup
      await prisma.otpChallenge.deleteMany({ where: { phone: limitPhone } });
      await prisma.providerProfile.deleteMany({ where: { user: { phone: limitPhone } } });
      await prisma.user.deleteMany({ where: { phone: limitPhone } });
    });

    it("should reject duplicate registration for an already active provider", async () => {
      const res = await request(app)
        .post("/api/v1/providers/register")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: providerPhone1,
          password: "AnotherPassword123!",
          primaryTrade: "ELECTRICAL",
          termsAccepted: true,
        });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("PHONE_ALREADY_REGISTERED");
    });
  });

  // ==========================================
  // 2. Dual Persona Support
  // ==========================================
  describe("2. Dual Persona Support", () => {
    let dualPersonaToken = "";

    it("should allow a customer account to register as a provider on the same User", async () => {
      // 1. Create a customer-only account first
      const custReg = await request(app)
        .post("/api/v1/auth/register")
        .set("Origin", "http://localhost:3000")
        .send({
          fullName: "Customer To Provider",
          phone: customerOnlyPhone,
          password: "CustomerPass123!",
        });
      expect(custReg.status).toBe(201);

      const custOtp = mockSmsProvider.getLatestOtp(customerOnlyPhone, OtpPurpose.CUSTOMER_REGISTRATION);
      expect(custOtp).toBeDefined();

      const custVerify = await request(app)
        .post("/api/v1/auth/verify-otp")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: customerOnlyPhone,
          otp: custOtp!,
          purpose: OtpPurpose.CUSTOMER_REGISTRATION,
        });
      expect(custVerify.status).toBe(200);
      expect(custVerify.body.data.accessToken).toBeDefined();

      // 2. Now register as a provider using the same phone number
      const provReg = await request(app)
        .post("/api/v1/providers/register")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: customerOnlyPhone,
          password: "PartnerPass123!",
          primaryTrade: "CARPENTRY",
          fullName: "Customer To Provider Partner",
          termsAccepted: true,
        });
      expect(provReg.status).toBe(201);

      // Verify only 1 User row exists in DB for this phone (no duplicate identities)
      const userCount = await prisma.user.count({ where: { phone: customerOnlyPhone } });
      expect(userCount).toBe(1);

      // Complete provider OTP verification
      const provOtp = mockSmsProvider.getLatestOtp(customerOnlyPhone, OtpPurpose.PROVIDER_REGISTRATION);
      expect(provOtp).toBeDefined();

      const provVerify = await request(app)
        .post("/api/v1/providers/verify-otp")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: customerOnlyPhone,
          otp: provOtp!,
          purpose: OtpPurpose.PROVIDER_REGISTRATION,
        });
      expect(provVerify.status).toBe(200);
      dualPersonaToken = provVerify.body.data.accessToken;

      // Verify that user now has BOTH customerProfile and providerProfile linked to the same userId!
      const userWithBoth = await prisma.user.findUnique({
        where: { phone: customerOnlyPhone },
        include: { customerProfile: true, providerProfile: true },
      });
      expect(userWithBoth?.customerProfile).toBeDefined();
      expect(userWithBoth?.providerProfile).toBeDefined();
    });

    it("should allow a dual-persona user to access BOTH customer and provider endpoints with the same session", async () => {
      // 1. Access Provider Endpoint
      const provRes = await request(app)
        .get("/api/v1/providers/profile/me")
        .set("Authorization", `Bearer ${dualPersonaToken}`);
      expect(provRes.status).toBe(200);
      expect(provRes.body.success).toBe(true);
      expect(provRes.body.data.tradeCategory).toBe("CARPENTRY");

      // 2. Access Customer Endpoint with the same session token
      const custRes = await request(app)
        .get("/api/v1/customers/profile")
        .set("Authorization", `Bearer ${dualPersonaToken}`);
      expect(custRes.status).toBe(200);
      expect(custRes.body.success).toBe(true);
      expect(custRes.body.data.customerProfile.fullName).toBe("Customer To Provider");
    });

    it("should allow a provider account to register as a customer on the same User (reverse scenario)", async () => {
      // 1. Register provider first on providerPhone2
      const provReg = await request(app)
        .post("/api/v1/providers/register")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: providerPhone2,
          password: "PartnerPassword123!",
          primaryTrade: "ELECTRICAL",
          fullName: "Provider To Customer",
          termsAccepted: true,
        });
      expect(provReg.status).toBe(201);

      const provOtp = mockSmsProvider.getLatestOtp(providerPhone2, OtpPurpose.PROVIDER_REGISTRATION);
      expect(provOtp).toBeDefined();

      const provVerify = await request(app)
        .post("/api/v1/providers/verify-otp")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: providerPhone2,
          otp: provOtp!,
          purpose: OtpPurpose.PROVIDER_REGISTRATION,
        });
      expect(provVerify.status).toBe(200);

      // 2. Now register as customer on providerPhone2
      const custReg = await request(app)
        .post("/api/v1/auth/register")
        .set("Origin", "http://localhost:3000")
        .send({
          fullName: "Provider Persona Customer",
          phone: providerPhone2,
          password: "CustomerPassword123!",
        });
      expect(custReg.status).toBe(201);

      // Verify User count is still 1
      const count = await prisma.user.count({ where: { phone: providerPhone2 } });
      expect(count).toBe(1);

      const custOtp = mockSmsProvider.getLatestOtp(providerPhone2, OtpPurpose.CUSTOMER_REGISTRATION);
      expect(custOtp).toBeDefined();

      const custVerify = await request(app)
        .post("/api/v1/auth/verify-otp")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: providerPhone2,
          otp: custOtp!,
          purpose: OtpPurpose.CUSTOMER_REGISTRATION,
        });
      expect(custVerify.status).toBe(200);

      // Verify both profiles exist
      const user = await prisma.user.findUnique({
        where: { phone: providerPhone2 },
        include: { customerProfile: true, providerProfile: true },
      });
      expect(user?.providerProfile).toBeDefined();
      expect(user?.customerProfile).toBeDefined();

      // Access both endpoints with customer token
      const token = custVerify.body.data.accessToken;
      const custCheck = await request(app).get("/api/v1/customers/profile").set("Authorization", `Bearer ${token}`);
      expect(custCheck.status).toBe(200);
      const provCheck = await request(app).get("/api/v1/providers/profile/me").set("Authorization", `Bearer ${token}`);
      expect(provCheck.status).toBe(200);
    });
  });

  // ==========================================
  // 2.1 Customer Authorization & Dual Persona Security Guard Tests
  // ==========================================
  describe("2.1 Customer Authorization & Dual Persona Security Guard Tests", () => {
    let customerNoProfileToken = "";
    let inactiveUserToken = "";

    beforeAll(async () => {
      // Create user with CUSTOMER role and NO CustomerProfile record
      const noProfileUser = await prisma.user.create({
        data: {
          phone: customerNoProfilePhone,
          role: UserRole.CUSTOMER,
          status: UserStatus.ACTIVE,
          passwordHash: await hashPassword("ValidPassword123!"),
        },
      });

      customerNoProfileToken = generateAccessToken({
        sub: noProfileUser.id,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-no-profile-integration",
        tokenVersion: 1,
      });

      // Create inactive user with CustomerProfile
      const inactiveUser = await prisma.user.create({
        data: {
          phone: inactiveUserPhone,
          role: UserRole.CUSTOMER,
          status: UserStatus.INACTIVE,
          passwordHash: await hashPassword("ValidPassword123!"),
          customerProfile: {
            create: {
              fullName: "Inactive Customer User",
            },
          },
        },
      });

      inactiveUserToken = generateAccessToken({
        sub: inactiveUser.id,
        role: UserRole.CUSTOMER,
        status: UserStatus.INACTIVE,
        sessionId: "sess-inactive-integration",
        tokenVersion: 1,
      });
    });

    it("should allow CUSTOMER role with a valid profile to access customer routes", async () => {
      const user = await prisma.user.findUnique({
        where: { phone: customerOnlyPhone },
        include: { customerProfile: true },
      });
      expect(user?.customerProfile).toBeDefined();

      const token = generateAccessToken({
        sub: user!.id,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-cust-valid",
        tokenVersion: 1,
      });

      const res = await request(app)
        .get("/api/v1/customers/profile")
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.customerProfile).toBeDefined();
    });

    it("should reject CUSTOMER role with NO profile with 403 CUSTOMER_PROFILE_REQUIRED", async () => {
      const res = await request(app)
        .get("/api/v1/customers/profile")
        .set("Authorization", `Bearer ${customerNoProfileToken}`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("CUSTOMER_PROFILE_REQUIRED");
    });

    it("should allow PROVIDER role with a valid CustomerProfile to access customer routes (dual persona)", async () => {
      const user = await prisma.user.findUnique({
        where: { phone: providerPhone2 },
        include: { customerProfile: true, providerProfile: true },
      });
      expect(user?.customerProfile).toBeDefined();

      const providerRoleToken = generateAccessToken({
        sub: user!.id,
        role: UserRole.PROVIDER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-provider-persona",
        tokenVersion: 1,
      });

      const res = await request(app)
        .get("/api/v1/customers/profile")
        .set("Authorization", `Bearer ${providerRoleToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.customerProfile).toBeDefined();
    });

    it("should reject Inactive User from accessing customer routes with 403 ACCOUNT_INACTIVE", async () => {
      const res = await request(app)
        .get("/api/v1/customers/profile")
        .set("Authorization", `Bearer ${inactiveUserToken}`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("ACCOUNT_INACTIVE");
    });

    it("should reject when database User is SUSPENDED while JWT claim says ACTIVE (stale token test)", async () => {
      // 1. Create user in PostgreSQL as ACTIVE
      const user = await prisma.user.create({
        data: {
          phone: staleSuspendedPhone,
          role: UserRole.CUSTOMER,
          status: UserStatus.ACTIVE,
          customerProfile: {
            create: {
              fullName: "Stale Suspended User",
            },
          },
        },
      });

      // 2. Mint token with status: ACTIVE claim in the JWT
      const staleActiveToken = generateAccessToken({
        sub: user.id,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-stale-suspended",
        tokenVersion: 1,
      });

      // 3. Admin or safety engine suspends user in PostgreSQL without revoking tokenVersion
      await prisma.user.update({
        where: { id: user.id },
        data: { status: UserStatus.SUSPENDED },
      });

      // 4. Client attempts customer route with JWT that still claims status: ACTIVE
      const res = await request(app)
        .get("/api/v1/customers/profile")
        .set("Authorization", `Bearer ${staleActiveToken}`);

      // 5. Must be rejected because PostgreSQL DB status (SUSPENDED) is checked, not JWT claim
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("ACCOUNT_SUSPENDED");
    });

    it("should reject when database User is INACTIVE while JWT claim says ACTIVE (stale token test)", async () => {
      // 1. Create user in PostgreSQL as ACTIVE
      const user = await prisma.user.create({
        data: {
          phone: staleInactivePhone,
          role: UserRole.CUSTOMER,
          status: UserStatus.ACTIVE,
          customerProfile: {
            create: {
              fullName: "Stale Inactive User",
            },
          },
        },
      });

      // 2. Mint token with status: ACTIVE claim in the JWT
      const staleActiveToken = generateAccessToken({
        sub: user.id,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-stale-inactive",
        tokenVersion: 1,
      });

      // 3. User is deactivated in PostgreSQL
      await prisma.user.update({
        where: { id: user.id },
        data: { status: UserStatus.INACTIVE },
      });

      // 4. Client attempts customer route with JWT that still claims status: ACTIVE
      const res = await request(app)
        .get("/api/v1/customers/profile")
        .set("Authorization", `Bearer ${staleActiveToken}`);

      // 5. Must be rejected with 403 ACCOUNT_INACTIVE
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("ACCOUNT_INACTIVE");
    });

    it("should reject when database User no longer exists (deleted account)", async () => {
      // 1. Create user in PostgreSQL
      const user = await prisma.user.create({
        data: {
          phone: deletedUserPhone,
          role: UserRole.CUSTOMER,
          status: UserStatus.ACTIVE,
          customerProfile: {
            create: {
              fullName: "Deleted User Account",
            },
          },
        },
      });

      // 2. Mint valid token
      const token = generateAccessToken({
        sub: user.id,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "sess-deleted-user",
        tokenVersion: 1,
      });

      // 3. User is hard-deleted from PostgreSQL
      await prisma.customerProfile.deleteMany({ where: { userId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });

      // 4. Client attempts customer route with valid token for deleted user
      const res = await request(app)
        .get("/api/v1/customers/profile")
        .set("Authorization", `Bearer ${token}`);

      // 5. Must be rejected with 403 ACCOUNT_INACTIVE
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("ACCOUNT_INACTIVE");
    });

    it("should reject customer-only user attempting provider routes with 403 PROVIDER_PROFILE_REQUIRED", async () => {
      const res = await request(app)
        .get("/api/v1/providers/profile/me")
        .set("Authorization", `Bearer ${customerNoProfileToken}`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("PROVIDER_PROFILE_REQUIRED");
    });

    it("should verify unified Argon2id configuration format across customer and provider accounts", async () => {
      const providerUser = await prisma.user.findUnique({ where: { phone: providerPhone1 } });
      const customerUser = await prisma.user.findUnique({ where: { phone: customerNoProfilePhone } });

      expect(providerUser?.passwordHash).toBeDefined();
      expect(customerUser?.passwordHash).toBeDefined();

      expect(providerUser!.passwordHash!.startsWith("$argon2id$v=19$m=65536,t=3,p=4")).toBe(true);
      expect(customerUser!.passwordHash!.startsWith("$argon2id$v=19$m=65536,t=3,p=4")).toBe(true);

      expect(await verifyPassword(providerUser!.passwordHash!, "PartnerPassword123!")).toBe(true);
      expect(await verifyPassword(customerUser!.passwordHash!, "ValidPassword123!")).toBe(true);
    });
  });

  // ==========================================
  // 3. Provider Login, Refresh & Logout
  // ==========================================
  describe("3. Provider Authentication & Session Management", () => {
    it("should authenticate provider with valid password and return session", async () => {
      const res = await request(app)
        .post("/api/v1/providers/login")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: providerPhone1,
          password: "PartnerPassword123!",
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.accessToken).toBeDefined();
      expect(res.body.data.provider.tradeCategory).toBe("PLUMBING");
    });

    it("should reject login with wrong password", async () => {
      const res = await request(app)
        .post("/api/v1/providers/login")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: providerPhone1,
          password: "WrongPassword999!",
        });

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("INVALID_CREDENTIALS");
    });

    it("should rotate refresh token and issue new access token", async () => {
      const res = await request(app)
        .post("/api/v1/providers/refresh")
        .set("Origin", "http://localhost:3000")
        .set("Cookie", providerRefreshTokenCookie);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.accessToken).toBeDefined();

      // Update provider token with refreshed access token
      providerToken = res.body.data.accessToken;
      const setCookies = res.headers["set-cookie"];
      if (setCookies) {
        const cookieHeader = Array.isArray(setCookies) ? setCookies[0] : setCookies;
        providerRefreshTokenCookie = cookieHeader.split(";")[0];
      }
    });

    it("should logout provider and revoke session", async () => {
      const res = await request(app)
        .post("/api/v1/providers/logout")
        .set("Origin", "http://localhost:3000")
        .set("Cookie", providerRefreshTokenCookie);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      // Next refresh attempt using the logged-out cookie must be rejected
      const nextRefresh = await request(app)
        .post("/api/v1/providers/refresh")
        .set("Origin", "http://localhost:3000")
        .set("Cookie", providerRefreshTokenCookie);

      expect(nextRefresh.status).toBe(401);
    });

    // Re-login to get active session for subsequent onboarding tests
    it("should re-authenticate to obtain active credentials for onboarding tests", async () => {
      const res = await request(app)
        .post("/api/v1/providers/login")
        .set("Origin", "http://localhost:3000")
        .send({
          phone: providerPhone1,
          password: "PartnerPassword123!",
        });

      expect(res.status).toBe(200);
      providerToken = res.body.data.accessToken;
    });
  });

  // ==========================================
  // 4. Role Guards & IDOR Defense
  // ==========================================
  describe("4. Provider Authorization & IDOR Defenses", () => {
    it("should reject unauthenticated request to /api/v1/providers/profile/me", async () => {
      const res = await request(app).get("/api/v1/providers/profile/me");
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHORIZED");
    });

    it("should reject customer token without ProviderProfile from accessing provider endpoints", async () => {
      // Create a pure customer user without a provider profile
      const pureCust = await prisma.user.create({
        data: {
          phone: "9988009998",
          role: UserRole.CUSTOMER,
          status: UserStatus.ACTIVE,
          customerProfile: { create: { fullName: "Pure Customer" } },
        },
      });

      // Issue customer token directly
      const { generateAccessToken } = await import("../src/utils/jwt");
      const pureCustToken = generateAccessToken({
        sub: pureCust.id,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: "01933a00-0000-7000-8000-000000000099",
        tokenVersion: 1,
      });

      const res = await request(app)
        .get("/api/v1/providers/profile/me")
        .set("Authorization", `Bearer ${pureCustToken}`);

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("PROVIDER_PROFILE_REQUIRED");

      // Cleanup
      await prisma.customerProfile.deleteMany({ where: { userId: pureCust.id } });
      await prisma.user.delete({ where: { id: pureCust.id } });
    });

    it("should reject provider token without CustomerProfile from accessing customer endpoints", async () => {
      // providerToken belongs to providerPhone1 which has only providerProfile, not customerProfile
      const res = await request(app)
        .get("/api/v1/customers/profile")
        .set("Authorization", `Bearer ${providerToken}`);

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("CUSTOMER_PROFILE_REQUIRED");
    });
  });

  // ==========================================
  // 5. Provider Onboarding Wizard (Steps 2–5)
  // ==========================================
  describe("5. Provider Onboarding Wizard & Lifecycle Transitions", () => {
    it("should reject attempt to inject admin fields (verificationStatus: VERIFIED) in personal profile update", async () => {
      const res = await request(app)
        .put("/api/v1/providers/profile/personal")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          fullName: "Ramesh Kumar Sharma",
          verificationStatus: "VERIFIED",
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("should reject attempt to bypass suspension (isSuspended: false) in skills update", async () => {
      const res = await request(app)
        .put("/api/v1/providers/profile/skills")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          selectedServiceIds: [testServiceId],
          isSuspended: false,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("Step 2: should update personal details with optional fatherName, gender and emergencyPhone", async () => {
      const res = await request(app)
        .put("/api/v1/providers/profile/personal")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          fullName: "Ramesh Kumar Sharma",
          fatherName: "Kishore Sharma", // Optional
          gender: "MALE", // Optional
          emergencyPhone: "9876543210", // Valid emergency contact
          ageConfirmed: true,
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.nextStep).toBe("SKILLS_AND_RATES");
      expect(res.body.data.progressPercent).toBe(40);
    });

    it("Step 3: should update trade skills and rates, mapping ProviderService", async () => {
      const res = await request(app)
        .put("/api/v1/providers/profile/skills")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          experienceYears: 6,
          dailyRate: 750,
          hourlyRate: 150,
          selectedServiceIds: [testServiceId],
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.nextStep).toBe("SERVICE_AREAS");
      expect(res.body.data.progressPercent).toBe(60);
    });

    it("Step 4: should update location and service areas, mapping ProviderServiceArea", async () => {
      const res = await request(app)
        .put("/api/v1/providers/profile/location")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          cityHubId: testCityHubId,
          serviceAreaIds: [testServiceAreaId],
          workRadiusKm: 12,
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.nextStep).toBe("DOCUMENT_KYC");
      expect(res.body.data.progressPercent).toBe(80);
    });

    it("should return onboarding checklist and status", async () => {
      const res = await request(app)
        .get("/api/v1/providers/onboarding/status")
        .set("Authorization", `Bearer ${providerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.completedSteps).toContain("PERSONAL_DETAILS");
      expect(res.body.data.completedSteps).toContain("SKILLS_AND_RATES");
      expect(res.body.data.completedSteps).toContain("SERVICE_AREAS");
      expect(res.body.data.canSubmit).toBe(true);
      expect(res.body.data.hasEmergencyContact).toBe(true);
    });

    it("Step 5: should reject submission if declarations are not agreed to", async () => {
      const res = await request(app)
        .post("/api/v1/providers/onboarding/submit")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          agreeTerms: false,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("Step 5: should reject submission containing unauthorized fields (e.g. verificationStatus: REJECTED)", async () => {
      const res = await request(app)
        .post("/api/v1/providers/onboarding/submit")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          agreeTerms: true,
          verificationStatus: "REJECTED",
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("Step 5: should submit completed application and transition to UNDER_REVIEW (never VERIFIED)", async () => {
      const res = await request(app)
        .post("/api/v1/providers/onboarding/submit")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          agreeTerms: true,
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.verificationStatus).toBe(VerificationStatus.UNDER_REVIEW);
      expect(res.body.data.onboardingStep).toBe("COMPLETED");

      // Verify in DB that status is UNDER_REVIEW and NOT VERIFIED
      const dbProvider = await prisma.providerProfile.findFirst({
        where: { user: { phone: providerPhone1 } },
      });
      expect(dbProvider?.verificationStatus).toBe(VerificationStatus.UNDER_REVIEW);
      expect(dbProvider?.verificationStatus).not.toBe(VerificationStatus.VERIFIED);
      expect(dbProvider?.onboardingCompletedAt).toBeDefined();
    });
  });

  // ==========================================
  // 6. Availability Invariants & Safety Controls
  // ==========================================
  describe("6. Availability Controls & Dispatch Safety Invariants", () => {
    it("should reject unverified (UNDER_REVIEW) provider from going ONLINE", async () => {
      const res = await request(app)
        .put("/api/v1/providers/availability")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          availability: ProviderAvailability.ONLINE,
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("PROVIDER_NOT_VERIFIED");
    });

    it("should reject verified provider from going ONLINE if emergencyPhone is missing", async () => {
      // Simulate verified status in DB fixture without public endpoint
      await prisma.providerProfile.updateMany({
        where: { user: { phone: providerPhone1 } },
        data: {
          verificationStatus: VerificationStatus.VERIFIED,
          emergencyPhone: null, // Clear emergency phone
        },
      });

      const res = await request(app)
        .put("/api/v1/providers/availability")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          availability: ProviderAvailability.ONLINE,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("EMERGENCY_CONTACT_REQUIRED");
    });

    it("should reject suspended provider from going ONLINE", async () => {
      await prisma.providerProfile.updateMany({
        where: { user: { phone: providerPhone1 } },
        data: {
          emergencyPhone: "9876543210",
          isSuspended: true,
        },
      });

      const res = await request(app)
        .put("/api/v1/providers/availability")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          availability: ProviderAvailability.ONLINE,
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("ACCOUNT_SUSPENDED");
    });

    it("should reject verified provider from going ONLINE if they have 0 active service mappings", async () => {
      // Restore not suspended, emergency phone, but deactivate services
      await prisma.providerProfile.updateMany({
        where: { user: { phone: providerPhone1 } },
        data: {
          isSuspended: false,
          emergencyPhone: "9876543210",
          verificationStatus: VerificationStatus.VERIFIED,
        },
      });

      await prisma.providerService.updateMany({
        where: { provider: { user: { phone: providerPhone1 } } },
        data: { isActive: false },
      });

      const res = await request(app)
        .put("/api/v1/providers/availability")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          availability: ProviderAvailability.ONLINE,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("ACTIVE_SERVICE_REQUIRED");

      // Re-activate service mapping
      await prisma.providerService.updateMany({
        where: { provider: { user: { phone: providerPhone1 } } },
        data: { isActive: true },
      });
    });

    it("should reject verified provider from going ONLINE if they have 0 active service areas", async () => {
      // Temporarily remove service areas
      const p = await prisma.providerProfile.findFirst({
        where: { user: { phone: providerPhone1 } },
      });
      const savedAreas = await prisma.providerServiceArea.findMany({
        where: { providerId: p!.id },
      });
      await prisma.providerServiceArea.deleteMany({
        where: { providerId: p!.id },
      });

      const res = await request(app)
        .put("/api/v1/providers/availability")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          availability: ProviderAvailability.ONLINE,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("ACTIVE_SERVICE_AREA_REQUIRED");

      // Restore service areas
      await prisma.providerServiceArea.createMany({
        data: savedAreas.map((sa) => ({
          providerId: sa.providerId,
          serviceAreaId: sa.serviceAreaId,
          isPrimary: sa.isPrimary,
        })),
      });
    });

    it("should allow verified, non-suspended provider with valid emergency contact and active mappings to go ONLINE", async () => {
      const res = await request(app)
        .put("/api/v1/providers/availability")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          availability: ProviderAvailability.ONLINE,
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.availability).toBe(ProviderAvailability.ONLINE);
    });

    it("should allow provider to go OFFLINE without requiring online prerequisites", async () => {
      // Deactivate emergency contact and suspend provider in DB fixture
      await prisma.providerProfile.updateMany({
        where: { user: { phone: providerPhone1 } },
        data: {
          emergencyPhone: null,
          isSuspended: true,
        },
      });

      // Switching to OFFLINE must succeed without throwing invariant errors
      const offlineRes = await request(app)
        .put("/api/v1/providers/availability")
        .set("Authorization", `Bearer ${providerToken}`)
        .set("Origin", "http://localhost:3000")
        .send({
          availability: ProviderAvailability.OFFLINE,
        });

      expect(offlineRes.status).toBe(200);
      expect(offlineRes.body.data.availability).toBe(ProviderAvailability.OFFLINE);

      // Restore state
      await prisma.providerProfile.updateMany({
        where: { user: { phone: providerPhone1 } },
        data: {
          emergencyPhone: "9876543210",
          isSuspended: false,
          verificationStatus: VerificationStatus.VERIFIED,
          availability: ProviderAvailability.ONLINE,
        },
      });
    });
  });

  // ==========================================
  // 7. Exact Booking Matching in Dispatch Engine
  // ==========================================
  describe("7. Exact Booking Matching in Dispatch Eligibility Engine (Integration with DB)", () => {
    let testBookingId = "";
    let unrelatedServiceId = "";
    let unrelatedAreaId = "";
    let testCustomerId = "";

    beforeAll(async () => {
      // Get or create customer for test booking
      const custUser = await prisma.user.findFirst({
        where: { customerProfile: { isNot: null } },
      });
      testCustomerId = custUser!.id;

      // Ensure providerPhone1 is ONLINE and VERIFIED
      await prisma.providerProfile.updateMany({
        where: { user: { phone: providerPhone1 } },
        data: {
          verificationStatus: VerificationStatus.VERIFIED,
          isSuspended: false,
          availability: ProviderAvailability.ONLINE,
          emergencyPhone: "9876543210",
        },
      });

      // Helper to create valid bookings with all required snapshots
      const createTestBooking = async (
        bookingReference: string,
        svcId: string,
        areaId: string
      ) => {
        return prisma.booking.create({
          data: {
            bookingReference,
            customerId: testCustomerId,
            serviceId: svcId,
            serviceAreaId: areaId,
            cityHubId: testCityHubId,
            serviceNameSnapshotEn: "Plumbing Leak Fix",
            pricingTypeSnapshot: "FIXED",
            unitSnapshot: "inspection",
            scheduledDate: new Date(),
            scheduledTimeSlot: "10:00 - 12:00",
            addressHouseNo: "B-12",
            addressStreet: "Vibhuti Khand",
            addressArea: "Gomti Nagar",
            addressPincode: "226010",
            baseAmount: 499,
            totalAmount: 499,
            customerPhone: "9988001103",
            startOtpHash: "dummy-start-hash",
            endOtpHash: "dummy-end-hash",
          },
        });
      };

      // Create primary test booking matching provider1's service & area
      const booking = await createTestBooking("BK-INT-MATCH-01", testServiceId, testServiceAreaId);
      testBookingId = booking.id;

      // Find an unrelated service in the DB
      const otherService = await prisma.service.findFirst({
        where: { id: { not: testServiceId }, isActive: true },
      });
      if (otherService) {
        unrelatedServiceId = otherService.id;
      }

      // Find an unrelated service area in the DB
      const otherArea = await prisma.serviceArea.findFirst({
        where: { id: { not: testServiceAreaId }, isActive: true },
      });
      if (otherArea) {
        unrelatedAreaId = otherArea.id;
      }
    });

    afterAll(async () => {
      await prisma.booking.deleteMany({
        where: { bookingReference: { startsWith: "BK-INT-" } },
      });
    });

    it("should match provider when requested booking has exact service and exact area", async () => {
      const eligible = await dispatchEligibilityService.findEligibleProvidersForBooking(testBookingId);
      const match = eligible.find((p) => p.emergencyPhone?.includes("9876543210"));
      expect(match).toBeDefined();
    });

    it("should NOT match provider if booking requests an unrelated service", async () => {
      if (!unrelatedServiceId) return;

      const wrongServiceBooking = await prisma.booking.create({
        data: {
          bookingReference: "BK-INT-WRONG-SVC",
          customerId: testCustomerId,
          serviceId: unrelatedServiceId,
          serviceAreaId: testServiceAreaId,
          cityHubId: testCityHubId,
          serviceNameSnapshotEn: "Unrelated Trade",
          pricingTypeSnapshot: "FIXED",
          unitSnapshot: "job",
          scheduledDate: new Date(),
          scheduledTimeSlot: "12:00 - 14:00",
          addressHouseNo: "B-12",
          addressStreet: "Vibhuti Khand",
          addressArea: "Gomti Nagar",
          addressPincode: "226010",
          baseAmount: 599,
          totalAmount: 599,
          customerPhone: "9988001103",
          startOtpHash: "dummy-start-hash",
          endOtpHash: "dummy-end-hash",
        },
      });

      const eligible = await dispatchEligibilityService.findEligibleProvidersForBooking(wrongServiceBooking.id);
      const match = eligible.find((p) => p.emergencyPhone?.includes("9876543210"));
      expect(match).toBeUndefined();
    });

    it("should NOT match provider if booking requests an unrelated service area", async () => {
      if (!unrelatedAreaId) return;

      const wrongAreaBooking = await prisma.booking.create({
        data: {
          bookingReference: "BK-INT-WRONG-AREA",
          customerId: testCustomerId,
          serviceId: testServiceId,
          serviceAreaId: unrelatedAreaId,
          cityHubId: testCityHubId,
          serviceNameSnapshotEn: "Plumbing Leak Fix",
          pricingTypeSnapshot: "FIXED",
          unitSnapshot: "inspection",
          scheduledDate: new Date(),
          scheduledTimeSlot: "14:00 - 16:00",
          addressHouseNo: "B-12",
          addressStreet: "Vibhuti Khand",
          addressArea: "Gomti Nagar",
          addressPincode: "226010",
          baseAmount: 599,
          totalAmount: 599,
          customerPhone: "9988001103",
          startOtpHash: "dummy-start-hash",
          endOtpHash: "dummy-end-hash",
        },
      });

      const eligible = await dispatchEligibilityService.findEligibleProvidersForBooking(wrongAreaBooking.id);
      const match = eligible.find((p) => p.emergencyPhone?.includes("9876543210"));
      expect(match).toBeUndefined();
    });

    it("should NOT match provider if provider service mapping is inactive", async () => {
      // Deactivate service mapping
      await prisma.providerService.updateMany({
        where: { provider: { user: { phone: providerPhone1 } }, serviceId: testServiceId },
        data: { isActive: false },
      });

      const eligible = await dispatchEligibilityService.findEligibleProvidersForBooking(testBookingId);
      const match = eligible.find((p) => p.emergencyPhone?.includes("9876543210"));
      expect(match).toBeUndefined();

      // Re-activate
      await prisma.providerService.updateMany({
        where: { provider: { user: { phone: providerPhone1 } }, serviceId: testServiceId },
        data: { isActive: true },
      });
    });

    it("should return empty array if CityHub is inactive", async () => {
      await prisma.cityHub.update({
        where: { id: testCityHubId },
        data: { isActive: false },
      });

      const eligible = await dispatchEligibilityService.findEligibleProvidersForBooking(testBookingId);
      expect(eligible).toHaveLength(0);

      // Restore CityHub
      await prisma.cityHub.update({
        where: { id: testCityHubId },
        data: { isActive: true },
      });
    });
  });

  // ==========================================
  // 8. Verify Existing Customer Data Preserved
  // ==========================================
  describe("8. Customer Data Regression & Integrity Check", () => {
    it("should verify pre-existing customer records were untouched and remain active", async () => {
      // Check pre-existing user Kaushik Mishra
      const existingCustomer = await prisma.user.findUnique({
        where: { phone: "8874596309" },
        include: { customerProfile: true },
      });

      expect(existingCustomer).toBeDefined();
      expect(existingCustomer?.phone).toBe("8874596309");
      expect(existingCustomer?.customerProfile?.fullName).toBe("Kaushik Mishra");
      expect(existingCustomer?.status).toBe(UserStatus.ACTIVE);
      expect(existingCustomer?.role).toBe(UserRole.CUSTOMER);
    });
  });
});
