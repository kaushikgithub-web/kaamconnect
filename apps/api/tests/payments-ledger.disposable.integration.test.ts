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
  CommissionStatus,
  ComplaintCategory,
  FinancialAdjustmentDirection,
  LedgerAccountType,
  LedgerEntryDirection,
  LedgerEventType,
  PaymentMethod,
  PaymentStatus,
  PricingType,
  PrismaClient,
  ProviderAvailability,
  QuotationStatus,
  RefundStatus,
  RefundType,
  SettlementStatus,
  UserRole,
  UserStatus,
  VerificationStatus,
  WebhookProcessingStatus,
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

describe("Batch 2D-H: Real PostgreSQL 16.16 Payments, Refunds, Ledger & Settlements Integration", () => {
  let pgServer: EmbeddedPostgres | null = null;
  let tempDataDir = "";
  let disposablePort = 0;

  const dbName = "kaamconnect_test_2dh";
  const superPassword = crypto.randomBytes(16).toString("hex");
  const ownerPassword = crypto.randomBytes(16).toString("hex");
  const apiPassword = crypto.randomBytes(16).toString("hex");

  let superUrl = "";
  let ownerUrl = "";
  let apiUrl = "";

  let appPrisma: PrismaClient;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let app: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let adminAuditModule: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let completionDelivery: any;

  let financeAdminToken = "";
  let stdAdminToken = "";
  let opsAdminToken = "";

  let customer1Id = "";
  let customer1Token = "";
  let customer2Token = "";

  let provider1Id = "";
  let provider1Token = "";
  let provider2Id = "";
  let provider2Token = "";

  let lucknowHubId = "";
  let lucknowAreaId = "";
  let plumbingCategoryId = "";
  let tapServiceId = "";

  beforeAll(async () => {
    disposablePort = await findFreePort();
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-pg16-2dh-"));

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
      await adminClient.query(`CREATE ROLE kaamconnect_owner WITH LOGIN PASSWORD '${ownerPassword}'`);
      await adminClient.query(`CREATE ROLE kaamconnect_api WITH LOGIN PASSWORD '${apiPassword}'`);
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
    adminAuditModule = await import("../src/services/admin-audit.service");
    const otpDelMod = await import("../src/services/sms/completion-otp-delivery");
    completionDelivery = otpDelMod.getCompletionOtpDeliveryProvider();
    const appModule = await import("../src/app");
    app = appModule.createApp();

    // Seed baseline actors via owner connection
    const ownerPrisma = new PrismaClient({ datasources: { db: { url: ownerUrl } } });
    await ownerPrisma.$connect();
    try {
      const pwHash = await hashPassword("AdminStrongPass!2026");

      const createAdmin = async (email: string, name: string, role: AdminRole) => {
        const user = await ownerPrisma.user.create({
          data: {
            email,
            passwordHash: pwHash,
            role: UserRole.ADMIN,
            status: UserStatus.ACTIVE,
            isEmailVerified: true,
          },
        });
        const profile = await ownerPrisma.adminProfile.create({
          data: {
            userId: user.id,
            fullName: name,
            role,
            department: "Finance",
            isTotpEnabled: true,
            twoFactorEnrolledAt: new Date(),
          },
        });
        const session = await ownerPrisma.adminSession.create({
          data: {
            adminProfileId: profile.id,
            refreshTokenHash: crypto.randomBytes(32).toString("hex"),
            familyId: crypto.randomUUID(),
            expiresAt: new Date(Date.now() + 86_400_000),
          },
        });
        return signAdminAccessToken({
          sub: user.id,
          adminProfileId: profile.id,
          role,
          sessionId: session.id,
          tokenVersion: 1,
          aal: "AAL2",
        });
      };

      financeAdminToken = await createAdmin(
        "finadmin@kaamconnect.in",
        "Finance Admin",
        AdminRole.FINANCE_ADMIN
      );
      stdAdminToken = await createAdmin(
        "stdadmin@kaamconnect.in",
        "Standard Admin",
        AdminRole.ADMIN
      );
      opsAdminToken = await createAdmin(
        "opsadmin@kaamconnect.in",
        "Ops Admin",
        AdminRole.OPERATIONS_ADMIN
      );

      const c1 = await ownerPrisma.user.create({
        data: {
          phone: "9839011101",
          role: UserRole.CUSTOMER,
          status: UserStatus.ACTIVE,
          isPhoneVerified: true,
          customerProfile: { create: { fullName: "Asha Verma" } },
        },
      });
      customer1Id = c1.id;
      customer1Token = generateAccessToken({
        sub: c1.id,
        role: UserRole.CUSTOMER,
        sessionId: crypto.randomUUID(),
        tokenVersion: 1,
      });

      const c2 = await ownerPrisma.user.create({
        data: {
          phone: "9839011102",
          role: UserRole.CUSTOMER,
          status: UserStatus.ACTIVE,
          isPhoneVerified: true,
          customerProfile: { create: { fullName: "Rohan Singh" } },
        },
      });
      customer2Token = generateAccessToken({
        sub: c2.id,
        role: UserRole.CUSTOMER,
        sessionId: crypto.randomUUID(),
        tokenVersion: 1,
      });

      const hub = await ownerPrisma.cityHub.create({
        data: {
          slug: "lucknow",
          nameEn: "Lucknow",
          nameHi: "लखनऊ",
          state: "Uttar Pradesh",
          isActive: true,
        },
      });
      lucknowHubId = hub.id;

      const area = await ownerPrisma.serviceArea.create({
        data: {
          cityHubId: hub.id,
          localityNameEn: "Gomti Nagar",
          localityNameHi: "गोमती नगर",
          pincode: "226010",
          isActive: true,
        },
      });
      lucknowAreaId = area.id;

      const cat = await ownerPrisma.serviceCategory.create({
        data: {
          slug: "plumbing",
          nameEn: "Plumbing",
          nameHi: "प्लंबिंग",
          iconName: "wrench",
          descriptionEn: "Plumbing services",
          descriptionHi: "प्लंबिंग सेवाएं",
          imageUrl: "https://cdn.kaamconnect.in/plumbing.png",
          commissionRatePercent: "10.00",
          isActive: true,
        },
      });
      plumbingCategoryId = cat.id;

      const svc = await ownerPrisma.service.create({
        data: {
          categoryId: cat.id,
          slug: "tap-repair",
          nameEn: "Tap Repair",
          nameHi: "नल मरम्मत",
          descriptionEn: "Repair tap",
          price: "1000.00",
          pricingType: PricingType.FIXED,
          isActive: true,
        },
      });
      tapServiceId = svc.id;

      const p1User = await ownerPrisma.user.create({
        data: {
          phone: "9839022201",
          role: UserRole.PROVIDER,
          status: UserStatus.ACTIVE,
          isPhoneVerified: true,
        },
      });
      const p1 = await ownerPrisma.providerProfile.create({
        data: {
          userId: p1User.id,
          fullName: "Ramesh Plumber",
          tradeCategory: "Plumbing",
          tradeCategoryHi: "प्लंबिंग",
          emergencyPhone: "9839022299",
          verificationStatus: VerificationStatus.VERIFIED,
          availability: ProviderAvailability.ONLINE,
        },
      });
      provider1Id = p1.id;
      await ownerPrisma.providerService.create({ data: { providerId: p1.id, serviceId: svc.id } });
      await ownerPrisma.providerServiceArea.create({
        data: { providerId: p1.id, serviceAreaId: area.id },
      });
      provider1Token = generateAccessToken({
        sub: p1User.id,
        role: UserRole.PROVIDER,
        sessionId: crypto.randomUUID(),
        tokenVersion: 1,
      });

      const p2User = await ownerPrisma.user.create({
        data: {
          phone: "9839022202",
          role: UserRole.PROVIDER,
          status: UserStatus.ACTIVE,
          isPhoneVerified: true,
        },
      });
      const p2 = await ownerPrisma.providerProfile.create({
        data: {
          userId: p2User.id,
          fullName: "Suresh Plumber",
          tradeCategory: "Plumbing",
          tradeCategoryHi: "प्लंबिंग",
          emergencyPhone: "9839022288",
          verificationStatus: VerificationStatus.VERIFIED,
          availability: ProviderAvailability.ONLINE,
        },
      });
      provider2Id = p2.id;
      await ownerPrisma.providerService.create({ data: { providerId: p2.id, serviceId: svc.id } });
      await ownerPrisma.providerServiceArea.create({
        data: { providerId: p2.id, serviceAreaId: area.id },
      });
      provider2Token = generateAccessToken({
        sub: p2User.id,
        role: UserRole.PROVIDER,
        sessionId: crypto.randomUUID(),
        tokenVersion: 1,
      });
    } finally {
      await ownerPrisma.$disconnect();
    }
  }, 120000);

  afterAll(async () => {
    if (appPrisma) await appPrisma.$disconnect();
    if (pgServer) await pgServer.stop();
    if (tempDataDir && fs.existsSync(tempDataDir)) {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
  }, 60000);

  async function createBooking(opts?: {
    totalAmount?: string;
    status?: BookingStatus;
    providerId?: string | null;
    isEndOtpVerified?: boolean;
  }) {
    const ref = `KC-2DH-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const total = opts?.totalAmount ?? "1000.00";
    const status = opts?.status ?? BookingStatus.PROVIDER_ACCEPTED;
    const providerId = opts?.providerId === undefined ? provider1Id : opts.providerId;
    const b = await appPrisma.booking.create({
      data: {
        bookingReference: ref,
        customerId: customer1Id,
        serviceId: tapServiceId,
        providerId,
        cityHubId: lucknowHubId,
        serviceAreaId: lucknowAreaId,
        status,
        isEndOtpVerified: opts?.isEndOtpVerified ?? false,
        completedAt: opts?.isEndOtpVerified ? new Date() : null,
        serviceNameSnapshotEn: "Tap Repair",
        pricingTypeSnapshot: PricingType.FIXED,
        unitSnapshot: "per job",
        scheduledDate: new Date("2026-12-10"),
        scheduledTimeSlot: "10:00-12:00",
        addressHouseNo: "B-12",
        addressStreet: "Vibhuti Khand",
        addressArea: "Gomti Nagar",
        addressPincode: "226010",
        baseAmount: total,
        totalAmount: total,
        customerPhone: "9839011101",
        startOtpHash: crypto.randomBytes(16).toString("hex"),
        endOtpHash: crypto.randomBytes(16).toString("hex"),
      },
    });
    return b.id;
  }

  function postSignedWebhook(payload: Record<string, unknown>) {
    const raw = JSON.stringify(payload);
    const sig = signMockWebhookPayload(raw);
    return request(app)
      .post("/api/v1/webhooks/payments/mock")
      .set("Content-Type", "application/json")
      .set("x-webhook-signature", sig)
      .send(raw);
  }

  async function createAndCapturePayment(bookingId: string, amountPaise: number, tag: string) {
    const createRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/payments`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        paymentMethod: PaymentMethod.UPI,
        idempotencyKey: `pay-create-${tag}`,
      })
      .expect(201);

    const payment = createRes.body.data;
    await postSignedWebhook({
      eventId: `evt-cap-${tag}`,
      eventType: "payment.captured",
      gatewayOrderId: payment.gatewayOrderId,
      gatewayTransactionId: `mock_tx_${tag}`,
      amountPaise,
      currency: "INR",
    }).expect(200);

    return payment.id as string;
  }

  it("1. Customer Payments: enforces ownership, mass-assignment rejection, quotation check, idempotency & retry", async () => {
    const bookingId = await createBooking({ totalAmount: "1000.00" });

    // Ownership isolation: customer2 blocked 403
    await request(app)
      .get(`/api/v1/customers/bookings/${bookingId}/payment`)
      .set("Authorization", `Bearer ${customer2Token}`)
      .expect(403);
    await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/payments`)
      .set("Authorization", `Bearer ${customer2Token}`)
      .send({ paymentMethod: PaymentMethod.UPI, idempotencyKey: "idor-create-1" })
      .expect(403);

    // Mass assignment rejected (amountPaise / status / commissionRate forbidden)
    await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/payments`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        paymentMethod: PaymentMethod.UPI,
        idempotencyKey: "mass-assign-1",
        amountPaise: 1,
        status: "CAPTURED",
      })
      .expect(400);

    // Pending quotation blocks payment; approved quotation amount overrides base amount
    const qBookingId = await createBooking({
      totalAmount: "500.00",
      status: BookingStatus.QUOTATION_SUBMITTED,
    });
    const q1 = await appPrisma.quotation.create({
      data: {
        quotationNumber: `QT-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
        bookingId: qBookingId,
        inspectorProviderId: provider1Id,
        status: QuotationStatus.PENDING_APPROVAL,
        totalAmount: "1500.00",
      },
    });
    const pendingQRes = await request(app)
      .post(`/api/v1/customers/bookings/${qBookingId}/payments`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ paymentMethod: PaymentMethod.UPI, idempotencyKey: "q-pending-1" });
    expect(pendingQRes.status).toBe(409);
    expect(pendingQRes.body.error.code).toBe("QUOTATION_APPROVAL_REQUIRED");

    await appPrisma.quotation.update({
      where: { id: q1.id },
      data: { status: QuotationStatus.APPROVED, decisionAt: new Date() },
    });
    await appPrisma.booking.update({
      where: { id: qBookingId },
      data: { status: BookingStatus.QUOTATION_APPROVED, quotationStatus: QuotationStatus.APPROVED },
    });
    const approvedQPay = await request(app)
      .post(`/api/v1/customers/bookings/${qBookingId}/payments`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ paymentMethod: PaymentMethod.UPI, idempotencyKey: "q-approved-1" })
      .expect(201);
    expect(approvedQPay.body.data.amountPaise).toBe(150000);

    // Idempotent replay vs payload mismatch conflict
    const pCreate1 = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/payments`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ paymentMethod: PaymentMethod.UPI, idempotencyKey: "idem-key-pay-1" })
      .expect(201);
    const pCreate2 = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/payments`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ paymentMethod: PaymentMethod.UPI, idempotencyKey: "idem-key-pay-1" })
      .expect(201);
    expect(pCreate2.body.data.id).toBe(pCreate1.body.data.id);

    const conflictRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/payments`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ paymentMethod: PaymentMethod.CARD, idempotencyKey: "idem-key-pay-1" });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe("IDEMPOTENCY_KEY_CONFLICT");

    // Duplicate active pending payment blocked with different key
    const dupPending = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/payments`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ paymentMethod: PaymentMethod.CARD, idempotencyKey: "idem-key-pay-2" });
    expect(dupPending.status).toBe(409);
    expect(dupPending.body.error.code).toBe("ACTIVE_PAYMENT_EXISTS");

    // Failed webhook -> FAILED -> late capture blocked -> customer retry -> PENDING -> capture!
    const paymentId = pCreate1.body.data.id as string;
    const orderId1 = pCreate1.body.data.gatewayOrderId as string;

    await postSignedWebhook({
      eventId: "evt-fail-1",
      eventType: "payment.failed",
      gatewayOrderId: orderId1,
      failureCode: "INSUFFICIENT_FUNDS",
      failureReason: "Bank declined",
    }).expect(200);

    const lateCap = await postSignedWebhook({
      eventId: "evt-late-cap-1",
      eventType: "payment.captured",
      gatewayOrderId: orderId1,
      gatewayTransactionId: "mock_tx_should_not_capture",
      amountPaise: 100000,
      currency: "INR",
    }).expect(200);
    expect(lateCap.body.data.processingStatus).toBe(WebhookProcessingStatus.IGNORED_OUT_OF_ORDER);

    const afterLateCap = await appPrisma.payment.findUnique({ where: { id: paymentId } });
    expect(afterLateCap?.status).toBe(PaymentStatus.FAILED);
    expect(afterLateCap?.capturedAmountPaise).toBe(0);

    // Retry creates attempt 2 cleanly
    const retryRes = await request(app)
      .post(`/api/v1/customers/payments/${paymentId}/retry`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ idempotencyKey: "retry-key-1" })
      .expect(200);
    expect(retryRes.body.data.status).toBe(PaymentStatus.PENDING);
    expect(retryRes.body.data.attemptCount).toBe(2);
    expect(retryRes.body.data.transactions.length).toBe(3); // ORDER_CREATE, FAIL, RETRY_ORDER

    // Customer2 cannot view customer1's payment
    await request(app)
      .get(`/api/v1/customers/payments/${paymentId}`)
      .set("Authorization", `Bearer ${customer2Token}`)
      .expect(403);
  });

  it("2. Webhooks: enforces HMAC signature, out-of-order safety & concurrent duplicate protection", async () => {
    const bookingId = await createBooking({ totalAmount: "1000.00" });
    const createRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/payments`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ paymentMethod: PaymentMethod.UPI, idempotencyKey: "wh-create-1" })
      .expect(201);
    const payment = createRes.body.data;

    // Invalid signature rejected 401
    await request(app)
      .post("/api/v1/webhooks/payments/mock")
      .set("Content-Type", "application/json")
      .set("x-webhook-signature", "f".repeat(64))
      .send(
        JSON.stringify({
          eventId: "evt-bad-sig",
          eventType: "payment.captured",
          gatewayOrderId: payment.gatewayOrderId,
          gatewayTransactionId: "tx_bad",
          amountPaise: 100000,
          currency: "INR",
        })
      )
      .expect(401);

    // Concurrent duplicate capture webhooks with identical eventId -> only 1 capture posting!
    const capPayload = {
      eventId: "evt-concurrent-cap-1",
      eventType: "payment.captured",
      gatewayOrderId: payment.gatewayOrderId,
      gatewayTransactionId: "mock_tx_conc_1",
      amountPaise: 100000,
      currency: "INR",
    };
    const [wh1, wh2] = await Promise.all([
      postSignedWebhook(capPayload),
      postSignedWebhook(capPayload),
    ]);
    expect(wh1.status).toBe(200);
    expect(wh2.status).toBe(200);
    expect([wh1.body.data.duplicate, wh2.body.data.duplicate].sort()).toEqual([false, true]);

    const captureEntries = await appPrisma.financialLedgerEntry.count({
      where: { paymentId: payment.id, eventType: LedgerEventType.PAYMENT_CAPTURE },
    });
    expect(captureEntries).toBe(3); // 1 GATEWAY_CLEARING DR + 1 PLATFORM_COMMISSION CR + 1 PROVIDER_PENDING CR

    // Out-of-order authorized and failed events after capture do NOT downgrade CAPTURED payment
    const oooAuth = await postSignedWebhook({
      eventId: "evt-ooo-auth-1",
      eventType: "payment.authorized",
      gatewayOrderId: payment.gatewayOrderId,
      gatewayTransactionId: "mock_tx_conc_1",
      amountPaise: 100000,
      currency: "INR",
    }).expect(200);
    expect(oooAuth.body.data.processingStatus).toBe(WebhookProcessingStatus.IGNORED_OUT_OF_ORDER);

    const oooFail = await postSignedWebhook({
      eventId: "evt-ooo-fail-1",
      eventType: "payment.failed",
      gatewayOrderId: payment.gatewayOrderId,
      failureCode: "TIMEOUT",
    }).expect(200);
    expect(oooFail.body.data.processingStatus).toBe(WebhookProcessingStatus.IGNORED_OUT_OF_ORDER);

    const persisted = await appPrisma.payment.findUnique({ where: { id: payment.id } });
    expect(persisted?.status).toBe(PaymentStatus.CAPTURED);
  });

  it("3. Commission Snapshot, Lifecycle Eligibility, Dispute Hold & DB Immutability", async () => {
    // Capture at 10% rate (1000.00 -> 100.00 commission, 900.00 provider)
    const bookingId = await createBooking({
      totalAmount: "1000.00",
      status: BookingStatus.COMPLETION_REQUESTED,
    });
    const paymentId = await createAndCapturePayment(bookingId, 100000, "snap-1");

    const comm1 = await appPrisma.commission.findUnique({ where: { bookingId } });
    expect(comm1?.commissionRateBps).toBe(1000);
    expect(comm1?.commissionAmountPaise).toBe(10000);
    expect(comm1?.netProviderEarningsPaise).toBe(90000);
    expect(comm1?.status).toBe(CommissionStatus.PENDING); // Before completion OTP

    // Admin updates category commission rate to 20% -> old booking MUST retain 10% snapshot!
    await request(app)
      .patch("/api/v1/admin/commissions/config")
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({
        targetType: "CATEGORY",
        targetId: plumbingCategoryId,
        commissionRatePercent: "20.00",
        reason: "Testing forward-only commission change",
      })
      .expect(403); // Standard ADMIN cannot configure commissions

    await request(app)
      .patch("/api/v1/admin/commissions/config")
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({
        targetType: "CATEGORY",
        targetId: plumbingCategoryId,
        commissionRatePercent: "20.00",
        reason: "Updated plumbing commission rate to 20%",
      })
      .expect(200);

    // New booking gets 20%, historical booking still has 10%
    const booking2Id = await createBooking({ totalAmount: "1000.00" });
    await createAndCapturePayment(booking2Id, 100000, "snap-2");
    const comm2 = await appPrisma.commission.findUnique({ where: { bookingId: booking2Id } });
    expect(comm2?.commissionRateBps).toBe(2000);
    expect(comm2?.commissionAmountPaise).toBe(20000);
    expect(comm2?.netProviderEarningsPaise).toBe(80000);

    const comm1Reloaded = await appPrisma.commission.findUnique({ where: { bookingId } });
    expect(comm1Reloaded?.commissionRateBps).toBe(1000);

    // Complete booking1 via customer OTP -> promotes 90000 from PENDING to PAYABLE
    await appPrisma.bookingCompletionRequest.create({
      data: {
        bookingId,
        providerId: provider1Id,
        summary: "Tap repaired",
      },
    });
    await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/completion-otp`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({})
      .expect(200);
    const otp = completionDelivery.getLatestOtpForBooking(bookingId);
    await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ otp })
      .expect(200);

    const summaryAfterComplete = await request(app)
      .get("/api/v1/providers/earnings/summary")
      .set("Authorization", `Bearer ${provider1Token}`)
      .expect(200);
    expect(summaryAfterComplete.body.data.availableSettlementBalancePaise).toBeGreaterThanOrEqual(90000);

    // Customer files complaint -> earnings for booking1 move to PROVIDER_DISPUTE_HOLD, and 0 refunds auto-created!
    const cmpRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/complaints`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: ComplaintCategory.WORK_QUALITY,
        description: "Testing dispute hold without auto refund",
      })
      .expect(201);
    const complaintId = cmpRes.body.data.id as string;

    const autoRefunds = await appPrisma.refund.count({ where: { paymentId } });
    expect(autoRefunds).toBe(0);

    const summaryDuringDispute = await request(app)
      .get("/api/v1/providers/earnings/summary")
      .set("Authorization", `Bearer ${provider1Token}`)
      .expect(200);
    expect(summaryDuringDispute.body.data.disputeHoldPaise).toBe(90000);
    expect(summaryDuringDispute.body.data.availableSettlementBalancePaise).toBe(0);

    // Resolve complaint -> hold released back to PROVIDER_PAYABLE
    await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/resolutions`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        resolutionType: "EXPLANATION_PROVIDED",
        decisionSummary: "Customer accepted explanation after review",
        reason: "No rework or refund needed",
      })
      .expect(201);

    const summaryAfterResolve = await request(app)
      .get("/api/v1/providers/earnings/summary")
      .set("Authorization", `Bearer ${provider1Token}`)
      .expect(200);
    expect(summaryAfterResolve.body.data.disputeHoldPaise).toBe(0);
    expect(summaryAfterResolve.body.data.availableSettlementBalancePaise).toBe(90000);

    // DB immutability & least-privilege check using independent pg.Client connections
    const apiPg = new Client({ connectionString: apiUrl });
    await apiPg.connect();
    try {
      await expect(
        apiPg.query(`DELETE FROM public."financial_ledger_entries"`)
      ).rejects.toThrow();
      await expect(
        apiPg.query(`UPDATE public."financial_ledger_entries" SET "amountPaise" = 1`)
      ).rejects.toThrow();
      await expect(
        apiPg.query(`DELETE FROM public."payment_transactions"`)
      ).rejects.toThrow();
    } finally {
      await apiPg.end();
    }

    // Even kaamconnect_owner cannot UPDATE/DELETE ledger or insert an unbalanced batch!
    const ownerPg = new Client({ connectionString: ownerUrl });
    await ownerPg.connect();
    try {
      await expect(
        ownerPg.query(`UPDATE public."financial_ledger_entries" SET "amountPaise" = 1`)
      ).rejects.toThrow(/strictly append-only/);

      await expect(
        ownerPg.query(
          `INSERT INTO public."financial_ledger_entries"
           ("journalBatchId","eventType","accountType","direction","amountPaise","idempotencyKey","description")
           VALUES ($1::uuid,'FINANCIAL_ADJUSTMENT','PROVIDER_PAYABLE','CREDIT',100,$2,'Unbalanced test')`,
          [crypto.randomUUID(), `unbalanced-${crypto.randomUUID()}`]
        )
      ).rejects.toThrow(/Unbalanced ledger journal batch/);
    } finally {
      await ownerPg.end();
    }
  });

  it("4. Refunds: enforces approval/execution RBAC separation, partial/full, concurrency & failed retry", async () => {
    const bookingId = await createBooking({ totalAmount: "1000.00" });
    const paymentId = await createAndCapturePayment(bookingId, 100000, "rfd-1");

    // Customer submits partial refund request (400.00)
    const r1Create = await request(app)
      .post(`/api/v1/customers/payments/${paymentId}/refund-requests`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        amountPaise: 40000,
        refundType: RefundType.PARTIAL,
        reason: "Partial service adjustment requested",
        idempotencyKey: "cust-rfd-1",
      })
      .expect(201);
    const r1Id = r1Create.body.data.id as string;
    expect(r1Create.body.data.status).toBe(RefundStatus.REQUESTED);

    // Duplicate idempotency key returns identical refund; different amount conflicts 409
    const r1Dup = await request(app)
      .post(`/api/v1/customers/payments/${paymentId}/refund-requests`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        amountPaise: 40000,
        refundType: RefundType.PARTIAL,
        reason: "Partial service adjustment requested",
        idempotencyKey: "cust-rfd-1",
      })
      .expect(201);
    expect(r1Dup.body.data.id).toBe(r1Id);

    await request(app)
      .post(`/api/v1/customers/payments/${paymentId}/refund-requests`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        amountPaise: 50000,
        refundType: RefundType.PARTIAL,
        reason: "Partial service adjustment requested",
        idempotencyKey: "cust-rfd-1",
      })
      .expect(409);

    // Unapproved refund cannot be executed
    const unapprovedExec = await request(app)
      .post(`/api/v1/admin/refunds/${r1Id}/execute`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({});
    expect(unapprovedExec.status).toBe(409);
    expect(unapprovedExec.body.error.code).toBe("REFUND_NOT_APPROVED");

    // Unauthorized role (OPERATIONS_ADMIN) cannot approve
    await request(app)
      .post(`/api/v1/admin/refunds/${r1Id}/approve`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "Unauthorized attempt" })
      .expect(403);

    // Standard ADMIN can approve, but cannot execute (RBAC separation!)
    await request(app)
      .post(`/api/v1/admin/refunds/${r1Id}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "Verified partial refund eligibility" })
      .expect(200);

    await request(app)
      .post(`/api/v1/admin/refunds/${r1Id}/execute`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({})
      .expect(403);

    // Failed execution preserved & retried cleanly by FINANCE_ADMIN
    const failExec = await request(app)
      .post(`/api/v1/admin/refunds/${r1Id}/execute`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({ reason: "First execution attempt", simulateFailure: true })
      .expect(200);
    expect(failExec.body.data.status).toBe(RefundStatus.FAILED);

    const retryExec = await request(app)
      .post(`/api/v1/admin/refunds/${r1Id}/execute`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({ reason: "Retry refund execution" })
      .expect(200);
    expect(retryExec.body.data.status).toBe(RefundStatus.PROCESSED);
    expect(retryExec.body.data.retryCount).toBe(1);

    // Concurrent refund requests competing for remaining 600.00 -> only one succeeds!
    const [concRfd1, concRfd2] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/payments/${paymentId}/refunds`)
        .set("Authorization", `Bearer ${financeAdminToken}`)
        .send({
          amountPaise: 60000,
          refundType: RefundType.PARTIAL,
          reason: "Remaining balance refund A",
          idempotencyKey: "conc-rfd-a",
        }),
      request(app)
        .post(`/api/v1/admin/payments/${paymentId}/refunds`)
        .set("Authorization", `Bearer ${financeAdminToken}`)
        .send({
          amountPaise: 60000,
          refundType: RefundType.PARTIAL,
          reason: "Remaining balance refund B",
          idempotencyKey: "conc-rfd-b",
        }),
    ]);
    expect([concRfd1.status, concRfd2.status].sort()).toEqual([201, 409]);

    const r2Id = (concRfd1.status === 201 ? concRfd1.body.data.id : concRfd2.body.data.id) as string;
    await request(app)
      .post(`/api/v1/admin/refunds/${r2Id}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "Approving remaining full refund" })
      .expect(200);
    await request(app)
      .post(`/api/v1/admin/refunds/${r2Id}/execute`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({ reason: "Executing remaining full refund" })
      .expect(200);

    const paidAfterFullRefund = await appPrisma.payment.findUnique({ where: { id: paymentId } });
    expect(paidAfterFullRefund?.status).toBe(PaymentStatus.REFUNDED);
    expect(paidAfterFullRefund?.refundedAmountPaise).toBe(100000);

    const commAfterFullRefund = await appPrisma.commission.findUnique({ where: { bookingId } });
    expect(commAfterFullRefund?.status).toBe(CommissionStatus.REFUNDED);
  });

  it("5. Provider Settlements: balances, concurrency reservation, rejection, failure retry, mark-paid & negative debt", async () => {
    // Provider1 currently has 90000 paise available from Test 3. Verify provider2 isolation first.
    const p2Summary = await request(app)
      .get("/api/v1/providers/earnings/summary")
      .set("Authorization", `Bearer ${provider2Token}`)
      .expect(200);
    expect(p2Summary.body.data.availableSettlementBalancePaise).toBe(0);

    // Raw sensitive bank digits rejected
    await request(app)
      .post("/api/v1/providers/settlements")
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        amountPaise: 10000,
        payoutMethod: "UPI",
        payoutUpiId: "12345678901234",
        idempotencyKey: "stl-bad-digits-1",
      })
      .expect(400);

    // Request exceeding available balance rejected
    const overRes = await request(app)
      .post("/api/v1/providers/settlements")
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        amountPaise: 95000,
        payoutMethod: "UPI",
        payoutUpiId: "ramesh@upi",
        idempotencyKey: "stl-over-1",
      });
    expect(overRes.status).toBe(409);
    expect(overRes.body.error.code).toBe("INSUFFICIENT_SETTLEMENT_BALANCE");

    // Concurrent settlement requests for full 90000 -> one 201, one 409 (no double-spend!)
    const [stl1, stl2] = await Promise.all([
      request(app)
        .post("/api/v1/providers/settlements")
        .set("Authorization", `Bearer ${provider1Token}`)
        .send({
          amountPaise: 90000,
          payoutMethod: "UPI",
          payoutUpiId: "ramesh@upi",
          idempotencyKey: "stl-conc-1",
        }),
      request(app)
        .post("/api/v1/providers/settlements")
        .set("Authorization", `Bearer ${provider1Token}`)
        .send({
          amountPaise: 90000,
          payoutMethod: "UPI",
          payoutUpiId: "ramesh@upi",
          idempotencyKey: "stl-conc-2",
        }),
    ]);
    expect([stl1.status, stl2.status].sort()).toEqual([201, 409]);

    const firstSettlementId = (stl1.status === 201 ? stl1.body.data.id : stl2.body.data.id) as string;

    // Provider2 IDOR blocked from viewing provider1's settlement
    await request(app)
      .get(`/api/v1/providers/settlements/${firstSettlementId}`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .expect(403);

    // Reject first settlement -> balance restored to availableSettlementBalancePaise
    await request(app)
      .post(`/api/v1/admin/settlements/${firstSettlementId}/reject`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "UPI handle typo reported by provider" })
      .expect(200);

    const restoredSummary = await request(app)
      .get("/api/v1/providers/earnings/summary")
      .set("Authorization", `Bearer ${provider1Token}`)
      .expect(200);
    expect(restoredSummary.body.data.availableSettlementBalancePaise).toBe(90000);
    expect(restoredSummary.body.data.reservedForSettlementPaise).toBe(0);

    // New settlement -> mark-paid requires approval first; supports fail -> mark-paid retry
    const s2Res = await request(app)
      .post("/api/v1/providers/settlements")
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        amountPaise: 90000,
        payoutMethod: "UPI",
        payoutUpiId: "ramesh.verified@upi",
        idempotencyKey: "stl-valid-2",
      })
      .expect(201);
    const s2Id = s2Res.body.data.id as string;

    // Mark-paid before approval blocked 409
    await request(app)
      .post(`/api/v1/admin/settlements/${s2Id}/mark-paid`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({ externalTransferRef: "UTR-EARLY-1", reason: "Premature mark paid" })
      .expect(409);

    // Approve (ADMIN), record failure (FINANCE_ADMIN), then mark-paid with verified ref
    await request(app)
      .post(`/api/v1/admin/settlements/${s2Id}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "Verified provider KYC and balance" })
      .expect(200);

    await request(app)
      .post(`/api/v1/admin/settlements/${s2Id}/mark-paid`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ externalTransferRef: "UTR-UNAUTH", reason: "Unauthorized role" })
      .expect(403);

    const failedStl = await request(app)
      .post(`/api/v1/admin/settlements/${s2Id}/fail`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({ failureReason: "Bank IMPS window temporarily unavailable" })
      .expect(200);
    expect(failedStl.body.data.status).toBe(SettlementStatus.FAILED);

    const paidStl = await request(app)
      .post(`/api/v1/admin/settlements/${s2Id}/mark-paid`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({
        externalTransferRef: "UTR-LUCKNOW-20261130-001",
        reason: "Verified manual IMPS bank transfer receipt",
      })
      .expect(200);
    expect(paidStl.body.data.status).toBe(SettlementStatus.SETTLED);
    expect(paidStl.body.data.retryCount).toBe(1);

    // Negative balance transparency via authorized DEBIT_PROVIDER adjustment
    await request(app)
      .post("/api/v1/admin/financial-reconciliation/adjustments")
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({
        direction: FinancialAdjustmentDirection.DEBIT_PROVIDER,
        amountPaise: 5000,
        providerId: provider1Id,
        reason: "Post-settlement penalty / clawback adjustment",
        idempotencyKey: "adj-neg-1",
      })
      .expect(201);

    const negSummary = await request(app)
      .get("/api/v1/providers/earnings/summary")
      .set("Authorization", `Bearer ${provider1Token}`)
      .expect(200);
    expect(negSummary.body.data.netPayableBalancePaise).toBe(-5000);
    expect(negSummary.body.data.negativeBalanceDebtPaise).toBe(5000);
    expect(negSummary.body.data.availableSettlementBalancePaise).toBe(0);
    expect(negSummary.body.data.paidSettlementsPaise).toBe(90000);
  });

  it("6. Reconciliation & Audit Atomicity: detects injected anomalies and rolls back on audit failure", async () => {
    // Baseline reconciliation is read-only and flags the 2 simulated webhook anomalies we intentionally triggered
    const recon1 = await request(app)
      .get("/api/v1/admin/financial-reconciliation")
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .expect(200);
    expect(recon1.body.data.readOnly).toBe(true);
    expect(recon1.body.data.discrepancies.capturedPaymentsWithoutLedgerPosting.length).toBe(0);
    expect(recon1.body.data.discrepancies.commissionCalculationMismatches.length).toBe(0);
    expect(recon1.body.data.discrepancies.unbalancedLedgerBatches.length).toBe(0);

    // Unauthorized role rejected on reconciliation & adjustment
    await request(app)
      .get("/api/v1/admin/financial-reconciliation")
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .expect(403);
    await request(app)
      .post("/api/v1/admin/financial-reconciliation/adjustments")
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({
        direction: FinancialAdjustmentDirection.CREDIT_PROVIDER,
        amountPaise: 5000,
        providerId: provider1Id,
        reason: "Unauthorized adjustment attempt",
        idempotencyKey: "adj-unauth-1",
      })
      .expect(403);

    // Audit failure rollback: compensating adjustment MUST roll back if audit persistence throws
    const auditSpy = vi
      .spyOn(adminAuditModule, "appendAdminAuditLog")
      .mockRejectedValueOnce(new Error("Simulated audit chain failure"));

    await request(app)
      .post("/api/v1/admin/financial-reconciliation/adjustments")
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({
        direction: FinancialAdjustmentDirection.CREDIT_PROVIDER,
        amountPaise: 5000,
        providerId: provider1Id,
        reason: "Should roll back on audit failure",
        idempotencyKey: "adj-rollback-1",
      })
      .expect(500);
    auditSpy.mockRestore();

    const rolledBackAdj = await appPrisma.financialAdjustment.findUnique({
      where: { idempotencyKey: "adj-rollback-1" },
    });
    expect(rolledBackAdj).toBeNull();

    // Inject out-of-band corruptions via kaamconnect_owner to verify reconciliation detection
    const ownerPrisma = new PrismaClient({ datasources: { db: { url: ownerUrl } } });
    await ownerPrisma.$connect();
    try {
      const corruptBookingId = await createBooking({ totalAmount: "700.00" });
      await ownerPrisma.payment.create({
        data: {
          paymentReference: `PAY-CORRUPT-${crypto.randomBytes(2).toString("hex")}`,
          bookingId: corruptBookingId,
          customerId: customer1Id,
          amount: "700.00",
          amountPaise: 70000,
          capturedAmountPaise: 70000,
          refundedAmountPaise: 5000, // No PROCESSED refund row!
          paymentMethod: PaymentMethod.UPI,
          status: PaymentStatus.CAPTURED,
          idempotencyKey: `corrupt-idem-${crypto.randomUUID()}`,
        },
      });
    } finally {
      await ownerPrisma.$disconnect();
    }

    const reconAfterCorrupt = await request(app)
      .get("/api/v1/admin/financial-reconciliation")
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .expect(200);
    expect(reconAfterCorrupt.body.data.isClean).toBe(false);
    expect(reconAfterCorrupt.body.data.discrepancies.paymentsWithoutGatewayEvents.length).toBeGreaterThanOrEqual(1);
    expect(reconAfterCorrupt.body.data.discrepancies.capturedPaymentsWithoutLedgerPosting.length).toBeGreaterThanOrEqual(1);
    expect(reconAfterCorrupt.body.data.discrepancies.refundMismatches.length).toBeGreaterThanOrEqual(1);
  });

  it("7. Settlement Finalization: balanced SETTLEMENT_PAID journal, idempotent repeat, retry, reconciliation & audit rollback", async () => {
    // Helper: create a completed & OTP-verified booking with captured payment for provider2
    async function createEligibleBookingForProvider(
      provId: string,
      totalAmountStr: string,
      amountPaise: number,
      tag: string
    ) {
      const bId = await createBooking({
        totalAmount: totalAmountStr,
        status: BookingStatus.WORK_COMPLETED,
        providerId: provId,
        isEndOtpVerified: true,
      });
      const payId = await createAndCapturePayment(bId, amountPaise, tag);
      return { bookingId: bId, paymentId: payId };
    }

    // Check 1: Successful mark-paid posts balanced SETTLEMENT_PAID journal (CLEARING -> PAYOUT)
    await createEligibleBookingForProvider(provider2Id, "1000.00", 100000, "p2-fin-1");
    // Category rate is 20% from Test 3 -> net provider earnings = 80000 paise

    const s1Create = await request(app)
      .post("/api/v1/providers/settlements")
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({
        amountPaise: 80000,
        payoutMethod: "UPI",
        payoutUpiId: "suresh@upi",
        idempotencyKey: "p2-stl-1",
      })
      .expect(201);
    const s1Id = s1Create.body.data.id as string;

    await request(app)
      .post(`/api/v1/admin/settlements/${s1Id}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "Approved settlement S1 for mark-paid verification" })
      .expect(200);

    const s1Paid = await request(app)
      .post(`/api/v1/admin/settlements/${s1Id}/mark-paid`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({
        externalTransferRef: "UTR-FINAL-001",
        reason: "Verified bank payout for S1",
        idempotencyKey: "mp-idemp-1",
      })
      .expect(200);
    expect(s1Paid.body.data.status).toBe(SettlementStatus.SETTLED);

    const s1PaidEntries = await appPrisma.financialLedgerEntry.findMany({
      where: { settlementId: s1Id, eventType: LedgerEventType.SETTLEMENT_PAID },
      orderBy: { direction: "asc" },
    });
    expect(s1PaidEntries).toHaveLength(2);
    expect(
      s1PaidEntries.find((e) => e.accountType === LedgerAccountType.SETTLEMENT_CLEARING)
    ).toMatchObject({ direction: LedgerEntryDirection.DEBIT, amountPaise: 80000 });
    expect(
      s1PaidEntries.find((e) => e.accountType === LedgerAccountType.SETTLEMENT_PAYOUT)
    ).toMatchObject({ direction: LedgerEntryDirection.CREDIT, amountPaise: 80000 });

    const sumAfterS1 = await request(app)
      .get("/api/v1/providers/earnings/summary")
      .set("Authorization", `Bearer ${provider2Token}`)
      .expect(200);
    expect(sumAfterS1.body.data.reservedForSettlementPaise).toBe(0);
    expect(sumAfterS1.body.data.paidSettlementsPaise).toBe(80000);

    // Check 2: Repeated mark-paid with same ref/key returns existing SETTLED without duplicate posting;
    // conflicting ref rejects 409
    const s1RepeatSameKey = await request(app)
      .post(`/api/v1/admin/settlements/${s1Id}/mark-paid`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({
        externalTransferRef: "UTR-FINAL-001",
        reason: "Verified bank payout for S1",
        idempotencyKey: "mp-idemp-1",
      })
      .expect(200);
    expect(s1RepeatSameKey.body.data.id).toBe(s1Id);

    const s1RepeatNoKey = await request(app)
      .post(`/api/v1/admin/settlements/${s1Id}/mark-paid`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({
        externalTransferRef: "UTR-FINAL-001",
        reason: "Retry same transfer reference without key",
      })
      .expect(200);
    expect(s1RepeatNoKey.body.data.status).toBe(SettlementStatus.SETTLED);

    const s1PaidCountAfterRepeats = await appPrisma.financialLedgerEntry.count({
      where: { settlementId: s1Id, eventType: LedgerEventType.SETTLEMENT_PAID },
    });
    expect(s1PaidCountAfterRepeats).toBe(2);

    const s1ConflictRef = await request(app)
      .post(`/api/v1/admin/settlements/${s1Id}/mark-paid`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({
        externalTransferRef: "UTR-FINAL-CONFLICT",
        reason: "Conflicting transfer reference attempt",
      });
    expect(s1ConflictRef.status).toBe(409);
    expect(s1ConflictRef.body.error.code).toBe("CONFLICTING_SETTLEMENT_FINALIZATION");

    // Check 3: Failed payout retry preserves reservation and does not duplicate reservation or payout posting
    await createEligibleBookingForProvider(provider2Id, "500.00", 50000, "p2-fin-2"); // +40000 payable
    const s2Create = await request(app)
      .post("/api/v1/providers/settlements")
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({ amountPaise: 40000, payoutMethod: "UPI", payoutUpiId: "suresh@upi", idempotencyKey: "p2-stl-2" })
      .expect(201);
    const s2Id = s2Create.body.data.id as string;

    await request(app)
      .post(`/api/v1/admin/settlements/${s2Id}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "Approved S2 before failure test" })
      .expect(200);

    await request(app)
      .post(`/api/v1/admin/settlements/${s2Id}/fail`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({ failureReason: "Simulated bank gateway timeout on S2" })
      .expect(200);

    await request(app)
      .post(`/api/v1/admin/settlements/${s2Id}/mark-paid`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({ externalTransferRef: "UTR-FINAL-002", reason: "Succeeded on retry" })
      .expect(200);

    const [s2ResEntries, s2PaidEntries] = await Promise.all([
      appPrisma.financialLedgerEntry.count({
        where: { settlementId: s2Id, eventType: LedgerEventType.SETTLEMENT_RESERVED },
      }),
      appPrisma.financialLedgerEntry.count({
        where: { settlementId: s2Id, eventType: LedgerEventType.SETTLEMENT_PAID },
      }),
    ]);
    expect(s2ResEntries).toBe(2);
    expect(s2PaidEntries).toBe(2);

    // Check 5: Audit failure rolls back mark-paid status, payout ref, and SETTLEMENT_PAID ledger atomically
    await createEligibleBookingForProvider(provider2Id, "500.00", 50000, "p2-fin-3"); // +40000 payable
    const s3Create = await request(app)
      .post("/api/v1/providers/settlements")
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({ amountPaise: 40000, payoutMethod: "UPI", payoutUpiId: "suresh@upi", idempotencyKey: "p2-stl-3" })
      .expect(201);
    const s3Id = s3Create.body.data.id as string;

    await request(app)
      .post(`/api/v1/admin/settlements/${s3Id}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "Approved S3 for audit rollback check" })
      .expect(200);

    const auditSpy = vi
      .spyOn(adminAuditModule, "appendAdminAuditLog")
      .mockRejectedValueOnce(new Error("Simulated audit failure during mark-paid"));

    await request(app)
      .post(`/api/v1/admin/settlements/${s3Id}/mark-paid`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({ externalTransferRef: "UTR-FINAL-ROLLBACK", reason: "Should roll back on audit failure" })
      .expect(500);
    auditSpy.mockRestore();

    const s3AfterRollback = await appPrisma.settlement.findUnique({ where: { id: s3Id } });
    expect(s3AfterRollback?.status).toBe(SettlementStatus.APPROVED);
    expect(s3AfterRollback?.payoutTransactionId).toBeNull();
    const s3PaidAfterRollback = await appPrisma.financialLedgerEntry.count({
      where: { settlementId: s3Id, eventType: LedgerEventType.SETTLEMENT_PAID },
    });
    expect(s3PaidAfterRollback).toBe(0);

    // Complete S3 cleanly
    await request(app)
      .post(`/api/v1/admin/settlements/${s3Id}/mark-paid`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({ externalTransferRef: "UTR-FINAL-003", reason: "Mark paid cleanly after audit recovery" })
      .expect(200);

    // Check 4: Missing or duplicate finalization posting is detected by reconciliation
    const cleanP2Recon = await request(app)
      .get(`/api/v1/admin/financial-reconciliation?providerId=${provider2Id}`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .expect(200);
    expect(cleanP2Recon.body.data.discrepancies.settlementMismatches).toHaveLength(0);

    // Inject (a) SETTLED settlement missing SETTLEMENT_PAID and (b) duplicate SETTLEMENT_PAID batch via owner
    const ownerPrisma = new PrismaClient({ datasources: { db: { url: ownerUrl } } });
    await ownerPrisma.$connect();
    try {
      await ownerPrisma.settlement.create({
        data: {
          settlementReference: `STL-MISS-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
          providerId: provider2Id,
          totalAmount: "100.00",
          amountPaise: 10000,
          status: SettlementStatus.SETTLED,
          payoutTransactionId: `UTR-MISS-${crypto.randomUUID().slice(0, 8)}`,
          settledAt: new Date(),
        },
      });

      const dupBatchId = crypto.randomUUID();
      await ownerPrisma.financialLedgerEntry.createMany({
        data: [
          {
            journalBatchId: dupBatchId,
            eventType: LedgerEventType.SETTLEMENT_PAID,
            accountType: LedgerAccountType.SETTLEMENT_CLEARING,
            direction: LedgerEntryDirection.DEBIT,
            amountPaise: 80000,
            providerId: provider2Id,
            settlementId: s1Id,
            idempotencyKey: `inject-dup-paid-dr-${dupBatchId}`,
            description: "Injected duplicate SETTLEMENT_PAID debit",
          },
          {
            journalBatchId: dupBatchId,
            eventType: LedgerEventType.SETTLEMENT_PAID,
            accountType: LedgerAccountType.SETTLEMENT_PAYOUT,
            direction: LedgerEntryDirection.CREDIT,
            amountPaise: 80000,
            providerId: provider2Id,
            settlementId: s1Id,
            idempotencyKey: `inject-dup-paid-cr-${dupBatchId}`,
            description: "Injected duplicate SETTLEMENT_PAID credit",
          },
        ],
      });
    } finally {
      await ownerPrisma.$disconnect();
    }

    const dirtyP2Recon = await request(app)
      .get(`/api/v1/admin/financial-reconciliation?providerId=${provider2Id}`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .expect(200);
    expect(dirtyP2Recon.body.data.isClean).toBe(false);
    expect(dirtyP2Recon.body.data.discrepancies.settlementMismatches.length).toBeGreaterThanOrEqual(2);
  });

  it("8. Dispute & Refund Holds Against Reserved Settlements: blocking, release, partial exposure & independent PG concurrency", async () => {
    // Helper: create a fresh isolated verified provider for clean per-scenario ledger testing
    async function createIsolatedProvider(phone: string, name: string) {
      const ownerPrisma = new PrismaClient({ datasources: { db: { url: ownerUrl } } });
      await ownerPrisma.$connect();
      try {
        const u = await ownerPrisma.user.create({
          data: { phone, role: UserRole.PROVIDER, status: UserStatus.ACTIVE, isPhoneVerified: true },
        });
        const p = await ownerPrisma.providerProfile.create({
          data: {
            userId: u.id,
            fullName: name,
            tradeCategory: "Plumbing",
            tradeCategoryHi: "प्लंबिंग",
            emergencyPhone: "9839099999",
            verificationStatus: VerificationStatus.VERIFIED,
            availability: ProviderAvailability.ONLINE,
          },
        });
        await ownerPrisma.providerService.create({ data: { providerId: p.id, serviceId: tapServiceId } });
        await ownerPrisma.providerServiceArea.create({
          data: { providerId: p.id, serviceAreaId: lucknowAreaId },
        });
        const token = generateAccessToken({
          sub: u.id,
          role: UserRole.PROVIDER,
          sessionId: crypto.randomUUID(),
          tokenVersion: 1,
        });
        return { providerId: p.id, userId: u.id, token };
      } finally {
        await ownerPrisma.$disconnect();
      }
    }

    const provA = await createIsolatedProvider("9839033301", "Provider Hold A");
    const provB = await createIsolatedProvider("9839033302", "Provider Partial B");
    const provRace = await createIsolatedProvider("9839033303", "Provider Race C");

    async function createEligibleBooking(provId: string, amountStr: string, paise: number, tag: string) {
      const bId = await createBooking({
        totalAmount: amountStr,
        status: BookingStatus.WORK_COMPLETED,
        providerId: provId,
        isEndOtpVerified: true,
      });
      const payId = await createAndCapturePayment(bId, paise, tag);
      return { bookingId: bId, paymentId: payId };
    }

    // Check 6 & 8: Complaint opened AFTER settlement reservation blocks approval & payout
    const { bookingId: bCmp } = await createEligibleBooking(provA.providerId, "500.00", 50000, "h-cmp"); // +40000
    const sCmp = await request(app)
      .post("/api/v1/providers/settlements")
      .set("Authorization", `Bearer ${provA.token}`)
      .send({ amountPaise: 40000, payoutMethod: "UPI", payoutUpiId: "pa@upi", idempotencyKey: "h-stl-cmp" })
      .expect(201);
    const sCmpId = sCmp.body.data.id as string;

    const cmpRes = await request(app)
      .post(`/api/v1/customers/bookings/${bCmp}/complaints`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ category: ComplaintCategory.WORK_QUALITY, description: "Leak persists after reserved settlement" })
      .expect(201);
    const cmpId = cmpRes.body.data.id as string;

    const blockedApprove = await request(app)
      .post(`/api/v1/admin/settlements/${sCmpId}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "Attempting approve while complaint active" });
    expect(blockedApprove.status).toBe(409);
    expect(blockedApprove.body.error.code).toBe("SETTLEMENT_DISPUTE_HOLD_ACTIVE");

    // Check 7, 8 & 9: Approved + Failed settlements blocked from mark-paid & failed retry while refund/complaint active
    const { bookingId: bRfd, paymentId: pRfd } = await createEligibleBooking(
      provA.providerId,
      "500.00",
      50000,
      "h-rfd"
    ); // +40000 clean payable (unlinked to bCmp, covers bRfd until reserved!)
    const sRfd = await request(app)
      .post("/api/v1/providers/settlements")
      .set("Authorization", `Bearer ${provA.token}`)
      .send({ amountPaise: 40000, payoutMethod: "UPI", payoutUpiId: "pa@upi", idempotencyKey: "h-stl-rfd" })
      .expect(201);
    const sRfdId = sRfd.body.data.id as string;

    // Wait: provA currently has sCmp (40000) + sRfd (40000) = 80000 reserved, and bCmp has 40000 dispute!
    // Unencumbered reserved = 80000 - 40000 = 40000 -> sRfd (40000) CAN be approved BEFORE bRfd gets a refund!
    await request(app)
      .post(`/api/v1/admin/settlements/${sRfdId}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "Approved sRfd before refund request" })
      .expect(200);
    await request(app)
      .post(`/api/v1/admin/settlements/${sRfdId}/fail`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({ failureReason: "Simulated payout failure before refund request" })
      .expect(200);

    // Now request FULL refund on bRfd -> BOTH sCmp (40000) & sRfd (40000) are encumbered (80000 required)!
    const rfdReq = await request(app)
      .post(`/api/v1/customers/payments/${pRfd}/refund-requests`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        refundType: RefundType.FULL,
        reason: "Customer requests full refund while settlement failed/pending",
        idempotencyKey: "h-rfd-req-1",
      })
      .expect(201);
    const rfdId = rfdReq.body.data.id as string;

    // Check 9: Failed settlement retry via mark-paid is blocked while disputed!
    const blockedRetryPaid = await request(app)
      .post(`/api/v1/admin/settlements/${sRfdId}/mark-paid`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({ externalTransferRef: "UTR-BLOCKED-1", reason: "Retry mark-paid while refund pending" });
    expect(blockedRetryPaid.status).toBe(409);
    expect(blockedRetryPaid.body.error.code).toBe("SETTLEMENT_DISPUTE_HOLD_ACTIVE");

    // Check 10: Rejecting refund releases hold on bRfd; rejecting disputed sCmp moves funds into PROVIDER_DISPUTE_HOLD
    await request(app)
      .post(`/api/v1/admin/refunds/${rfdId}/reject`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "Refund rejected after service verification" })
      .expect(200);

    // Now unencumbered reserved = 80000 - 40000 (bCmp only) = 40000 -> sRfd retry mark-paid succeeds!
    const retryAfterReject = await request(app)
      .post(`/api/v1/admin/settlements/${sRfdId}/mark-paid`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({ externalTransferRef: "UTR-RETRY-OK-1", reason: "Refund rejected, payout cleared" })
      .expect(200);
    expect(retryAfterReject.body.data.status).toBe(SettlementStatus.SETTLED);

    // Reject sCmp -> releases CLEARING to DISPUTE_HOLD; resolving complaint frees balance cleanly
    await request(app)
      .post(`/api/v1/admin/settlements/${sCmpId}/reject`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "Disputed settlement rejected back to hold" })
      .expect(200);

    const sumDuringCmpHold = await request(app)
      .get("/api/v1/providers/earnings/summary")
      .set("Authorization", `Bearer ${provA.token}`)
      .expect(200);
    expect(sumDuringCmpHold.body.data.reservedForSettlementPaise).toBe(0);
    expect(sumDuringCmpHold.body.data.disputeHoldPaise).toBe(40000);
    expect(sumDuringCmpHold.body.data.availableSettlementBalancePaise).toBe(0);

    await request(app)
      .post(`/api/v1/admin/complaints/${cmpId}/resolutions`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        resolutionType: "EXPLANATION_PROVIDED",
        decisionSummary: "Resolved complaint in provider favor",
        reason: "Service confirmed complete",
      })
      .expect(201);

    const sumAfterCmpResolve = await request(app)
      .get("/api/v1/providers/earnings/summary")
      .set("Authorization", `Bearer ${provA.token}`)
      .expect(200);
    expect(sumAfterCmpResolve.body.data.disputeHoldPaise).toBe(0);
    expect(sumAfterCmpResolve.body.data.availableSettlementBalancePaise).toBe(40000);
    void bRfd;

    // Check 11: Partial dispute affects ONLY corresponding exposure; unrelated booking earnings stay payable!
    // provB has B1 (100000 gross -> 80000 net) and B2 (50000 gross -> 40000 net); total = 120000
    const { paymentId: pB1 } = await createEligibleBooking(provB.providerId, "1000.00", 100000, "pB1");
    await createEligibleBooking(provB.providerId, "500.00", 50000, "pB2");

    // Reserve BOTH S_clean (40000 = B2) and S_b1 (80000 = B1), leaving PROVIDER_PAYABLE = 0
    const sClean = await request(app)
      .post("/api/v1/providers/settlements")
      .set("Authorization", `Bearer ${provB.token}`)
      .send({ amountPaise: 40000, payoutMethod: "UPI", payoutUpiId: "pb@upi", idempotencyKey: "pb-clean" })
      .expect(201);
    const sB1 = await request(app)
      .post("/api/v1/providers/settlements")
      .set("Authorization", `Bearer ${provB.token}`)
      .send({ amountPaise: 80000, payoutMethod: "UPI", payoutUpiId: "pb@upi", idempotencyKey: "pb-stl-b1-1" })
      .expect(201);

    // Partial refund of 25000 requested on B1 -> provider exposure is only 20000 (at 20% rate)
    await request(app)
      .post(`/api/v1/customers/payments/${pB1}/refund-requests`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        amountPaise: 25000,
        refundType: RefundType.PARTIAL,
        reason: "Partial refund only on B1",
        idempotencyKey: "pb1-part-rfd",
      })
      .expect(201);

    // Total reserved = 120000, partial exposure = 20000 -> unencumbered = 100000 >= 40000!
    // Unrelated S_clean (40000) approves and marks paid cleanly!
    await request(app)
      .post(`/api/v1/admin/settlements/${sClean.body.data.id}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "Clean unrelated booking settlement approved" })
      .expect(200);
    await request(app)
      .post(`/api/v1/admin/settlements/${sClean.body.data.id}/mark-paid`)
      .set("Authorization", `Bearer ${financeAdminToken}`)
      .send({ externalTransferRef: "UTR-PB-CLEAN-1", reason: "Clean unrelated balance paid" })
      .expect(200);

    // Now remaining reserved = 80000 (sB1), encumbered = 20000 -> unencumbered = 60000 < 80000!
    // So sB1 (80000) IS blocked from approval!
    const blockedSB1 = await request(app)
      .post(`/api/v1/admin/settlements/${sB1.body.data.id}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "Attempting full S_b1 while partial refund pending" });
    expect(blockedSB1.status).toBe(409);
    expect(blockedSB1.body.error.code).toBe("SETTLEMENT_DISPUTE_HOLD_ACTIVE");

    // Check 12: Concurrent complaint creation and settlement mark-paid using independent PrismaClient & HTTP
    const { bookingId: bRace } = await createEligibleBooking(
      provRace.providerId,
      "500.00",
      50000,
      "h-race-1"
    ); // +40000
    const sRace = await request(app)
      .post("/api/v1/providers/settlements")
      .set("Authorization", `Bearer ${provRace.token}`)
      .send({ amountPaise: 40000, payoutMethod: "UPI", payoutUpiId: "prace@upi", idempotencyKey: "h-stl-race" })
      .expect(201);
    const sRaceId = sRace.body.data.id as string;

    await request(app)
      .post(`/api/v1/admin/settlements/${sRaceId}/approve`)
      .set("Authorization", `Bearer ${stdAdminToken}`)
      .send({ reason: "Approved for concurrency race check" })
      .expect(200);

    // Concurrent race: complaint creation vs mark-paid, verified via an independent PrismaClient
    const indepPrisma = new PrismaClient({ datasources: { db: { url: apiUrl } } });
    await indepPrisma.$connect();
    try {
      const [cmpRaceRes, paidRaceRes] = await Promise.all([
        request(app)
          .post(`/api/v1/customers/bookings/${bRace}/complaints`)
          .set("Authorization", `Bearer ${customer1Token}`)
          .send({
            category: ComplaintCategory.WORK_QUALITY,
            description: "Concurrent dispute race test",
          }),
        request(app)
          .post(`/api/v1/admin/settlements/${sRaceId}/mark-paid`)
          .set("Authorization", `Bearer ${financeAdminToken}`)
          .send({
            externalTransferRef: "UTR-RACE-001",
            reason: "Concurrent payout race test",
          }),
      ]);

      expect(cmpRaceRes.status).toBe(201);
      expect([200, 409]).toContain(paidRaceRes.status);

      const [finalStl, finalCmp] = await Promise.all([
        indepPrisma.settlement.findUniqueOrThrow({ where: { id: sRaceId } }),
        indepPrisma.complaint.findUniqueOrThrow({ where: { id: cmpRaceRes.body.data.id } }),
      ]);

      if (paidRaceRes.status === 409) {
        expect(paidRaceRes.body.error.code).toBe("SETTLEMENT_DISPUTE_HOLD_ACTIVE");
        expect(finalStl.status).toBe(SettlementStatus.APPROVED);
      } else {
        // mark-paid committed strictly BEFORE complaint transaction acquired provider lock
        expect(finalStl.status).toBe(SettlementStatus.SETTLED);
        expect(finalStl.settledAt!.getTime()).toBeLessThanOrEqual(finalCmp.createdAt.getTime());
      }
    } finally {
      await indepPrisma.$disconnect();
    }
  });
});
