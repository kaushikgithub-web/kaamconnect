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
  AssignmentStatus,
  BookingStatus,
  CompletionRequestStatus,
  DocumentIngestionStatus,
  PhotoStage,
  PricingType,
  PrismaClient,
  ProviderAvailability,
  UserRole,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hashPassword } from "../src/utils/crypto";
import { generateAccessToken, signAdminAccessToken } from "../src/utils/jwt";

const execFileAsync = promisify(execFile);

// Minimal valid 1x1 PNG binary (>= 1024 bytes padded with trailing comment bytes)
function makeValidPngBuffer(): Buffer {
  const header = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  const padding = Buffer.alloc(1500, 0x41);
  return Buffer.concat([header, padding]);
}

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
  allowedDbs: string[]
): void {
  const parsed = new URL(connectionUrl);
  if (parsed.hostname.includes("neon.tech")) {
    throw new Error("SAFETY ABORT: Refusing to connect to neon.tech");
  }
  if (parsed.hostname !== "127.0.0.1") {
    throw new Error(`SAFETY ABORT: Host must be 127.0.0.1, got ${parsed.hostname}`);
  }
  if (Number(parsed.port) !== expectedPort) {
    throw new Error(`SAFETY ABORT: Port mismatch (${parsed.port} !== ${expectedPort})`);
  }
  const dbName = parsed.pathname.replace(/^\//, "");
  if (!allowedDbs.includes(dbName)) {
    throw new Error(`SAFETY ABORT: Unexpected database ${dbName}`);
  }
}

describe("Batch 2D-F: Real PostgreSQL 16.16 Booking Lifecycle, Evidence & Completion OTP Integration", () => {
  let pgServer: EmbeddedPostgres | null = null;
  let tempDataDir = "";
  let disposablePort = 0;

  const dbName = "kaamconnect_test_2df";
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
  let storageService: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let malwareScanner: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let completionDelivery: any;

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
  let tapServiceId = "";

  beforeAll(async () => {
    disposablePort = await findFreePort();
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-pg16-2df-"));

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
        REVOKE DELETE, TRUNCATE ON public."booking_completion_requests" FROM kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON public."booking_completion_challenges" FROM kaamconnect_api;
      `);
    } finally {
      await grantClient.end();
    }

    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = apiUrl;
    process.env.DATABASE_URL_UNPOOLED = apiUrl;
    process.env.SMS_PROVIDER = "mock";
    process.env.COMPLETION_OTP_SECRET_KEY = crypto.randomBytes(32).toString("hex");
    process.env.COMPLETION_OTP_EXPIRES_IN_MINUTES = "5";
    process.env.COMPLETION_OTP_RESEND_COOLDOWN_SECONDS = "60";
    process.env.COMPLETION_OTP_MAX_ATTEMPTS = "5";
    process.env.COMPLETION_OTP_MAX_RESENDS = "3";

    vi.resetModules();
    const prismaModule = await import("../src/lib/prisma");
    appPrisma = prismaModule.prisma;
    const storageModule = await import("../src/services/storage/storage.service");
    storageService = storageModule.storageService;
    const scannerModule = await import("../src/services/scanner/scanner.service");
    malwareScanner = scannerModule.malwareScanner;
    const deliveryModule = await import("../src/services/sms/completion-otp-delivery");
    completionDelivery = deliveryModule.mockCompletionOtpDeliveryProvider;
    const appModule = await import("../src/app");
    app = appModule.createApp();

    const pwHash = await hashPassword("StrongPass@2026!");

    // Admin
    const adminUser = await appPrisma.user.create({
      data: {
        email: "ops.2df@kaamconnect.in",
        passwordHash: pwHash,
        role: UserRole.ADMIN,
        status: UserStatus.ACTIVE,
        isEmailVerified: true,
        tokenVersion: 1,
      },
    });
    const adminProf = await appPrisma.adminProfile.create({
      data: {
        userId: adminUser.id,
        role: AdminRole.OPERATIONS_ADMIN,
        fullName: "Ops 2DF",
        department: "Operations",
        isTotpEnabled: true,
        twoFactorEnrolledAt: new Date(),
      },
    });
    const adminSess = await appPrisma.adminSession.create({
      data: {
        adminProfileId: adminProf.id,
        refreshTokenHash: crypto.randomBytes(32).toString("hex"),
        familyId: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    opsAdminToken = signAdminAccessToken({
      sub: adminUser.id,
      adminProfileId: adminProf.id,
      role: AdminRole.OPERATIONS_ADMIN,
      sessionId: adminSess.id,
      tokenVersion: 1,
      aal: "AAL2",
    });

    // Geography & Catalogue
    const hub = await appPrisma.cityHub.create({
      data: {
        slug: "lucknow",
        nameEn: "Lucknow",
        nameHi: "लखनऊ",
        state: "Uttar Pradesh",
        isActive: true,
      },
    });
    lucknowHubId = hub.id;

    const area = await appPrisma.serviceArea.create({
      data: {
        cityHubId: hub.id,
        localityNameEn: "Gomti Nagar",
        localityNameHi: "गोमती नगर",
        pincode: "226010",
        isActive: true,
      },
    });
    lucknowAreaId = area.id;

    const cat = await appPrisma.serviceCategory.create({
      data: {
        slug: "plumbing",
        nameEn: "Plumbing",
        nameHi: "प्लम्बिंग",
        iconName: "wrench",
        descriptionEn: "Plumbing",
        descriptionHi: "प्लम्बिंग",
        imageUrl: "https://cdn.kaamconnect.in/p.png",
        isActive: true,
      },
    });

    const svc = await appPrisma.service.create({
      data: {
        categoryId: cat.id,
        slug: "tap-repair",
        nameEn: "Tap Repair",
        nameHi: "नल मरम्मत",
        descriptionEn: "Fix tap",
        price: 299,
        pricingType: PricingType.FIXED,
        isActive: true,
      },
    });
    tapServiceId = svc.id;

    // Customers
    const c1 = await appPrisma.user.create({
      data: {
        phone: "9333333331",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
        customerProfile: { create: { fullName: "Customer One" } },
      },
    });
    customer1Id = c1.id;
    customer1Token = generateAccessToken({
      sub: c1.id,
      role: UserRole.CUSTOMER,
      sessionId: crypto.randomUUID(),
      tokenVersion: 1,
    });

    const c2 = await appPrisma.user.create({
      data: {
        phone: "9333333332",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
        customerProfile: { create: { fullName: "Customer Two" } },
      },
    });
    customer2Token = generateAccessToken({
      sub: c2.id,
      role: UserRole.CUSTOMER,
      sessionId: crypto.randomUUID(),
      tokenVersion: 1,
    });

    // Providers
    const createProv = async (phone: string, fullName: string) => {
      const u = await appPrisma.user.create({
        data: {
          phone,
          role: UserRole.PROVIDER,
          status: UserStatus.ACTIVE,
          isPhoneVerified: true,
        },
      });
      const p = await appPrisma.providerProfile.create({
        data: {
          userId: u.id,
          fullName,
          tradeCategory: "PLUMBING",
          tradeCategoryHi: "प्लम्बर",
          emergencyPhone: "9888877777",
          verificationStatus: VerificationStatus.VERIFIED,
          availability: ProviderAvailability.ONLINE,
        },
      });
      await appPrisma.providerService.create({
        data: { providerId: p.id, serviceId: tapServiceId, isActive: true },
      });
      await appPrisma.providerServiceArea.create({
        data: { providerId: p.id, serviceAreaId: lucknowAreaId, isPrimary: true },
      });
      const token = generateAccessToken({
        sub: u.id,
        role: UserRole.PROVIDER,
        sessionId: crypto.randomUUID(),
        tokenVersion: 1,
      });
      return { id: p.id, token };
    };

    const p1 = await createProv("9444444441", "Provider One");
    provider1Id = p1.id;
    provider1Token = p1.token;

    const p2 = await createProv("9444444442", "Provider Two");
    provider2Id = p2.id;
    provider2Token = p2.token;
  }, 60000);

  afterAll(async () => {
    try {
      if (appPrisma) await appPrisma.$disconnect();
    } catch {
      // ignore
    }
    try {
      if (pgServer) await pgServer.stop();
    } catch {
      // ignore
    }
    if (tempDataDir && fs.existsSync(tempDataDir)) {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
  });

  async function createAndAssignBooking(providerId: string) {
    const booking = await appPrisma.booking.create({
      data: {
        bookingReference: `KC-2DF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        customerId: customer1Id,
        serviceId: tapServiceId,
        cityHubId: lucknowHubId,
        serviceAreaId: lucknowAreaId,
        status: BookingStatus.REQUESTED,
        serviceNameSnapshotEn: "Tap Repair",
        pricingTypeSnapshot: PricingType.FIXED,
        unitSnapshot: "per job",
        scheduledDate: new Date("2026-12-10"),
        scheduledTimeSlot: "10:00-12:00",
        addressHouseNo: "A-1",
        addressStreet: "Vibhuti Khand",
        addressArea: "Gomti Nagar",
        addressPincode: "226010",
        baseAmount: 299,
        totalAmount: 299,
        customerPhone: "9333333331",
        startOtpHash: "s-hash",
        endOtpHash: "e-hash",
      },
    });

    const assignRes = await request(app)
      .post(`/api/v1/admin/bookings/${booking.id}/assign-provider`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ providerId });
    expect(assignRes.status).toBe(200);
    return booking.id;
  }

  it("1. Provider Acceptance & Rejection: enforces ownership, concurrency, and preserves rejection history", async () => {
    const bookingId = await createAndAssignBooking(provider1Id);

    // Wrong provider cannot accept
    const wrongAccept = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/accept`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({});
    expect(wrongAccept.status).toBe(403);

    // Concurrent acceptance by provider1: only 1 succeeds, 1 fails with 409
    const [a1, a2] = await Promise.all([
      request(app)
        .post(`/api/v1/providers/bookings/${bookingId}/accept`)
        .set("Authorization", `Bearer ${provider1Token}`)
        .send({}),
      request(app)
        .post(`/api/v1/providers/bookings/${bookingId}/accept`)
        .set("Authorization", `Bearer ${provider1Token}`)
        .send({}),
    ]);
    expect([a1.status, a2.status].sort()).toEqual([200, 409]);

    // Accepted assignment cannot be rejected afterward
    const rejectAfterAccept = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/reject`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ reason: "Trying to reject after acceptance" });
    expect(rejectAfterAccept.status).toBe(409);

    // Separate booking: reject with mandatory reason
    const booking2Id = await createAndAssignBooking(provider2Id);
    const rejRes = await request(app)
      .post(`/api/v1/providers/bookings/${booking2Id}/reject`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({ reason: "Provider unavailable due to family emergency" });
    expect(rejRes.status).toBe(200);
    expect(rejRes.body.data.booking.status).toBe(BookingStatus.PROVIDER_REJECTED);
    expect(rejRes.body.data.booking.providerId).toBeNull();
    expect(rejRes.body.data.assignment.status).toBe(AssignmentStatus.REJECTED);
  });

  it("2. Lifecycle Progression, Private Evidence & Completion Request: enforces order, malware scan & no duplicates", async () => {
    const bookingId = await createAndAssignBooking(provider1Id);

    // Cannot start before accept
    const prematureStart = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/start`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({});
    expect(prematureStart.status).toBe(409);

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/accept`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);

    // Cannot request completion before starting work
    const prematureCompletion = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        summary: "Trying to complete before start",
        evidencePhotoIds: [crypto.randomUUID()],
      });
    expect(prematureCompletion.status).toBe(409);

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/on-the-way`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ note: "Leaving for Gomti Nagar" })
      .expect(200);

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/start`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ note: "Arrived and starting tap repair" })
      .expect(200);

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/progress`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ description: "Replaced worn-out ceramic cartridge" })
      .expect(200);

    // Request evidence upload intent (UPLOAD_PENDING)
    const pngBuf = makeValidPngBuffer();
    const intentRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        stage: PhotoStage.AFTER_SERVICE,
        mimeType: "image/png",
        fileSizeBytes: pngBuf.length,
        caption: "Repaired tap photo",
      });
    expect(intentRes.status).toBe(201);
    const photoId = intentRes.body.data.photo.id;

    // Cannot submit completion with unscanned UPLOAD_PENDING photo
    const unscannedComp = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        summary: "Tap repaired and tested with zero leaks",
        evidencePhotoIds: [photoId],
      });
    expect(unscannedComp.status).toBe(409);
    expect(unscannedComp.body.error.code).toBe("EVIDENCE_NOT_CLEAN");

    // Put object into private storage & confirm scan -> CLEAN
    const photoRecord = await appPrisma.bookingPhoto.findUnique({ where: { id: photoId } });
    await storageService.putObject(photoRecord!.storageKey!, pngBuf, "image/png");

    const confirmUploadRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/${photoId}/confirm`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({});
    expect(confirmUploadRes.status).toBe(200);
    expect(confirmUploadRes.body.data.ingestionStatus).toBe(DocumentIngestionStatus.CLEAN);

    // Submit completion request
    const compRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        summary: "Tap repaired and tested with zero leaks",
        workNotes: "Replaced spindle and washer",
        evidencePhotoIds: [photoId],
      });
    expect(compRes.status).toBe(201);
    expect(compRes.body.data.booking.status).toBe(BookingStatus.COMPLETION_REQUESTED);
    expect(compRes.body.data.otp).toBeUndefined();

    // Duplicate completion request rejected
    const dupComp = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        summary: "Duplicate completion request",
        evidencePhotoIds: [photoId],
      });
    expect(dupComp.status).toBe(409);
  });

  it("3. Completion OTP Security, Concurrency, Ownership & Atomic Customer Confirmation", async () => {
    const bookingId = await createAndAssignBooking(provider1Id);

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

    const pngBuf = makeValidPngBuffer();
    const intentRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        stage: PhotoStage.AFTER_SERVICE,
        mimeType: "image/png",
        fileSizeBytes: pngBuf.length,
      })
      .expect(201);
    const photoId = intentRes.body.data.photo.id;
    const photoRecord = await appPrisma.bookingPhoto.findUnique({ where: { id: photoId } });
    await storageService.putObject(photoRecord!.storageKey!, pngBuf, "image/png");
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/${photoId}/confirm`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        summary: "Work completed cleanly",
        evidencePhotoIds: [photoId],
      })
      .expect(201);

    // Other customer cannot view or confirm
    const otherCustRead = await request(app)
      .get(`/api/v1/customers/bookings/${bookingId}`)
      .set("Authorization", `Bearer ${customer2Token}`);
    expect(otherCustRead.status).toBe(403);

    const otherCustConfirm = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
      .set("Authorization", `Bearer ${customer2Token}`)
      .send({ otp: "123456" });
    expect(otherCustConfirm.status).toBe(403);

    // Customer1 can view booking & CLEAN evidence view URL without storageKey/OTP leakage
    const custView = await request(app)
      .get(`/api/v1/customers/bookings/${bookingId}`)
      .set("Authorization", `Bearer ${customer1Token}`);
    expect(custView.status).toBe(200);
    expect(custView.body.data.activeCompletionChallenge).toBeTruthy();
    expect(custView.body.data.activeCompletionChallenge.otpHash).toBeUndefined();

    const evidenceView = await request(app)
      .get(`/api/v1/customers/bookings/${bookingId}/evidence/${photoId}/view`)
      .set("Authorization", `Bearer ${customer1Token}`);
    expect(evidenceView.status).toBe(200);
    expect(evidenceView.body.data.viewUrl).toBeTruthy();

    // Resend cooldown enforced
    const cooldownRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/completion-otp`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({});
    expect(cooldownRes.status).toBe(429);
    expect(cooldownRes.body.error.code).toBe("OTP_RESEND_COOLDOWN");

    // 5 invalid attempts exhaust & invalidate the challenge
    for (let i = 1; i <= 4; i++) {
      const badOtp = await request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({ otp: "000000" });
      expect(badOtp.status).toBe(400);
      expect(badOtp.body.error.code).toBe("COMPLETION_OTP_INVALID");
    }

    const fifthBadOtp = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ otp: "000000" });
    expect(fifthBadOtp.status).toBe(429);
    expect(fifthBadOtp.body.error.code).toBe("OTP_MAX_ATTEMPTS_EXCEEDED");

    // Rewind lastSentAt to test requesting a fresh OTP after exhaustion, then test expired OTP
    await appPrisma.bookingCompletionChallenge.updateMany({
      where: { bookingId },
      data: { lastSentAt: new Date(Date.now() - 120_000) },
    });

    const freshOtpRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/completion-otp`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({});
    expect(freshOtpRes.status).toBe(200);
    const validOtp = completionDelivery.getLatestOtpForBooking(bookingId);
    expect(validOtp).toMatch(/^\d{6}$/);

    // Concurrent verification with the SAME valid OTP: only 1 succeeds!
    const [c1, c2] = await Promise.all([
      request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({ otp: validOtp }),
      request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({ otp: validOtp }),
    ]);
    expect([c1.status, c2.status].sort()).toEqual([200, 409]);

    const finalBooking = await appPrisma.booking.findUnique({ where: { id: bookingId } });
    expect(finalBooking?.status).toBe(BookingStatus.WORK_COMPLETED);
    expect(finalBooking?.isEndOtpVerified).toBe(true);
    expect(finalBooking?.completedAt).toBeTruthy();

    const finalReq = await appPrisma.bookingCompletionRequest.findFirst({
      where: { bookingId },
    });
    expect(finalReq?.status).toBe(CompletionRequestStatus.CONFIRMED);

    // Completed booking cannot be cancelled
    const cancelCompleted = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/cancel`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ reason: "Trying to cancel completed job" });
    expect(cancelCompleted.status).toBe(409);
  });

  it("4. Cancellation & Expired OTP Safeguards", async () => {
    const bookingId = await createAndAssignBooking(provider1Id);

    const cancelRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/cancel`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ reason: "Plans changed for today" });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.booking.status).toBe(BookingStatus.CANCELLED);

    // Cancelled booking cannot be accepted or started
    const acceptCancelled = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/accept`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({});
    expect(acceptCancelled.status).toBe(409);

    // Expired OTP cannot complete a booking
    const booking2Id = await createAndAssignBooking(provider1Id);
    await request(app)
      .post(`/api/v1/providers/bookings/${booking2Id}/accept`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);
    await request(app)
      .post(`/api/v1/providers/bookings/${booking2Id}/start`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);

    const pngBuf = makeValidPngBuffer();
    const intentRes = await request(app)
      .post(`/api/v1/providers/bookings/${booking2Id}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        stage: PhotoStage.AFTER_SERVICE,
        mimeType: "image/png",
        fileSizeBytes: pngBuf.length,
      })
      .expect(201);
    const photoId = intentRes.body.data.photo.id;
    const photoRecord = await appPrisma.bookingPhoto.findUnique({ where: { id: photoId } });
    await storageService.putObject(photoRecord!.storageKey!, pngBuf, "image/png");
    await request(app)
      .post(`/api/v1/providers/bookings/${booking2Id}/evidence/${photoId}/confirm`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);
    await request(app)
      .post(`/api/v1/providers/bookings/${booking2Id}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ summary: "Completed work", evidencePhotoIds: [photoId] })
      .expect(201);

    const otp2 = completionDelivery.getLatestOtpForBooking(booking2Id);
    await appPrisma.bookingCompletionChallenge.updateMany({
      where: { bookingId: booking2Id },
      data: { expiresAt: new Date(Date.now() - 10_000) },
    });

    const expiredRes = await request(app)
      .post(`/api/v1/customers/bookings/${booking2Id}/confirm-completion`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ otp: otp2 });
    expect(expiredRes.status).toBe(400);
    expect(expiredRes.body.error.code).toBe("COMPLETION_OTP_INVALID");
  });

  it("5. Provider Ownership & Reassignment: blocks previous provider from mutations and private evidence", async () => {
    const bookingId = await createAndAssignBooking(provider1Id);

    // Reassign to provider2 before acceptance
    await request(app)
      .post(`/api/v1/admin/bookings/${bookingId}/assign-provider`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        providerId: provider2Id,
        isReassignment: true,
        reason: "Reassigning job to closer technician",
      })
      .expect(200);

    // Provider2 accepts, starts, and uploads + confirms CLEAN evidence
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

    const pngBuf = makeValidPngBuffer();
    const intentRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({
        stage: PhotoStage.AFTER_SERVICE,
        mimeType: "image/png",
        fileSizeBytes: pngBuf.length,
      })
      .expect(201);
    const photoId = intentRes.body.data.photo.id;
    const photoRecord = await appPrisma.bookingPhoto.findUnique({ where: { id: photoId } });
    await storageService.putObject(photoRecord!.storageKey!, pngBuf, "image/png");
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/${photoId}/confirm`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({})
      .expect(200);

    // Previous provider (provider1) retains historical read on booking/timeline without current evidence
    const prevDetail = await request(app)
      .get(`/api/v1/providers/bookings/${bookingId}`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .expect(200);
    expect(prevDetail.body.data.isCurrentAssignee).toBe(false);
    expect(prevDetail.body.data.evidencePhotos).toEqual([]);
    expect(prevDetail.body.data.latestCompletionRequest).toBeNull();

    // Previous provider (provider1) is blocked from ALL mutations and private evidence access
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/start`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(403);

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/progress`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ description: "Unauthorized progress update" })
      .expect(403);

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        stage: PhotoStage.AFTER_SERVICE,
        mimeType: "image/png",
        fileSizeBytes: pngBuf.length,
      })
      .expect(403);

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/${photoId}/confirm`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(403);

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ summary: "Unauthorized completion", evidencePhotoIds: [photoId] })
      .expect(403);

    await request(app)
      .get(`/api/v1/providers/bookings/${bookingId}/evidence/${photoId}/view`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .expect(403);

    // Current accepted provider (provider2) retains legitimate evidence access
    const p2View = await request(app)
      .get(`/api/v1/providers/bookings/${bookingId}/evidence/${photoId}/view`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .expect(200);
    expect(p2View.body.data.viewUrl).toBeTruthy();
  });

  it("6. OTP Delivery Failure, Retry, Concurrent Resend & Previous-OTP Invalidation", async () => {
    const bookingId = await createAndAssignBooking(provider1Id);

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

    const pngBuf = makeValidPngBuffer();
    const intentRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        stage: PhotoStage.AFTER_SERVICE,
        mimeType: "image/png",
        fileSizeBytes: pngBuf.length,
      })
      .expect(201);
    const photoId = intentRes.body.data.photo.id;
    const photoRecord = await appPrisma.bookingPhoto.findUnique({ where: { id: photoId } });
    await storageService.putObject(photoRecord!.storageKey!, pngBuf, "image/png");
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/${photoId}/confirm`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);

    // Simulate SMS delivery failure during completion request
    const failSpy = vi
      .spyOn(completionDelivery, "sendCompletionOtp")
      .mockRejectedValueOnce(new Error("Simulated SMS gateway outage"));

    const compRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ summary: "Work completed cleanly", evidencePhotoIds: [photoId] })
      .expect(201);
    expect(compRes.body.data.booking.status).toBe(BookingStatus.COMPLETION_REQUESTED);
    expect(compRes.body.data.otpDelivery.delivered).toBe(false);
    failSpy.mockRestore();

    // Customer recovers via resend
    await appPrisma.bookingCompletionChallenge.updateMany({
      where: { bookingId },
      data: { lastSentAt: new Date(Date.now() - 120_000) },
    });

    await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/completion-otp`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({})
      .expect(200);
    const otpA = completionDelivery.getLatestOtpForBooking(bookingId);
    expect(otpA).toMatch(/^\d{6}$/);

    // Concurrent resend requests: serialized by FOR UPDATE, only 1 succeeds, 1 hits 429 cooldown
    await appPrisma.bookingCompletionChallenge.updateMany({
      where: { bookingId },
      data: { lastSentAt: new Date(Date.now() - 120_000) },
    });
    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/completion-otp`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({}),
      request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/completion-otp`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({}),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 429]);

    const activeChallenges = await appPrisma.bookingCompletionChallenge.count({
      where: { bookingId, consumedAt: null, isInvalidated: false },
    });
    expect(activeChallenges).toBe(1);

    const otpB = completionDelivery.getLatestOtpForBooking(bookingId);
    expect(otpB).toMatch(/^\d{6}$/);

    // Previous OTP (otpA) is invalidated and rejected
    if (otpA !== otpB) {
      await request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({ otp: otpA })
        .expect(400);
    }

    await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ otp: otpB })
      .expect(200);
  });

  it("7. Evidence Verification: rejects spoofed magic bytes, checksum mismatch, malware & deleted/unconfirmed files", async () => {
    const bookingId = await createAndAssignBooking(provider1Id);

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

    // 7a. Spoofed magic bytes
    const spoofBuf = Buffer.from("NOT_A_PNG_" + "x".repeat(1500));
    const spoofIntent = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        stage: PhotoStage.AFTER_SERVICE,
        mimeType: "image/png",
        fileSizeBytes: spoofBuf.length,
      })
      .expect(201);
    const spoofPhotoId = spoofIntent.body.data.photo.id;
    const spoofPhoto = await appPrisma.bookingPhoto.findUnique({ where: { id: spoofPhotoId } });
    await storageService.putObject(spoofPhoto!.storageKey!, spoofBuf, "image/png");

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/${spoofPhotoId}/confirm`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(400);

    const spoofAfter = await appPrisma.bookingPhoto.findUnique({ where: { id: spoofPhotoId } });
    expect(spoofAfter?.ingestionStatus).toBe(DocumentIngestionStatus.REJECTED);

    await request(app)
      .get(`/api/v1/customers/bookings/${bookingId}/evidence/${spoofPhotoId}/view`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .expect(409);

    // 7b. Mismatched SHA-256 checksum
    const pngBuf = makeValidPngBuffer();
    const shaIntent = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        stage: PhotoStage.AFTER_SERVICE,
        mimeType: "image/png",
        fileSizeBytes: pngBuf.length,
      })
      .expect(201);
    const shaPhotoId = shaIntent.body.data.photo.id;
    const shaPhoto = await appPrisma.bookingPhoto.findUnique({ where: { id: shaPhotoId } });
    await storageService.putObject(shaPhoto!.storageKey!, pngBuf, "image/png");

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/${shaPhotoId}/confirm`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ checksumSha256: "0".repeat(64) })
      .expect(400);

    // 7c. Malware detection
    const malIntent = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        stage: PhotoStage.AFTER_SERVICE,
        mimeType: "image/png",
        fileSizeBytes: pngBuf.length,
      })
      .expect(201);
    const malPhotoId = malIntent.body.data.photo.id;
    const malPhoto = await appPrisma.bookingPhoto.findUnique({ where: { id: malPhotoId } });
    await storageService.putObject(malPhoto!.storageKey!, pngBuf, "image/png");

    const scanSpy = vi.spyOn(malwareScanner, "scanBuffer").mockResolvedValueOnce({
      status: "INFECTED",
      isClean: false,
      virusName: "Eicar-Test-Signature",
      scannedAt: new Date(),
    });
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/${malPhotoId}/confirm`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(422);
    scanSpy.mockRestore();

    const malAfter = await appPrisma.bookingPhoto.findUnique({ where: { id: malPhotoId } });
    expect(malAfter?.ingestionStatus).toBe(DocumentIngestionStatus.REJECTED);

    // 7d. Soft-deleted CLEAN photo is inaccessible
    const okIntent = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        stage: PhotoStage.AFTER_SERVICE,
        mimeType: "image/png",
        fileSizeBytes: pngBuf.length,
      })
      .expect(201);
    const okPhotoId = okIntent.body.data.photo.id;
    const okPhoto = await appPrisma.bookingPhoto.findUnique({ where: { id: okPhotoId } });
    await storageService.putObject(okPhoto!.storageKey!, pngBuf, "image/png");
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/${okPhotoId}/confirm`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);

    await appPrisma.bookingPhoto.update({
      where: { id: okPhotoId },
      data: { deletedAt: new Date() },
    });
    await request(app)
      .get(`/api/v1/customers/bookings/${bookingId}/evidence/${okPhotoId}/view`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .expect(404);
  });

  it("8. Cancellation vs Completion Concurrency: guarantees single deterministic terminal outcome", async () => {
    const bookingId = await createAndAssignBooking(provider1Id);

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

    const pngBuf = makeValidPngBuffer();
    const intentRes = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        stage: PhotoStage.AFTER_SERVICE,
        mimeType: "image/png",
        fileSizeBytes: pngBuf.length,
      })
      .expect(201);
    const photoId = intentRes.body.data.photo.id;
    const photoRecord = await appPrisma.bookingPhoto.findUnique({ where: { id: photoId } });
    await storageService.putObject(photoRecord!.storageKey!, pngBuf, "image/png");
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/${photoId}/confirm`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ summary: "Work completed cleanly", evidencePhotoIds: [photoId] })
      .expect(201);

    const otp = completionDelivery.getLatestOtpForBooking(bookingId);

    // Concurrent cancel vs confirm-completion
    const [cancelRes, confirmRes] = await Promise.all([
      request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/cancel`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({ reason: "Late cancellation attempt" }),
      request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({ otp }),
    ]);

    expect(confirmRes.status).toBe(200);
    expect(cancelRes.status).toBe(409);

    const finalBooking = await appPrisma.booking.findUnique({ where: { id: bookingId } });
    expect(finalBooking?.status).toBe(BookingStatus.WORK_COMPLETED);

    const latestHistory = await appPrisma.bookingStatusHistory.findFirst({
      where: { bookingId },
      orderBy: { createdAt: "desc" },
    });
    expect(latestHistory?.toStatus).toBe(BookingStatus.WORK_COMPLETED);

    // Completion after cancellation is rejected
    const cancelledBookingId = await createAndAssignBooking(provider1Id);
    await request(app)
      .post(`/api/v1/customers/bookings/${cancelledBookingId}/cancel`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ reason: "Customer cancelled prior to start" })
      .expect(200);

    await request(app)
      .post(`/api/v1/customers/bookings/${cancelledBookingId}/confirm-completion`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ otp: "123456" })
      .expect(409);
  });
});
