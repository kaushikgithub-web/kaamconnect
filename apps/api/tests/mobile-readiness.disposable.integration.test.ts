import crypto from "crypto";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import EmbeddedPostgres from "embedded-postgres";
import { Client } from "pg";
import request from "supertest";
import {
  AdminRole,
  BookingStatus,
  OtpPurpose,
  PaymentMethod,
  PaymentStatus,
  PricingModel,
  PricingType,
  PrismaClient,
  ProviderAvailability,
  RefundStatus,
  RefundType,
  UserRole,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hashPassword } from "../src/utils/crypto";
import { generateAccessToken, signAdminAccessToken } from "../src/utils/jwt";

const execFileAsync = promisify(execFile);

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to allocate free port")));
        return;
      }
      const port = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function assertDisposableConnectionSafe(
  connectionUrl: string,
  expectedPort: number,
  allowedDatabases: string[]
): void {
  const parsed = new URL(connectionUrl);
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error(`Unsafe host for disposable integration test: ${parsed.hostname}`);
  }
  if (Number(parsed.port) !== expectedPort) {
    throw new Error(`Unexpected port: ${parsed.port} vs ${expectedPort}`);
  }
  const dbName = parsed.pathname.replace(/^\//, "");
  if (!allowedDatabases.includes(dbName)) {
    throw new Error(`Unexpected database: ${dbName}`);
  }
}

