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
  ComplaintCategory,
  ComplaintResolutionType,
  Currency,
  DevicePlatform,
  IntegrityReportCategory,
  NotificationAttemptOutcome,
  NotificationAudienceRole,
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  PhotoStage,
  PricingType,
  PrismaClient,
  ProviderAvailability,
  QuotationItemType,
  QuotationScope,
  QuotationStatus,
  UserRole,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hashPassword, generateRandomToken, hashToken } from "../src/utils/crypto";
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

describe("Batch 2D-J: Real PostgreSQL 16.16 Notification Infrastructure Integration", () => {
  let pgServer: EmbeddedPostgres | null = null;
  let tempDataDir = "";
  let disposablePort = 0;

  const dbName = "kaamconnect_test_2dj";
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
  let notificationPublisherService: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let notificationWorkerService: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let notificationDeviceService: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockAdapterControls: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let completionDelivery: any;

  let opsAdminToken = "";
  let financeAdminUserId = "";
  let financeAdminProfileId = "";
  let financeAdminToken = "";

  let customer1Id = "";
  let customer1Token = "";
  let customer1AddressId = "";
  let customer2Id = "";
  let customer2Token = "";

  let provider1UserId = "";
  let provider1Id = "";
  let provider1Token = "";
  let provider2UserId = "";
  let provider2Id = "";
  let provider2Token = "";

  let fixedServiceId = "";
  let inspectionServiceId = "";

  const csrfHeaders = (token: string) => ({
    Authorization: `Bearer ${token}`,
    Origin: "http://localhost:3000",
    Cookie: "kc_admin_csrf=csrf-2dj-secret",
    "x-csrf-token": "csrf-2dj-secret",
  });

  beforeAll(async () => {
    disposablePort = await findFreePort();
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-pg16-2dj-"));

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
        REVOKE DELETE, TRUNCATE ON public."notifications" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."notification_templates" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."notification_preferences" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."notification_devices" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."notification_deliveries" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."notification_delivery_attempts" FROM kaamconnect_api;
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
    process.env.PUSH_TOKEN_KEY_VERSION = "v1";
    process.env.PUSH_TOKEN_ENCRYPTION_KEY =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    vi.resetModules();
    const prismaModule = await import("../src/lib/prisma");
    appPrisma = prismaModule.prisma;
    const notifModule = await import("../src/services/notifications");
    notificationPublisherService = notifModule.notificationPublisherService;
    notificationWorkerService = notifModule.notificationWorkerService;
    notificationDeviceService = notifModule.notificationDeviceService;
    mockAdapterControls = notifModule;
    const otpDelMod = await import("../src/services/sms/completion-otp-delivery");
    completionDelivery = otpDelMod.getCompletionOtpDeliveryProvider();

    const appModule = await import("../src/app");
    app = appModule.createApp();

    ownerPrisma = new PrismaClient({ datasources: { db: { url: ownerUrl } } });
    await ownerPrisma.$connect();

    const pwHash = await hashPassword("Passw0rd!2DJ");

    const createAdmin = async (role: AdminRole, email: string, phone: string, name: string, empId: string) => {
      const user = await ownerPrisma.user.create({
        data: {
          email,
          phone,
          passwordHash: pwHash,
          role: UserRole.ADMIN,
          status: UserStatus.ACTIVE,
          isPhoneVerified: true,
        },
      });
      const profile = await ownerPrisma.adminProfile.create({
        data: {
          userId: user.id,
          role,
          fullName: name,
          employeeId: empId,
          department: "Ops",
          isTotpEnabled: true,
        },
      });
      const sess = await ownerPrisma.adminSession.create({
        data: {
          adminProfileId: profile.id,
          refreshTokenHash: hashToken(crypto.randomBytes(24).toString("hex")),
          familyId: crypto.randomUUID(),
          expiresAt: new Date(Date.now() + 86_400_000),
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
      return { userId: user.id, profileId: profile.id, token };
    };

    const ops = await createAdmin(AdminRole.OPERATIONS_ADMIN, "ops.2dj@kaam.local", "9100001001", "Ops Admin", "EMP-2DJ-OPS");
    opsAdminToken = ops.token;

    const fin = await createAdmin(AdminRole.FINANCE_ADMIN, "fin.2dj@kaam.local", "9100001002", "Fin Admin", "EMP-2DJ-FIN");
    financeAdminUserId = fin.userId;
    financeAdminProfileId = fin.profileId;
    financeAdminToken = fin.token;

    await createAdmin(AdminRole.SUPER_ADMIN, "sup.2dj@kaam.local", "9100001003", "Super Admin", "EMP-2DJ-SUP");

    // Customer 1
    const c1 = await ownerPrisma.user.create({
      data: {
        phone: "9100002001",
        email: "cust1.2dj@kaam.local",
        passwordHash: pwHash,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
      },
    });
    customer1Id = c1.id;
    await ownerPrisma.customerProfile.create({
      data: { userId: c1.id, fullName: "Asha Verma", preferredLanguage: "en" },
    });
    customer1Token = generateAccessToken({
      sub: c1.id,
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      sessionId: crypto.randomUUID(),
      tokenVersion: c1.tokenVersion,
    });

    // Customer 2
    const c2 = await ownerPrisma.user.create({
      data: {
        phone: "9100002002",
        email: "cust2.2dj@kaam.local",
        passwordHash: pwHash,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
      },
    });
    customer2Id = c2.id;
    await ownerPrisma.customerProfile.create({
      data: { userId: c2.id, fullName: "Vikram Singh", preferredLanguage: "hi" },
    });
    customer2Token = generateAccessToken({
      sub: c2.id,
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      sessionId: crypto.randomUUID(),
      tokenVersion: c2.tokenVersion,
    });

    // Dual-Role Provider 1 (also has a CustomerProfile to prove role-switch inbox isolation!)
    const p1 = await ownerPrisma.user.create({
      data: {
        phone: "9100003001",
        email: "prov1.2dj@kaam.local",
        passwordHash: pwHash,
        role: UserRole.PROVIDER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
      },
    });
    provider1UserId = p1.id;
    await ownerPrisma.customerProfile.create({
      data: { userId: p1.id, fullName: "Ramesh Partner", preferredLanguage: "en" },
    });
    const prov1Prof = await ownerPrisma.providerProfile.create({
      data: {
        userId: p1.id,
        fullName: "Ramesh Partner",
        tradeCategory: "Electrician",
        tradeCategoryHi: "इलेक्ट्रीशियन",
        verificationStatus: VerificationStatus.VERIFIED,
        availability: ProviderAvailability.ONLINE,
        emergencyPhone: "9100003099",
      },
    });
    provider1Id = prov1Prof.id;
    provider1Token = generateAccessToken({
      sub: p1.id,
      role: UserRole.PROVIDER,
      status: UserStatus.ACTIVE,
      sessionId: crypto.randomUUID(),
      tokenVersion: p1.tokenVersion,
    });

    // Provider 2 for reassignment & corrective-work testing
    const p2 = await ownerPrisma.user.create({
      data: {
        phone: "9100003002",
        email: "prov2.2dj@kaam.local",
        passwordHash: pwHash,
        role: UserRole.PROVIDER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
      },
    });
    provider2UserId = p2.id;
    const prov2Prof = await ownerPrisma.providerProfile.create({
      data: {
        userId: p2.id,
        fullName: "Suresh Partner",
        tradeCategory: "Electrician",
        tradeCategoryHi: "इलेक्ट्रीशियन",
        verificationStatus: VerificationStatus.VERIFIED,
        availability: ProviderAvailability.ONLINE,
        emergencyPhone: "9100003098",
      },
    });
    provider2Id = prov2Prof.id;
    provider2Token = generateAccessToken({
      sub: p2.id,
      role: UserRole.PROVIDER,
      status: UserStatus.ACTIVE,
      sessionId: crypto.randomUUID(),
      tokenVersion: p2.tokenVersion,
    });

    // Geography & Services
    const hub = await ownerPrisma.cityHub.create({
      data: {
        slug: "lucknow-2dj",
        nameEn: "Lucknow 2DJ",
        nameHi: "लखनऊ",
        isActive: true,
      },
    });
    const area = await ownerPrisma.serviceArea.create({
      data: {
        cityHubId: hub.id,
        localityNameEn: "Gomti Nagar 2DJ",
        localityNameHi: "गोमती नगर",
        pincode: "226010",
        isActive: true,
      },
    });
    await ownerPrisma.providerServiceArea.create({
      data: { providerId: prov1Prof.id, serviceAreaId: area.id },
    });
    await ownerPrisma.providerServiceArea.create({
      data: { providerId: prov2Prof.id, serviceAreaId: area.id },
    });

    const c1Addr = await ownerPrisma.address.create({
      data: {
        userId: c1.id,
        serviceAreaId: area.id,
        recipientName: "Asha Verma",
        recipientPhone: "9100002001",
        houseNo: "4/12",
        street: "Vibhuti Khand",
        area: "Gomti Nagar",
        city: "Lucknow",
        state: "Uttar Pradesh",
        pincode: "226010",
      },
    });
    customer1AddressId = c1Addr.id;

    const cat = await ownerPrisma.serviceCategory.create({
      data: {
        slug: "home-repair-2dj",
        nameEn: "Home Repair",
        nameHi: "मरम्मत",
        iconName: "Wrench",
        descriptionEn: "Services",
        descriptionHi: "सेवा",
        startingPrice: 400,
        pricingType: PricingType.FIXED,
        imageUrl: "https://example.com/cat.png",
        commissionRatePercent: 10.0,
        platformFee: 20.0,
        isActive: true,
      },
    });

    const fixedSvc = await ownerPrisma.service.create({
      data: {
        categoryId: cat.id,
        slug: "fan-fix-2dj",
        nameEn: "Ceiling Fan Repair",
        nameHi: "पंखा मरम्मत",
        descriptionEn: "Ceiling fan repair",
        price: 400.0,
        pricingType: PricingType.FIXED,
        unit: "per fan",
        includedItems: ["inspection", "repair"],
        excludedItems: ["spare parts"],
        taxRateBps: 0,
        isActive: true,
      },
    });
    fixedServiceId = fixedSvc.id;

    const inspSvc = await ownerPrisma.service.create({
      data: {
        categoryId: cat.id,
        slug: "ac-inspect-2dj",
        nameEn: "AC Inspection & Repair",
        nameHi: "एसी जांच",
        descriptionEn: "Inspection before quote",
        price: 0.0,
        pricingType: PricingType.QUOTE,
        inspectionPrice: 150.0,
        inspectionFeeRefundable: true,
        inspectionFeePolicy: "Adjusted in final quote",
        unit: "inspection",
        includedItems: ["diagnostic check"],
        excludedItems: ["parts"],
        taxRateBps: 0,
        isActive: true,
      },
    });
    inspectionServiceId = inspSvc.id;

    await ownerPrisma.providerService.createMany({
      data: [
        { providerId: prov1Prof.id, serviceId: fixedSvc.id, isActive: true },
        { providerId: prov1Prof.id, serviceId: inspSvc.id, isActive: true },
        { providerId: prov2Prof.id, serviceId: fixedSvc.id, isActive: true },
        { providerId: prov2Prof.id, serviceId: inspSvc.id, isActive: true },
      ],
    });
  }, 120_000);

  afterAll(async () => {
    try {
      await ownerPrisma?.$disconnect();
    } catch {
      // ignore
    }
    try {
      await appPrisma?.$disconnect();
    } catch {
      // ignore
    }
    try {
      await pgServer?.stop();
    } catch {
      // ignore
    }
    if (tempDataDir) {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
  });

  it("A: verifies migrations deployed, immutability triggers block UPDATE/DELETE on attempts, and kaamconnect_api cannot delete notification tables", async () => {
    const migrations = await appPrisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name FROM "_prisma_migrations" ORDER BY started_at ASC
    `;
    expect(migrations.length).toBe(24);
    const migNames = migrations.map((m) => m.migration_name);
    expect(migNames).toContain("20261201160000_notification_reliability_enums");
    expect(migNames).toContain("20261201161000_notification_reliability_hardening");
    expect(migNames).toContain("20261203120000_shared_identity_session_persona");

    // Seed a notification + delivery + attempt to test immutability triggers
    const pub = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: customer1Id,
        templateKey: "SECURITY_SESSION_ALERT",
        idempotencyKey: "test:immutability:sec-1",
        deepLink: "/security/sessions",
        variables: { actionSummary: "Test security check" },
      })
    );
    expect(pub.notificationId).toBeTruthy();
    expect(pub.deliveryIds.length).toBeGreaterThanOrEqual(1);

    const attempt = await appPrisma.notificationDeliveryAttempt.findFirstOrThrow({
      where: { deliveryId: pub.deliveryIds[0] },
    });

    // Even kaamconnect_owner cannot UPDATE or DELETE notification_delivery_attempts
    await expect(
      ownerPrisma.$executeRaw`UPDATE public."notification_delivery_attempts" SET "errorCode" = 'TAMPERED' WHERE "id" = ${attempt.id}::uuid`
    ).rejects.toThrow();

    await expect(
      ownerPrisma.$executeRaw`DELETE FROM public."notification_delivery_attempts" WHERE "id" = ${attempt.id}::uuid`
    ).rejects.toThrow();

    // Runtime role kaamconnect_api cannot DELETE from notifications or notification_deliveries
    await expect(
      appPrisma.$executeRaw`DELETE FROM public."notifications" WHERE "id" = ${pub.notificationId}::uuid`
    ).rejects.toThrow(/permission denied/i);

    await expect(
      appPrisma.$executeRaw`DELETE FROM public."notification_deliveries" WHERE "id" = ${pub.deliveryIds[0]}::uuid`
    ).rejects.toThrow(/permission denied/i);
  });

  it("B: transactional publishing rolls back completely on business tx failure & prevents duplicates via idempotencyKey", async () => {
    const beforeCount = await appPrisma.notification.count({
      where: { userId: customer1Id },
    });

    await expect(
      appPrisma.$transaction(async (tx) => {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: customer1Id,
          templateKey: "BOOKING_CREATED",
          idempotencyKey: "test:rollback:booking-1",
          deepLink: "/bookings/fake",
          variables: {
            bookingCode: "KC-ROLLBACK",
            serviceName: "Fan",
            city: "Lucknow",
          },
        });
        throw new Error("Simulated business failure causing rollback");
      })
    ).rejects.toThrow(/Simulated business failure/);

    const afterRollbackCount = await appPrisma.notification.count({
      where: { userId: customer1Id },
    });
    expect(afterRollbackCount).toBe(beforeCount);

    // Duplicate idempotencyKey returns skippedDuplicate=true with no duplicate notification
    const key = `test:idem:${crypto.randomUUID()}`;
    const first = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: customer2Id,
        templateKey: "BOOKING_CREATED",
        idempotencyKey: key,
        variables: { bookingCode: "KC-IDEM", serviceName: "AC", city: "Lucknow" },
      })
    );
    expect(first.skippedDuplicate).toBe(false);

    // Also proves customer2 preferredLanguage='hi' rendered Hindi template cleanly!
    const c2Notif = await appPrisma.notification.findUniqueOrThrow({
      where: { id: first.notificationId },
    });
    expect(c2Notif.language).toBe("hi");
    expect(c2Notif.title).toContain("KC-IDEM");

    const second = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: customer2Id,
        templateKey: "BOOKING_CREATED",
        idempotencyKey: key,
        variables: { bookingCode: "KC-IDEM", serviceName: "AC", city: "Lucknow" },
      })
    );
    expect(second.skippedDuplicate).toBe(true);
    expect(second.deliveryIds).toHaveLength(0);
  });

  it("C: booking creation, admin assignment, quotation, payment webhook & settlement publish cross-persona isolated notifications", async () => {
    // 1. Register push device for customer1 & provider1 so PUSH deliveries also queue
    const c1Dev = await request(app)
      .post("/api/v1/devices/register")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        platform: DevicePlatform.ANDROID,
        deviceToken: "ExponentPushToken[cust1-push-device-token-001]",
        deviceInstallationId: "inst-cust1-a",
        appRoleContext: NotificationAudienceRole.CUSTOMER,
      });
    expect(c1Dev.status).toBe(201);
    expect(c1Dev.body.data.device.tokenPreview).toBe("Expo...001]");
    expect(JSON.stringify(c1Dev.body)).not.toContain("cust1-push-device-token-001");
    expect(JSON.stringify(c1Dev.body)).not.toContain("deviceTokenHash");

    const p1Dev = await request(app)
      .post("/api/v1/devices/register")
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        platform: DevicePlatform.IOS,
        deviceToken: "ExponentPushToken[prov1-push-device-token-001]",
        deviceInstallationId: "inst-prov1-a",
        appRoleContext: NotificationAudienceRole.PROVIDER,
      });
    expect(p1Dev.status).toBe(201);

    // 2. Customer creates INSPECTION_QUOTE booking -> triggers BOOKING_CREATED
    const bRes = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: inspectionServiceId,
        addressId: customer1AddressId,
        scheduledDate: new Date(Date.now() + 86_400_000).toISOString(),
        scheduledTimeSlot: "10:00-12:00",
      });
    expect(bRes.status).toBe(201);
    const bookingId = bRes.body.data.id;

    // 3. Admin assigns provider1 -> notifies Customer + Provider
    const assignRes = await request(app)
      .post(`/api/v1/admin/bookings/${bookingId}/assign-provider`)
      .set(csrfHeaders(opsAdminToken))
      .send({ providerId: provider1Id, reason: "Dispatch nearest specialist" });
    expect(assignRes.status).toBe(200);

    // 4. Verify Dual-Role Inbox Isolation for provider1UserId (who has both CustomerProfile and ProviderProfile!)
    const provAsProviderInbox = await request(app)
      .get("/api/v1/providers/notifications")
      .set("Authorization", `Bearer ${provider1Token}`);
    expect(provAsProviderInbox.status).toBe(200);
    const jobNotifs = provAsProviderInbox.body.data.items.filter(
      (n: { eventType: string }) => n.eventType === "PROVIDER_JOB_ASSIGNED"
    );
    expect(jobNotifs.length).toBeGreaterThanOrEqual(1);

    const p1AsCustToken = generateAccessToken({
      sub: provider1UserId,
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      sessionId: crypto.randomUUID(),
      tokenVersion: 1,
    });
    const provAsCustomerInbox = await request(app)
      .get("/api/v1/customers/notifications")
      .set("Authorization", `Bearer ${p1AsCustToken}`);
    expect(provAsCustomerInbox.status).toBe(200);
    // Customer inbox of the SAME user MUST NOT see PROVIDER_JOB_ASSIGNED!
    expect(
      provAsCustomerInbox.body.data.items.some(
        (n: { eventType: string }) => n.eventType === "PROVIDER_JOB_ASSIGNED"
      )
    ).toBe(false);

    // Customer2 cannot mark Customer1's notification read (IDOR 403)
    const c1Inbox = await request(app)
      .get("/api/v1/customers/notifications")
      .set("Authorization", `Bearer ${customer1Token}`);
    expect(c1Inbox.status).toBe(200);
    const c1NotifId = c1Inbox.body.data.items[0].id;

    const idorRead = await request(app)
      .patch(`/api/v1/customers/notifications/${c1NotifId}/read`)
      .set("Authorization", `Bearer ${customer2Token}`)
      .send({});
    expect(idorRead.status).toBe(403);

    // Provider trying to read Customer's own notification via wrong role portal gets 403
    const crossPersonaRead = await request(app)
      .patch(`/api/v1/customers/notifications/${jobNotifs[0].id}/read`)
      .set("Authorization", `Bearer ${p1AsCustToken}`)
      .send({});
    expect(crossPersonaRead.status).toBe(403);

    // 5. Provider accepts, records inspection, submits quotation -> Customer approves
    const acc = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/accept`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({});
    expect(acc.status).toBe(200);

    const insp = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/inspection`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ notes: "Compressor coil repair required." });
    expect(insp.status).toBe(200);

    const qRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/quotations`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        quotationScope: QuotationScope.PRIMARY,
        items: [
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "AC Coil Soldering",
            quantity: 1,
            unit: "job",
            unitPricePaise: 50000,
            taxAmountPaise: 0,
            discountAmountPaise: 0,
          },
        ],
      });
    expect(qRes.status).toBe(201);
    const quotationId = qRes.body.data.id;

    const qApp = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/quotations/${quotationId}/approve`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        expectedVersion: 1,
        expectedTotalPaise: 50000,
        expectedCurrency: Currency.INR,
      });
    expect(qApp.status).toBe(200);

    // Verify QUOTATION_SUBMITTED + BOOKING_PROVIDER_ASSIGNED + PROVIDER_QUOTATION_APPROVED were created
    const c1Events = await appPrisma.notification.findMany({
      where: { userId: customer1Id, audienceRole: NotificationAudienceRole.CUSTOMER },
      select: { eventType: true },
    });
    expect(c1Events.map((e) => e.eventType)).toEqual(
      expect.arrayContaining([
        "BOOKING_CREATED",
        "BOOKING_PROVIDER_ASSIGNED",
        "BOOKING_PROVIDER_ACCEPTED",
        "QUOTATION_INSPECTION_RECORDED",
        "QUOTATION_SUBMITTED",
        "QUOTATION_APPROVED",
      ])
    );

    // 6. Payment order + captured webhook -> PAYMENT_CAPTURED notification
    const payOrder = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/payments`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ paymentMethod: "UPI", idempotencyKey: `pay-${bookingId}` });
    expect(payOrder.status).toBe(201);

    const whPayload = {
      eventId: `evt_${crypto.randomUUID()}`,
      eventType: "payment.captured",
      gatewayOrderId: payOrder.body.data.gatewayOrderId,
      gatewayTransactionId: `pay_${crypto.randomUUID().slice(0, 12)}`,
      amountPaise: payOrder.body.data.amountPaise,
      currency: "INR",
      occurredAt: new Date().toISOString(),
    };
    const sig = signMockWebhookPayload(
      JSON.stringify(whPayload),
      process.env.PAYMENT_WEBHOOK_SECRET!
    );
    const whRes = await request(app)
      .post("/api/v1/webhooks/payments/mock")
      .set("x-webhook-signature", sig)
      .send(whPayload);
    expect(whRes.status).toBe(200);

    // 7. Complete job -> OTP confirm -> Settlement request + approve + mark paid -> Notifications verified!
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/start`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({});
    const cleanPhoto = await ownerPrisma.bookingPhoto.create({
      data: {
        bookingId,
        uploadedByUserId: provider1UserId,
        fileUrl: "https://storage.local/after-repair.jpg",
        storageKey: `bookings/${bookingId}/after-1.jpg`,
        fileSizeBytes: 25000,
        mimeType: "image/jpeg",
        ingestionStatus: "CLEAN",
        stage: "AFTER_SERVICE",
      },
    });
    const reqComp = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        summary: "Completed AC coil repair cleanly.",
        evidencePhotoIds: [cleanPhoto.id],
      });
    expect(reqComp.status).toBe(201);
    const otpCode = completionDelivery.getLatestOtpForBooking(bookingId);
    expect(otpCode).toBeTruthy();

    const confComp = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ otp: otpCode });
    expect(confComp.status).toBe(200);

    const settReq = await request(app)
      .post("/api/v1/providers/settlements")
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        payoutMethod: "UPI",
        payoutUpiId: "ramesh@upi",
        idempotencyKey: `sett-${bookingId}`,
      });
    expect(settReq.status).toBe(201);
    const settlementId = settReq.body.data.id;

    // Finance Admin sees ADMIN_SETTLEMENT_REQUESTED; Ops Admin does NOT see finance settlement alert!
    const finInbox = await request(app)
      .get("/api/v1/admin/notifications")
      .set("Authorization", `Bearer ${financeAdminToken}`);
    expect(finInbox.status).toBe(200);
    expect(
      finInbox.body.data.items.some(
        (n: { eventType: string }) => n.eventType === "ADMIN_SETTLEMENT_REQUESTED"
      )
    ).toBe(true);

    const opsInbox = await request(app)
      .get("/api/v1/admin/notifications")
      .set("Authorization", `Bearer ${opsAdminToken}`);
    expect(
      opsInbox.body.data.items.some(
        (n: { eventType: string }) => n.eventType === "ADMIN_SETTLEMENT_REQUESTED"
      )
    ).toBe(false);

    // Approve & mark paid settlement -> notifies provider
    await request(app)
      .post(`/api/v1/admin/settlements/${settlementId}/approve`)
      .set(csrfHeaders(financeAdminToken))
      .send({ reason: "Verified payable ledger" });
    await request(app)
      .post(`/api/v1/admin/settlements/${settlementId}/mark-paid`)
      .set(csrfHeaders(financeAdminToken))
      .send({
        externalTransferRef: `UTR-${crypto.randomUUID().slice(0, 8)}`,
        reason: "NEFT cleared",
      });

    // 8. Integrity Report -> notifies Ops Admin; Conduct Policy Publish -> notifies Provider
    const repRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/integrity-reports`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: IntegrityReportCategory.OFF_PLATFORM_BOOKING_SOLICITATION,
        description: "Customer reports attempted off-platform side deal after completion.",
      });
    expect(repRes.status).toBe(201);

    const polRes = await request(app)
      .post("/api/v1/admin/conduct-policies")
      .set(csrfHeaders(opsAdminToken))
      .send({
        title: "2026 Anti-Bypass Addendum",
        contentMarkdown: "Strict marketplace integrity terms.",
        requiresReacceptance: true,
      });
    expect(polRes.status).toBe(201);

    const provEvents = await appPrisma.notification.findMany({
      where: { userId: provider1UserId, audienceRole: NotificationAudienceRole.PROVIDER },
      select: { eventType: true },
    });
    expect(provEvents.map((e) => e.eventType)).toEqual(
      expect.arrayContaining([
        "PROVIDER_JOB_ASSIGNED",
        "PROVIDER_QUOTATION_APPROVED",
        "PROVIDER_EARNINGS_PAYABLE",
        "PROVIDER_SETTLEMENT_REQUESTED",
        "PROVIDER_SETTLEMENT_APPROVED",
        "PROVIDER_SETTLEMENT_PAID",
        "PROVIDER_CONDUCT_POLICY_UPDATED",
      ])
    );

    // Process worker batch so queued PUSH & EMAIL mock deliveries execute cleanly!
    const workerRes = await notificationWorkerService.processPendingBatch({ batchSize: 100 });
    expect(workerRes.delivered).toBeGreaterThanOrEqual(5);
    expect(mockAdapterControls.getMockDeliveredRecords(NotificationChannel.PUSH).length).toBeGreaterThan(0);

    // Verify customer unread count & mark-all-read
    const unreadBefore = await request(app)
      .get("/api/v1/customers/notifications/unread-count")
      .set("Authorization", `Bearer ${customer1Token}`);
    expect(unreadBefore.body.data.unreadCount).toBeGreaterThan(0);

    const markAll = await request(app)
      .post("/api/v1/customers/notifications/read-all")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({});
    expect(markAll.status).toBe(200);
    expect(markAll.body.data.markedCount).toBeGreaterThan(0);

    const unreadAfter = await request(app)
      .get("/api/v1/customers/notifications/unread-count")
      .set("Authorization", `Bearer ${customer1Token}`);
    expect(unreadAfter.body.data.unreadCount).toBe(0);
  });

  it("D: enforces preferences opt-out on optional events while preserving mandatory transactional/security alerts", async () => {
    // Customer1 disables BOOKING over PUSH & EMAIL
    const updPref = await request(app)
      .patch("/api/v1/customers/notification-preferences")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        preferences: [
          {
            category: NotificationCategory.BOOKING,
            channel: NotificationChannel.PUSH,
            enabled: false,
          },
          {
            category: NotificationCategory.PAYMENT,
            channel: NotificationChannel.EMAIL,
            enabled: false,
          },
        ],
      });
    expect(updPref.status).toBe(200);

    // Publish optional BOOKING_CREATED -> should only queue IN_APP, NOT PUSH
    const optPub = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: customer1Id,
        templateKey: "BOOKING_CREATED",
        idempotencyKey: `test:pref-opt:${crypto.randomUUID()}`,
        variables: { bookingCode: "KC-PREF-1", serviceName: "Plumber", city: "Lucknow" },
      })
    );
    expect(optPub.channels).toEqual([NotificationChannel.IN_APP]);

    // Publish mandatory PAYMENT_CAPTURED -> despite PAYMENT.EMAIL disabled, mandatory event still delivers IN_APP + EMAIL + PUSH!
    const mandPub = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: customer1Id,
        templateKey: "PAYMENT_CAPTURED",
        idempotencyKey: `test:pref-mand:${crypto.randomUUID()}`,
        variables: { bookingCode: "KC-PREF-1", amountInr: "500.00", paymentRef: "pay_ok" },
      })
    );
    expect(mandPub.channels).toEqual(
      expect.arrayContaining([
        NotificationChannel.IN_APP,
        NotificationChannel.EMAIL,
        NotificationChannel.PUSH,
      ])
    );

    // Cleanup preference so subsequent tests have PUSH enabled
    await request(app)
      .patch("/api/v1/customers/notification-preferences")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        preferences: [
          {
            category: NotificationCategory.BOOKING,
            channel: NotificationChannel.PUSH,
            enabled: true,
          },
        ],
      });
  });

  it("E: verifies worker retries, dead-lettering, SKIP LOCKED concurrency, stale-worker fencing & audited admin retry/replay", async () => {
    mockAdapterControls.clearMockAdaptersState();

    // 1. Drain any previously pending rows cleanly
    await notificationWorkerService.processPendingBatch({ batchSize: 100 });

    // 2. Concurrent claim test: enqueue 4 EMAIL notifications, run 2 workers concurrently -> disjoint claim sets!
    const batchIds: string[] = [];
    for (let i = 0; i < 4; i++) {
      const p = await appPrisma.$transaction(async (tx) =>
        notificationPublisherService.publishInTx(tx, {
          recipientUserId: customer1Id,
          templateKey: "BOOKING_CREATED",
          idempotencyKey: `test:concurrent-${i}:${crypto.randomUUID()}`,
          channels: [NotificationChannel.EMAIL],
          variables: { bookingCode: `KC-C-${i}`, serviceName: "Repair", city: "Lucknow" },
        })
      );
      batchIds.push(p.deliveryIds[0]);
    }

    const [claimA, claimB] = await Promise.all([
      notificationWorkerService.claimBatch(2, 30_000),
      notificationWorkerService.claimBatch(2, 30_000),
    ]);
    const claimedAIds = claimA.map((c: { id: string }) => c.id);
    const claimedBIds = claimB.map((c: { id: string }) => c.id);
    expect(claimedAIds.length).toBe(2);
    expect(claimedBIds.length).toBe(2);
    const union = new Set([...claimedAIds, ...claimedBIds]);
    expect(union.size).toBe(4);

    // Finish executing them
    for (const c of [...claimA, ...claimB]) {
      await notificationWorkerService.executeClaimedDelivery(c);
    }

    // 3. Transient retry -> succeed, then maxAttempts exhaustion -> DEAD_LETTERED
    const retryPub = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: customer1Id,
        templateKey: "PAYMENT_CAPTURED",
        idempotencyKey: `test:retry-dlq:${crypto.randomUUID()}`,
        channels: [NotificationChannel.EMAIL],
        maxAttempts: 2,
        variables: { bookingCode: "KC-DLQ", amountInr: "200.00", paymentRef: "pay_dlq" },
      })
    );
    const dlqEmailRow = await appPrisma.notificationDelivery.findFirstOrThrow({
      where: {
        notificationId: retryPub.notificationId,
        channel: NotificationChannel.EMAIL,
      },
    });
    const dlqDeliveryId = dlqEmailRow.id;

    // Fail transiently twice
    mockAdapterControls.setMockAdapterFaultRule(`${NotificationChannel.EMAIL}:${dlqDeliveryId}`, {
      mode: "TRANSIENT_FAILURE",
      remainingFailures: 5,
    });

    const pass1 = await notificationWorkerService.processPendingBatch({
      batchSize: 10,
      baseBackoffMs: 100,
    });
    expect(pass1.retryScheduled).toBe(1);

    // Make nextAttemptAt due immediately for deterministic test execution
    await ownerPrisma.notificationDelivery.update({
      where: { id: dlqDeliveryId },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });

    const pass2 = await notificationWorkerService.processPendingBatch({
      batchSize: 10,
      baseBackoffMs: 100,
    });
    expect(pass2.deadLettered).toBe(1);

    const deadRow = await appPrisma.notificationDelivery.findUniqueOrThrow({
      where: { id: dlqDeliveryId },
      include: { attemptLogs: { orderBy: { attemptNumber: "asc" } } },
    });
    expect(deadRow.status).toBe(NotificationDeliveryStatus.DEAD_LETTERED);
    expect(deadRow.deadLetteredAt).not.toBeNull();
    expect(deadRow.attemptLogs.map((a) => a.outcome)).toEqual([
      NotificationAttemptOutcome.RETRY_SCHEDULED,
      NotificationAttemptOutcome.DEAD_LETTERED,
    ]);

    // 4. Audited Admin Manual Retry revives DEAD_LETTERED -> clears fault -> DELIVERED!
    mockAdapterControls.clearMockAdaptersState();

    const retryApiRes = await request(app)
      .post(`/api/v1/admin/notifications/deliveries/${dlqDeliveryId}/retry`)
      .set(csrfHeaders(opsAdminToken))
      .send({ reason: "Upstream SMTP outage resolved, safe manual retry" });
    expect(retryApiRes.status).toBe(200);
    expect(retryApiRes.body.data.delivery.status).toBe(NotificationDeliveryStatus.PENDING);

    const auditEntry = await ownerPrisma.adminActivityLog.findFirst({
      where: {
        actionType: "NOTIFICATION_DELIVERY_MANUAL_RETRY",
        targetEntityId: dlqDeliveryId,
      },
    });
    expect(auditEntry).not.toBeNull();

    const pass3 = await notificationWorkerService.processPendingBatch({ batchSize: 10 });
    expect(pass3.delivered).toBe(1);

    // Retrying an ALREADY DELIVERED delivery returns 409 CONFLICT
    const retryDeliveredRes = await request(app)
      .post(`/api/v1/admin/notifications/deliveries/${dlqDeliveryId}/retry`)
      .set(csrfHeaders(opsAdminToken))
      .send({ reason: "Should reject duplicate replay of delivered item" });
    expect(retryDeliveredRes.status).toBe(409);

    // 5. Permanent non-retryable failure -> FAILED immediately (maxAttempts not exhausted)
    const permPub = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: customer1Id,
        templateKey: "BOOKING_CREATED",
        idempotencyKey: `test:perm-fail:${crypto.randomUUID()}`,
        channels: [NotificationChannel.SMS],
        maxAttempts: 5,
        variables: { bookingCode: "KC-PERM", serviceName: "Plumber", city: "Lucknow" },
      })
    );
    const permDeliveryId = permPub.deliveryIds[0];
    mockAdapterControls.setMockAdapterFaultRule(`${NotificationChannel.SMS}:${permDeliveryId}`, {
      mode: "PERMANENT_FAILURE",
    });
    const permPass = await notificationWorkerService.processPendingBatch({ batchSize: 10 });
    expect(permPass.failedPermanent).toBe(1);
    mockAdapterControls.clearMockAdaptersState();

    // 6. Expired Lease Recovery & Stale Worker Fencing
    const fencePub = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: customer1Id,
        templateKey: "BOOKING_CREATED",
        idempotencyKey: `test:stale-fence:${crypto.randomUUID()}`,
        channels: [NotificationChannel.EMAIL],
        variables: { bookingCode: "KC-FENCE", serviceName: "Fan", city: "Lucknow" },
      })
    );
    const fenceDeliveryId = fencePub.deliveryIds[0];

    const [staleClaim] = await notificationWorkerService.claimBatch(1, 5_000);
    expect(staleClaim.id).toBe(fenceDeliveryId);
    expect(staleClaim.attempts).toBe(1);

    // Expire Worker A's lease
    await ownerPrisma.notificationDelivery.update({
      where: { id: fenceDeliveryId },
      data: { leaseExpiresAt: new Date(Date.now() - 5_000) },
    });

    // Worker B reclaims the expired lease & finishes cleanly
    const [freshClaim] = await notificationWorkerService.claimBatch(1, 30_000);
    expect(freshClaim.id).toBe(fenceDeliveryId);
    expect(freshClaim.attempts).toBe(2);
    expect(freshClaim.workerToken).not.toBe(staleClaim.workerToken);

    const outcomeB = await notificationWorkerService.executeClaimedDelivery(freshClaim);
    expect(outcomeB).toBe(NotificationAttemptOutcome.DELIVERED);

    // Now delayed/stale Worker A returns and attempts commit -> fenced cleanly!
    const outcomeA = await notificationWorkerService.executeClaimedDelivery(staleClaim);
    expect(outcomeA).toBe(NotificationAttemptOutcome.STALE_LEASE_IGNORED);

    const finalFenced = await appPrisma.notificationDelivery.findUniqueOrThrow({
      where: { id: fenceDeliveryId },
      include: { attemptLogs: { orderBy: { attemptedAt: "asc" } } },
    });
    expect(finalFenced.status).toBe(NotificationDeliveryStatus.DELIVERED);
    expect(finalFenced.attemptLogs.some((l) => l.outcome === NotificationAttemptOutcome.STALE_LEASE_IGNORED)).toBe(true);

    // 7. Admin deliveries listing & bulk replay-dead-letters endpoint check
    const delivList = await request(app)
      .get(`/api/v1/admin/notifications/deliveries?status=${NotificationDeliveryStatus.DELIVERED}`)
      .set("Authorization", `Bearer ${opsAdminToken}`);
    expect(delivList.status).toBe(200);
    expect(delivList.body.data.items.length).toBeGreaterThan(0);

    // Put one delivery into DEAD_LETTERED and verify bulk replay-dead-letters queues & audits it
    await ownerPrisma.notificationDelivery.update({
      where: { id: permDeliveryId },
      data: {
        status: NotificationDeliveryStatus.DEAD_LETTERED,
        deadLetteredAt: new Date(),
      },
    });
    const bulkReplay = await request(app)
      .post("/api/v1/admin/notifications/deliveries/replay-dead-letters")
      .set(csrfHeaders(opsAdminToken))
      .send({
        channel: NotificationChannel.SMS,
        limit: 10,
        reason: "Bulk SMS dead-letter recovery replay",
      });
    expect(bulkReplay.status).toBe(200);
    expect(bulkReplay.body.data.replayedCount).toBe(1);
    expect(bulkReplay.body.data.replayedIds).toContain(permDeliveryId);
  });

  it("F: verifies mobile push device rotation, cross-user conflict rejection, single logout & logout-all revocation", async () => {
    const rawOld = "ExponentPushToken[rotate-old-device-token-123]";
    const rawNew = "ExponentPushToken[rotate-new-device-token-456]";

    const r1 = await request(app)
      .post("/api/v1/devices/register")
      .set("Authorization", `Bearer ${customer2Token}`)
      .send({
        platform: DevicePlatform.ANDROID,
        deviceToken: rawOld,
        deviceInstallationId: "c2-phone-1",
      });
    expect(r1.status).toBe(201);
    const oldDevId = r1.body.data.device.id;

    // Cross-user registration of active token by customer1 -> 409 CONFLICT!
    const crossUserReg = await request(app)
      .post("/api/v1/devices/register")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        platform: DevicePlatform.ANDROID,
        deviceToken: rawOld,
      });
    expect(crossUserReg.status).toBe(409);
    expect(crossUserReg.body.error.code).toBe("DEVICE_TOKEN_CONFLICT");

    // Rotate device token for customer2
    const r2 = await request(app)
      .post("/api/v1/devices/register")
      .set("Authorization", `Bearer ${customer2Token}`)
      .send({
        platform: DevicePlatform.ANDROID,
        deviceToken: rawNew,
        previousDeviceToken: rawOld,
        deviceInstallationId: "c2-phone-1",
      });
    expect(r2.status).toBe(201);
    expect(r2.body.data.rotatedPreviousCount).toBe(1);

    const oldRow = await appPrisma.notificationDevice.findUniqueOrThrow({ where: { id: oldDevId } });
    expect(oldRow.isActive).toBe(false);
    expect(oldRow.revocationReason).toBe("TOKEN_ROTATED");

    // Single logout with deviceToken revokes that token
    const rawRefresh = generateRandomToken();
    await ownerPrisma.refreshToken.create({
      data: {
        userId: customer2Id,
        tokenHash: hashToken(rawRefresh),
        familyId: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const logoutRes = await request(app)
      .post("/api/v1/auth/logout")
      .set("Cookie", [`kc_refresh_token=${rawRefresh}`])
      .send({ deviceToken: rawNew });
    expect(logoutRes.status).toBe(200);

    const revokedByLogout = await appPrisma.notificationDevice.findUniqueOrThrow({
      where: { id: r2.body.data.device.id },
    });
    expect(revokedByLogout.isActive).toBe(false);
    expect(revokedByLogout.revocationReason).toBe("USER_LOGOUT");

    // Logout-All revokes all remaining active devices of customer1
    const c1ActiveBefore = await appPrisma.notificationDevice.count({
      where: { userId: customer1Id, isActive: true },
    });
    expect(c1ActiveBefore).toBeGreaterThanOrEqual(1);

    const logoutAllRes = await request(app)
      .post("/api/v1/auth/logout-all")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({});
    expect(logoutAllRes.status).toBe(200);

    const c1ActiveAfter = await appPrisma.notificationDevice.count({
      where: { userId: customer1Id, isActive: true },
    });
    expect(c1ActiveAfter).toBe(0);

    // Refresh customer1Token with bumped tokenVersion for subsequent tests
    const c1Fresh = await ownerPrisma.user.findUniqueOrThrow({ where: { id: customer1Id } });
    customer1Token = generateAccessToken({
      sub: customer1Id,
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      sessionId: crypto.randomUUID(),
      tokenVersion: c1Fresh.tokenVersion,
    });
  });

  it("G: verifies AES-256-GCM push token storage, authorized retrieval, tampering, key rotation, missing key & revocation during pending delivery", async () => {
    mockAdapterControls.clearMockAdaptersState();
    const rawPush = "ExponentPushToken[aes256-gcm-secret-token-778899]";

    const regRes = await request(app)
      .post("/api/v1/devices/register")
      .set("Authorization", `Bearer ${customer2Token}`)
      .send({
        platform: DevicePlatform.IOS,
        deviceToken: rawPush,
        deviceInstallationId: "c2-ios-aes-1",
      });
    expect(regRes.status).toBe(201);
    const devId = regRes.body.data.device.id;

    // API response must never expose raw token or ciphertext fields
    expect(JSON.stringify(regRes.body)).not.toContain(rawPush);
    expect(regRes.body.data.device.encryptedToken).toBeUndefined();
    expect(regRes.body.data.device.tokenIv).toBeUndefined();
    expect(regRes.body.data.device.tokenAuthTag).toBeUndefined();

    // DB stores ciphertext + IV + authTag + keyVersion, never plaintext token
    const storedDev = await ownerPrisma.notificationDevice.findUniqueOrThrow({ where: { id: devId } });
    expect(storedDev.encryptedToken).toBeTruthy();
    expect(storedDev.tokenIv).toBeTruthy();
    expect(storedDev.tokenAuthTag).toBeTruthy();
    expect(storedDev.tokenKeyVersion).toBe("v1");
    expect(storedDev.encryptedToken).not.toContain(rawPush);

    // Authorized delivery adapter target resolution recovers original token
    const resolvedTargets = await notificationDeviceService.resolveActivePushTargetsForDelivery(customer2Id);
    expect(resolvedTargets.some((t: { deviceId: string; token: string }) => t.deviceId === devId && t.token === rawPush)).toBe(true);

    // Ciphertext tampering rejects cleanly
    const origEnc = storedDev.encryptedToken!;
    const tamperedHex = `${origEnc.slice(0, -2)}${origEnc.slice(-2) === "00" ? "ff" : "00"}`;
    await ownerPrisma.notificationDevice.update({
      where: { id: devId },
      data: { encryptedToken: tamperedHex },
    });
    await expect(
      notificationDeviceService.resolveActivePushTargetsForDelivery(customer2Id)
    ).rejects.toMatchObject({ code: "DEVICE_TOKEN_DECRYPTION_FAILED" });

    // Restore valid ciphertext, then test wrong key version rejection
    await ownerPrisma.notificationDevice.update({
      where: { id: devId },
      data: { encryptedToken: origEnc, tokenKeyVersion: "v999" },
    });
    await expect(
      notificationDeviceService.resolveActivePushTargetsForDelivery(customer2Id)
    ).rejects.toMatchObject({ code: "UNSUPPORTED_PUSH_TOKEN_KEY_VERSION" });

    // Restore v1 and test key rotation v1 -> v2 + idempotent re-encryption
    await ownerPrisma.notificationDevice.update({
      where: { id: devId },
      data: { tokenKeyVersion: "v1" },
    });
    const origEnvKey = process.env.PUSH_TOKEN_ENCRYPTION_KEY;
    const origEnvKeys = process.env.PUSH_TOKEN_ENCRYPTION_KEYS;
    const origEnvVer = process.env.PUSH_TOKEN_KEY_VERSION;

    try {
      process.env.PUSH_TOKEN_ENCRYPTION_KEYS = JSON.stringify({
        v1: origEnvKey,
        v2: "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
      });
      process.env.PUSH_TOKEN_KEY_VERSION = "v2";
      process.env.PUSH_TOKEN_ENCRYPTION_KEY =
        "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

      // v1 row still decrypts under dual-key registry
      const duringRotation = await notificationDeviceService.resolveActivePushTargetsForDelivery(customer2Id);
      expect(duringRotation.some((t: { token: string }) => t.token === rawPush)).toBe(true);

      // Re-registering atomically upgrades ciphertext to v2
      const reRegRes = await request(app)
        .post("/api/v1/devices/register")
        .set("Authorization", `Bearer ${customer2Token}`)
        .send({
          platform: DevicePlatform.IOS,
          deviceToken: rawPush,
          deviceInstallationId: "c2-ios-aes-1",
        });
      expect(reRegRes.status).toBe(200);
      const upgradedDev = await ownerPrisma.notificationDevice.findUniqueOrThrow({ where: { id: devId } });
      expect(upgradedDev.tokenKeyVersion).toBe("v2");

      // Missing encryption key fails closed in test environment
      delete process.env.PUSH_TOKEN_ENCRYPTION_KEY;
      delete process.env.PUSH_TOKEN_ENCRYPTION_KEYS;
      await expect(
        notificationDeviceService.resolveActivePushTargetsForDelivery(customer2Id)
      ).rejects.toMatchObject({ code: "MISSING_PUSH_TOKEN_ENCRYPTION_KEY" });
    } finally {
      if (origEnvKey !== undefined) process.env.PUSH_TOKEN_ENCRYPTION_KEY = origEnvKey;
      if (origEnvKeys !== undefined) process.env.PUSH_TOKEN_ENCRYPTION_KEYS = origEnvKeys;
      else delete process.env.PUSH_TOKEN_ENCRYPTION_KEYS;
      if (origEnvVer !== undefined) process.env.PUSH_TOKEN_KEY_VERSION = origEnvVer;
    }

    // Revocation during PENDING delivery wipes ciphertext and blocks push dispatch
    const pendingPushPub = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: customer2Id,
        templateKey: "BOOKING_CREATED",
        idempotencyKey: `test:push-revoke-pending:${crypto.randomUUID()}`,
        channels: [NotificationChannel.PUSH],
        variables: { bookingCode: "KC-REV-1", serviceName: "AC", city: "Lucknow" },
      })
    );
    const pushDeliveryId = pendingPushPub.deliveryIds[0];

    const delDevRes = await request(app)
      .delete(`/api/v1/devices/${devId}`)
      .set("Authorization", `Bearer ${customer2Token}`);
    expect(delDevRes.status).toBe(200);

    const revokedRow = await ownerPrisma.notificationDevice.findUniqueOrThrow({ where: { id: devId } });
    expect(revokedRow.isActive).toBe(false);
    expect(revokedRow.encryptedToken).toBeNull();

    const workerAfterRevoke = await notificationWorkerService.processPendingBatch({ batchSize: 50 });
    expect(workerAfterRevoke.failedPermanent).toBeGreaterThanOrEqual(1);

    const failedPushDeliv = await appPrisma.notificationDelivery.findUniqueOrThrow({
      where: { id: pushDeliveryId },
    });
    expect(failedPushDeliv.status).toBe(NotificationDeliveryStatus.FAILED);
    expect(failedPushDeliv.lastErrorCode).toBe("NO_ACTIVE_PUSH_DEVICE");
    expect(
      mockAdapterControls
        .getMockDeliveredRecords(NotificationChannel.PUSH)
        .some((r: { deliveryId: string }) => r.deliveryId === pushDeliveryId)
    ).toBe(false);
  });

  it("H: enforces graceful worker shutdown, lease-exhausted dead-letter cap, and provider timeout uncertainty handling", async () => {
    mockAdapterControls.clearMockAdaptersState();
    await notificationWorkerService.processPendingBatch({ batchSize: 100 });

    // 1. Timeout uncertainty (TIMEOUT_UNCERTAIN) marks DELIVERY_UNCERTAIN + never marks FAILED
    const uncPub = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: customer1Id,
        templateKey: "BOOKING_CREATED",
        idempotencyKey: `test:uncertain:${crypto.randomUUID()}`,
        channels: [NotificationChannel.EMAIL],
        maxAttempts: 2,
        variables: { bookingCode: "KC-UNC-1", serviceName: "Electrical", city: "Lucknow" },
      })
    );
    const uncDeliveryId = uncPub.deliveryIds[0];

    mockAdapterControls.setMockAdapterFaultRule(`${NotificationChannel.EMAIL}:${uncDeliveryId}`, {
      mode: "TIMEOUT_UNCERTAIN",
      remainingFailures: 5,
    });

    const p1 = await notificationWorkerService.processPendingBatch({
      batchSize: 10,
      baseBackoffMs: 100,
    });
    expect(p1.uncertainOutcomes).toBe(1);
    expect(p1.failedPermanent).toBe(0);

    const afterUnc1 = await appPrisma.notificationDelivery.findUniqueOrThrow({
      where: { id: uncDeliveryId },
      include: { attemptLogs: { orderBy: { attemptNumber: "asc" } } },
    });
    expect(afterUnc1.status).toBe(NotificationDeliveryStatus.RETRY_SCHEDULED);
    expect(afterUnc1.uncertainOutcome).toBe(true);
    expect(afterUnc1.attemptLogs[0].outcome).toBe(NotificationAttemptOutcome.DELIVERY_UNCERTAIN);
    expect(afterUnc1.attemptLogs[0].uncertainOutcome).toBe(true);

    // Exhaust attempts on uncertain timeout -> lands in DEAD_LETTERED (not FAILED), preserves uncertainOutcome
    await ownerPrisma.notificationDelivery.update({
      where: { id: uncDeliveryId },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });
    const p2 = await notificationWorkerService.processPendingBatch({ batchSize: 10 });
    expect(p2.deadLettered).toBe(1);
    expect(p2.failedPermanent).toBe(0);
    const afterUnc2 = await appPrisma.notificationDelivery.findUniqueOrThrow({ where: { id: uncDeliveryId } });
    expect(afterUnc2.status).toBe(NotificationDeliveryStatus.DEAD_LETTERED);
    expect(afterUnc2.uncertainOutcome).toBe(true);
    mockAdapterControls.clearMockAdaptersState();

    // 2. Expired final-attempt lease sweeps directly to DEAD_LETTERED without exceeding maxAttempts
    const capPub = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: customer1Id,
        templateKey: "BOOKING_CREATED",
        idempotencyKey: `test:max-cap:${crypto.randomUUID()}`,
        channels: [NotificationChannel.EMAIL],
        maxAttempts: 1,
        variables: { bookingCode: "KC-CAP-1", serviceName: "Plumbing", city: "Lucknow" },
      })
    );
    const capDeliveryId = capPub.deliveryIds[0];

    const [capClaim] = await notificationWorkerService.claimBatch(1, 5_000);
    expect(capClaim.id).toBe(capDeliveryId);
    expect(capClaim.attempts).toBe(1);

    // Simulate worker crash with expired lease when attempts == maxAttempts
    await ownerPrisma.notificationDelivery.update({
      where: { id: capDeliveryId },
      data: { leaseExpiresAt: new Date(Date.now() - 5_000) },
    });

    // Simulate process restart: next claimBatch sweeps exhausted PROCESSING row cleanly
    const postCrashClaims = await notificationWorkerService.claimBatch(10, 30_000);
    expect(postCrashClaims.some((c: { id: string }) => c.id === capDeliveryId)).toBe(false);

    const sweptCapRow = await appPrisma.notificationDelivery.findUniqueOrThrow({ where: { id: capDeliveryId } });
    expect(sweptCapRow.status).toBe(NotificationDeliveryStatus.DEAD_LETTERED);
    expect(sweptCapRow.attempts).toBe(1);

    // Database check constraint prevents attempts > maxAttempts
    await expect(
      ownerPrisma.$executeRaw`UPDATE public."notification_deliveries" SET "attempts" = 2 WHERE "id" = ${capDeliveryId}::uuid`
    ).rejects.toThrow();

    // 3. Shutdown prevents new claims until restart
    await notificationWorkerService.stopBackgroundLoop(2_000);
    expect(await notificationWorkerService.claimBatch(5, 5_000)).toEqual([]);
    const shutBatch = await notificationWorkerService.processPendingBatch({ batchSize: 5 });
    expect(shutBatch.claimed).toBe(0);
    notificationWorkerService.resetWorkerLifecycleForRestart();
  });

  it("I: enforces manual retry concurrency fencing, SKIP LOCKED concurrent bulk replay & strict batch limits", async () => {
    mockAdapterControls.clearMockAdaptersState();

    // 1. Create 1 DEAD_LETTERED delivery and race two concurrent manual retries -> [200, 409] + 1 audit
    const racePub = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: customer1Id,
        templateKey: "BOOKING_CREATED",
        idempotencyKey: `test:manual-retry-race:${crypto.randomUUID()}`,
        channels: [NotificationChannel.EMAIL],
        maxAttempts: 1,
        variables: { bookingCode: "KC-RACE-R", serviceName: "AC", city: "Lucknow" },
      })
    );
    const raceDelivId = racePub.deliveryIds[0];
    await ownerPrisma.notificationDelivery.update({
      where: { id: raceDelivId },
      data: { status: NotificationDeliveryStatus.DEAD_LETTERED, deadLetteredAt: new Date(), attempts: 1 },
    });

    const [retryA, retryB] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/notifications/deliveries/${raceDelivId}/retry`)
        .set(csrfHeaders(opsAdminToken))
        .send({ reason: "Concurrent manual retry A" }),
      request(app)
        .post(`/api/v1/admin/notifications/deliveries/${raceDelivId}/retry`)
        .set(csrfHeaders(opsAdminToken))
        .send({ reason: "Concurrent manual retry B" }),
    ]);
    expect([retryA.status, retryB.status].sort()).toEqual([200, 409]);

    const manualAuditCount = await ownerPrisma.adminActivityLog.count({
      where: { actionType: "NOTIFICATION_DELIVERY_MANUAL_RETRY", targetEntityId: raceDelivId },
    });
    expect(manualAuditCount).toBe(1);

    // 2. Bulk replay batch size cap > 50 rejected at HTTP and service boundaries
    const overRes = await request(app)
      .post("/api/v1/admin/notifications/deliveries/replay-dead-letters")
      .set(csrfHeaders(opsAdminToken))
      .send({ limit: 51, reason: "Oversized bulk replay rejection test" });
    expect(overRes.status).toBe(400);

    // 3. Concurrent bulk replay claims strictly disjoint dead-letter rows without touching DELIVERED
    await notificationWorkerService.processPendingBatch({ batchSize: 100 });
    const dlqIds: string[] = [];
    for (let i = 0; i < 4; i++) {
      const p = await appPrisma.$transaction(async (tx) =>
        notificationPublisherService.publishInTx(tx, {
          recipientUserId: customer1Id,
          templateKey: "BOOKING_CREATED",
          idempotencyKey: `test:bulk-conc-${i}:${crypto.randomUUID()}`,
          channels: [NotificationChannel.SMS],
          variables: { bookingCode: `KC-BULK-${i}`, serviceName: "AC", city: "Lucknow" },
        })
      );
      dlqIds.push(p.deliveryIds[0]);
    }
    await ownerPrisma.notificationDelivery.updateMany({
      where: { id: { in: dlqIds } },
      data: {
        status: NotificationDeliveryStatus.DEAD_LETTERED,
        deadLetteredAt: new Date(),
        attempts: 1,
      },
    });

    const [rep1, rep2] = await Promise.all([
      request(app)
        .post("/api/v1/admin/notifications/deliveries/replay-dead-letters")
        .set(csrfHeaders(opsAdminToken))
        .send({ channel: NotificationChannel.SMS, limit: 2, reason: "Concurrent replay worker 1" }),
      request(app)
        .post("/api/v1/admin/notifications/deliveries/replay-dead-letters")
        .set(csrfHeaders(opsAdminToken))
        .send({ channel: NotificationChannel.SMS, limit: 2, reason: "Concurrent replay worker 2" }),
    ]);
    expect(rep1.status).toBe(200);
    expect(rep2.status).toBe(200);
    const ids1 = rep1.body.data.replayedIds as string[];
    const ids2 = rep2.body.data.replayedIds as string[];
    expect(ids1.length + ids2.length).toBeGreaterThanOrEqual(4);
    const intersection = ids1.filter((id) => ids2.includes(id));
    expect(intersection).toHaveLength(0);
    expect(JSON.stringify(rep1.body)).not.toContain("payloadSnapshot");
  });

  it("J: enforces dynamic admin permission re-evaluation and strict expired notification visibility isolation", async () => {
    // 1. Expired notification visibility
    const expPub = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: customer1Id,
        templateKey: "BOOKING_CREATED",
        idempotencyKey: `test:expired-cust:${crypto.randomUUID()}`,
        expiresAt: new Date(Date.now() - 60_000),
        variables: { bookingCode: "KC-EXP-1", serviceName: "Fan", city: "Lucknow" },
      })
    );

    const custInbox = await request(app)
      .get("/api/v1/customers/notifications")
      .set("Authorization", `Bearer ${customer1Token}`);
    expect(custInbox.status).toBe(200);
    expect(
      custInbox.body.data.items.some((n: { id: string }) => n.id === expPub.notificationId)
    ).toBe(false);

    // Customer cannot pass includeExpired=true
    const custIncludeExp = await request(app)
      .get("/api/v1/customers/notifications?includeExpired=true")
      .set("Authorization", `Bearer ${customer1Token}`);
    expect(custIncludeExp.status).toBe(400);

    // 2. Dynamic admin RBAC re-evaluation + admin includeExpired
    const finNotif = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: financeAdminUserId,
        templateKey: "ADMIN_SETTLEMENT_REQUESTED",
        idempotencyKey: `test:dyn-rbac:${crypto.randomUUID()}`,
        variables: { settlementCode: "SET-DYN-1", amountInr: "500.00" },
      })
    );
    const expAdminNotif = await appPrisma.$transaction(async (tx) =>
      notificationPublisherService.publishInTx(tx, {
        recipientUserId: financeAdminUserId,
        templateKey: "ADMIN_SETTLEMENT_REQUESTED",
        idempotencyKey: `test:dyn-exp-admin:${crypto.randomUUID()}`,
        expiresAt: new Date(Date.now() - 60_000),
        variables: { settlementCode: "SET-EXP-1", amountInr: "100.00" },
      })
    );

    // Visible while role is FINANCE_ADMIN
    const beforeDemote = await request(app)
      .get("/api/v1/admin/notifications")
      .set("Authorization", `Bearer ${financeAdminToken}`);
    expect(beforeDemote.status).toBe(200);
    expect(
      beforeDemote.body.data.items.some((n: { id: string }) => n.id === finNotif.notificationId)
    ).toBe(true);
    expect(
      beforeDemote.body.data.items.some((n: { id: string }) => n.id === expAdminNotif.notificationId)
    ).toBe(false);

    // Authorized admin can explicitly query includeExpired=true
    const adminWithExp = await request(app)
      .get("/api/v1/admin/notifications?includeExpired=true")
      .set("Authorization", `Bearer ${financeAdminToken}`);
    expect(adminWithExp.status).toBe(200);
    expect(
      adminWithExp.body.data.items.some((n: { id: string }) => n.id === expAdminNotif.notificationId)
    ).toBe(true);

    // Demote admin's role to SUPPORT_ADMIN -> lacks SETTLEMENTS_READ dynamically on read!
    await ownerPrisma.adminProfile.update({
      where: { id: financeAdminProfileId },
      data: { role: AdminRole.SUPPORT_ADMIN },
    });
    try {
      const afterDemote = await request(app)
        .get("/api/v1/admin/notifications")
        .set("Authorization", `Bearer ${financeAdminToken}`);
      expect(afterDemote.status).toBe(200);
      expect(
        afterDemote.body.data.items.some((n: { id: string }) => n.id === finNotif.notificationId)
      ).toBe(false);

      const readForbidden = await request(app)
        .patch(`/api/v1/admin/notifications/${finNotif.notificationId}/read`)
        .set(csrfHeaders(financeAdminToken))
        .send({});
      expect(readForbidden.status).toBe(403);
    } finally {
      await ownerPrisma.adminProfile.update({
        where: { id: financeAdminProfileId },
        data: { role: AdminRole.FINANCE_ADMIN },
      });
    }
  });

  it("K: verifies corrective work completion after complaint reopening, provider reassignment, and quotation supersession/expiry notifications", async () => {
    mockAdapterControls.clearMockAdaptersState();

    // Ensure both providers acknowledge the active ConductPolicyVersion published in Test C
    const activePolicy = await appPrisma.conductPolicyVersion.findFirst({
      where: { isActive: true },
      orderBy: { versionNumber: "desc" },
    });
    if (activePolicy) {
      await request(app)
        .post("/api/v1/providers/code-of-conduct/acknowledge")
        .set("Authorization", `Bearer ${provider1Token}`)
        .send({ policyVersionId: activePolicy.id })
        .expect(200);
      await request(app)
        .post("/api/v1/providers/code-of-conduct/acknowledge")
        .set("Authorization", `Bearer ${provider2Token}`)
        .send({ policyVersionId: activePolicy.id })
        .expect(200);
    }

    // 1. Create FIXED_PRICE booking -> assign provider1 -> reassign to provider2 -> notifies previous provider1
    const bkRes = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: fixedServiceId,
        addressId: customer1AddressId,
        scheduledDate: new Date(Date.now() + 86_400_000).toISOString(),
        scheduledTimeSlot: "10:00-12:00",
        idempotencyKey: `bk-k-${crypto.randomUUID()}`,
      });
    expect(bkRes.status).toBe(201);
    const bookingId = bkRes.body.data.id;

    const assign1 = await request(app)
      .post(`/api/v1/admin/bookings/${bookingId}/assign-provider`)
      .set(csrfHeaders(opsAdminToken))
      .send({ providerId: provider1Id, reason: "Initial dispatch to provider1" });
    expect(assign1.status).toBe(200);

    const reassign2 = await request(app)
      .post(`/api/v1/admin/bookings/${bookingId}/assign-provider`)
      .set(csrfHeaders(opsAdminToken))
      .send({
        providerId: provider2Id,
        isReassignment: true,
        reason: "Customer requested nearby partner reassignment",
      });
    expect(reassign2.status).toBe(200);

    // Previous provider1 received PROVIDER_JOB_CANCELLED notice
    const p1ReassignNotif = await appPrisma.notification.findFirst({
      where: {
        userId: provider1UserId,
        bookingId,
        eventType: "PROVIDER_JOB_CANCELLED",
      },
    });
    expect(p1ReassignNotif).not.toBeNull();

    // 2. Provider2 accepts, starts, uploads evidence & completes booking (Completion #1)
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/accept`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({})
      .expect(200);
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/start`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({})
      .expect(200);

    const ev1 = await ownerPrisma.bookingPhoto.create({
      data: {
        bookingId,
        uploadedByUserId: provider2UserId,
        stage: PhotoStage.AFTER_SERVICE,
        storageKey: `bookings/${bookingId}/k1-${crypto.randomUUID()}.jpg`,
        fileUrl: `https://mock.storage.local/k1-${crypto.randomUUID()}.jpg`,
        mimeType: "image/jpeg",
        fileSizeBytes: 25_000,
        checksumSha256: "b".repeat(64),
        ingestionStatus: "CLEAN",
      },
    });
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({
        summary: "Initial fan repair finished and verified running cleanly.",
        evidencePhotoIds: [ev1.id],
      })
      .expect(201);

    const otp1 = completionDelivery.getLatestOtpForBooking(bookingId)!;
    await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ otp: otp1 })
      .expect(200);

    // 3. Customer opens complaint -> Admin resolves ADDITIONAL_WORK_REQUESTED -> Reopens booking -> Assigns provider1 for corrective work -> Completion #2!
    const compRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/complaints`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: ComplaintCategory.WORK_QUALITY,
        description: "Fan wobble returned immediately after completion, needs corrective balancing.",
      });
    expect(compRes.status).toBe(201);
    const complaintId = compRes.body.data.id;

    await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/resolutions`)
      .set(csrfHeaders(opsAdminToken))
      .send({
        resolutionType: ComplaintResolutionType.ADDITIONAL_WORK_REQUESTED,
        decisionSummary: "Authorize corrective rebalancing visit",
        reason: "Confirmed post-work wobble",
      })
      .expect(201);

    await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/reopen-booking`)
      .set(csrfHeaders(opsAdminToken))
      .send({ reason: "Reopening booking for corrective balancing visit" })
      .expect(200);

    await request(app)
      .post(`/api/v1/admin/bookings/${bookingId}/assign-provider`)
      .set(csrfHeaders(opsAdminToken))
      .send({ providerId: provider1Id, reason: "Corrective work specialist assignment" })
      .expect(200);

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/accept`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/start`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);

    const ev2 = await ownerPrisma.bookingPhoto.create({
      data: {
        bookingId,
        uploadedByUserId: provider1UserId,
        stage: PhotoStage.AFTER_SERVICE,
        storageKey: `bookings/${bookingId}/k2-${crypto.randomUUID()}.jpg`,
        fileUrl: `https://mock.storage.local/k2-${crypto.randomUUID()}.jpg`,
        mimeType: "image/jpeg",
        fileSizeBytes: 25_000,
        checksumSha256: "c".repeat(64),
        ingestionStatus: "CLEAN",
      },
    });
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        summary: "Corrective fan shaft balancing completed cleanly.",
        evidencePhotoIds: [ev2.id],
      })
      .expect(201);

    const otp2 = completionDelivery.getLatestOtpForBooking(bookingId)!;
    await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ otp: otp2 })
      .expect(200);

    // Both Completion #1 and Corrective Completion #2 published distinct BOOKING_COMPLETED_CONFIRMED notifications!
    const completionNotifs = await appPrisma.notification.findMany({
      where: {
        userId: customer1Id,
        bookingId,
        eventType: "BOOKING_COMPLETED_CONFIRMED",
      },
    });
    expect(completionNotifs).toHaveLength(2);

    // None of BOOKING_COMPLETION_REQUESTED payloads leak the completion OTP!
    const compReqNotifs = await appPrisma.notification.findMany({
      where: {
        userId: customer1Id,
        bookingId,
        eventType: "BOOKING_COMPLETION_REQUESTED",
      },
    });
    expect(compReqNotifs).toHaveLength(2);
    expect(JSON.stringify(compReqNotifs)).not.toContain(otp1);
    expect(JSON.stringify(compReqNotifs)).not.toContain(otp2);

    // 4. Quotation supersession (revise -> QUOTATION_REVISED) & Quotation expiry (QUOTATION_EXPIRED + PROVIDER_QUOTATION_EXPIRED, no duplicates on retry)
    const qBk = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: inspectionServiceId,
        addressId: customer1AddressId,
        scheduledDate: new Date(Date.now() + 86_400_000).toISOString(),
        scheduledTimeSlot: "10:00-12:00",
        idempotencyKey: `bk-qk-${crypto.randomUUID()}`,
      });
    expect(qBk.status).toBe(201);
    const qBookingId = qBk.body.data.id;

    await request(app)
      .post(`/api/v1/admin/bookings/${qBookingId}/assign-provider`)
      .set(csrfHeaders(opsAdminToken))
      .send({ providerId: provider1Id, reason: "Dispatch inspection" })
      .expect(200);
    await request(app)
      .post(`/api/v1/providers/bookings/${qBookingId}/accept`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);
    await request(app)
      .post(`/api/v1/providers/bookings/${qBookingId}/on-the-way`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);
    await request(app)
      .post(`/api/v1/providers/bookings/${qBookingId}/inspection`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ notes: "Compressor inspection complete." })
      .expect(200);

    const q1Res = await request(app)
      .post(`/api/v1/providers/bookings/${qBookingId}/quotations`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        quotationScope: QuotationScope.PRIMARY,
        items: [
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "AC servicing v1",
            quantity: 1,
            unit: "job",
            unitPricePaise: 70_000,
          },
        ],
      });
    expect(q1Res.status).toBe(201);

    const q2Res = await request(app)
      .post(`/api/v1/providers/bookings/${qBookingId}/quotations/${q1Res.body.data.id}/revise`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        revisionReason: "Adjusted gas refill estimate cleanly",
        items: [
          {
            itemType: QuotationItemType.LABOUR,
            itemDescription: "AC servicing v2",
            quantity: 1,
            unit: "job",
            unitPricePaise: 90_000,
          },
        ],
      });
    expect(q2Res.status).toBe(201);
    const q2Id = q2Res.body.data.id;
    expect(q2Id).toBeTruthy();

    // Revised notification published
    const revisedNotif = await appPrisma.notification.findFirst({
      where: { userId: customer1Id, bookingId: qBookingId, eventType: "QUOTATION_REVISED" },
    });
    expect(revisedNotif).not.toBeNull();

    // Quotation expiry on a fresh inspection booking -> commits EXPIRED + notifies customer & provider once
    const qExpBk = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        serviceId: inspectionServiceId,
        addressId: customer1AddressId,
        scheduledDate: new Date(Date.now() + 86_400_000).toISOString(),
        scheduledTimeSlot: "10:00-12:00",
        idempotencyKey: `bk-qk-exp-${crypto.randomUUID()}`,
      });
    expect(qExpBk.status).toBe(201);
    const qExpBookingId = qExpBk.body.data.id;

    await request(app)
      .post(`/api/v1/admin/bookings/${qExpBookingId}/assign-provider`)
      .set(csrfHeaders(opsAdminToken))
      .send({ providerId: provider1Id, reason: "Dispatch inspection for expiry test" })
      .expect(200);
    await request(app)
      .post(`/api/v1/providers/bookings/${qExpBookingId}/accept`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);
    await request(app)
      .post(`/api/v1/providers/bookings/${qExpBookingId}/on-the-way`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);
    await request(app)
      .post(`/api/v1/providers/bookings/${qExpBookingId}/inspection`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ notes: "Inspection for expiry check." })
      .expect(200);

    const expiredQuote = await ownerPrisma.quotation.create({
      data: {
        quotationNumber: `QT-EXP2DJ-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
        bookingId: qExpBookingId,
        inspectorProviderId: provider1Id,
        quotationScope: QuotationScope.PRIMARY,
        revisionNumber: 1,
        status: QuotationStatus.PENDING_APPROVAL,
        totalAmount: "500.00",
        subtotalPaise: 50_000,
        totalAmountPaise: 50_000,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const expAttempt1 = await request(app)
      .post(`/api/v1/customers/bookings/${qExpBookingId}/quotations/${expiredQuote.id}/approve`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ expectedVersion: 1, expectedTotalPaise: 50_000, expectedCurrency: Currency.INR });
    expect(expAttempt1.status).toBe(409);
    expect(expAttempt1.body.error.code).toBe("QUOTATION_EXPIRED");

    const expAttempt2 = await request(app)
      .post(`/api/v1/customers/bookings/${qExpBookingId}/quotations/${expiredQuote.id}/approve`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ expectedVersion: 1, expectedTotalPaise: 50_000, expectedCurrency: Currency.INR });
    expect(expAttempt2.status).toBe(409);

    const custExpNotifs = await appPrisma.notification.findMany({
      where: { userId: customer1Id, bookingId: qExpBookingId, eventType: "QUOTATION_EXPIRED" },
    });
    const provExpNotifs = await appPrisma.notification.findMany({
      where: { userId: provider1UserId, bookingId: qExpBookingId, eventType: "PROVIDER_QUOTATION_EXPIRED" },
    });
    expect(custExpNotifs).toHaveLength(1);
    expect(provExpNotifs).toHaveLength(1);
  });
});
