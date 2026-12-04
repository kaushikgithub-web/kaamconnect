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
  CancellationReasonCode,
  CommissionStatus,
  IntegrityCaseStatus,
  IntegrityDecisionOutcome,
  IntegrityReportCategory,
  PaymentStatus,
  PricingModel,
  PricingType,
  PrismaClient,
  ProviderAvailability,
  QuotationDecisionType,
  QuotationItemType,
  QuotationScope,
  QuotationStatus,
  RefundType,
  UserRole,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hashPassword } from "../src/utils/crypto";
import { generateAccessToken, signAdminAccessToken } from "../src/utils/jwt";
import { signMockWebhookPayload } from "../src/services/payment-gateway";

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

describe("Batch 2D-I: Real PostgreSQL 16.16 Hybrid Pricing, Quotations, Anti-Bypass & Conduct Integration", () => {
  let pgServer: EmbeddedPostgres | null = null;
  let tempDataDir = "";
  let disposablePort = 0;

  const dbName = "kaamconnect_test_2di";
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
  let completionDelivery: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let storageServiceMod: any;

  let opsAdminToken = "";
  let supportAdminToken = "";
  let stdAdminToken = "";
  let financeAdminToken = "";
  let superAdminToken = "";
  let supportAdminUserId = "";
  let superAdminUserId = "";

  let customer1Id = "";
  let customer1Token = "";
  let customer1AddressId = "";
  let customer2Token = "";

  let provider1Id = "";
  let provider1Token = "";
  let provider2Id = "";
  let provider2Token = "";

  let categoryId = "";
  let fixedServiceId = "";
  let inspectionServiceId = "";

  beforeAll(async () => {
    disposablePort = await findFreePort();
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-pg16-2di-"));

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
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public."audit_chain_head" FROM kaamconnect_api;
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public."admin_activity_logs" FROM kaamconnect_api;
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public."legacy_admin_activity_logs" FROM kaamconnect_api;
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public."kyc_review_actions" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."complaints" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."complaint_activities" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."complaint_evidence" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."complaint_resolutions" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."payments" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."payment_transactions" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."payment_gateway_events" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."financial_idempotency_records" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."refunds" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."commissions" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."settlements" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."financial_adjustments" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."financial_ledger_entries" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."booking_pricing_snapshots" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."integrity_reports" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."integrity_report_evidence" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."integrity_cases" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."integrity_case_activities" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."marketplace_integrity_events" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."conduct_policy_versions" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."provider_conduct_acknowledgements" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."quotations" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."quotation_items" FROM kaamconnect_api;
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
    process.env.COMPLAINT_SUBMISSION_WINDOW_DAYS = "14";

    vi.resetModules();
    const prismaModule = await import("../src/lib/prisma");
    appPrisma = prismaModule.prisma;
    const otpDelMod = await import("../src/services/sms/completion-otp-delivery");
    completionDelivery = otpDelMod.getCompletionOtpDeliveryProvider();
    storageServiceMod = await import("../src/services/storage/storage.service");
    const appModule = await import("../src/app");
    app = appModule.createApp();

    ownerPrisma = new PrismaClient({ datasources: { db: { url: ownerUrl } } });
    await ownerPrisma.$connect();

    const pwHash = await hashPassword("Passw0rd!2DI");

    const createAdmin = async (
      role: AdminRole,
      email: string,
      phone: string,
      name: string,
      empId: string
    ) => {
      const user = await ownerPrisma.user.create({
        data: {
          email,
          phone,
          passwordHash: pwHash,
          role: UserRole.ADMIN,
          status: UserStatus.ACTIVE,
          isPhoneVerified: true,
          isEmailVerified: true,
        },
      });
      const profile = await ownerPrisma.adminProfile.create({
        data: {
          userId: user.id,
          role,
          fullName: name,
          employeeId: empId,
          department: "INTEGRITY",
          isTotpEnabled: true,
        },
      });
      const sess = await ownerPrisma.adminSession.create({
        data: {
          adminProfileId: profile.id,
          refreshTokenHash: crypto.randomBytes(32).toString("hex"),
          familyId: crypto.randomUUID(),
          expiresAt: new Date(Date.now() + 86400_000),
        },
      });
      const token = signAdminAccessToken({
        sub: user.id,
        adminProfileId: profile.id,
        role,
        sessionId: sess.id,
        tokenVersion: user.tokenVersion,
        aal: "AAL2",
      });
      return { user, profile, token };
    };

    const opsAdm = await createAdmin(
      AdminRole.OPERATIONS_ADMIN,
      "ops2di@kaam.local",
      "9900000101",
      "Ops Admin",
      "EMP-2DI-1"
    );
    opsAdminToken = opsAdm.token;

    const supAdm = await createAdmin(
      AdminRole.SUPPORT_ADMIN,
      "sup2di@kaam.local",
      "9900000102",
      "Support Admin",
      "EMP-2DI-2"
    );
    supportAdminToken = supAdm.token;
    supportAdminUserId = supAdm.user.id;

    const stdAdm = await createAdmin(
      AdminRole.ADMIN,
      "adm2di@kaam.local",
      "9900000103",
      "Std Admin",
      "EMP-2DI-3"
    );
    stdAdminToken = stdAdm.token;

    const finAdm = await createAdmin(
      AdminRole.FINANCE_ADMIN,
      "fin2di@kaam.local",
      "9900000104",
      "Finance Admin",
      "EMP-2DI-4"
    );
    financeAdminToken = finAdm.token;

    const supRoot = await createAdmin(
      AdminRole.SUPER_ADMIN,
      "super2di@kaam.local",
      "9900000105",
      "Super Admin",
      "EMP-2DI-5"
    );
    superAdminToken = supRoot.token;
    superAdminUserId = supRoot.user.id;

    const hub = await ownerPrisma.cityHub.create({
      data: { slug: "lucknow-2di", nameEn: "Lucknow", nameHi: "लखनऊ", isActive: true },
    });

    const area = await ownerPrisma.serviceArea.create({
      data: {
        cityHubId: hub.id,
        localityNameEn: "Gomti Nagar",
        localityNameHi: "गोमती नगर",
        pincode: "226010",
        isActive: true,
      },
    });

    const cat = await ownerPrisma.serviceCategory.create({
      data: {
        slug: "ac-plumbing-2di",
        nameEn: "AC & Plumbing",
        nameHi: "एसी और प्लंबिंग",
        iconName: "Wrench",
        descriptionEn: "Services",
        descriptionHi: "सेवा",
        startingPrice: 499,
        pricingType: PricingType.FIXED,
        imageUrl: "https://example.com/cat.png",
        commissionRatePercent: 10.0,
        platformFee: 20.0,
        isActive: true,
      },
    });
    categoryId = cat.id;

    const fixedSvc = await ownerPrisma.service.create({
      data: {
        categoryId: cat.id,
        slug: "fixed-tap-repair-2di",
        nameEn: "Fixed Tap Repair",
        nameHi: "टैप रिपेयर",
        descriptionEn: "Single tap repair",
        price: 500.0,
        pricingType: PricingType.FIXED,
        unit: "per tap",
        includedItems: ["washer replacement", "leak test"],
        excludedItems: ["wall breaking"],
        taxRateBps: 0,
        isActive: true,
      },
    });
    fixedServiceId = fixedSvc.id;

    const inspSvc = await ownerPrisma.service.create({
      data: {
        categoryId: cat.id,
        slug: "inspection-ac-overhaul-2di",
        nameEn: "AC Overhaul Inspection",
        nameHi: "एसी निरीक्षण",
        descriptionEn: "Inspection before quote",
        price: 0.0,
        pricingType: PricingType.QUOTE,
        inspectionPrice: 199.0,
        inspectionFeeRefundable: true,
        inspectionFeePolicy: "Refundable upon quote rejection",
        unit: "inspection",
        includedItems: ["full diagnostic check"],
        excludedItems: ["compressor replacement"],
        taxRateBps: 0,
        isActive: true,
      },
    });
    inspectionServiceId = inspSvc.id;

    const createCustomer = async (phone: string, name: string) => {
      const u = await ownerPrisma.user.create({
        data: {
          phone,
          passwordHash: pwHash,
          role: UserRole.CUSTOMER,
          status: UserStatus.ACTIVE,
          isPhoneVerified: true,
        },
      });
      await ownerPrisma.customerProfile.create({ data: { userId: u.id, fullName: name } });
      const addr = await ownerPrisma.address.create({
        data: {
          userId: u.id,
          serviceAreaId: area.id,
          recipientName: name,
          recipientPhone: phone,
          houseNo: "B-12",
          street: "Vibhuti Khand",
          area: "Gomti Nagar",
          pincode: "226010",
        },
      });
      const sess = await ownerPrisma.refreshToken.create({
        data: {
          userId: u.id,
          tokenHash: crypto.randomBytes(32).toString("hex"),
          familyId: crypto.randomUUID(),
          expiresAt: new Date(Date.now() + 86400_000),
        },
      });
      const token = generateAccessToken({
        sub: u.id,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        sessionId: sess.id,
        tokenVersion: u.tokenVersion,
      });
      return { user: u, address: addr, token };
    };

    const c1 = await createCustomer("9800000101", "Customer One");
    customer1Id = c1.user.id;
    customer1AddressId = c1.address.id;
    customer1Token = c1.token;

    const c2 = await createCustomer("9800000102", "Customer Two");
    customer2Token = c2.token;

    const createProvider = async (phone: string, name: string) => {
      const u = await ownerPrisma.user.create({
        data: {
          phone,
          passwordHash: pwHash,
          role: UserRole.PROVIDER,
          status: UserStatus.ACTIVE,
          isPhoneVerified: true,
        },
      });
      const p = await ownerPrisma.providerProfile.create({
        data: {
          userId: u.id,
          fullName: name,
          tradeCategory: "AC_PLUMBING",
          tradeCategoryHi: "एसी और प्लंबिंग",
          verificationStatus: VerificationStatus.VERIFIED,
          availability: ProviderAvailability.ONLINE,
          emergencyPhone: "9700000999",
          upiId: "partner@upi",
        },
      });
      await ownerPrisma.providerService.createMany({
        data: [
          { providerId: p.id, serviceId: fixedSvc.id, isActive: true },
          { providerId: p.id, serviceId: inspSvc.id, isActive: true },
        ],
      });
      await ownerPrisma.providerServiceArea.create({
        data: { providerId: p.id, serviceAreaId: area.id, isPrimary: true },
      });
      const sess = await ownerPrisma.refreshToken.create({
        data: {
          userId: u.id,
          tokenHash: crypto.randomBytes(32).toString("hex"),
          familyId: crypto.randomUUID(),
          expiresAt: new Date(Date.now() + 86400_000),
        },
      });
      const token = generateAccessToken({
        sub: u.id,
        role: UserRole.PROVIDER,
        status: UserStatus.ACTIVE,
        sessionId: sess.id,
        tokenVersion: u.tokenVersion,
      });
      return { user: u, provider: p, token };
    };

    const p1 = await createProvider("9700000101", "Partner One");
    provider1Id = p1.provider.id;
    provider1Token = p1.token;

    const p2 = await createProvider("9700000102", "Partner Two");
    provider2Id = p2.provider.id;
    provider2Token = p2.token;
  }, 120000);

  afterAll(async () => {
    try {
      await ownerPrisma?.$disconnect();
      await appPrisma?.$disconnect();
    } catch {
      // ignore disconnect errors during teardown
    }
    if (pgServer) {
      await pgServer.stop();
    }
    if (tempDataDir && fs.existsSync(tempDataDir)) {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
  });

  async function assignAndAccept(bookingId: string, providerId: string, providerToken: string) {
    const assignRes = await request(app)
      .post(`/api/v1/admin/bookings/${bookingId}/assign-provider`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ providerId, reason: "Batch 2D-I integration assignment" });
    expect(assignRes.status).toBe(200);

    const acceptRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/accept`)
      .set("Authorization", `Bearer ${providerToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(acceptRes.status).toBe(200);
  }

  async function uploadAndConfirmCleanPhoto(bookingId: string, providerToken: string) {
    const intent = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${providerToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        stage: "AFTER_SERVICE",
        mimeType: "image/jpeg",
        fileSizeBytes: 2048,
        caption: "Completed work evidence",
      });
    expect(intent.status).toBe(201);

    const photoRow = await appPrisma.bookingPhoto.findUniqueOrThrow({
      where: { id: intent.body.data.photo.id },
      select: { id: true, storageKey: true },
    });
    const jpegBuf = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.alloc(2044, 0x42),
    ]);
    await storageServiceMod.storageService.putObject(photoRow.storageKey!, jpegBuf, "image/jpeg");

    const confirm = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/${photoRow.id}/confirm`)
      .set("Authorization", `Bearer ${providerToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(confirm.status).toBe(200);
    return photoRow.id;
  }

  async function capturePaymentForBooking(
    bookingId: string,
    customerToken: string,
    expectedAmountPaise: number,
    idempotencyKey: string
  ) {
    const payOrder = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/payments`)
      .set("Authorization", `Bearer ${customerToken}`)
      .send({ paymentMethod: "UPI", idempotencyKey });
    expect(payOrder.status).toBe(201);
    expect(payOrder.body.data.amountPaise).toBe(expectedAmountPaise);

    const paymentId = payOrder.body.data.id;
    const gatewayOrderId = payOrder.body.data.gatewayOrderId;
    const payload = {
      eventId: `evt_${crypto.randomBytes(6).toString("hex")}`,
      eventType: "payment.captured",
      paymentId,
      gatewayOrderId,
      gatewayTransactionId: `pay_tx_${crypto.randomBytes(6).toString("hex")}`,
      amountPaise: expectedAmountPaise,
      currency: "INR",
      occurredAt: new Date().toISOString(),
    };
    const raw = JSON.stringify(payload);
    const sig = signMockWebhookPayload(raw);

    // Send duplicate capture webhooks simultaneously -> idempotent single ledger batch
    const [wh1, wh2] = await Promise.all([
      request(app)
        .post("/api/v1/webhooks/payments/mock")
        .set("X-Webhook-Signature", sig)
        .send(raw)
        .set("Content-Type", "application/json"),
      request(app)
        .post("/api/v1/webhooks/payments/mock")
        .set("X-Webhook-Signature", sig)
        .send(raw)
        .set("Content-Type", "application/json"),
    ]);
    expect(wh1.status).toBe(200);
    expect(wh2.status).toBe(200);
    expect([wh1.body.data.duplicate, wh2.body.data.duplicate].sort()).toEqual([false, true]);
    return paymentId as string;
  }

  it("1. FIXED_PRICE: immutable pricing snapshot across catalogue price updates & additional-work approval reconciliation", async () => {
    // 1. Customer inspects fixed pricing terms
    const termsRes = await request(app)
      .get(`/api/v1/customers/services/${fixedServiceId}/pricing`)
      .set("Authorization", `Bearer ${customer1Token}`);
    expect(termsRes.status).toBe(200);
    expect(termsRes.body.data.pricingModel).toBe(PricingModel.FIXED_PRICE);
    expect(termsRes.body.data.baseAmountPaise).toBe(50000);
    expect(termsRes.body.data.platformFeePaise).toBe(2000);
    expect(termsRes.body.data.estimatedInitialPayablePaise).toBe(52000);

    // 2. Reject client-injected pricing
    const tamperRes = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: fixedServiceId,
        addressId: customer1AddressId,
        scheduledDate: "2026-12-10",
        scheduledTimeSlot: "10:00 AM - 12:00 PM",
        totalAmountPaise: 100,
      });
    expect(tamperRes.status).toBe(400);

    // 3. Create FIXED_PRICE booking with idempotency
    const createPayload = {
      serviceId: fixedServiceId,
      addressId: customer1AddressId,
      scheduledDate: "2026-12-10",
      scheduledTimeSlot: "10:00 AM - 12:00 PM",
      customerNotes: "Kitchen sink tap",
      idempotencyKey: "bk-fixed-2di-001",
    };
    const bkRes = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send(createPayload);
    expect(bkRes.status).toBe(201);
    const bookingId = bkRes.body.data.id as string;
    expect(bkRes.body.data.totalAmountPaise).toBe(52000);

    // Duplicate idempotent booking create returns same booking without creating second row
    const bkDup = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send(createPayload);
    expect(bkDup.status).toBe(201);
    expect(bkDup.body.data.id).toBe(bookingId);

    // 4. Admin updates catalogue service price -> increments version; historical snapshot unchanged
    const updSvc = await request(app)
      .patch(`/api/v1/admin/services/${fixedServiceId}`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ price: 999 });
    expect(updSvc.status).toBe(200);
    expect(updSvc.body.data.version).toBe(2);

    const invBeforeExtra = await request(app)
      .get(`/api/v1/customers/bookings/${bookingId}/invoice`)
      .set("Authorization", `Bearer ${customer1Token}`);
    expect(invBeforeExtra.status).toBe(200);
    expect(invBeforeExtra.body.data.pricingSnapshot.baseAmountPaise).toBe(50000);
    expect(invBeforeExtra.body.data.pricingSnapshot.serviceVersion).toBe(1);

    await assignAndAccept(bookingId, provider1Id, provider1Token);

    // 5. Provider cannot submit PRIMARY quotation on FIXED_PRICE booking
    const badPrimary = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/quotations`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        quotationScope: QuotationScope.PRIMARY,
        items: [
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "Override price",
            quantity: 1,
            unit: "job",
            unitPricePaise: 90000,
          },
        ],
      });
    expect(badPrimary.status).toBe(409);
    expect(badPrimary.body.error.code).toBe("PRIMARY_QUOTATION_NOT_APPLICABLE_FOR_FIXED_PRICE");

    // 6. Provider starts work, submits ADDITIONAL_WORK quote
    const startRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/start`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(startRes.status).toBe(200);

    const addQuoteRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/quotations`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        quotationScope: QuotationScope.ADDITIONAL_WORK,
        notes: "Angle valve rusted and needs replacement",
        items: [
          {
            itemType: QuotationItemType.MATERIAL,
            itemDescription: "Brass Angle Valve",
            quantity: 1,
            unit: "piece",
            unitPricePaise: 25000,
          },
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "Valve fitting labour",
            quantity: 1,
            unit: "job",
            unitPricePaise: 5000,
          },
        ],
      });
    expect(addQuoteRes.status).toBe(201);
    const extraQuoteId = addQuoteRes.body.data.id as string;
    expect(addQuoteRes.body.data.totalAmountPaise).toBe(30000);

    // Cannot start unapproved additional work
    const startUnapproved = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/quotations/${extraQuoteId}/start-additional-work`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(startUnapproved.status).toBe(409);
    expect(startUnapproved.body.error.code).toBe("ADDITIONAL_WORK_NOT_APPROVED");

    // Cannot request completion while additional work is unapproved
    const photoId = await uploadAndConfirmCleanPhoto(bookingId, provider1Token);
    const reqCompBlocked = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        summary: "Finished tap and valve",
        evidencePhotoIds: [photoId],
      });
    expect(reqCompBlocked.status).toBe(409);
    expect(reqCompBlocked.body.error.code).toBe("PENDING_QUOTATION_REQUIRES_DECISION");

    // Customer approves exact additional-work quote version & total
    const approveExtra = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/quotations/${extraQuoteId}/approve`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        expectedVersion: 1,
        expectedTotalPaise: 30000,
        expectedCurrency: "INR",
      });
    expect(approveExtra.status).toBe(200);
    expect(approveExtra.body.data.reconciliation.finalPayableTotalPaise).toBe(82000); // 52000 + 30000

    // Duplicate approval rejected
    const dupApprove = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/quotations/${extraQuoteId}/approve`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        expectedVersion: 1,
        expectedTotalPaise: 30000,
        expectedCurrency: "INR",
      });
    expect(dupApprove.status).toBe(409);
    expect(dupApprove.body.error.code).toBe("QUOTATION_ALREADY_APPROVED");

    // Start and complete additional work, then complete booking & pay reconciled total 82000
    const startExtra = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/quotations/${extraQuoteId}/start-additional-work`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(startExtra.status).toBe(200);

    const compExtra = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/quotations/${extraQuoteId}/complete-additional-work`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(compExtra.status).toBe(200);

    const reqComp = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        summary: "Tap and additional valve work completed cleanly.",
        quotationId: extraQuoteId,
        evidencePhotoIds: [photoId],
      });
    expect(reqComp.status).toBe(201);
    const otp = completionDelivery.getLatestOtpForBooking(bookingId)!;

    const confirmComp = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ otp });
    expect(confirmComp.status).toBe(200);

    await capturePaymentForBooking(bookingId, customer1Token, 82000, "pay-fixed-82000");

    const comm = await appPrisma.commission.findUniqueOrThrow({ where: { bookingId } });
    // Gross=82000, platformFee=2000 -> base=80000 -> 10% comm=8000, netProvider=72000
    expect(comm.grossAmountPaise).toBe(82000);
    expect(comm.platformFeePaise).toBe(2000);
    expect(comm.commissionAmountPaise).toBe(8000);
    expect(comm.netProviderEarningsPaise).toBe(72000);
    expect(comm.status).toBe(CommissionStatus.ELIGIBLE_FOR_SETTLEMENT);

    const finView = await request(app)
      .get(`/api/v1/admin/bookings/${bookingId}/pricing-snapshot`)
      .set("Authorization", `Bearer ${financeAdminToken}`);
    expect(finView.status).toBe(200);
    expect(finView.body.data.reconciliation.isReconciled).toBe(true);
  });

  it("2. INSPECTION_QUOTE: immutable versioning, exact approval, concurrency races, incremental payment & partial refund", async () => {
    const bkRes = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: inspectionServiceId,
        addressId: customer1AddressId,
        scheduledDate: "2026-12-11",
        scheduledTimeSlot: "02:00 PM - 04:00 PM",
      });
    expect(bkRes.status).toBe(201);
    const bookingId = bkRes.body.data.id as string;
    expect(bkRes.body.data.pricingModel).toBe(PricingModel.INSPECTION_QUOTE);
    expect(bkRes.body.data.pricingSnapshot.inspectionFeePaise).toBe(19900);

    await assignAndAccept(bookingId, provider2Id, provider2Token);

    // Provider CANNOT start paid work before inspection & quotation approval
    const earlyStart = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/start`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(earlyStart.status).toBe(409);
    expect(earlyStart.body.error.code).toBe("QUOTATION_APPROVAL_REQUIRED");

    // Record inspection outcome
    const inspRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/inspection`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ notes: "Cooling coil gas leak and capacitor replacement required." });
    expect(inspRes.status).toBe(200);
    expect(inspRes.body.data.booking.status).toBe(BookingStatus.QUOTATION_PENDING);

    // Submit PRIMARY quotation v1
    const q1Res = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/quotations`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        quotationScope: QuotationScope.PRIMARY,
        items: [
          {
            itemType: QuotationItemType.MATERIAL,
            itemDescription: "R32 Refrigerant & Capacitor",
            quantity: 1,
            unit: "set",
            unitPricePaise: 120000,
          },
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "Gas charging & repair",
            quantity: 1,
            unit: "job",
            unitPricePaise: 50000,
          },
        ],
      });
    expect(q1Res.status).toBe(201);
    const q1Id = q1Res.body.data.id as string;
    expect(q1Res.body.data.totalAmountPaise).toBe(170000);

    // Customer requests clarification -> Provider cannot revise from wrong customer/provider; customer clarifies cleanly
    const clarRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/quotations/${q1Id}/request-clarification`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ expectedVersion: 1, note: "Can you reduce material cost and include 30-day warranty?" });
    expect(clarRes.status).toBe(200);
    expect(clarRes.body.data.status).toBe(QuotationStatus.CLARIFICATION_REQUESTED);

    // Concurrent revision race: two simultaneous revise calls on q1 -> 1 succeeds (v2), 1 rejected (409)
    const [revA, revB] = await Promise.all([
      request(app)
        .post(`/api/v1/providers/bookings/${bookingId}/quotations/${q1Id}/revise`)
        .set("Authorization", `Bearer ${provider2Token}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          revisionReason: "Customer negotiated bundle A",
          warrantyTerms: "30 days service warranty",
          items: [
            {
              itemType: QuotationItemType.MATERIAL,
              itemDescription: "R32 Refrigerant & Capacitor",
              quantity: 1,
              unit: "set",
              unitPricePaise: 100000,
            },
            {
              itemType: QuotationItemType.LABOUR,
              itemDescription: "Gas charging & repair",
              quantity: 1,
              unit: "job",
              unitPricePaise: 50000,
            },
          ],
        }),
      request(app)
        .post(`/api/v1/providers/bookings/${bookingId}/quotations/${q1Id}/revise`)
        .set("Authorization", `Bearer ${provider2Token}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          revisionReason: "Concurrent revision attempt B",
          items: [
            {
              itemType: QuotationItemType.LABOUR,
              itemDescription: "Alt bundle B",
              quantity: 1,
              unit: "job",
              unitPricePaise: 160000,
            },
          ],
        }),
    ]);
    const revStatuses = [revA.status, revB.status].sort();
    expect(revStatuses).toEqual([201, 409]);
    const q2 = revA.status === 201 ? revA.body.data : revB.body.data;
    const q2Id = q2.id as string;
    const expectedQ2Total = revA.status === 201 ? 150000 : 160000;
    expect(q2.revisionNumber).toBe(2);
    expect(q2.parentQuotationId).toBe(q1Id);
    expect(q2.totalAmountPaise).toBe(expectedQ2Total);

    // Stale approval on superseded v1 fails 409
    const staleApp = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/quotations/${q1Id}/approve`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ expectedVersion: 1, expectedTotalPaise: 170000, expectedCurrency: "INR" });
    expect(staleApp.status).toBe(409);
    expect(staleApp.body.error.code).toBe("STALE_QUOTATION_VERSION");

    // Cross-customer approval rejected 403
    const crossCust = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/quotations/${q2Id}/approve`)
      .set("Authorization", `Bearer ${customer2Token}`)
      .send({ expectedVersion: 2, expectedTotalPaise: expectedQ2Total, expectedCurrency: "INR" });
    expect(crossCust.status).toBe(403);

    // Wrong total fails 409
    const badTotal = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/quotations/${q2Id}/approve`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ expectedVersion: 2, expectedTotalPaise: 140000, expectedCurrency: "INR" });
    expect(badTotal.status).toBe(409);
    expect(badTotal.body.error.code).toBe("QUOTATION_AMOUNT_MISMATCH");

    // Concurrent duplicate quote approval: exactly 1 succeeds (200), 1 rejected (409)
    const [app1, app2] = await Promise.all([
      request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/quotations/${q2Id}/approve`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({ expectedVersion: 2, expectedTotalPaise: expectedQ2Total, expectedCurrency: "INR" }),
      request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/quotations/${q2Id}/approve`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({ expectedVersion: 2, expectedTotalPaise: expectedQ2Total, expectedCurrency: "INR" }),
    ]);
    expect([app1.status, app2.status].sort()).toEqual([200, 409]);

    // Provider starts work now that PRIMARY quote v2 is approved
    const startOk = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/start`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(startOk.status).toBe(200);

    // Capture full payment for accepted quote -> comm 10%, netProv 90%
    const paymentId = await capturePaymentForBooking(
      bookingId,
      customer1Token,
      expectedQ2Total,
      "pay-insp-150000"
    );

    const photoId = await uploadAndConfirmCleanPhoto(bookingId, provider2Token);
    const reqComp = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        summary: "AC overhaul completed cleanly per approved v2 quote",
        quotationId: q2Id,
        evidencePhotoIds: [photoId],
      });
    expect(reqComp.status).toBe(201);
    const otp = completionDelivery.getLatestOtpForBooking(bookingId)!;
    const confComp = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ otp });
    expect(confComp.status).toBe(200);

    // Approve & pay an additional-work delta after initial payment, then test partial refund proportional split
    const addWorkRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/quotations`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        quotationScope: QuotationScope.ADDITIONAL_WORK,
        notes: "Additional drain pipe insulation",
        items: [
          {
            itemType: QuotationItemType.MATERIAL,
            itemDescription: "Drain Pipe Foam Sleeve",
            quantity: 1,
            unit: "set",
            unitPricePaise: 20000,
          },
        ],
      });
    // WORK_COMPLETED cannot add additional work — expect 409 (no post-completion charges without prior approval!)
    expect(addWorkRes.status).toBe(409);

    // Partial refund 30000 paise -> proportional reversal cleanly (no corruption of ledger)
    const rfdReq = await request(app)
      .post(`/api/v1/customers/payments/${paymentId}/refund-requests`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        refundType: RefundType.PARTIAL,
        amountPaise: 30000,
        reason: "Minor finish adjustment refund",
        idempotencyKey: "rfd-2di-partial-1",
      });
    expect(rfdReq.status).toBe(201);
    const refundId = rfdReq.body.data.id as string;

    const rfdApprove = await request(app)
      .post(`/api/v1/admin/refunds/${refundId}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ reason: "Verified minor finish adjustment" });
    expect(rfdApprove.status).toBe(200);

    const rfdExec = await request(app)
      .post(`/api/v1/admin/refunds/${refundId}/execute`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ reason: "Execute partial refund" });
    expect(rfdExec.status).toBe(200);

    const recon = await request(app)
      .get("/api/v1/admin/financial-reconciliation")
      .set("Authorization", `Bearer ${financeAdminToken}`);
    expect(recon.status).toBe(200);
    expect(recon.body.data.isClean).toBe(true);
    expect(recon.body.data.totalDiscrepancies).toBe(0);
  });

  it("3. CANCELLATION INTELLIGENCE, INTEGRITY REPORTING, EVIDENCE PRIVACY & RISK SIGNALS", async () => {
    const bkRes = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: inspectionServiceId,
        addressId: customer1AddressId,
        scheduledDate: "2026-12-12",
        scheduledTimeSlot: "11:00 AM - 01:00 PM",
      });
    const bookingId = bkRes.body.data.id as string;
    await assignAndAccept(bookingId, provider2Id, provider2Token);

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/inspection`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ notes: "Inspected outdoor unit" });

    const qRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/quotations`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        quotationScope: QuotationScope.PRIMARY,
        items: [
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "Outdoor fan repair",
            quantity: 1,
            unit: "job",
            unitPricePaise: 90000,
          },
        ],
      });
    expect(qRes.status).toBe(201);
    const quoteId = qRes.body.data.id as string;

    // Concurrent race between customer cancellation and quote approval -> deterministic single winner
    const [cancelRace, approveRace] = await Promise.all([
      request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/cancel`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          reasonCode: CancellationReasonCode.PROVIDER_ASKED_TO_CANCEL_PLATFORM_BOOKING,
          explanation: "Partner suggested cancelling on app and paying 650 in cash instead.",
        }),
      request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/quotations/${quoteId}/approve`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({ expectedVersion: 1, expectedTotalPaise: 90000, expectedCurrency: "INR" }),
    ]);

    // Either cancel won first (approveRace -> 409) or approve won first (approveRace -> 200, then cancelRace -> 200)
    expect(cancelRace.status).toBe(200);
    const cancelBody = cancelRace.body.data;
    if (approveRace.status === 200) {
      expect(cancelBody.cancellation.quotationStatusSnapshot).toBe(QuotationStatus.APPROVED);
    } else {
      expect(approveRace.status).toBe(409);
      const qState = await appPrisma.quotation.findUniqueOrThrow({ where: { id: quoteId } });
      expect(qState.status).toBe(QuotationStatus.PENDING_APPROVAL);
    }
    const finalBkState = await appPrisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    expect(finalBkState.status).toBe(BookingStatus.CANCELLED);

    expect(cancelBody.cancellation.reasonCode).toBe(
      CancellationReasonCode.PROVIDER_ASKED_TO_CANCEL_PLATFORM_BOOKING
    );
    expect(cancelBody.cancellation.arrivalOrInspectionRecorded).toBe(true);
    expect(cancelBody.cancellation.quotationSubmitted).toBe(true);
    expect(cancelBody.cancellation.workStarted).toBe(false);

    // Neither customer penalized nor provider auto-suspended from cancellation or single report
    const custAfter = await appPrisma.user.findUniqueOrThrow({ where: { id: customer1Id } });
    expect(custAfter.status).toBe(UserStatus.ACTIVE);

    // Customer creates integrity report + malware scan + privacy isolation
    const ledgerCountBefore = await appPrisma.financialLedgerEntry.count();
    const repRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/integrity-reports`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: IntegrityReportCategory.OFF_PLATFORM_BOOKING_SOLICITATION,
        description: "Partner asked to cancel KaamConnect order and pay cash directly.",
        idempotencyKey: "rep-cust-2di-001",
      });
    expect(repRes.status).toBe(201);
    const reportId = repRes.body.data.id as string;

    // Duplicate active report rejected 409
    const dupRep = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/integrity-reports`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: IntegrityReportCategory.OFF_PLATFORM_BOOKING_SOLICITATION,
        description: "Duplicate active report from same customer.",
      });
    expect(dupRep.status).toBe(409);

    // Ledger untouched & provider NOT auto-suspended
    expect(await appPrisma.financialLedgerEntry.count()).toBe(ledgerCountBefore);
    const p2After = await appPrisma.providerProfile.findUniqueOrThrow({ where: { id: provider2Id } });
    expect(p2After.isSuspended).toBe(false);

    // Evidence upload: infected EICAR file rejected (422), clean PNG accepted & isolated
    const badIntent = await request(app)
      .post(`/api/v1/customers/integrity-reports/${reportId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ mimeType: "image/png", fileSizeBytes: 2048 });
    expect(badIntent.status).toBe(201);
    const badEvId = badIntent.body.data.evidence.id as string;
    const badRow = await appPrisma.integrityReportEvidence.findUniqueOrThrow({
      where: { id: badEvId },
      select: { storageKey: true },
    });
    const infectedBuf = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from("EICAR-STANDARD-ANTIVIRUS-TEST-FILE"),
      Buffer.alloc(2000, 0x41),
    ]);
    await storageServiceMod.storageService.putObject(badRow.storageKey, infectedBuf, "image/png");
    const badConfirm = await request(app)
      .post(`/api/v1/customers/integrity-reports/${reportId}/evidence/${badEvId}/confirm`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({});
    expect(badConfirm.status).toBe(422);

    const goodIntent = await request(app)
      .post(`/api/v1/customers/integrity-reports/${reportId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ mimeType: "image/png", fileSizeBytes: 2048, caption: "Chat screenshot" });
    expect(goodIntent.status).toBe(201);
    const goodEvId = goodIntent.body.data.evidence.id as string;
    const goodRow = await appPrisma.integrityReportEvidence.findUniqueOrThrow({
      where: { id: goodEvId },
      select: { storageKey: true },
    });
    const cleanPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(2040, 0x55),
    ]);
    await storageServiceMod.storageService.putObject(goodRow.storageKey, cleanPng, "image/png");
    const goodConfirm = await request(app)
      .post(`/api/v1/customers/integrity-reports/${reportId}/evidence/${goodEvId}/confirm`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({});
    expect(goodConfirm.status).toBe(200);

    // Privacy isolation: Customer 2 & Provider 2 cannot access Customer 1's report or evidence
    const c2View = await request(app)
      .get(`/api/v1/customers/integrity-reports/${reportId}/evidence/${goodEvId}/view`)
      .set("Authorization", `Bearer ${customer2Token}`);
    expect(c2View.status).toBe(403);

    const p2View = await request(app)
      .get(`/api/v1/providers/integrity-reports/${reportId}`)
      .set("Authorization", `Bearer ${provider2Token}`);
    expect(p2View.status).toBe(403);

    // Admin can view report, clean evidence URL, cancellations, & internal explainable risk events
    const admEv = await request(app)
      .get(`/api/v1/admin/integrity-reports/${reportId}/evidence/${goodEvId}/view`)
      .set("Authorization", `Bearer ${opsAdminToken}`);
    expect(admEv.status).toBe(200);
    expect(admEv.body.data.viewUrl).toBeTruthy();

    const evFeed = await request(app)
      .get(`/api/v1/admin/integrity-events?providerId=${provider2Id}`)
      .set("Authorization", `Bearer ${opsAdminToken}`);
    expect(evFeed.status).toBe(200);
    expect(evFeed.body.data.items.length).toBeGreaterThanOrEqual(2);
  });

  it("4. INVESTIGATION LIFECYCLE, APPEALS, CONDUCT POLICY RE-ACCEPTANCE, TRIGGERS & LEAST PRIVILEGE", async () => {
    // Provider files a second report on a booking, and customer files a second report on another booking
    const bkRes = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: fixedServiceId,
        addressId: customer1AddressId,
        scheduledDate: "2026-12-14",
        scheduledTimeSlot: "04:00 PM - 06:00 PM",
      });
    const bkId = bkRes.body.data.id as string;
    await assignAndAccept(bkId, provider1Id, provider1Token);

    const rep1 = await request(app)
      .post(`/api/v1/customers/bookings/${bkId}/integrity-reports`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: IntegrityReportCategory.UNAPPROVED_EXTRA_CHARGE,
        description: "Demanded extra cash not shown in app.",
      });
    expect(rep1.status).toBe(201);
    const report1Id = rep1.body.data.id as string;

    const repProv = await request(app)
      .post(`/api/v1/providers/bookings/${bkId}/integrity-reports`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        category: IntegrityReportCategory.FALSE_CANCELLATION,
        description: "Customer requested free off-platform work.",
      });
    expect(repProv.status).toBe(201);

    // Concurrent case creation on same report -> exactly 1 creates case, 1 gets 409
    const [open1, open2] = await Promise.all([
      request(app)
        .post("/api/v1/admin/integrity-cases")
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ reportId: report1Id, linkExistingIfActive: false }),
      request(app)
        .post("/api/v1/admin/integrity-cases")
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ reportId: report1Id, linkExistingIfActive: false }),
    ]);
    expect([open1.status, open2.status].sort()).toEqual([201, 409]);
    const caseId = (open1.status === 201 ? open1.body.data.case.id : open2.body.data.case.id) as string;

    // Assign to SUPPORT_ADMIN investigator
    const assignRes = await request(app)
      .post(`/api/v1/admin/integrity-cases/${caseId}/assign`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ assignedAdminId: supportAdminUserId, reason: "Assign investigator" });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.data.status).toBe(IntegrityCaseStatus.UNDER_REVIEW);

    // Support admin requests provider response -> AWAITING_PROVIDER_RESPONSE
    const reqProvRes = await request(app)
      .post(`/api/v1/admin/integrity-cases/${caseId}/request-provider-response`)
      .set("Authorization", `Bearer ${supportAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ message: "Please explain the extra charge reported on booking." });
    expect(reqProvRes.status).toBe(200);
    expect(reqProvRes.body.data.status).toBe(IntegrityCaseStatus.AWAITING_PROVIDER_RESPONSE);

    // Provider responds -> INVESTIGATING
    const provResp = await request(app)
      .post(`/api/v1/providers/integrity-cases/${caseId}/response`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ response: "Customer requested a new wall outlet box beyond original tap scope." });
    expect(provResp.status).toBe(200);
    expect(provResp.body.data.status).toBe(IntegrityCaseStatus.INVESTIGATING);

    // Support admin CANNOT enforce (403); OPS_ADMIN decides TEMPORARY_DISPATCH_RESTRICTION (200)
    const supDecide = await request(app)
      .post(`/api/v1/admin/integrity-cases/${caseId}/decide`)
      .set("Authorization", `Bearer ${supportAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        outcome: IntegrityDecisionOutcome.TEMPORARY_DISPATCH_RESTRICTION,
        decisionReason: "Bypass solicitation restriction attempt.",
        restrictionHours: 24,
      });
    expect(supDecide.status).toBe(403);

    const opsDecide = await request(app)
      .post(`/api/v1/admin/integrity-cases/${caseId}/decide`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        outcome: IntegrityDecisionOutcome.TEMPORARY_DISPATCH_RESTRICTION,
        decisionReason: "Did not use Additional Work quotation flow before requesting extra amount.",
        restrictionHours: 24,
      });
    expect(opsDecide.status).toBe(200);
    expect(opsDecide.body.data.status).toBe(IntegrityCaseStatus.DECIDED);

    // Dispatch eligibility now blocks provider1 via Condition 8
    const eligBlocked = await request(app)
      .get(`/api/v1/admin/providers/${provider1Id}/eligibility`)
      .set("Authorization", `Bearer ${opsAdminToken}`);
    expect(eligBlocked.status).toBe(200);
    expect(eligBlocked.body.data.dispatchEligibility.eligible).toBe(false);
    expect(eligBlocked.body.data.dispatchEligibility.failedConditions).toContain(
      "CONDITION_8_INTEGRITY_RESTRICTED"
    );

    // Provider submits appeal
    const appealRes = await request(app)
      .post(`/api/v1/providers/integrity-cases/${caseId}/appeal`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ appealReason: "Additional work quote flow clarified; no off-platform work done." });
    expect(appealRes.status).toBe(200);

    // OPS_ADMIN cannot review appeals (403); independent ADMIN reviews & upholds appeal -> restriction lifted
    const opsAppeal = await request(app)
      .post(`/api/v1/admin/integrity-cases/${caseId}/appeal-decide`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ appealStatus: "UPHELD", appealDecisionReason: "Self-review blocked" });
    expect(opsAppeal.status).toBe(403);

    const stdAppeal = await request(app)
      .post(`/api/v1/admin/integrity-cases/${caseId}/appeal-decide`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        appealStatus: "UPHELD",
        appealDecisionReason: "First-time procedural misunderstanding; training acknowledged.",
      });
    expect(stdAppeal.status).toBe(200);

    const eligRestored = await request(app)
      .get(`/api/v1/admin/providers/${provider1Id}/eligibility`)
      .set("Authorization", `Bearer ${opsAdminToken}`);
    expect(eligRestored.status).toBe(200);
    expect(eligRestored.body.data.dispatchEligibility.eligible).toBe(true);

    const closeRes = await request(app)
      .post(`/api/v1/admin/integrity-cases/${caseId}/close`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ reason: "Appeal upheld and investigation closed cleanly." });
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.data.status).toBe(IntegrityCaseStatus.CLOSED);

    // Code of Conduct publication & re-acceptance gating
    const pol1 = await request(app)
      .post("/api/v1/admin/conduct-policies")
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "KaamConnect Partner Code of Conduct v1",
        contentMarkdown:
          "No forced cancellations. No off-platform payment solicitation. Follow itemised quotation rules.",
        requiresReacceptance: true,
      });
    expect(pol1.status).toBe(201);
    const pol1Id = pol1.body.data.id as string;

    // Provider cannot accept a booking until accepting v1
    const bkConduct = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: fixedServiceId,
        addressId: customer1AddressId,
        scheduledDate: "2026-12-15",
        scheduledTimeSlot: "09:00 AM - 11:00 AM",
      });
    const bkConductId = bkConduct.body.data.id as string;
    await request(app)
      .post(`/api/v1/admin/bookings/${bkConductId}/assign-provider`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ providerId: provider1Id, reason: "Conduct policy check" });

    const blockedAccept = await request(app)
      .post(`/api/v1/providers/bookings/${bkConductId}/accept`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(blockedAccept.status).toBe(403);
    expect(blockedAccept.body.error.code).toBe("CONDUCT_POLICY_ACCEPTANCE_REQUIRED");

    const ack1 = await request(app)
      .post("/api/v1/providers/code-of-conduct/acknowledge")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ policyVersionId: pol1Id });
    expect(ack1.status).toBe(200);

    // Publish v2 -> historical ack v1 untouched, provider must re-accept v2
    const pol2 = await request(app)
      .post("/api/v1/admin/conduct-policies")
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "KaamConnect Partner Code of Conduct v2",
        contentMarkdown:
          "Updated anti-bypass rules: mandatory on-platform quotes, no hidden additional charges, fair appeals.",
        requiresReacceptance: true,
      });
    expect(pol2.status).toBe(201);
    const pol2Id = pol2.body.data.id as string;

    const statusBeforeV2 = await request(app)
      .get("/api/v1/providers/code-of-conduct")
      .set("Authorization", `Bearer ${provider1Token}`);
    expect(statusBeforeV2.status).toBe(200);
    expect(statusBeforeV2.body.data.requiresAction).toBe(true);
    expect(statusBeforeV2.body.data.acknowledgements).toHaveLength(1);

    const ack2 = await request(app)
      .post("/api/v1/providers/code-of-conduct/acknowledge")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ policyVersionId: pol2Id });
    expect(ack2.status).toBe(200);

    const okAccept = await request(app)
      .post(`/api/v1/providers/bookings/${bkConductId}/accept`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(okAccept.status).toBe(200);

    // DB Immutability & Least-Privilege Verification
    await expect(
      appPrisma.$executeRawUnsafe(`DELETE FROM public."booking_pricing_snapshots"`)
    ).rejects.toThrow(/permission denied|immutable/i);
    await expect(
      appPrisma.$executeRawUnsafe(`DELETE FROM public."integrity_case_activities"`)
    ).rejects.toThrow(/permission denied|immutable/i);
    await expect(
      appPrisma.$executeRawUnsafe(`DELETE FROM public."marketplace_integrity_events"`)
    ).rejects.toThrow(/permission denied|immutable/i);
    await expect(
      appPrisma.$executeRawUnsafe(`DELETE FROM public."provider_conduct_acknowledgements"`)
    ).rejects.toThrow(/permission denied|immutable/i);

    await expect(
      ownerPrisma.$executeRawUnsafe(
        `UPDATE public."booking_pricing_snapshots" SET "baseAmountPaise" = 1`
      )
    ).rejects.toThrow(/immutable/i);
    await expect(
      ownerPrisma.$executeRawUnsafe(
        `DELETE FROM public."provider_conduct_acknowledgements"`
      )
    ).rejects.toThrow(/immutable/i);

    const auditLogs = await appPrisma.adminActivityLog.findMany({
      orderBy: { sequenceNumber: "asc" },
      select: { sequenceNumber: true, prevHash: true, recordHash: true, actionType: true },
    });
    expect(auditLogs.length).toBeGreaterThanOrEqual(6);
    for (let i = 1; i < auditLogs.length; i++) {
      expect(auditLogs[i].prevHash).toBe(auditLogs[i - 1].recordHash);
    }
    const actions = auditLogs.map((l) => l.actionType);
    expect(actions).toContain("ADMIN_INTEGRITY_CASE_OPENED");
    expect(actions).toContain("ADMIN_INTEGRITY_CASE_ASSIGNED");
    expect(actions).toContain("ADMIN_INTEGRITY_CASE_DECIDED");
    expect(actions).toContain("ADMIN_INTEGRITY_APPEAL_DECIDED");
    expect(actions).toContain("ADMIN_INTEGRITY_CASE_CLOSED");
    expect(actions).toContain("ADMIN_CONDUCT_POLICY_PUBLISHED");
  });

  it("5. CHECK 1 & 2: DB-level quotation/item immutability, kaamconnect_api restrictions, append-only QuotationDecision history & expiry persistence", async () => {
    // Ensure provider2 acknowledges the active ConductPolicyVersion published in Test 4
    const p2Conduct = await request(app)
      .get("/api/v1/providers/code-of-conduct")
      .set("Authorization", `Bearer ${provider2Token}`);
    if (p2Conduct.body.data.activePolicy && p2Conduct.body.data.requiresAction) {
      await request(app)
        .post("/api/v1/providers/code-of-conduct/acknowledge")
        .set("Authorization", `Bearer ${provider2Token}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ policyVersionId: p2Conduct.body.data.activePolicy.id })
        .expect(200);
    }

    const bk1 = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: inspectionServiceId,
        addressId: customer1AddressId,
        scheduledDate: "2026-12-16",
        scheduledTimeSlot: "10:00 AM - 12:00 PM",
      })
      .expect(201);
    const bk1Id = bk1.body.data.id as string;
    await assignAndAccept(bk1Id, provider1Id, provider1Token);

    await request(app)
      .post(`/api/v1/providers/bookings/${bk1Id}/inspection`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ notes: "Valve inspection" })
      .expect(200);

    const q1Res = await request(app)
      .post(`/api/v1/providers/bookings/${bk1Id}/quotations`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        quotationScope: QuotationScope.PRIMARY,
        warrantyTerms: "30 days parts warranty",
        items: [
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "Labour v1",
            quantity: 1,
            unit: "job",
            unitPricePaise: 50000,
          },
          {
            itemType: QuotationItemType.MATERIAL,
            itemDescription: "Spare kit v1",
            quantity: 1,
            unit: "set",
            unitPricePaise: 40000,
          },
        ],
      })
      .expect(201);
    const q1Id = q1Res.body.data.id as string;

    // Direct SQL attempts via runtime role (kaamconnect_api) AND owner role must be blocked
    await expect(
      appPrisma.$executeRawUnsafe(
        `UPDATE public."quotations" SET "totalAmountPaise" = 100 WHERE "id" = '${q1Id}'::uuid`
      )
    ).rejects.toThrow(/immutable/i);
    await expect(
      appPrisma.$executeRawUnsafe(
        `DELETE FROM public."quotations" WHERE "id" = '${q1Id}'::uuid`
      )
    ).rejects.toThrow(/permission denied|non-deletable/i);
    await expect(
      appPrisma.$executeRawUnsafe(
        `UPDATE public."quotation_items" SET "unitPricePaise" = 100 WHERE "quotationId" = '${q1Id}'::uuid`
      )
    ).rejects.toThrow(/permission denied|immutable/i);
    await expect(
      appPrisma.$executeRawUnsafe(
        `DELETE FROM public."quotation_items" WHERE "quotationId" = '${q1Id}'::uuid`
      )
    ).rejects.toThrow(/permission denied|immutable/i);
    await expect(
      ownerPrisma.$executeRawUnsafe(
        `UPDATE public."quotation_items" SET "quantity" = 99 WHERE "quotationId" = '${q1Id}'::uuid`
      )
    ).rejects.toThrow(/immutable/i);

    // Decision sequence: CLARIFICATION_REQUESTED -> REJECTED (with idempotencyKey) -> SUPERSEDED by v2
    await request(app)
      .post(`/api/v1/customers/bookings/${bk1Id}/quotations/${q1Id}/request-clarification`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ expectedVersion: 1, note: "Breakdown transport?" })
      .expect(200);

    const rejPayload = {
      expectedVersion: 1,
      reason: "Price too high without warranty proof",
      idempotencyKey: "qdec-rej-v1-key",
    };
    await request(app)
      .post(`/api/v1/customers/bookings/${bk1Id}/quotations/${q1Id}/reject`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send(rejPayload)
      .expect(200);

    // Same idempotency key replays 200; mismatched payload conflicts 409
    await request(app)
      .post(`/api/v1/customers/bookings/${bk1Id}/quotations/${q1Id}/reject`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send(rejPayload)
      .expect(200);
    await request(app)
      .post(`/api/v1/customers/bookings/${bk1Id}/quotations/${q1Id}/reject`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ ...rejPayload, expectedVersion: 2 })
      .expect(409);

    // Provider revises q1 -> q2 (q1 becomes SUPERSEDED while preserving customerDecision=REJECTED + all 3 decisions)
    const q2Res = await request(app)
      .post(`/api/v1/providers/bookings/${bk1Id}/quotations/${q1Id}/revise`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        revisionReason: "Reduced labour fee after rejection",
        items: [
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "Labour v2",
            quantity: 1,
            unit: "job",
            unitPricePaise: 30000,
          },
          {
            itemType: QuotationItemType.MATERIAL,
            itemDescription: "Spare kit v2",
            quantity: 1,
            unit: "set",
            unitPricePaise: 40000,
          },
        ],
      })
      .expect(201);
    const q2Id = q2Res.body.data.id as string;

    const q1AfterSup = await appPrisma.quotation.findUniqueOrThrow({
      where: { id: q1Id },
      include: { decisions: { orderBy: { decidedAt: "asc" } } },
    });
    expect(q1AfterSup.status).toBe(QuotationStatus.SUPERSEDED);
    expect(q1AfterSup.customerDecision).toBe(QuotationDecisionType.REJECTED);
    expect(q1AfterSup.decisions.map((d) => d.decisionType)).toEqual([
      QuotationDecisionType.CLARIFICATION_REQUESTED,
      QuotationDecisionType.REJECTED,
      QuotationDecisionType.SUPERSEDED,
    ]);

    // Cross-booking / cross-provider checks on q2
    const bkOther = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: inspectionServiceId,
        addressId: customer1AddressId,
        scheduledDate: "2026-12-17",
        scheduledTimeSlot: "10:00 AM - 12:00 PM",
      })
      .expect(201);
    await request(app)
      .post(`/api/v1/customers/bookings/${bkOther.body.data.id}/quotations/${q2Id}/approve`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ expectedVersion: 2, expectedTotalPaise: 70000, expectedCurrency: "INR" })
      .expect(404);

    // Concurrent simultaneous approve vs reject on q2 -> exactly one 200 and one 409
    const [raceApprove, raceReject] = await Promise.all([
      request(app)
        .post(`/api/v1/customers/bookings/${bk1Id}/quotations/${q2Id}/approve`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          expectedVersion: 2,
          expectedTotalPaise: 70000,
          expectedCurrency: "INR",
          idempotencyKey: "qdec-app-v2-key",
        }),
      request(app)
        .post(`/api/v1/customers/bookings/${bk1Id}/quotations/${q2Id}/reject`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          expectedVersion: 2,
          reason: "Competing reject race",
          idempotencyKey: "qdec-rej-race-key",
        }),
    ]);
    expect([raceApprove.status, raceReject.status].sort()).toEqual([200, 409]);

    if (raceApprove.status === 200) {
      // Idempotent replay with same key returns 200, different key rejected 409
      const appReplay = await request(app)
        .post(`/api/v1/customers/bookings/${bk1Id}/quotations/${q2Id}/approve`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          expectedVersion: 2,
          expectedTotalPaise: 70000,
          expectedCurrency: "INR",
          idempotencyKey: "qdec-app-v2-key",
        })
        .expect(200);
      expect(appReplay.body.data.replayed).toBe(true);

      await request(app)
        .post(`/api/v1/customers/bookings/${bk1Id}/quotations/${q2Id}/approve`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          expectedVersion: 2,
          expectedTotalPaise: 70000,
          expectedCurrency: "INR",
          idempotencyKey: "different-key-dup",
        })
        .expect(409);

      // Approved quotation status & fields protected by PostgreSQL trigger
      await expect(
        ownerPrisma.$executeRawUnsafe(
          `UPDATE public."quotations" SET "status" = 'PENDING_APPROVAL' WHERE "id" = '${q2Id}'::uuid`
        )
      ).rejects.toThrow(/cannot alter status/i);
    }

    // Expired quotation check: persists EXPIRED status + EXPIRED QuotationDecision row durably despite returning 409
    const bkExpId = bkOther.body.data.id as string;
    await assignAndAccept(bkExpId, provider2Id, provider2Token);
    await request(app)
      .post(`/api/v1/providers/bookings/${bkExpId}/inspection`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ notes: "Expired test inspection" })
      .expect(200);

    const pastExpiry = new Date(Date.now() - 60_000);
    const expiredQuote = await ownerPrisma.quotation.create({
      data: {
        quotationNumber: `QT-EXP-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
        bookingId: bkExpId,
        inspectorProviderId: provider2Id,
        quotationScope: QuotationScope.PRIMARY,
        revisionNumber: 1,
        status: QuotationStatus.PENDING_APPROVAL,
        totalAmount: "500.00",
        subtotalPaise: 50000,
        totalAmountPaise: 50000,
        expiresAt: pastExpiry,
      },
    });
    const expRes = await request(app)
      .post(`/api/v1/customers/bookings/${bkExpId}/quotations/${expiredQuote.id}/approve`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ expectedVersion: 1, expectedTotalPaise: 50000, expectedCurrency: "INR" })
      .expect(409);
    expect(expRes.body.error.code).toBe("QUOTATION_EXPIRED");

    const expCommitted = await appPrisma.quotation.findUniqueOrThrow({
      where: { id: expiredQuote.id },
      include: { decisions: true },
    });
    expect(expCommitted.status).toBe(QuotationStatus.EXPIRED);
    expect(expCommitted.decisions.some((d) => d.decisionType === QuotationDecisionType.EXPIRED)).toBe(true);

    // QuotationDecision append-only & least-privilege verification
    await expect(
      appPrisma.$executeRawUnsafe(`DELETE FROM public."quotation_decisions"`)
    ).rejects.toThrow(/permission denied|immutable/i);
    await expect(
      ownerPrisma.$executeRawUnsafe(
        `UPDATE public."quotation_decisions" SET "approvedAmountPaise" = 1`
      )
    ).rejects.toThrow(/immutable/i);
  });

  it("6. CHECK 3: Catalogue price/fee/tax/deactivation vs concurrent booking snapshot & idempotency", async () => {
    const concSvc = await ownerPrisma.service.create({
      data: {
        categoryId,
        slug: `conc-insp-${crypto.randomBytes(3).toString("hex")}`,
        nameEn: "Concurrent Inspection Service",
        nameHi: "समवर्ती सेवा",
        descriptionEn: "Concurrency test",
        price: 0,
        pricingType: PricingType.QUOTE,
        inspectionPrice: 200.0,
        inspectionFeeRefundable: true,
        inspectionFeePolicy: "Policy v1",
        taxRateBps: 1800,
        isActive: true,
      },
    });

    // Simultaneous admin update (inspectionPrice 200 -> 400, taxRateBps 1800 -> 500) + parallel bookings + duplicate idempotency key
    const [updRes, b1, b2, b3, bIdemA, bIdemB] = await Promise.all([
      request(app)
        .patch(`/api/v1/admin/services/${concSvc.id}`)
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          inspectionPrice: 400,
          taxRateBps: 500,
          inspectionFeePolicy: "Policy v2",
        }),
      request(app)
        .post("/api/v1/customers/bookings")
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          serviceId: concSvc.id,
          addressId: customer1AddressId,
          scheduledDate: "2026-12-18",
          scheduledTimeSlot: "10:00 AM - 12:00 PM",
        }),
      request(app)
        .post("/api/v1/customers/bookings")
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          serviceId: concSvc.id,
          addressId: customer1AddressId,
          scheduledDate: "2026-12-18",
          scheduledTimeSlot: "12:00 PM - 02:00 PM",
        }),
      request(app)
        .post("/api/v1/customers/bookings")
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          serviceId: concSvc.id,
          addressId: customer1AddressId,
          scheduledDate: "2026-12-18",
          scheduledTimeSlot: "02:00 PM - 04:00 PM",
        }),
      request(app)
        .post("/api/v1/customers/bookings")
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          serviceId: concSvc.id,
          addressId: customer1AddressId,
          scheduledDate: "2026-12-18",
          scheduledTimeSlot: "04:00 PM - 06:00 PM",
          idempotencyKey: "conc-idem-booking-1",
        }),
      request(app)
        .post("/api/v1/customers/bookings")
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          serviceId: concSvc.id,
          addressId: customer1AddressId,
          scheduledDate: "2026-12-18",
          scheduledTimeSlot: "04:00 PM - 06:00 PM",
          idempotencyKey: "conc-idem-booking-1",
        }),
    ]);

    expect(updRes.status).toBe(200);
    expect([b1.status, b2.status, b3.status, bIdemA.status, bIdemB.status]).toEqual([
      201, 201, 201, 201, 201,
    ]);
    // Identical idempotency keys returned same single booking & snapshot
    expect(bIdemA.body.data.id).toBe(bIdemB.body.data.id);

    // No snapshot ever mixes v1 fee with v2 tax or vice versa
    for (const res of [b1, b2, b3, bIdemA]) {
      const snap = res.body.data.pricingSnapshot;
      if (snap.serviceVersion === 1) {
        expect(snap.inspectionFeePaise).toBe(20000);
        expect(snap.taxAmountPaise).toBe(3600);
        expect(snap.inspectionFeePolicy).toBe("Policy v1");
      } else {
        expect(snap.serviceVersion).toBe(2);
        expect(snap.inspectionFeePaise).toBe(40000);
        expect(snap.taxAmountPaise).toBe(2000);
        expect(snap.inspectionFeePolicy).toBe("Policy v2");
      }
    }

    // Concurrent deactivation vs booking create
    const [deactRes, raceBookRes] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/services/${concSvc.id}/deactivate`)
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ reason: "Seasonal service suspension" }),
      request(app)
        .post("/api/v1/customers/bookings")
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          serviceId: concSvc.id,
          addressId: customer1AddressId,
          scheduledDate: "2026-12-19",
          scheduledTimeSlot: "10:00 AM - 12:00 PM",
        }),
    ]);
    expect(deactRes.status).toBe(200);
    expect([201, 404]).toContain(raceBookRes.status);

    // Any subsequent booking after deactivation MUST be rejected
    const afterDeact = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: concSvc.id,
        addressId: customer1AddressId,
        scheduledDate: "2026-12-19",
        scheduledTimeSlot: "02:00 PM - 04:00 PM",
      })
      .expect(404);
    expect(afterDeact.body.error.code).toBe("SERVICE_NOT_AVAILABLE");
  });

  it("7. CHECK 4 (Inspection Fee & Quote Tax): non-commissionable inspection deposit, full inspection refund & quote-tax reconciliation", async () => {
    const taxedInspSvc = await ownerPrisma.service.create({
      data: {
        categoryId,
        slug: `insp-tax-${crypto.randomBytes(3).toString("hex")}`,
        nameEn: "Inspection Taxed Service",
        nameHi: "टैक्स निरीक्षण",
        descriptionEn: "Inspection fee & quote tax check",
        price: 0,
        pricingType: PricingType.QUOTE,
        inspectionPrice: 200.0,
        inspectionFeeRefundable: true,
        taxRateBps: 1800,
        isActive: true,
      },
    });
    await ownerPrisma.providerService.create({
      data: { providerId: provider1Id, serviceId: taxedInspSvc.id, isActive: true },
    });

    // Booking A: customer pays inspection deposit (20000 inspection + 2000 platformFee + 3600 tax = 25600)
    const bkA = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: taxedInspSvc.id,
        addressId: customer1AddressId,
        scheduledDate: "2026-12-20",
        scheduledTimeSlot: "10:00 AM - 12:00 PM",
      })
      .expect(201);
    const bkAId = bkA.body.data.id as string;
    await assignAndAccept(bkAId, provider1Id, provider1Token);

    const inspPayId = await capturePaymentForBooking(
      bkAId,
      customer1Token,
      25600,
      "pay-insp-dep-25600"
    );

    // Inspection fee deposit MUST NOT create commission or provider service earnings
    const commOnInsp = await appPrisma.commission.findUnique({ where: { bookingId: bkAId } });
    expect(commOnInsp).toBeNull();

    // Customer rejects quote and receives full inspection refund (since inspectionFeeRefundable = true)
    const rfdInsp = await request(app)
      .post(`/api/v1/customers/payments/${inspPayId}/refund-requests`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        refundType: RefundType.FULL,
        reason: "Refundable inspection fee refund",
        idempotencyKey: "rfd-insp-full-25600",
      })
      .expect(201);
    await request(app)
      .post(`/api/v1/admin/refunds/${rfdInsp.body.data.id}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ reason: "Approved refundable inspection refund" })
      .expect(200);
    await request(app)
      .post(`/api/v1/admin/refunds/${rfdInsp.body.data.id}/execute`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ reason: "Execute inspection refund" })
      .expect(200);

    // Booking B: primary quotation with MATERIAL + LABOUR + TRANSPORT + EQUIPMENT - DISCOUNT + TAX (commission NOT charged on quote tax)
    const bkB = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: taxedInspSvc.id,
        addressId: customer1AddressId,
        scheduledDate: "2026-12-21",
        scheduledTimeSlot: "10:00 AM - 12:00 PM",
      })
      .expect(201);
    const bkBId = bkB.body.data.id as string;
    await assignAndAccept(bkBId, provider1Id, provider1Token);
    await request(app)
      .post(`/api/v1/providers/bookings/${bkBId}/inspection`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ notes: "Full itemised quote test" })
      .expect(200);

    const qtB = await request(app)
      .post(`/api/v1/providers/bookings/${bkBId}/quotations`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        quotationScope: QuotationScope.PRIMARY,
        items: [
          {
            itemType: QuotationItemType.MATERIAL,
            itemDescription: "Valve & tubing",
            quantity: 1,
            unit: "set",
            unitPricePaise: 50000,
          },
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "Technician work",
            quantity: 1,
            unit: "job",
            unitPricePaise: 30000,
          },
          {
            itemType: QuotationItemType.TRANSPORT,
            itemDescription: "Transport fee",
            quantity: 1,
            unit: "trip",
            unitPricePaise: 5000,
          },
          {
            itemType: QuotationItemType.EQUIPMENT,
            itemDescription: "Vacuum pump hire",
            quantity: 1,
            unit: "job",
            unitPricePaise: 5000,
          },
          {
            itemType: QuotationItemType.DISCOUNT,
            itemDescription: "Combo discount",
            quantity: 1,
            unit: "flat",
            unitPricePaise: 10000,
          },
          {
            itemType: QuotationItemType.TAX,
            itemDescription: "GST 18% on 800 INR",
            quantity: 1,
            unit: "tax",
            unitPricePaise: 14400,
          },
        ],
      })
      .expect(201);
    // subtotal = 90000, discount = 10000, tax = 14400 -> total = 94400
    expect(qtB.body.data.subtotalPaise).toBe(90000);
    expect(qtB.body.data.discountTotalPaise).toBe(10000);
    expect(qtB.body.data.taxTotalPaise).toBe(14400);
    expect(qtB.body.data.totalAmountPaise).toBe(94400);

    await request(app)
      .post(`/api/v1/customers/bookings/${bkBId}/quotations/${qtB.body.data.id}/approve`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ expectedVersion: 1, expectedTotalPaise: 94400, expectedCurrency: "INR" })
      .expect(200);

    await capturePaymentForBooking(bkBId, customer1Token, 94400, "pay-insp-qtax-94400");

    const commB = await appPrisma.commission.findUniqueOrThrow({ where: { bookingId: bkBId } });
    // Pre-tax commissionable base = 80000 -> 10% comm = 8000, provider = 72000, tax = 14400
    expect(commB.taxAmountPaise).toBe(14400);
    expect(commB.commissionAmountPaise).toBe(8000);
    expect(commB.netProviderEarningsPaise).toBe(72000);

    const reconCheck = await request(app)
      .get("/api/v1/admin/financial-reconciliation")
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .expect(200);
    expect(reconCheck.body.data.isClean).toBe(true);
    expect(reconCheck.body.data.totalDiscrepancies).toBe(0);
  });

  it("8. CHECK 4 (Incremental Captures + Partial & Multi-Payment Refunds): Banker's rounding conservation & reconciliation", async () => {
    const oddFixedSvc = await ownerPrisma.service.create({
      data: {
        categoryId,
        slug: `odd-fixed-${crypto.randomBytes(3).toString("hex")}`,
        nameEn: "Odd Fixed Price Service",
        nameHi: "सेवा",
        descriptionEn: "Odd paise cumulative rounding test",
        price: 505.05,
        pricingType: PricingType.FIXED,
        taxRateBps: 0,
        isActive: true,
      },
    });
    await ownerPrisma.providerService.create({
      data: { providerId: provider1Id, serviceId: oddFixedSvc.id, isActive: true },
    });

    const bk = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: oddFixedSvc.id,
        addressId: customer1AddressId,
        scheduledDate: "2026-12-22",
        scheduledTimeSlot: "10:00 AM - 12:00 PM",
      })
      .expect(201);
    const bkId = bk.body.data.id as string;
    await assignAndAccept(bkId, provider1Id, provider1Token);

    // Capture Payment 1 BEFORE additional work: 50505 + 2000 platformFee = 52505
    const pay1Id = await capturePaymentForBooking(bkId, customer1Token, 52505, "pay-inc-odd-1");

    await request(app)
      .post(`/api/v1/providers/bookings/${bkId}/start`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({})
      .expect(200);

    // Approve ADDITIONAL_WORK of 10005 paise -> half-even boundary on both captures (50505 + 10005 = 60510)
    const addQ = await request(app)
      .post(`/api/v1/providers/bookings/${bkId}/quotations`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        quotationScope: QuotationScope.ADDITIONAL_WORK,
        items: [
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "Extra odd-paisa repair",
            quantity: 1,
            unit: "job",
            unitPricePaise: 10005,
          },
        ],
      })
      .expect(201);

    await request(app)
      .post(`/api/v1/customers/bookings/${bkId}/quotations/${addQ.body.data.id}/approve`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ expectedVersion: 1, expectedTotalPaise: 10005, expectedCurrency: "INR" })
      .expect(200);

    // Incremental Payment 2 for delta 10005 ONLY (no duplicate platformFee!)
    const pay2Id = await capturePaymentForBooking(bkId, customer1Token, 10005, "pay-inc-odd-2");

    const commInc = await appPrisma.commission.findUniqueOrThrow({ where: { bookingId: bkId } });
    // Cumulative gross=62510, fee=2000 -> base=60510 -> 10% = 6051, netProv = 54459 (zero rounding drift!)
    expect(commInc.grossAmountPaise).toBe(62510);
    expect(commInc.platformFeePaise).toBe(2000);
    expect(commInc.commissionAmountPaise).toBe(6051);
    expect(commInc.netProviderEarningsPaise).toBe(54459);

    await request(app)
      .post(`/api/v1/providers/bookings/${bkId}/quotations/${addQ.body.data.id}/start-additional-work`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({})
      .expect(200);
    await request(app)
      .post(`/api/v1/providers/bookings/${bkId}/quotations/${addQ.body.data.id}/complete-additional-work`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({})
      .expect(200);

    const photoId = await uploadAndConfirmCleanPhoto(bkId, provider1Token);
    await request(app)
      .post(`/api/v1/providers/bookings/${bkId}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ summary: "Completed odd-paisa repair & additional work.", evidencePhotoIds: [photoId] })
      .expect(201);
    const otp = completionDelivery.getLatestOtpForBooking(bkId)!;
    await request(app)
      .post(`/api/v1/customers/bookings/${bkId}/confirm-completion`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ otp })
      .expect(200);

    // Partial refund on Payment 1 + Full refund on Payment 2 -> Booking stays PARTIALLY_REFUNDED
    const rfd1 = await request(app)
      .post(`/api/v1/customers/payments/${pay1Id}/refund-requests`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        refundType: RefundType.PARTIAL,
        amountPaise: 10000,
        reason: "Partial adjustment on base scope",
        idempotencyKey: "rfd-odd-p1-10000",
      })
      .expect(201);
    await request(app)
      .post(`/api/v1/admin/refunds/${rfd1.body.data.id}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ reason: "Approve p1 partial" })
      .expect(200);
    await request(app)
      .post(`/api/v1/admin/refunds/${rfd1.body.data.id}/execute`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ reason: "Execute p1 partial" })
      .expect(200);

    const rfd2 = await request(app)
      .post(`/api/v1/customers/payments/${pay2Id}/refund-requests`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        refundType: RefundType.FULL,
        reason: "Refund full additional work payment",
        idempotencyKey: "rfd-odd-p2-full",
      })
      .expect(201);
    await request(app)
      .post(`/api/v1/admin/refunds/${rfd2.body.data.id}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ reason: "Approve p2 refund" })
      .expect(200);
    await request(app)
      .post(`/api/v1/admin/refunds/${rfd2.body.data.id}/execute`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ reason: "Execute p2 refund" })
      .expect(200);

    const bkAfterPartial = await appPrisma.booking.findUniqueOrThrow({ where: { id: bkId } });
    expect(bkAfterPartial.paymentStatus).toBe(PaymentStatus.PARTIALLY_REFUNDED);

    const commAfterPartial = await appPrisma.commission.findUniqueOrThrow({ where: { bookingId: bkId } });
    expect(commAfterPartial.status).not.toBe(CommissionStatus.REFUNDED);

    const recon = await request(app)
      .get("/api/v1/admin/financial-reconciliation")
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .expect(200);
    expect(recon.body.data.isClean).toBe(true);
    expect(recon.body.data.totalDiscrepancies).toBe(0);
  });

  it("9. CHECK 5: Appeal self-review block, active suspension/deactivation/KYC & overlapping restriction guards, expired restriction & audit rollback", async () => {
    const bk = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: fixedServiceId,
        addressId: customer1AddressId,
        scheduledDate: "2026-12-23",
        scheduledTimeSlot: "10:00 AM - 12:00 PM",
      })
      .expect(201);
    const bkId = bk.body.data.id as string;
    await assignAndAccept(bkId, provider2Id, provider2Token);

    const repA = await request(app)
      .post(`/api/v1/customers/bookings/${bkId}/integrity-reports`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: IntegrityReportCategory.DIRECT_PAYMENT_SOLICITATION,
        description: "Test report A for overlap and appeal self-review.",
      })
      .expect(201);

    const openA = await request(app)
      .post("/api/v1/admin/integrity-cases")
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ reportId: repA.body.data.id, linkExistingIfActive: false })
      .expect(201);
    const caseAId = openA.body.data.case.id as string;

    // SUPER_ADMIN decides Case A -> same SUPER_ADMIN cannot uphold their own appeal (403)
    await request(app)
      .post(`/api/v1/admin/integrity-cases/${caseAId}/decide`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        outcome: IntegrityDecisionOutcome.TEMPORARY_DISPATCH_RESTRICTION,
        decisionReason: "Verified off-platform payment demand",
        restrictionHours: 24,
      })
      .expect(200);

    // Concurrent appeal submission race -> exactly 1 succeeds (200) and 1 fails (409)
    const [apSub1, apSub2] = await Promise.all([
      request(app)
        .post(`/api/v1/providers/integrity-cases/${caseAId}/appeal`)
        .set("Authorization", `Bearer ${provider2Token}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ appealReason: "Appealing Case A restriction" }),
      request(app)
        .post(`/api/v1/providers/integrity-cases/${caseAId}/appeal`)
        .set("Authorization", `Bearer ${provider2Token}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ appealReason: "Duplicate concurrent appeal" }),
    ]);
    expect([apSub1.status, apSub2.status].sort()).toEqual([200, 409]);

    const selfReviewRes = await request(app)
      .post(`/api/v1/admin/integrity-cases/${caseAId}/appeal-decide`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ appealStatus: "UPHELD", appealDecisionReason: "Self-review must fail" })
      .expect(403);
    expect(selfReviewRes.body.error.code).toBe("APPEAL_SELF_REVIEW_FORBIDDEN");
    expect(superAdminUserId).toBeTruthy();

    // Create a second decided case Case B (72h restriction) + manual suspension while Case A appeal is pending
    const repB = await request(app)
      .post(`/api/v1/customers/bookings/${bkId}/integrity-reports`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: IntegrityReportCategory.FORCED_PLATFORM_CANCELLATION,
        description: "Test report B concurrent second restriction",
      })
      .expect(201);
    const openB = await request(app)
      .post("/api/v1/admin/integrity-cases")
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ reportId: repB.body.data.id, linkExistingIfActive: false })
      .expect(201);
    const caseBId = openB.body.data.case.id as string;

    await request(app)
      .post(`/api/v1/admin/integrity-cases/${caseBId}/decide`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        outcome: IntegrityDecisionOutcome.TEMPORARY_DISPATCH_RESTRICTION,
        decisionReason: "Confirmed second violation",
        restrictionHours: 72,
      })
      .expect(200);

    await ownerPrisma.providerProfile.update({
      where: { id: provider2Id },
      data: { isSuspended: true, deactivatedAt: new Date() },
    });

    // Upholding Case A appeal MUST NOT clear Case B restriction, suspension, or deactivation
    await request(app)
      .post(`/api/v1/admin/integrity-cases/${caseAId}/appeal-decide`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ appealStatus: "UPHELD", appealDecisionReason: "Case A cleared; Case B still holds" })
      .expect(200);

    const eligWithOtherLocks = await request(app)
      .get(`/api/v1/admin/providers/${provider2Id}/eligibility`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .expect(200);
    expect(eligWithOtherLocks.body.data.dispatchEligibility.eligible).toBe(false);
    expect(eligWithOtherLocks.body.data.dispatchEligibility.failedConditions).toEqual(
      expect.arrayContaining([
        "CONDITION_2_NOT_ACTIVE_OR_SUSPENDED",
        "CONDITION_8_INTEGRITY_RESTRICTED",
      ])
    );

    // Uphold Case B via appeal, keep deactivation -> still blocked; clear deactivation -> expired/lifted eligibility restored
    await request(app)
      .post(`/api/v1/providers/integrity-cases/${caseBId}/appeal`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ appealReason: "Appealing Case B" })
      .expect(200);
    await request(app)
      .post(`/api/v1/admin/integrity-cases/${caseBId}/appeal-decide`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ appealStatus: "UPHELD", appealDecisionReason: "Case B upheld" })
      .expect(200);

    await ownerPrisma.providerProfile.update({
      where: { id: provider2Id },
      data: { isSuspended: false },
    });
    const eligDeactivated = await request(app)
      .get(`/api/v1/admin/providers/${provider2Id}/eligibility`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .expect(200);
    expect(eligDeactivated.body.data.dispatchEligibility.eligible).toBe(false);

    // Restore deactivatedAt and verify expired integrityRestrictedUntil allows eligibility
    await ownerPrisma.providerProfile.update({
      where: { id: provider2Id },
      data: { deactivatedAt: null, integrityRestrictedUntil: new Date(Date.now() - 60_000) },
    });
    const eligExpiredRest = await request(app)
      .get(`/api/v1/admin/providers/${provider2Id}/eligibility`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .expect(200);
    expect(eligExpiredRest.body.data.dispatchEligibility.eligible).toBe(true);

    // Audit rollback test: failing appendAdminAuditLog inside decideCase rolls back Case C & ProviderProfile atomically
    const repC = await request(app)
      .post(`/api/v1/customers/bookings/${bkId}/integrity-reports`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: IntegrityReportCategory.UNAPPROVED_EXTRA_CHARGE,
        description: "Test report C for audit rollback",
      })
      .expect(201);
    const openC = await request(app)
      .post("/api/v1/admin/integrity-cases")
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ reportId: repC.body.data.id, linkExistingIfActive: false })
      .expect(201);
    const caseCId = openC.body.data.case.id as string;

    const auditMod = await import("../src/services/admin-audit.service");
    const auditSpy = vi
      .spyOn(auditMod, "appendAdminAuditLog")
      .mockRejectedValueOnce(new Error("Simulated audit chain failure"));

    const rollbackRes = await request(app)
      .post(`/api/v1/admin/integrity-cases/${caseCId}/decide`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        outcome: IntegrityDecisionOutcome.TEMPORARY_DISPATCH_RESTRICTION,
        decisionReason: "Should roll back completely if audit fails",
        restrictionHours: 12,
      });
    expect(rollbackRes.status).toBe(500);
    auditSpy.mockRestore();

    const caseCAfterFail = await appPrisma.integrityCase.findUniqueOrThrow({ where: { id: caseCId } });
    expect(caseCAfterFail.status).toBe(IntegrityCaseStatus.OPEN);
    expect(caseCAfterFail.decidedAt).toBeNull();
    const p2AfterFail = await appPrisma.providerProfile.findUniqueOrThrow({
      where: { id: provider2Id },
    });
    expect(p2AfterFail.integrityRestrictedUntil!.getTime()).toBeLessThan(Date.now());
  });
});