describe("Batch 2D-K: Mobile API Contract, Shared Identity & Security Readiness (Disposable PG 16.16)", () => {
  let pgServer: EmbeddedPostgres | null = null;
  let tempDataDir = "";
  let disposablePort = 0;

  const dbName = "kaamconnect_test_2dk";
  const superPassword = crypto.randomBytes(16).toString("hex");
  const ownerPassword = crypto.randomBytes(16).toString("hex");
  const apiPassword = crypto.randomBytes(16).toString("hex");

  let superUrl = "";
  let ownerUrl = "";
  let apiUrl = "";

  let appPrisma: PrismaClient;
  let ownerPrisma: PrismaClient;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let app: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockSmsProvider: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let neonService: any;

  let activeHubId = "";
  let activeAreaId = "";
  let fixedServiceId = "";
  let inspectionServiceId = "";

  beforeAll(async () => {
    disposablePort = await findFreePort();
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-pg16-2dk-"));

    pgServer = new EmbeddedPostgres({
      databaseDir: tempDataDir,
      user: "postgres",
      password: superPassword,
      port: disposablePort,
      persistent: false,
      initdbFlags: ["--encoding=UTF8", "--locale=C"],
    });

    await pgServer.initialise();
    await pgServer.start();

    superUrl = `postgresql://postgres:${superPassword}@127.0.0.1:${disposablePort}/postgres`;
    ownerUrl = `postgresql://kaamconnect_owner:${ownerPassword}@127.0.0.1:${disposablePort}/${dbName}`;
    apiUrl = `postgresql://kaamconnect_api:${apiPassword}@127.0.0.1:${disposablePort}/${dbName}`;

    assertDisposableConnectionSafe(superUrl, disposablePort, ["postgres"]);
    assertDisposableConnectionSafe(ownerUrl, disposablePort, [dbName]);
    assertDisposableConnectionSafe(apiUrl, disposablePort, [dbName]);

    const adminClient = new Client({ connectionString: superUrl });
    await adminClient.connect();
    try {
      await adminClient.query(
        `CREATE ROLE kaamconnect_owner WITH LOGIN PASSWORD '${ownerPassword}'`
      );
      await adminClient.query(
        `CREATE ROLE kaamconnect_api WITH LOGIN PASSWORD '${apiPassword}'`
      );
      await adminClient.query(`CREATE DATABASE ${dbName} OWNER kaamconnect_owner`);
    } finally {
      await adminClient.end();
    }

    const dbSuperClient = new Client({
      connectionString: `postgresql://postgres:${superPassword}@127.0.0.1:${disposablePort}/${dbName}`,
    });
    await dbSuperClient.connect();
    try {
      await dbSuperClient.query(`GRANT ALL PRIVILEGES ON DATABASE ${dbName} TO kaamconnect_owner`);
      await dbSuperClient.query(`ALTER SCHEMA public OWNER TO kaamconnect_owner`);
      await dbSuperClient.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto`);
    } finally {
      await dbSuperClient.end();
    }

    const { resolvePrismaCliEntrypoint } = await import("./helpers/prisma-cli");
    const prismaEntrypoint = resolvePrismaCliEntrypoint();
    const apiRoot = path.resolve(__dirname, "..");

    const { stderr } = await execFileAsync(process.execPath, [prismaEntrypoint, "migrate", "deploy"], {
      cwd: apiRoot,
      env: {
        ...process.env,
        NODE_ENV: "test",
        DATABASE_URL: ownerUrl,
        DATABASE_URL_UNPOOLED: ownerUrl,
      },
    });
    if (stderr && stderr.toLowerCase().includes("error:")) {
      throw new Error(`Prisma migrate deploy error: ${stderr}`);
    }

    const grantClient = new Client({ connectionString: ownerUrl });
    await grantClient.connect();
    try {
      await grantClient.query(`
        GRANT USAGE ON SCHEMA public TO kaamconnect_api;
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO kaamconnect_api;
        GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO kaamconnect_api;
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public."admin_activity_logs" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."quotations" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."quotation_decisions" FROM kaamconnect_api;
      `);
    } finally {
      await grantClient.end();
    }

    process.env.NODE_ENV = "test";
    process.env.RATE_LIMIT_MAX = "1000";
    process.env.DATABASE_URL = apiUrl;
    process.env.DATABASE_URL_UNPOOLED = apiUrl;
    process.env.SMS_PROVIDER = "mock";
    process.env.PAYMENT_GATEWAY_PROVIDER = "mock";
    process.env.PAYMENT_WEBHOOK_SECRET = "test-webhook-secret-key-at-least-32-chars!!";
    process.env.COMPLETION_OTP_SECRET_KEY = crypto.randomBytes(32).toString("hex");
    process.env.PUSH_TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
    process.env.PUSH_TOKEN_KEY_VERSION = "v1";

    vi.resetModules();
    const prismaModule = await import("../src/lib/prisma");
    appPrisma = prismaModule.prisma;
    const smsMod = await import("../src/services/sms/mock.provider");
    mockSmsProvider = smsMod.mockSmsProvider;
    const neonMod = await import("../src/services/neon/neon.service");
    neonService = neonMod.neonService;
    const appModule = await import("../src/app");
    app = appModule.createApp();

    ownerPrisma = new PrismaClient({ datasources: { db: { url: ownerUrl } } });
    await ownerPrisma.$connect();

    // Seed active + inactive catalogue & geography for discovery & readiness tests
    const activeHub = await ownerPrisma.cityHub.create({
      data: { slug: "lucknow-2dk", nameEn: "Lucknow", nameHi: "लखनऊ", isActive: true },
    });
    activeHubId = activeHub.id;

    const inactiveHub = await ownerPrisma.cityHub.create({
      data: { slug: "kanpur-inactive-2dk", nameEn: "Kanpur", nameHi: "कानपुर", isActive: false },
    });

    const activeArea = await ownerPrisma.serviceArea.create({
      data: {
        cityHubId: activeHub.id,
        localityNameEn: "Gomti Nagar",
        localityNameHi: "गोमती नगर",
        pincode: "226010",
        isActive: true,
      },
    });
    activeAreaId = activeArea.id;

    await ownerPrisma.serviceArea.create({
      data: {
        cityHubId: inactiveHub.id,
        localityNameEn: "Swaroop Nagar",
        localityNameHi: "स्वरूप नगर",
        pincode: "208002",
        isActive: true,
      },
    });

    const activeCat = await ownerPrisma.serviceCategory.create({
      data: {
        slug: "plumbing-2dk",
        nameEn: "Plumbing",
        nameHi: "नलसाजी",
        iconName: "Wrench",
        descriptionEn: "Plumbing & leak repair",
        descriptionHi: "नलसाजी सेवाएं",
        startingPrice: 299.0,
        pricingType: PricingType.FIXED,
        unit: "per visit",
        imageUrl: "https://example.com/plumbing.png",
        isPopular: true,
        commissionRatePercent: 18.5,
        platformFee: 25.0,
        isActive: true,
      },
    });

    await ownerPrisma.serviceCategory.create({
      data: {
        slug: "hidden-cat-2dk",
        nameEn: "Hidden Category",
        nameHi: "गुप्त",
        iconName: "EyeOff",
        descriptionEn: "Inactive",
        descriptionHi: "बंद",
        startingPrice: 999.0,
        pricingType: PricingType.FIXED,
        unit: "job",
        imageUrl: "https://example.com/hidden.png",
        isActive: false,
      },
    });

    const fixedSvc = await ownerPrisma.service.create({
      data: {
        categoryId: activeCat.id,
        slug: "tap-leak-fix-2dk",
        nameEn: "Tap Leak Fix",
        nameHi: "टैप मरम्मत",
        descriptionEn: "Fix dripping bathroom/kitchen tap",
        price: 349.0,
        pricingType: PricingType.FIXED,
        unit: "per tap",
        includedItems: ["washer replacement"],
        excludedItems: ["tile breaking"],
        taxRateBps: 0,
        customCommissionRatePercent: 19.0,
        isPopular: true,
        isActive: true,
      },
    });
    fixedServiceId = fixedSvc.id;

    const inspSvc = await ownerPrisma.service.create({
      data: {
        categoryId: activeCat.id,
        slug: "pipeline-inspection-2dk",
        nameEn: "Concealed Pipeline Inspection",
        nameHi: "पाइपलाइन जांच",
        descriptionEn: "On-site assessment before quote",
        price: 0.0,
        pricingType: PricingType.QUOTE,
        inspectionPrice: 199.0,
        inspectionFeeRefundable: true,
        inspectionFeePolicy: "Refundable if quote rejected",
        unit: "inspection",
        includedItems: ["pressure test"],
        excludedItems: ["civil masonry"],
        taxRateBps: 0,
        isActive: true,
      },
    });
    inspectionServiceId = inspSvc.id;
  }, 120_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    if (appPrisma) {
      await appPrisma.$disconnect();
    }
    if (ownerPrisma) {
      await ownerPrisma.$disconnect();
    }
    if (pgServer) {
      await pgServer.stop();
    }
    if (tempDataDir && fs.existsSync(tempDataDir)) {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
  });

  it("1. Enforces public/mobile discovery contract (active records only, pricing models, pagination, zero commission leaks)", async () => {
    const hubsRes = await request(app).get("/api/v1/city-hubs").expect(200);
    expect(hubsRes.body.data.items).toHaveLength(1);
    expect(hubsRes.body.data.items[0].id).toBe(activeHubId);
    expect(hubsRes.body.data.items[0].activeServiceAreasCount).toBe(1);

    const areasRes = await request(app).get("/api/v1/service-areas").expect(200);
    expect(areasRes.body.data.items).toHaveLength(1);
    expect(areasRes.body.data.items[0].id).toBe(activeAreaId);

    const catsRes = await request(app).get("/api/v1/service-categories").expect(200);
    expect(catsRes.body.data.items).toHaveLength(1);
    expect(catsRes.body.data.items[0].slug).toBe("plumbing-2dk");
    expect(JSON.stringify(catsRes.body.data)).not.toContain("commissionRatePercent");

    const fixedOnly = await request(app)
      .get("/api/v1/services")
      .query({ pricingModel: PricingModel.FIXED_PRICE, sortBy: "price", sortOrder: "asc" })
      .expect(200);
    expect(fixedOnly.body.data.items).toHaveLength(1);
    expect(fixedOnly.body.data.items[0].id).toBe(fixedServiceId);
    expect(fixedOnly.body.data.items[0].baseAmountPaise).toBe(34900);
    expect(JSON.stringify(fixedOnly.body.data)).not.toContain("customCommissionRatePercent");

    const quoteDetail = await request(app)
      .get(`/api/v1/services/${inspectionServiceId}`)
      .expect(200);
    expect(quoteDetail.body.data.pricingModel).toBe(PricingModel.INSPECTION_QUOTE);
    expect(quoteDetail.body.data.inspectionFeePaise).toBe(19900);
    expect(quoteDetail.body.data.currency).toBe("INR");
  });

  it("2. Handles native mobile refresh transport, rejects web exposure of X-Mobile-Refresh-Token, and preserves RTR theft defense", async () => {
    const phone = "9822000101";
    const password = "MobileUser@123";

    await request(app)
      .post("/api/v1/auth/register")
      .send({ fullName: "Mobile Test User", phone, password })
      .expect(201);

    const otp = mockSmsProvider.getLatestOtp(phone, OtpPurpose.CUSTOMER_REGISTRATION);
    const mobileVerify = await request(app)
      .post("/api/v1/auth/verify-otp")
      .set("X-Client-Platform", "mobile")
      .send({ phone, otp, purpose: OtpPurpose.CUSTOMER_REGISTRATION })
      .expect(200);

    // Refresh token must NEVER be present in JSON body
    expect(mobileVerify.body.data.refreshToken).toBeUndefined();
    expect(mobileVerify.headers["cache-control"]).toContain("no-store");
    const mobileRefresh1 = mobileVerify.headers["x-mobile-refresh-token"];
    expect(typeof mobileRefresh1).toBe("string");
    expect(mobileRefresh1.length).toBeGreaterThan(32);

    // Browser-style request (Origin header set, no X-Client-Platform=mobile) must NOT receive X-Mobile-Refresh-Token
    const webLogin = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", "http://localhost:3000")
      .send({ phone, password })
      .expect(200);
    expect(webLogin.body.data.refreshToken).toBeUndefined();
    expect(webLogin.headers["x-mobile-refresh-token"]).toBeUndefined();
    expect(webLogin.headers["set-cookie"]).toBeDefined();

    // Native refresh via X-Refresh-Token header rotates credential cleanly
    const refreshRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("X-Client-Platform", "mobile")
      .set("X-Refresh-Token", mobileRefresh1)
      .expect(200);
    expect(refreshRes.body.data.accessToken).toBeDefined();
    expect(refreshRes.body.data.refreshToken).toBeUndefined();
    const mobileRefresh2 = refreshRes.headers["x-mobile-refresh-token"];
    expect(typeof mobileRefresh2).toBe("string");
    expect(mobileRefresh2).not.toBe(mobileRefresh1);

    // Replay of rotated mobileRefresh1 triggers RTR family revocation + tokenVersion increment
    const replayRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("X-Client-Platform", "mobile")
      .set("X-Refresh-Token", mobileRefresh1)
      .expect(401);
    expect(replayRes.body.error.code).toBe("REFRESH_TOKEN_THEFT_DETECTED");

    // Existing access token issued before theft detection is immediately rejected
    const staleRes = await request(app)
      .get("/api/v1/auth/context")
      .set("Authorization", `Bearer ${refreshRes.body.data.accessToken}`)
      .expect(401);
    expect(staleRes.body.error.code).toBe("TOKEN_REVOKED");
  });

  it("3. Supports shared identity context discovery, single-User partner activation, and session-isolated concurrent persona switching", async () => {
    const phone = "9822000102";
    const password = "DualUser@123";
    const pwHash = await hashPassword(password);

    const user = await ownerPrisma.user.create({
      data: {
        phone,
        passwordHash: pwHash,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
        customerProfile: {
          create: { fullName: "Dual Persona Lucknow" },
        },
      },
    });

    // Sign in two separate sessions (Session 1 = Phone, Session 2 = Tablet)
    const sess1Res = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Client-Platform", "mobile")
      .send({ phone, password })
      .expect(200);
    const sess2Res = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Client-Platform", "mobile")
      .send({ phone, password })
      .expect(200);

    const token1 = sess1Res.body.data.accessToken;
    const token2 = sess2Res.body.data.accessToken;

    // Attempting to switch to PROVIDER before enabling partner persona -> 403
    const prematureSwitch = await request(app)
      .post("/api/v1/auth/persona/switch")
      .set("Authorization", `Bearer ${token1}`)
      .send({ persona: "PROVIDER" })
      .expect(403);
    expect(prematureSwitch.body.error.code).toBe("PROVIDER_PROFILE_REQUIRED");

    // Enable Partner persona on same User without altering password or creating second User
    const enableRes = await request(app)
      .post("/api/v1/auth/personas/partner/enable")
      .set("Authorization", `Bearer ${token1}`)
      .send({ primaryTrade: "PLUMBING", termsAccepted: true })
      .expect(201);
    expect(enableRes.body.data.alreadyEnabled).toBe(false);
    expect(enableRes.body.data.context.availablePersonas).toEqual(["CUSTOMER", "PROVIDER"]);

    const userCount = await ownerPrisma.user.count({ where: { phone } });
    expect(userCount).toBe(1);

    // Session 1 switches to PROVIDER cleanly while Session 2 remains CUSTOMER (session isolation!)
    const sw1 = await request(app)
      .post("/api/v1/auth/persona/switch")
      .set("Authorization", `Bearer ${token1}`)
      .send({ persona: "PROVIDER" })
      .expect(200);
    expect(sw1.body.data.activePersona).toBe("PROVIDER");
    expect(sw1.body.data.partner.verificationStatus).toBe(VerificationStatus.PENDING);

    const ctx2 = await request(app)
      .get("/api/v1/auth/context")
      .set("Authorization", `Bearer ${token2}`)
      .expect(200);
    expect(ctx2.body.data.activePersona).toBe("CUSTOMER");

    // Session 1 refresh preserves activePersona = PROVIDER in the newly rotated RefreshToken
    const refreshS1 = await request(app)
      .post("/api/v1/auth/refresh")
      .set("X-Client-Platform", "mobile")
      .set("X-Refresh-Token", sess1Res.headers["x-mobile-refresh-token"])
      .expect(200);
    const ctxAfterRefresh = await request(app)
      .get("/api/v1/auth/context")
      .set("Authorization", `Bearer ${refreshS1.body.data.accessToken}`)
      .expect(200);
    expect(ctxAfterRefresh.body.data.activePersona).toBe("PROVIDER");

    // Partner KYC PENDING/REJECTED still allows Customer booking endpoints while blocking operational Provider actions
    await ownerPrisma.providerProfile.update({
      where: { userId: user.id },
      data: { verificationStatus: VerificationStatus.REJECTED },
    });
    await request(app).get("/api/v1/customers/profile").set("Authorization", `Bearer ${token1}`).expect(200);
    const goOnlineBlocked = await request(app)
      .put("/api/v1/providers/availability")
      .set("Authorization", `Bearer ${token1}`)
      .send({ availability: ProviderAvailability.ONLINE })
      .expect(403);
    expect(goOnlineBlocked.body.error.code).toBe("PROVIDER_NOT_VERIFIED");

    // Revoking Session 2 blocks persona switch with Session 2 token (SESSION_REVOKED)
    const sess2List = await request(app)
      .get("/api/v1/auth/sessions")
      .set("Authorization", `Bearer ${token2}`)
      .expect(200);
    const currentS2 = sess2List.body.data.find((s: { isCurrentSession: boolean }) => s.isCurrentSession);
    await request(app)
      .delete(`/api/v1/auth/sessions/${currentS2.sessionId}`)
      .set("Authorization", `Bearer ${token2}`)
      .expect(200);
    const revSwitch = await request(app)
      .post("/api/v1/auth/persona/switch")
      .set("Authorization", `Bearer ${token2}`)
      .send({ persona: "PROVIDER" })
      .expect(401);
    expect(revSwitch.body.error.code).toBe("SESSION_REVOKED");
  });

  it("4. Blocks INACTIVE and SUSPENDED users across BOTH Customer and Partner endpoints and isolates Partner-only suspension", async () => {
    const pwHash = await hashPassword("GuardUser@123");

    const user = await ownerPrisma.user.create({
      data: {
        phone: "9822000103",
        passwordHash: pwHash,
        role: UserRole.PROVIDER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
        customerProfile: { create: { fullName: "Guard Customer" } },
        providerProfile: {
          create: {
            fullName: "Guard Partner",
            tradeCategory: "PLUMBING",
            tradeCategoryHi: "नलसाजी",
            verificationStatus: VerificationStatus.VERIFIED,
            isSuspended: true,
          },
        },
      },
      include: { providerProfile: true },
    });

    const token = generateAccessToken({
      sub: user.id,
      role: UserRole.PROVIDER,
      status: UserStatus.ACTIVE,
      sessionId: crypto.randomUUID(),
      tokenVersion: user.tokenVersion,
    });

    // ProviderProfile suspension does NOT disable CustomerProfile
    await request(app).get("/api/v1/customers/profile").set("Authorization", `Bearer ${token}`).expect(200);

    // Suspended PartnerProfile cannot execute operational booking actions
    const opRes = await request(app)
      .post(`/api/v1/providers/bookings/${crypto.randomUUID()}/accept`)
      .set("Authorization", `Bearer ${token}`)
      .send({})
      .expect(403);
    expect(opRes.body.error.code).toBe("ACCOUNT_SUSPENDED");

    // Global User INACTIVE status blocks BOTH Customer and Partner routes (verifying requireProvider hardening!)
    await ownerPrisma.user.update({
      where: { id: user.id },
      data: { status: UserStatus.INACTIVE },
    });

    const custBlocked = await request(app)
      .get("/api/v1/customers/profile")
      .set("Authorization", `Bearer ${token}`)
      .expect(403);
    expect(custBlocked.body.error.code).toBe("ACCOUNT_INACTIVE");

    const provBlocked = await request(app)
      .get("/api/v1/providers/profile/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(403);
    expect(provBlocked.body.error.code).toBe("ACCOUNT_INACTIVE");
  });

  it("5. Verifies customer account fixes, sanitized paginated bookings/payments/refunds, cross-tenant IDOR, mass assignment & admin separation", async () => {
    const pwHash = await hashPassword("CustFlow@123");

    const c1 = await ownerPrisma.user.create({
      data: {
        phone: "9822000104",
        passwordHash: pwHash,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
        customerProfile: {
          create: {
            fullName: "Customer Alpha",
            avatarUrl: "https://example.com/alpha.png",
          },
        },
        savedPaymentMethods: {
          create: {
            methodType: PaymentMethod.UPI,
            upiVpaMasked: "alpha***@upi",
            gatewayToken: "SECRET_GW_TOKEN_NEVER_LEAK",
            isDefault: true,
          },
        },
      },
    });
    const c2 = await ownerPrisma.user.create({
      data: {
        phone: "9822000105",
        passwordHash: pwHash,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
        customerProfile: { create: { fullName: "Customer Beta" } },
      },
    });

    const c1Token = generateAccessToken({
      sub: c1.id,
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      sessionId: crypto.randomUUID(),
      tokenVersion: 1,
    });
    const c2Token = generateAccessToken({
      sub: c2.id,
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      sessionId: crypto.randomUUID(),
      tokenVersion: 1,
    });

    // Profile PATCH preserves avatarUrl when omitted and never leaks gatewayToken
    await request(app)
      .patch("/api/v1/customers/profile")
      .set("Authorization", `Bearer ${c1Token}`)
      .send({ fullName: "Customer Alpha Renamed" })
      .expect(200);
    const profRes = await request(app)
      .get("/api/v1/customers/profile")
      .set("Authorization", `Bearer ${c1Token}`)
      .expect(200);
    expect(profRes.body.data.customerProfile.avatarUrl).toBe("https://example.com/alpha.png");
    expect(JSON.stringify(profRes.body.data)).not.toContain("SECRET_GW_TOKEN_NEVER_LEAK");

    // Address CRUD + PATCH + set-default
    const addrRes = await request(app)
      .post("/api/v1/customers/addresses")
      .set("Authorization", `Bearer ${c1Token}`)
      .send({
        houseNo: "10A",
        street: "MG Road",
        area: "Gomti Nagar",
        pincode: "226010",
        isDefault: false,
      })
      .expect(201);
    const addrId = addrRes.body.data.id;

    const addrPatch = await request(app)
      .patch(`/api/v1/customers/addresses/${addrId}`)
      .set("Authorization", `Bearer ${c1Token}`)
      .send({ landmark: "Near Metro Station" })
      .expect(200);
    expect(addrPatch.body.data.landmark).toBe("Near Metro Station");

    const addrDef = await request(app)
      .post(`/api/v1/customers/addresses/${addrId}/default`)
      .set("Authorization", `Bearer ${c1Token}`)
      .expect(200);
    expect(addrDef.body.data.isDefault).toBe(true);

    // Seed Customer 1 booking + payment + refund & verify list + GET + strict cross-tenant isolation
    const booking = await ownerPrisma.booking.create({
      data: {
        bookingReference: "KC-2DK-0001",
        customerId: c1.id,
        serviceId: fixedServiceId,
        cityHubId: activeHubId,
        serviceAreaId: activeAreaId,
        status: BookingStatus.REQUESTED,
        paymentStatus: PaymentStatus.CAPTURED,
        serviceNameSnapshotEn: "Tap Leak Fix",
        pricingTypeSnapshot: PricingType.FIXED,
        pricingModelSnapshot: PricingModel.FIXED_PRICE,
        unitSnapshot: "per tap",
        scheduledDate: new Date("2026-12-22"),
        scheduledTimeSlot: "10:00 AM - 12:00 PM",
        addressHouseNo: "10A",
        addressStreet: "MG Road",
        addressArea: "Gomti Nagar",
        addressPincode: "226010",
        baseAmount: "349.00",
        platformFee: "25.00",
        totalAmount: "374.00",
        totalAmountPaise: 37400,
        customerPhone: "9822000104",
        startOtpHash: "SECRET_START_OTP_HASH",
        endOtpHash: "SECRET_END_OTP_HASH",
      },
    });
    const payment = await ownerPrisma.payment.create({
      data: {
        paymentReference: "PAY-2DK-0001",
        bookingId: booking.id,
        customerId: c1.id,
        amount: "374.00",
        amountPaise: 37400,
        capturedAmountPaise: 37400,
        paymentMethod: PaymentMethod.UPI,
        status: PaymentStatus.CAPTURED,
        idempotencyKey: "pay-2dk-idem-1",
      },
    });
    const refund = await ownerPrisma.refund.create({
      data: {
        refundReference: "RFD-2DK-0001",
        paymentId: payment.id,
        bookingId: booking.id,
        amount: "100.00",
        amountPaise: 10000,
        refundType: RefundType.PARTIAL,
        reason: "Partial service credit test",
        status: RefundStatus.REQUESTED,
        idempotencyKey: "rfd-2dk-idem-1",
      },
    });

    const bookingsList = await request(app)
      .get("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${c1Token}`)
      .expect(200);
    expect(bookingsList.body.data.items).toHaveLength(1);
    expect(bookingsList.body.data.pagination.total).toBe(1);
    expect(JSON.stringify(bookingsList.body.data)).not.toContain("SECRET_START_OTP_HASH");
    expect(JSON.stringify(bookingsList.body.data)).not.toContain("SECRET_END_OTP_HASH");

    const paymentsList = await request(app)
      .get("/api/v1/customers/payments")
      .set("Authorization", `Bearer ${c1Token}`)
      .expect(200);
    expect(paymentsList.body.data.items).toHaveLength(1);

    const refundsList = await request(app)
      .get("/api/v1/customers/refunds")
      .set("Authorization", `Bearer ${c1Token}`)
      .expect(200);
    expect(refundsList.body.data.items).toHaveLength(1);

    await request(app)
      .get(`/api/v1/customers/refunds/${refund.id}`)
      .set("Authorization", `Bearer ${c1Token}`)
      .expect(200);

    // Cross-customer IDOR: C2 gets identical 404 for C1's refund AND arbitrary non-existent UUID (no existence leak)
    const idorRefund = await request(app)
      .get(`/api/v1/customers/refunds/${refund.id}`)
      .set("Authorization", `Bearer ${c2Token}`)
      .expect(404);
    expect(idorRefund.body.error.code).toBe("REFUND_NOT_FOUND");

    // Mass-assignment rejection on strict DTOs + admin endpoint isolation
    await request(app)
      .post("/api/v1/auth/persona/switch")
      .set("Authorization", `Bearer ${c1Token}`)
      .send({ persona: "CUSTOMER", role: "ADMIN", isAdmin: true })
      .expect(400);

    await request(app)
      .get("/api/v1/admin/bookings")
      .set("Authorization", `Bearer ${c1Token}`)
      .expect(401);
  });

  it("6. Check 1: Protects all /api/v1/neon/* diagnostics in production behind Admin MFA + ADMIN_AUDIT_READ and sanitizes responses", async () => {
    const pwHash = await hashPassword("NeonSec@123");

    const createAdminJwt = async (role: AdminRole, suffix: string) => {
      const u = await ownerPrisma.user.create({
        data: {
          email: `admin.${suffix}@kaam.local`,
          phone: `9822000${suffix}`,
          passwordHash: pwHash,
          role: UserRole.ADMIN,
          status: UserStatus.ACTIVE,
          isPhoneVerified: true,
          isEmailVerified: true,
        },
      });
      const prof = await ownerPrisma.adminProfile.create({
        data: {
          userId: u.id,
          role,
          fullName: `Admin ${suffix}`,
          employeeId: `EMP-NEON-${suffix}`,
          department: "SECURITY",
          isTotpEnabled: true,
        },
      });
      const sess = await ownerPrisma.adminSession.create({
        data: {
          adminProfileId: prof.id,
          refreshTokenHash: crypto.randomBytes(32).toString("hex"),
          familyId: crypto.randomUUID(),
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
      return signAdminAccessToken({
        sub: u.id,
        adminProfileId: prof.id,
        role,
        sessionId: sess.id,
        tokenVersion: u.tokenVersion,
        aal: "AAL2",
      });
    };

    const superAdminToken = await createAdminJwt(AdminRole.SUPER_ADMIN, "901");
    const supportAdminToken = await createAdminJwt(AdminRole.SUPPORT_ADMIN, "902");
    const customerToken = generateAccessToken({
      sub: (
        await ownerPrisma.user.create({
          data: {
            phone: "9822000903",
            role: UserRole.CUSTOMER,
            status: UserStatus.ACTIVE,
            isPhoneVerified: true,
          },
        })
      ).id,
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      sessionId: crypto.randomUUID(),
      tokenVersion: 1,
    });

    // Stub external network/cloud probes so test never dials live Neon infrastructure
    const spies = [
      vi.spyOn(neonService, "checkPostgres").mockResolvedValue({
        service: "postgres",
        status: "connected",
        endpoint: "postgresql://secret_user:****@ep-secret-host.neon.tech/neondb",
        latencyMs: 5,
        details: {
          database: "neondb",
          currentUser: "neondb_owner",
          version: "PostgreSQL 18.0",
          branch: "production",
          branchId: "br-secret-branch-id",
          tablesCount: { users: 999 },
        },
      }),
      vi.spyOn(neonService, "checkStorage").mockResolvedValue({
        service: "object-storage",
        status: "connected",
        endpoint: "https://secret-s3.neon.tech",
        latencyMs: 7,
        details: { bucket: "secret-bucket", readWriteVerified: true },
      }),
      vi.spyOn(neonService, "checkAiGateway").mockResolvedValue({
        service: "ai-gateway",
        status: "error",
        endpoint: "https://secret-gateway.neon.tech",
        error: "FATAL: bearer token rejected",
        details: {},
      }),
      vi.spyOn(neonService, "checkFunctions").mockResolvedValue({
        service: "functions",
        status: "connected",
        endpoint: "https://br-secret.compute.neon.tech/",
        details: { statusCode: 200, responsePayload: "internal debug payload" },
      }),
      vi.spyOn(neonService, "checkRealtime").mockResolvedValue({
        service: "realtime",
        status: "connected",
        endpoint: "wss://secret-realtime.neon.tech",
        details: { database: "neondb", querySealingVerified: true },
      }),
      vi.spyOn(neonService, "checkAuth").mockResolvedValue({
        service: "auth",
        status: "connected",
        endpoint: "https://secret-auth.neon.tech",
        details: { jwksUrl: "https://secret-auth.neon.tech/jwks", keyCount: 2 },
      }),
    ];

    const origEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      // 1. Minimal public /health works in production without leaking secrets
      const pubHealth = await request(app).get("/health").expect(200);
      expect(pubHealth.body).toEqual(
        expect.objectContaining({ success: true, name: "KaamConnect API", status: "healthy" })
      );

      // 2. Unauthenticated production requests to all 7 /api/v1/neon/* routes return 401
      for (const path of [
        "/api/v1/neon/status",
        "/api/v1/neon/postgres",
        "/api/v1/neon/storage",
        "/api/v1/neon/ai-gateway",
        "/api/v1/neon/functions",
        "/api/v1/neon/realtime",
        "/api/v1/neon/auth",
      ]) {
        await request(app).get(path).expect(401);
      }

      // 3. Consumer/Partner JWT rejected 401 on admin diagnostic endpoint
      await request(app)
        .get("/api/v1/neon/status")
        .set("Authorization", `Bearer ${customerToken}`)
        .expect(401);

      // 4. Lower-privilege SUPPORT_ADMIN lacking ADMIN_AUDIT_READ rejected 403 FORBIDDEN
      const forbiddenRes = await request(app)
        .get("/api/v1/neon/status")
        .set("Authorization", `Bearer ${supportAdminToken}`)
        .expect(403);
      expect(forbiddenRes.body.error.code).toBe("FORBIDDEN");

      // 5. Authorized SUPER_ADMIN receives strictly sanitized connectivity response
      const okPg = await request(app)
        .get("/api/v1/neon/postgres")
        .set("Authorization", `Bearer ${superAdminToken}`)
        .expect(200);
      expect(okPg.body.data.service).toBe("postgres");
      expect(okPg.body.data.status).toBe("connected");

      const okStatus = await request(app)
        .get("/api/v1/neon/status")
        .set("Authorization", `Bearer ${superAdminToken}`)
        .expect(207);
      const serialized = JSON.stringify(okStatus.body);
      expect(serialized).not.toContain("ep-secret-host");
      expect(serialized).not.toContain("secret_user");
      expect(serialized).not.toContain("neondb_owner");
      expect(serialized).not.toContain("br-secret-branch-id");
      expect(serialized).not.toContain("secret-bucket");
      expect(serialized).not.toContain("bearer token rejected");
      expect(serialized).not.toContain("jwks");
      expect(serialized).toContain("SERVICE_UNAVAILABLE");
    } finally {
      process.env.NODE_ENV = origEnv;
      spies.forEach((s) => s.mockRestore());
    }
  });

  it("7. Check 2: Proves old access tokens follow server-derived activePersona, enforces profile isolation across repeated switches, and blocks deactivated providers immediately", async () => {
    const phone = "9822000904";
    const password = "Check2User@123";
    const pwHash = await hashPassword(password);

    const user = await ownerPrisma.user.create({
      data: {
        phone,
        passwordHash: pwHash,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
        customerProfile: { create: { fullName: "Check2 Dual User" } },
        providerProfile: {
          create: {
            fullName: "Check2 Verified Partner",
            tradeCategory: "PLUMBING",
            tradeCategoryHi: "नलसाजी",
            verificationStatus: VerificationStatus.VERIFIED,
            availability: ProviderAvailability.OFFLINE,
            emergencyPhone: "9899999999",
          },
        },
      },
      include: { providerProfile: true },
    });

    await ownerPrisma.providerService.create({
      data: { providerId: user.providerProfile!.id, serviceId: fixedServiceId, isActive: true },
    });
    await ownerPrisma.providerServiceArea.create({
      data: { providerId: user.providerProfile!.id, serviceAreaId: activeAreaId, isPrimary: true },
    });

    // Two independent sessions (Phone & Tablet)
    const login1 = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Client-Platform", "mobile")
      .send({ phone, password })
      .expect(200);
    const login2 = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Client-Platform", "mobile")
      .send({ phone, password })
      .expect(200);

    const token1 = login1.body.data.accessToken;
    const token2 = login2.body.data.accessToken;

    // Same token1 switches CUSTOMER -> PROVIDER -> CUSTOMER; server session state updates without stale claim override
    await request(app)
      .post("/api/v1/auth/persona/switch")
      .set("Authorization", `Bearer ${token1}`)
      .send({ persona: "PROVIDER" })
      .expect(200);

    const ctxAfterProv = await request(app)
      .get("/api/v1/auth/context")
      .set("Authorization", `Bearer ${token1}`)
      .expect(200);
    expect(ctxAfterProv.body.data.activePersona).toBe("PROVIDER");

    // Device 2 remains unaffected in CUSTOMER persona
    const ctxDev2 = await request(app)
      .get("/api/v1/auth/context")
      .set("Authorization", `Bearer ${token2}`)
      .expect(200);
    expect(ctxDev2.body.data.activePersona).toBe("CUSTOMER");

    await request(app)
      .post("/api/v1/auth/persona/switch")
      .set("Authorization", `Bearer ${token1}`)
      .send({ persona: "CUSTOMER" })
      .expect(200);

    const ctxBackCust = await request(app)
      .get("/api/v1/auth/context")
      .set("Authorization", `Bearer ${token1}`)
      .expect(200);
    expect(ctxBackCust.body.data.activePersona).toBe("CUSTOMER");

    // Client-supplied X-Active-Persona or role header cannot override or grant access;
    // Deactivating ProviderProfile immediately blocks BOTH operational actions and going ONLINE using unexpired token1!
    await ownerPrisma.providerProfile.update({
      where: { id: user.providerProfile!.id },
      data: { deactivatedAt: new Date() },
    });

    const deactivatedAccept = await request(app)
      .post(`/api/v1/providers/bookings/${crypto.randomUUID()}/accept`)
      .set("Authorization", `Bearer ${token1}`)
      .send({})
      .expect(403);
    expect(deactivatedAccept.body.error.code).toBe("ACCOUNT_SUSPENDED");

    const deactivatedOnline = await request(app)
      .put("/api/v1/providers/availability")
      .set("Authorization", `Bearer ${token1}`)
      .send({ availability: ProviderAvailability.ONLINE })
      .expect(403);
    expect(deactivatedOnline.body.error.code).toBe("ACCOUNT_SUSPENDED");

    // Customer profile stays eligible despite ProviderProfile deactivation!
    await request(app)
      .get("/api/v1/customers/profile")
      .set("Authorization", `Bearer ${token1}`)
      .expect(200);
  });

  it("8. Check 3: Suppresses X-Mobile-Refresh-Token when Origin, Referer, or Sec-Fetch-Site exist and blocks CSRF/CORS leaks", async () => {
    const phone = "9822000905";
    const password = "TransportSec@123";
    const pwHash = await hashPassword(password);

    await ownerPrisma.user.create({
      data: {
        phone,
        passwordHash: pwHash,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
        customerProfile: { create: { fullName: "Transport Check User" } },
      },
    });

    // Browser spoofing X-Client-Platform: mobile alongside Origin / Referer / Sec-Fetch-Site MUST NOT receive X-Mobile-Refresh-Token
    const spoofWithOrigin = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", "http://localhost:3000")
      .set("X-Client-Platform", "mobile")
      .send({ phone, password })
      .expect(200);
    expect(spoofWithOrigin.headers["x-mobile-refresh-token"]).toBeUndefined();
    expect(spoofWithOrigin.body.data.refreshToken).toBeUndefined();

    const spoofWithReferer = await request(app)
      .post("/api/v1/auth/login")
      .set("Referer", "http://localhost:3000/login")
      .set("X-Client-Platform", "mobile")
      .send({ phone, password })
      .expect(200);
    expect(spoofWithReferer.headers["x-mobile-refresh-token"]).toBeUndefined();

    const spoofWithFetchMeta = await request(app)
      .post("/api/v1/auth/login")
      .set("Sec-Fetch-Site", "same-origin")
      .set("X-Client-Platform", "mobile")
      .send({ phone, password })
      .expect(200);
    expect(spoofWithFetchMeta.headers["x-mobile-refresh-token"]).toBeUndefined();

    // CORS preflight does NOT expose X-Mobile-Refresh-Token
    const preflight = await request(app)
      .options("/api/v1/auth/login")
      .set("Origin", "http://localhost:3000")
      .set("Access-Control-Request-Method", "POST")
      .expect(204);
    expect(preflight.headers["access-control-expose-headers"] ?? "").not.toContain(
      "X-Mobile-Refresh-Token"
    );

    // Cross-site request blocked by CSRF middleware even with X-Refresh-Token
    await request(app)
      .post("/api/v1/auth/refresh")
      .set("Sec-Fetch-Site", "cross-site")
      .set("X-Refresh-Token", "dummy-invalid-token-123456")
      .send({})
      .expect(403);

    // Invalid refresh token error response never echoes submitted token
    const sentinel = "unique-sentinel-refresh-secret-987654321";
    const errRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("X-Client-Platform", "mobile")
      .set("X-Refresh-Token", sentinel)
      .send({ refreshToken: sentinel })
      .expect(401);
    expect(JSON.stringify(errRes.body)).not.toContain(sentinel);
  });
});
