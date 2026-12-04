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
  BookingStatus,
  Currency,
  DevicePlatform,
  NotificationAudienceRole,
  NotificationChannel,
  NotificationDeliveryStatus,
  PaymentStatus,
  PricingModel,
  PricingType,
  PrismaClient,
  ProviderAvailability,
  QuotationDecisionType,
  QuotationScope,
  QuotationStatus,
  UserRole,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hashPassword } from "../src/utils/crypto";
import { generateAccessToken } from "../src/utils/jwt";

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

describe("Batch 2D-J Final Closure: Quotation Expiry Scheduler & Notification Delivery (Disposable PG 16.16)", () => {
  let pgServer: EmbeddedPostgres | null = null;
  let tempDataDir = "";
  let disposablePort = 0;

  const dbName = "kaamconnect_test_2dj_expiry";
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
  let quotationExpirySchedulerService: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let QuotationExpirySchedulerServiceClass: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let MAX_QUOTATION_EXPIRY_BATCH_SIZE: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let notificationPublisherService: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let notificationDeviceService: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let notificationWorkerService: any;

  let customer1Id = "";
  let customer1Token = "";
  let provider1Id = "";
  let provider1UserId = "";
  let cityHubId = "";
  let serviceAreaId = "";
  let inspectionServiceId = "";

  let seqCounter = 0;

  async function seedBookingAndQuotation(params: {
    status?: QuotationStatus;
    expiresAt?: Date | null;
    revisionNumber?: number;
    quotationScope?: QuotationScope;
    totalAmountPaise?: number;
    withLineItem?: boolean;
  }) {
    seqCounter += 1;
    const refSuffix = `${seqCounter}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const totalAmountPaise = params.totalAmountPaise ?? 50000;
    const totalAmountStr = (totalAmountPaise / 100).toFixed(2);
    const quoteStatus = params.status ?? QuotationStatus.PENDING_APPROVAL;

    const booking = await ownerPrisma.booking.create({
      data: {
        bookingReference: `KC-EXP-${refSuffix}`,
        customerId: customer1Id,
        serviceId: inspectionServiceId,
        providerId: provider1Id,
        cityHubId,
        serviceAreaId,
        status: BookingStatus.QUOTATION_SUBMITTED,
        paymentStatus: PaymentStatus.PENDING,
        quotationStatus: quoteStatus,
        serviceNameSnapshotEn: "AC Overhaul Inspection",
        pricingTypeSnapshot: PricingType.QUOTE,
        pricingModelSnapshot: PricingModel.INSPECTION_QUOTE,
        unitSnapshot: "inspection",
        arrivalRecordedAt: new Date(),
        inspectionRecordedAt: new Date(),
        scheduledDate: new Date("2026-12-20"),
        scheduledTimeSlot: "10:00 AM - 12:00 PM",
        addressHouseNo: "B-12",
        addressStreet: "Vibhuti Khand",
        addressArea: "Gomti Nagar",
        addressPincode: "226010",
        baseAmount: "0.00",
        totalAmount: totalAmountStr,
        totalAmountPaise,
        customerPhone: "9800000201",
        startOtpHash: crypto.randomBytes(16).toString("hex"),
        endOtpHash: crypto.randomBytes(16).toString("hex"),
      },
    });

    const quotation = await ownerPrisma.quotation.create({
      data: {
        quotationNumber: `QT-SCH-${refSuffix}`,
        bookingId: booking.id,
        inspectorProviderId: provider1Id,
        quotationScope: params.quotationScope ?? QuotationScope.PRIMARY,
        revisionNumber: params.revisionNumber ?? 1,
        status: quoteStatus,
        currency: Currency.INR,
        totalAmount: totalAmountStr,
        subtotalPaise: totalAmountPaise,
        totalAmountPaise,
        expiresAt: params.expiresAt === undefined ? new Date(Date.now() - 120_000) : params.expiresAt,
        ...(params.withLineItem
          ? {
              items: {
                create: [
                  {
                    itemDescription: "Diagnostic & compressor gas recharge",
                    quantity: 1,
                    unit: "job",
                    unitPrice: totalAmountStr,
                    totalPrice: totalAmountStr,
                    itemType: "LABOR",
                    lineItemType: "LABOUR",
                    unitPricePaise: totalAmountPaise,
                    lineTotalPaise: totalAmountPaise,
                  },
                ],
              },
            }
          : {}),
      },
    });

    return { booking, quotation };
  }

  beforeAll(async () => {
    disposablePort = await findFreePort();
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-pg16-2dj-exp-"));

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
        REVOKE UPDATE, DELETE, TRUNCATE ON public."quotation_decisions" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."quotations" FROM kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON public."quotation_items" FROM kaamconnect_api;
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
    process.env.NOTIFICATION_ADAPTER_MODE = "mock";

    vi.resetModules();
    const prismaModule = await import("../src/lib/prisma");
    appPrisma = prismaModule.prisma;
    const appModule = await import("../src/app");
    app = appModule.createApp();

    const schedulerMod = await import("../src/services/quotation-expiry-scheduler.service");
    quotationExpirySchedulerService = schedulerMod.quotationExpirySchedulerService;
    QuotationExpirySchedulerServiceClass = schedulerMod.QuotationExpirySchedulerService;
    MAX_QUOTATION_EXPIRY_BATCH_SIZE = schedulerMod.MAX_QUOTATION_EXPIRY_BATCH_SIZE;

    const notifMod = await import("../src/services/notifications");
    notificationPublisherService = notifMod.notificationPublisherService;
    notificationDeviceService = notifMod.notificationDeviceService;
    notificationWorkerService = notifMod.notificationWorkerService;

    ownerPrisma = new PrismaClient({ datasources: { db: { url: ownerUrl } } });
    await ownerPrisma.$connect();

    const pwHash = await hashPassword("Passw0rd!2DJExp");

    const hub = await ownerPrisma.cityHub.create({
      data: { slug: "lucknow-2dj-exp", nameEn: "Lucknow", nameHi: "लखनऊ", isActive: true },
    });
    cityHubId = hub.id;

    const area = await ownerPrisma.serviceArea.create({
      data: {
        cityHubId: hub.id,
        localityNameEn: "Gomti Nagar",
        localityNameHi: "गोमती नगर",
        pincode: "226010",
        isActive: true,
      },
    });
    serviceAreaId = area.id;

    const cat = await ownerPrisma.serviceCategory.create({
      data: {
        slug: "ac-repair-2dj-exp",
        nameEn: "AC Repair",
        nameHi: "एसी रिपेयर",
        iconName: "Wrench",
        descriptionEn: "AC Repair",
        descriptionHi: "एसी रिपेयर",
        startingPrice: 499,
        pricingType: PricingType.QUOTE,
        imageUrl: "https://example.com/ac.png",
        commissionRatePercent: 10.0,
        platformFee: 20.0,
        isActive: true,
      },
    });

    const inspSvc = await ownerPrisma.service.create({
      data: {
        categoryId: cat.id,
        slug: "inspection-ac-2dj-exp",
        nameEn: "AC Overhaul Inspection",
        nameHi: "एसी निरीक्षण",
        descriptionEn: "Inspection before quote",
        price: 0.0,
        pricingType: PricingType.QUOTE,
        inspectionPrice: 199.0,
        inspectionFeeRefundable: true,
        inspectionFeePolicy: "Refundable upon quote rejection",
        unit: "inspection",
        includedItems: ["diagnostic check"],
        excludedItems: ["compressor replacement"],
        taxRateBps: 0,
        isActive: true,
      },
    });
    inspectionServiceId = inspSvc.id;

    const custUser = await ownerPrisma.user.create({
      data: {
        email: "customer.expiry@kaam.local",
        phone: "9800000201",
        passwordHash: pwHash,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
        isEmailVerified: true,
      },
    });
    customer1Id = custUser.id;
    await ownerPrisma.customerProfile.create({
      data: { userId: custUser.id, fullName: "Customer Expiry" },
    });
    const custSess = await ownerPrisma.refreshToken.create({
      data: {
        userId: custUser.id,
        tokenHash: crypto.randomBytes(32).toString("hex"),
        familyId: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 86400_000),
      },
    });
    customer1Token = generateAccessToken({
      sub: custUser.id,
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      sessionId: custSess.id,
      tokenVersion: custUser.tokenVersion,
    });

    const provUser = await ownerPrisma.user.create({
      data: {
        email: "provider.expiry@kaam.local",
        phone: "9800000202",
        passwordHash: pwHash,
        role: UserRole.PROVIDER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
        isEmailVerified: true,
      },
    });
    provider1UserId = provUser.id;
    const provProfile = await ownerPrisma.providerProfile.create({
      data: {
        userId: provUser.id,
        fullName: "Provider Expiry",
        tradeCategory: "AC_REPAIR",
        tradeCategoryHi: "एसी रिपेयर",
        verificationStatus: VerificationStatus.VERIFIED,
        availability: ProviderAvailability.ONLINE,
        emergencyPhone: "9700000202",
        upiId: "provexp@upi",
      },
    });
    provider1Id = provProfile.id;
  }, 120_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    if (quotationExpirySchedulerService) {
      await quotationExpirySchedulerService.stopBackgroundLoop(2_000);
    }
    if (notificationWorkerService) {
      await notificationWorkerService.stopBackgroundLoop(2_000);
    }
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

  beforeEach(async () => {
    vi.restoreAllMocks();
    quotationExpirySchedulerService.resetLifecycleForRestart();
    notificationWorkerService.resetWorkerLifecycleForRestart();

    // Clean per-test operational rows as owner (app runtime role lacks DELETE on immutable tables)
    await ownerPrisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        public."notification_delivery_attempts",
        public."notification_deliveries",
        public."notifications",
        public."notification_devices",
        public."quotation_decisions",
        public."quotation_items",
        public."quotations",
        public."bookings"
      RESTART IDENTITY CASCADE
    `);
  });

  it("1. Automatically expires overdue pending & clarification-requested quotations without client API calls while sparing non-expired ones", async () => {
    const past = new Date(Date.now() - 180_000);
    const future = new Date(Date.now() + 600_000);

    const pendingExpired = await seedBookingAndQuotation({
      status: QuotationStatus.PENDING_APPROVAL,
      expiresAt: past,
    });
    const clarifExpired = await seedBookingAndQuotation({
      status: QuotationStatus.CLARIFICATION_REQUESTED,
      expiresAt: past,
    });
    const stillValid = await seedBookingAndQuotation({
      status: QuotationStatus.PENDING_APPROVAL,
      expiresAt: future,
    });

    const result = await quotationExpirySchedulerService.processExpiredBatch();

    expect(result.claimed).toBe(2);
    expect(result.expiredCount).toBe(2);
    expect(result.failedCount).toBe(0);
    expect(result.stoppedOnShutdown).toBe(false);
    expect(result.expiredQuotationIds.sort()).toEqual(
      [pendingExpired.quotation.id, clarifExpired.quotation.id].sort()
    );

    const [q1, q2, q3] = await Promise.all([
      appPrisma.quotation.findUniqueOrThrow({
        where: { id: pendingExpired.quotation.id },
        include: { decisions: true },
      }),
      appPrisma.quotation.findUniqueOrThrow({
        where: { id: clarifExpired.quotation.id },
        include: { decisions: true },
      }),
      appPrisma.quotation.findUniqueOrThrow({
        where: { id: stillValid.quotation.id },
        include: { decisions: true },
      }),
    ]);

    expect(q1.status).toBe(QuotationStatus.EXPIRED);
    expect(q1.decisions).toHaveLength(1);
    expect(q1.decisions[0].decisionType).toBe(QuotationDecisionType.EXPIRED);
    expect(q1.decisions[0].actorRole).toBe("SYSTEM");
    expect(q1.decisions[0].actorUserId).toBeNull();
    expect(q1.decisions[0].idempotencyKey).toBe(
      `quotation:${pendingExpired.quotation.id}:v1:decision:EXPIRED`
    );

    expect(q2.status).toBe(QuotationStatus.EXPIRED);
    expect(q2.decisions).toHaveLength(1);
    expect(q2.decisions[0].decisionType).toBe(QuotationDecisionType.EXPIRED);

    expect(q3.status).toBe(QuotationStatus.PENDING_APPROVAL);
    expect(q3.decisions).toHaveLength(0);
  });

  it("2. Generates both QUOTATION_EXPIRED and PROVIDER_QUOTATION_EXPIRED notifications and delivers them cleanly through NotificationWorkerService", async () => {
    await notificationDeviceService.registerDevice({
      userId: customer1Id,
      platform: DevicePlatform.ANDROID,
      deviceToken: "fcm-customer-expiry-device-token-123456",
      appRoleContext: NotificationAudienceRole.CUSTOMER,
    });
    await notificationDeviceService.registerDevice({
      userId: provider1UserId,
      platform: DevicePlatform.ANDROID,
      deviceToken: "fcm-provider-expiry-device-token-123456",
      appRoleContext: NotificationAudienceRole.PROVIDER,
    });

    const { booking, quotation } = await seedBookingAndQuotation({
      status: QuotationStatus.PENDING_APPROVAL,
      expiresAt: new Date(Date.now() - 60_000),
    });

    const expRes = await quotationExpirySchedulerService.processExpiredBatch();
    expect(expRes.expiredCount).toBe(1);

    const custNotifs = await appPrisma.notification.findMany({
      where: {
        userId: customer1Id,
        bookingId: booking.id,
        eventType: "QUOTATION_EXPIRED",
      },
      include: { deliveries: true },
    });
    const provNotifs = await appPrisma.notification.findMany({
      where: {
        userId: provider1UserId,
        bookingId: booking.id,
        eventType: "PROVIDER_QUOTATION_EXPIRED",
      },
      include: { deliveries: true },
    });

    expect(custNotifs).toHaveLength(1);
    expect(provNotifs).toHaveLength(1);
    expect(custNotifs[0].idempotencyKey).toBe(`quotation:${quotation.id}:v1:expired:customer`);
    expect(provNotifs[0].idempotencyKey).toBe(`quotation:${quotation.id}:v1:expired:provider`);

    const allDeliveries = [...custNotifs[0].deliveries, ...provNotifs[0].deliveries];
    const inAppDeliveries = allDeliveries.filter((d) => d.channel === NotificationChannel.IN_APP);
    const pushDeliveries = allDeliveries.filter((d) => d.channel === NotificationChannel.PUSH);
    expect(inAppDeliveries).toHaveLength(2);
    expect(inAppDeliveries.every((d) => d.status === NotificationDeliveryStatus.DELIVERED)).toBe(
      true
    );
    expect(pushDeliveries).toHaveLength(2);
    expect(pushDeliveries.every((d) => d.status === NotificationDeliveryStatus.PENDING)).toBe(true);

    const workerRes = await notificationWorkerService.processPendingBatch({ batchSize: 50 });
    expect(workerRes.delivered).toBe(pushDeliveries.length);

    const remainingPending = await appPrisma.notificationDelivery.count({
      where: {
        notificationId: { in: [custNotifs[0].id, provNotifs[0].id] },
        status: { not: NotificationDeliveryStatus.DELIVERED },
      },
    });
    expect(remainingPending).toBe(0);
  });

  it("3. Ensures repeated scheduler runs do not create duplicate QuotationDecision or notification rows", async () => {
    const { booking, quotation } = await seedBookingAndQuotation({
      status: QuotationStatus.PENDING_APPROVAL,
      expiresAt: new Date(Date.now() - 60_000),
    });

    const run1 = await quotationExpirySchedulerService.processExpiredBatch();
    const run2 = await quotationExpirySchedulerService.processExpiredBatch();
    const run3 = await quotationExpirySchedulerService.processExpiredBatch();

    expect(run1.expiredCount).toBe(1);
    expect(run2.claimed).toBe(0);
    expect(run2.expiredCount).toBe(0);
    expect(run3.claimed).toBe(0);

    const decisions = await appPrisma.quotationDecision.findMany({
      where: { quotationId: quotation.id },
    });
    const custNotifs = await appPrisma.notification.findMany({
      where: { userId: customer1Id, bookingId: booking.id, eventType: "QUOTATION_EXPIRED" },
    });
    const provNotifs = await appPrisma.notification.findMany({
      where: {
        userId: provider1UserId,
        bookingId: booking.id,
        eventType: "PROVIDER_QUOTATION_EXPIRED",
      },
    });

    expect(decisions).toHaveLength(1);
    expect(custNotifs).toHaveLength(1);
    expect(provNotifs).toHaveLength(1);
  });

  it("4. Allows concurrent scheduler instances to process eligible expired quotations with SKIP LOCKED and zero overlap", async () => {
    const seeded = await Promise.all(
      Array.from({ length: 6 }, () =>
        seedBookingAndQuotation({
          status: QuotationStatus.PENDING_APPROVAL,
          expiresAt: new Date(Date.now() - 90_000),
        })
      )
    );
    const expectedIds = seeded.map((s) => s.quotation.id).sort();

    const schedulerA = new QuotationExpirySchedulerServiceClass();
    const schedulerB = new QuotationExpirySchedulerServiceClass();

    const [resA, resB] = await Promise.all([
      schedulerA.processExpiredBatch({ batchSize: 10 }),
      schedulerB.processExpiredBatch({ batchSize: 10 }),
    ]);

    expect(resA.expiredCount + resB.expiredCount).toBe(6);
    expect(resA.failedCount).toBe(0);
    expect(resB.failedCount).toBe(0);

    const setA = new Set(resA.expiredQuotationIds);
    const setB = new Set(resB.expiredQuotationIds);
    const intersection = [...setA].filter((id) => setB.has(id));
    expect(intersection).toHaveLength(0);

    const combined = [...resA.expiredQuotationIds, ...resB.expiredQuotationIds].sort();
    expect(combined).toEqual(expectedIds);

    for (const { booking, quotation } of seeded) {
      const decisions = await appPrisma.quotationDecision.count({
        where: { quotationId: quotation.id },
      });
      const notifs = await appPrisma.notification.count({
        where: {
          bookingId: booking.id,
          eventType: { in: ["QUOTATION_EXPIRED", "PROVIDER_QUOTATION_EXPIRED"] },
        },
      });
      expect(decisions).toBe(1);
      expect(notifs).toBe(2);
    }
  });

  it("5. Serializes concurrent customer approve vs automatic expiry without duplicate decisions or notifications", async () => {
    const { booking, quotation } = await seedBookingAndQuotation({
      status: QuotationStatus.PENDING_APPROVAL,
      expiresAt: new Date(Date.now() - 30_000),
      totalAmountPaise: 50000,
      withLineItem: true,
    });

    const [approveRes, schedRes] = await Promise.all([
      request(app)
        .post(`/api/v1/customers/bookings/${booking.id}/quotations/${quotation.id}/approve`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          expectedVersion: 1,
          expectedTotalPaise: 50000,
          expectedCurrency: "INR",
          idempotencyKey: "race-approve-expiry-1",
        }),
      quotationExpirySchedulerService.processExpiredBatch({ batchSize: 10 }),
    ]);

    expect(approveRes.status).toBe(409);
    expect(approveRes.body.error.code).toBe("QUOTATION_EXPIRED");
    expect(schedRes.failedCount).toBe(0);

    const persistedQuote = await appPrisma.quotation.findUniqueOrThrow({
      where: { id: quotation.id },
      include: { decisions: true },
    });
    expect(persistedQuote.status).toBe(QuotationStatus.EXPIRED);
    expect(persistedQuote.decisions).toHaveLength(1);
    expect(persistedQuote.decisions[0].decisionType).toBe(QuotationDecisionType.EXPIRED);

    const custNotifs = await appPrisma.notification.count({
      where: { userId: customer1Id, bookingId: booking.id, eventType: "QUOTATION_EXPIRED" },
    });
    const provNotifs = await appPrisma.notification.count({
      where: {
        userId: provider1UserId,
        bookingId: booking.id,
        eventType: "PROVIDER_QUOTATION_EXPIRED",
      },
    });
    expect(custNotifs).toBe(1);
    expect(provNotifs).toBe(1);
  });

  it("6. Leaves APPROVED, REJECTED, and SUPERSEDED quotations unchanged and isolates failing records from blocking remaining batch items", async () => {
    const past = new Date(Date.now() - 120_000);

    const approvedQuote = await seedBookingAndQuotation({
      status: QuotationStatus.APPROVED,
      expiresAt: past,
    });
    const rejectedQuote = await seedBookingAndQuotation({
      status: QuotationStatus.REJECTED,
      expiresAt: past,
    });
    const supersededQuote = await seedBookingAndQuotation({
      status: QuotationStatus.SUPERSEDED,
      expiresAt: past,
    });

    const good1 = await seedBookingAndQuotation({
      status: QuotationStatus.PENDING_APPROVAL,
      expiresAt: new Date(Date.now() - 300_000),
    });
    const poison = await seedBookingAndQuotation({
      status: QuotationStatus.PENDING_APPROVAL,
      expiresAt: new Date(Date.now() - 240_000),
    });
    const good2 = await seedBookingAndQuotation({
      status: QuotationStatus.PENDING_APPROVAL,
      expiresAt: new Date(Date.now() - 180_000),
    });

    const originalPublishInTx = notificationPublisherService.publishInTx.bind(
      notificationPublisherService
    );
    vi.spyOn(notificationPublisherService, "publishInTx").mockImplementation(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      async (tx: any, input: any) => {
        if (input.bookingId === poison.booking.id) {
          throw new Error("Simulated poison notification failure");
        }
        return originalPublishInTx(tx, input);
      }
    );

    const result = await quotationExpirySchedulerService.processExpiredBatch({ batchSize: 10 });

    expect(result.claimed).toBe(3);
    expect(result.expiredCount).toBe(2);
    expect(result.failedCount).toBe(1);
    expect(result.expiredQuotationIds.sort()).toEqual(
      [good1.quotation.id, good2.quotation.id].sort()
    );

    const [appQ, rejQ, supQ, pQ, g1Q, g2Q] = await Promise.all([
      appPrisma.quotation.findUniqueOrThrow({ where: { id: approvedQuote.quotation.id } }),
      appPrisma.quotation.findUniqueOrThrow({ where: { id: rejectedQuote.quotation.id } }),
      appPrisma.quotation.findUniqueOrThrow({ where: { id: supersededQuote.quotation.id } }),
      appPrisma.quotation.findUniqueOrThrow({ where: { id: poison.quotation.id } }),
      appPrisma.quotation.findUniqueOrThrow({ where: { id: good1.quotation.id } }),
      appPrisma.quotation.findUniqueOrThrow({ where: { id: good2.quotation.id } }),
    ]);

    expect(appQ.status).toBe(QuotationStatus.APPROVED);
    expect(rejQ.status).toBe(QuotationStatus.REJECTED);
    expect(supQ.status).toBe(QuotationStatus.SUPERSEDED);
    expect(pQ.status).toBe(QuotationStatus.PENDING_APPROVAL);
    expect(g1Q.status).toBe(QuotationStatus.EXPIRED);
    expect(g2Q.status).toBe(QuotationStatus.EXPIRED);
  });

  it("7. Rolls back Quotation.status, QuotationDecision, and partial Notification writes atomically if notification publishing fails", async () => {
    const { booking, quotation } = await seedBookingAndQuotation({
      status: QuotationStatus.PENDING_APPROVAL,
      expiresAt: new Date(Date.now() - 120_000),
    });

    const originalPublishInTx = notificationPublisherService.publishInTx.bind(
      notificationPublisherService
    );
    let publishCalls = 0;
    vi.spyOn(notificationPublisherService, "publishInTx").mockImplementation(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      async (tx: any, input: any) => {
        publishCalls += 1;
        if (publishCalls === 1) {
          // Customer notification succeeds inside tx, then provider notification throws
          return originalPublishInTx(tx, input);
        }
        throw new Error("Simulated provider notification failure after customer publish");
      }
    );

    const batchRes = await quotationExpirySchedulerService.processExpiredBatch({ batchSize: 10 });
    expect(batchRes.claimed).toBe(1);
    expect(batchRes.expiredCount).toBe(0);
    expect(batchRes.failedCount).toBe(1);

    const quoteAfter = await appPrisma.quotation.findUniqueOrThrow({
      where: { id: quotation.id },
      include: { decisions: true },
    });
    const notificationsAfter = await appPrisma.notification.findMany({
      where: { bookingId: booking.id },
    });

    expect(quoteAfter.status).toBe(QuotationStatus.PENDING_APPROVAL);
    expect(quoteAfter.decisions).toHaveLength(0);
    expect(notificationsAfter).toHaveLength(0);
  });

  it("8. Recovers cleanly on restart and expires previously interrupted or failed quotations", async () => {
    const { quotation } = await seedBookingAndQuotation({
      status: QuotationStatus.PENDING_APPROVAL,
      expiresAt: new Date(Date.now() - 120_000),
    });

    const spy = vi
      .spyOn(notificationPublisherService, "publishInTx")
      .mockRejectedValueOnce(new Error("Simulated transient crash before commit"));

    const failedRun = await quotationExpirySchedulerService.processExpiredBatch({ batchSize: 5 });
    expect(failedRun.failedCount).toBe(1);
    expect(failedRun.expiredCount).toBe(0);

    spy.mockRestore();
    await quotationExpirySchedulerService.stopBackgroundLoop(2_000);
    quotationExpirySchedulerService.resetLifecycleForRestart();

    const recoveredRun = await quotationExpirySchedulerService.processExpiredBatch({ batchSize: 5 });
    expect(recoveredRun.expiredCount).toBe(1);
    expect(recoveredRun.expiredQuotationIds).toEqual([quotation.id]);

    const afterQuote = await appPrisma.quotation.findUniqueOrThrow({
      where: { id: quotation.id },
      include: { decisions: true },
    });
    expect(afterQuote.status).toBe(QuotationStatus.EXPIRED);
    expect(afterQuote.decisions).toHaveLength(1);
  });

  it("9. Enforces bounded batch sizes per tick and caps batches at MAX_QUOTATION_EXPIRY_BATCH_SIZE", async () => {
    // Part A: Explicit small batchSize progression (2 -> 2 -> 1)
    for (let i = 0; i < 5; i += 1) {
      await seedBookingAndQuotation({
        status: QuotationStatus.PENDING_APPROVAL,
        expiresAt: new Date(Date.now() - (500 - i * 10) * 1000),
      });
    }

    const r1 = await quotationExpirySchedulerService.processExpiredBatch({ batchSize: 2 });
    expect(r1.expiredCount).toBe(2);
    expect(
      await appPrisma.quotation.count({ where: { status: QuotationStatus.PENDING_APPROVAL } })
    ).toBe(3);

    const r2 = await quotationExpirySchedulerService.processExpiredBatch({ batchSize: 2 });
    expect(r2.expiredCount).toBe(2);
    expect(
      await appPrisma.quotation.count({ where: { status: QuotationStatus.PENDING_APPROVAL } })
    ).toBe(1);

    const r3 = await quotationExpirySchedulerService.processExpiredBatch({ batchSize: 2 });
    expect(r3.expiredCount).toBe(1);
    expect(
      await appPrisma.quotation.count({ where: { status: QuotationStatus.PENDING_APPROVAL } })
    ).toBe(0);

    // Part B: Requesting an oversized batch (> MAX_QUOTATION_EXPIRY_BATCH_SIZE = 50) caps safely at 50
    const totalAboveCap = MAX_QUOTATION_EXPIRY_BATCH_SIZE + 2;
    for (let i = 0; i < totalAboveCap; i += 1) {
      await seedBookingAndQuotation({
        status: QuotationStatus.PENDING_APPROVAL,
        expiresAt: new Date(Date.now() - 60_000),
      });
    }

    const cappedRun = await quotationExpirySchedulerService.processExpiredBatch({
      batchSize: 500,
    });
    expect(cappedRun.expiredCount).toBe(MAX_QUOTATION_EXPIRY_BATCH_SIZE);
    expect(
      await appPrisma.quotation.count({ where: { status: QuotationStatus.PENDING_APPROVAL } })
    ).toBe(2);

    const tailRun = await quotationExpirySchedulerService.processExpiredBatch({
      batchSize: 500,
    });
    expect(tailRun.expiredCount).toBe(2);
    expect(
      await appPrisma.quotation.count({ where: { status: QuotationStatus.PENDING_APPROVAL } })
    ).toBe(0);
  });

  it("10. Stops new claims on graceful shutdown while draining in-flight quotation expiry work", async () => {
    const q1 = await seedBookingAndQuotation({
      status: QuotationStatus.PENDING_APPROVAL,
      expiresAt: new Date(Date.now() - 300_000),
    });
    const q2 = await seedBookingAndQuotation({
      status: QuotationStatus.PENDING_APPROVAL,
      expiresAt: new Date(Date.now() - 200_000),
    });
    const q3 = await seedBookingAndQuotation({
      status: QuotationStatus.PENDING_APPROVAL,
      expiresAt: new Date(Date.now() - 100_000),
    });

    const originalPublishInTx = notificationPublisherService.publishInTx.bind(
      notificationPublisherService
    );
    let markInFlightStarted!: () => void;
    const inFlightStarted = new Promise<void>((resolve) => {
      markInFlightStarted = resolve;
    });
    let releaseInFlight!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseInFlight = resolve;
    });

    let callIndex = 0;
    vi.spyOn(notificationPublisherService, "publishInTx").mockImplementation(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      async (tx: any, input: any) => {
        callIndex += 1;
        if (callIndex === 1) {
          markInFlightStarted();
          await gate;
        }
        return originalPublishInTx(tx, input);
      }
    );

    const batchPromise = quotationExpirySchedulerService.processExpiredBatch({ batchSize: 10 });
    await inFlightStarted;

    const stopPromise = quotationExpirySchedulerService.stopBackgroundLoop(5_000);
    expect(quotationExpirySchedulerService.isSchedulerShuttingDown()).toBe(true);

    releaseInFlight();
    const [drainRes, batchRes] = await Promise.all([stopPromise, batchPromise]);

    expect(drainRes.drained).toBe(true);
    expect(batchRes.stoppedOnShutdown).toBe(true);
    expect(batchRes.expiredCount).toBe(1);
    expect(batchRes.expiredQuotationIds).toEqual([q1.quotation.id]);

    const afterStopQ2 = await appPrisma.quotation.findUniqueOrThrow({
      where: { id: q2.quotation.id },
    });
    const afterStopQ3 = await appPrisma.quotation.findUniqueOrThrow({
      where: { id: q3.quotation.id },
    });
    expect(afterStopQ2.status).toBe(QuotationStatus.PENDING_APPROVAL);
    expect(afterStopQ3.status).toBe(QuotationStatus.PENDING_APPROVAL);

    const rejectedWhileStopped = await quotationExpirySchedulerService.processExpiredBatch({
      batchSize: 10,
    });
    expect(rejectedWhileStopped.claimed).toBe(0);
    expect(rejectedWhileStopped.stoppedOnShutdown).toBe(true);

    quotationExpirySchedulerService.resetLifecycleForRestart();
    const resumed = await quotationExpirySchedulerService.processExpiredBatch({ batchSize: 10 });
    expect(resumed.expiredCount).toBe(2);
    expect(resumed.expiredQuotationIds.sort()).toEqual([q2.quotation.id, q3.quotation.id].sort());
  });
});
