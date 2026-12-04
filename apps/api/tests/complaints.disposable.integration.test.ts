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
  ComplaintCategory,
  ComplaintResolutionType,
  ComplaintStatus,
  ComplaintVisibility,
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

describe("Batch 2D-G: Real PostgreSQL 16.16 Complaints, Disputes, Evidence & Reopening Integration", () => {
  let pgServer: EmbeddedPostgres | null = null;
  let tempDataDir = "";
  let disposablePort = 0;

  const dbName = "kaamconnect_test_2dg";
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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let adminAuditModule: any;

  let opsAdminUserId = "";
  let opsAdminToken = "";
  let supportAdminToken = "";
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
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-pg16-2dg-"));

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
      `);
    } finally {
      await grantClient.end();
    }

    process.env.NODE_ENV = "test";
    process.env.RATE_LIMIT_MAX = "1000";
    process.env.DATABASE_URL = apiUrl;
    process.env.DATABASE_URL_UNPOOLED = apiUrl;
    process.env.SMS_PROVIDER = "mock";
    process.env.COMPLETION_OTP_SECRET_KEY = crypto.randomBytes(32).toString("hex");
    process.env.COMPLAINT_SUBMISSION_WINDOW_DAYS = "14";

    vi.resetModules();
    const prismaModule = await import("../src/lib/prisma");
    appPrisma = prismaModule.prisma;
    const storageModule = await import("../src/services/storage/storage.service");
    storageService = storageModule.storageService;
    const scannerModule = await import("../src/services/scanner/scanner.service");
    malwareScanner = scannerModule.malwareScanner;
    const deliveryModule = await import("../src/services/sms/completion-otp-delivery");
    completionDelivery = deliveryModule.mockCompletionOtpDeliveryProvider;
    adminAuditModule = await import("../src/services/admin-audit.service");
    const appModule = await import("../src/app");
    app = appModule.createApp();

    const pwHash = await hashPassword("StrongPass@2026!");

    const createAdmin = async (email: string, fullName: string, role: AdminRole) => {
      const u = await appPrisma.user.create({
        data: {
          email,
          passwordHash: pwHash,
          role: UserRole.ADMIN,
          status: UserStatus.ACTIVE,
          isEmailVerified: true,
          tokenVersion: 1,
        },
      });
      const p = await appPrisma.adminProfile.create({
        data: {
          userId: u.id,
          role,
          fullName,
          department: "Operations",
          isTotpEnabled: true,
          twoFactorEnrolledAt: new Date(),
        },
      });
      const s = await appPrisma.adminSession.create({
        data: {
          adminProfileId: p.id,
          refreshTokenHash: crypto.randomBytes(32).toString("hex"),
          familyId: crypto.randomUUID(),
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
      const token = signAdminAccessToken({
        sub: u.id,
        adminProfileId: p.id,
        role,
        sessionId: s.id,
        tokenVersion: 1,
        aal: "AAL2",
      });
      return { userId: u.id, token };
    };

    const ops = await createAdmin("ops.2dg@kaamconnect.in", "Ops 2DG", AdminRole.OPERATIONS_ADMIN);
    opsAdminUserId = ops.userId;
    opsAdminToken = ops.token;

    const sup = await createAdmin("sup.2dg@kaamconnect.in", "Support 2DG", AdminRole.SUPPORT_ADMIN);
    supportAdminToken = sup.token;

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

    const c1 = await appPrisma.user.create({
      data: {
        phone: "9555555551",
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
        phone: "9555555552",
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

    const p1 = await createProv("9666666661", "Provider One");
    provider1Id = p1.id;
    provider1Token = p1.token;

    const p2 = await createProv("9666666662", "Provider Two");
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

  async function createCompletedBooking(completedAt: Date = new Date()) {
    const booking = await appPrisma.booking.create({
      data: {
        bookingReference: `KC-2DG-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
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
        customerPhone: "9555555551",
        startOtpHash: "s-hash",
        endOtpHash: "e-hash",
      },
    });

    await request(app)
      .post(`/api/v1/admin/bookings/${booking.id}/assign-provider`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ providerId: provider1Id })
      .expect(200);

    await request(app)
      .post(`/api/v1/providers/bookings/${booking.id}/accept`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);

    await request(app)
      .post(`/api/v1/providers/bookings/${booking.id}/start`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);

    const pngBuf = makeValidPngBuffer();
    const intent = await request(app)
      .post(`/api/v1/providers/bookings/${booking.id}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({
        stage: PhotoStage.AFTER_SERVICE,
        mimeType: "image/png",
        fileSizeBytes: pngBuf.length,
      })
      .expect(201);
    const photoId = intent.body.data.photo.id;
    const photo = await appPrisma.bookingPhoto.findUnique({ where: { id: photoId } });
    await storageService.putObject(photo!.storageKey!, pngBuf, "image/png");
    await request(app)
      .post(`/api/v1/providers/bookings/${booking.id}/evidence/${photoId}/confirm`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(200);

    await request(app)
      .post(`/api/v1/providers/bookings/${booking.id}/completion-request`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ summary: "Initial work completed", evidencePhotoIds: [photoId] })
      .expect(201);

    const otp = completionDelivery.getLatestOtpForBooking(booking.id);
    await request(app)
      .post(`/api/v1/customers/bookings/${booking.id}/confirm-completion`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ otp })
      .expect(200);

    if (completedAt.getTime() < Date.now() - 60_000) {
      await appPrisma.booking.update({
        where: { id: booking.id },
        data: { completedAt },
      });
    }

    return booking.id;
  }

  it("1. Customer Complaint Creation: enforces eligibility, window, ownership & concurrent duplicate guard", async () => {
    // Non-completed booking rejected
    const pendingBooking = await appPrisma.booking.create({
      data: {
        bookingReference: `KC-PEND-${Date.now()}`,
        customerId: customer1Id,
        serviceId: tapServiceId,
        cityHubId: lucknowHubId,
        serviceAreaId: lucknowAreaId,
        status: BookingStatus.REQUESTED,
        serviceNameSnapshotEn: "Tap Repair",
        pricingTypeSnapshot: PricingType.FIXED,
        unitSnapshot: "per job",
        scheduledDate: new Date("2026-12-12"),
        scheduledTimeSlot: "10:00-12:00",
        addressHouseNo: "A-2",
        addressStreet: "Vibhuti Khand",
        addressArea: "Gomti Nagar",
        addressPincode: "226010",
        baseAmount: 299,
        totalAmount: 299,
        customerPhone: "9555555551",
        startOtpHash: "s",
        endOtpHash: "e",
      },
    });

    await request(app)
      .post(`/api/v1/customers/bookings/${pendingBooking.id}/complaints`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: ComplaintCategory.WORK_QUALITY,
        description: "Attempting complaint on non-completed booking",
      })
      .expect(409);

    // Expired submission window rejected
    const oldBookingId = await createCompletedBooking(
      new Date(Date.now() - 20 * 24 * 60 * 60 * 1000)
    );
    await request(app)
      .post(`/api/v1/customers/bookings/${oldBookingId}/complaints`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: ComplaintCategory.WORK_QUALITY,
        description: "Complaint submitted after 14-day window",
      })
      .expect(409);

    // Eligible booking: other customer rejected (403)
    const bookingId = await createCompletedBooking();
    await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/complaints`)
      .set("Authorization", `Bearer ${customer2Token}`)
      .send({
        category: ComplaintCategory.WORK_QUALITY,
        description: "Unauthorized customer complaint attempt",
      })
      .expect(403);

    // Concurrent complaint creation: only 1 succeeds (201), 1 fails (409)
    const [c1, c2] = await Promise.all([
      request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/complaints`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          category: ComplaintCategory.WORK_QUALITY,
          description: "Tap still drips slightly after repair",
        }),
      request(app)
        .post(`/api/v1/customers/bookings/${bookingId}/complaints`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          category: ComplaintCategory.WORK_QUALITY,
          description: "Concurrent duplicate complaint attempt",
        }),
    ]);
    expect([c1.status, c2.status].sort()).toEqual([201, 409]);

    const complaintId = c1.status === 201 ? c1.body.data.id : c2.body.data.id;

    // Booking status remains WORK_COMPLETED (not auto-reopened)
    const persistedBooking = await appPrisma.booking.findUnique({ where: { id: bookingId } });
    expect(persistedBooking?.status).toBe(BookingStatus.WORK_COMPLETED);

    // Other customer cannot view complaint
    await request(app)
      .get(`/api/v1/customers/complaints/${complaintId}`)
      .set("Authorization", `Bearer ${customer2Token}`)
      .expect(403);
  });

  it("2. Provider Isolation & Visibility Separation: hides ADMIN_ONLY notes from customer & provider", async () => {
    const bookingId = await createCompletedBooking();
    const createRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/complaints`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: ComplaintCategory.DAMAGE_OR_LOSS,
        description: "Sink tile chipped during wrench tightening",
      })
      .expect(201);
    const complaintId = createRes.body.data.id;

    // Unrelated provider2 cannot access complaint
    await request(app)
      .get(`/api/v1/providers/complaints/${complaintId}`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .expect(403);

    await request(app)
      .post(`/api/v1/providers/complaints/${complaintId}/responses`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({ message: "Unauthorized provider response" })
      .expect(403);

    // Admin adds internal note (ADMIN_ONLY)
    await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/notes`)
      .set("Authorization", `Bearer ${supportAdminToken}`)
      .send({ note: "INTERNAL_SECRET_NOTE: Check provider prior history" })
      .expect(201);

    // Assigned provider1 can view and respond
    await request(app)
      .get(`/api/v1/providers/complaints/${complaintId}`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .expect(200);

    await request(app)
      .post(`/api/v1/providers/complaints/${complaintId}/responses`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ message: "Tile hairline crack was pre-existing before service" })
      .expect(201);

    // Customer & Provider timelines MUST NOT contain ADMIN_ONLY note
    const custTimeline = await request(app)
      .get(`/api/v1/customers/complaints/${complaintId}/timeline`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .expect(200);
    expect(
      custTimeline.body.data.some((a: { visibility: ComplaintVisibility }) => a.visibility === ComplaintVisibility.ADMIN_ONLY)
    ).toBe(false);

    const provTimeline = await request(app)
      .get(`/api/v1/providers/complaints/${complaintId}/timeline`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .expect(200);
    expect(
      provTimeline.body.data.some((a: { visibility: ComplaintVisibility }) => a.visibility === ComplaintVisibility.ADMIN_ONLY)
    ).toBe(false);

    // Admin timeline DOES include ADMIN_ONLY note
    const adminTimeline = await request(app)
      .get(`/api/v1/admin/complaints/${complaintId}/timeline`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .expect(200);
    expect(
      adminTimeline.body.data.some((a: { visibility: ComplaintVisibility }) => a.visibility === ComplaintVisibility.ADMIN_ONLY)
    ).toBe(true);
  });

  it("3. Complaint Evidence: validates magic bytes, malware scanning, CLEAN-only viewing & cross-case isolation", async () => {
    const bookingId = await createCompletedBooking();
    const createRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/complaints`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: ComplaintCategory.WORK_QUALITY,
        description: "Leaking pipe joint photo attached",
      })
      .expect(201);
    const complaintId = createRes.body.data.id;

    // Valid PNG upload & confirmation
    const pngBuf = makeValidPngBuffer();
    const intentRes = await request(app)
      .post(`/api/v1/customers/complaints/${complaintId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ mimeType: "image/png", fileSizeBytes: pngBuf.length, caption: "Pipe leak" })
      .expect(201);
    const evidenceId = intentRes.body.data.evidence.id;

    // Unconfirmed evidence cannot be viewed
    await request(app)
      .get(`/api/v1/customers/complaints/${complaintId}/evidence/${evidenceId}/view`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .expect(409);

    const evRecord = await appPrisma.complaintEvidence.findUnique({ where: { id: evidenceId } });
    await storageService.putObject(evRecord!.storageKey, pngBuf, "image/png");

    await request(app)
      .post(`/api/v1/customers/complaints/${complaintId}/evidence/${evidenceId}/confirm`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({})
      .expect(200);

    // Customer, assigned provider1, and admin can view CLEAN evidence
    const cView = await request(app)
      .get(`/api/v1/customers/complaints/${complaintId}/evidence/${evidenceId}/view`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .expect(200);
    expect(cView.body.data.viewUrl).toBeTruthy();

    await request(app)
      .get(`/api/v1/providers/complaints/${complaintId}/evidence/${evidenceId}/view`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .expect(200);

    await request(app)
      .get(`/api/v1/admin/complaints/${complaintId}/evidence/${evidenceId}/view`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .expect(200);

    // Unrelated customer & provider denied
    await request(app)
      .get(`/api/v1/customers/complaints/${complaintId}/evidence/${evidenceId}/view`)
      .set("Authorization", `Bearer ${customer2Token}`)
      .expect(403);
    await request(app)
      .get(`/api/v1/providers/complaints/${complaintId}/evidence/${evidenceId}/view`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .expect(403);

    // Malware upload marked REJECTED
    const malIntent = await request(app)
      .post(`/api/v1/customers/complaints/${complaintId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ mimeType: "image/png", fileSizeBytes: pngBuf.length })
      .expect(201);
    const malId = malIntent.body.data.evidence.id;
    const malRec = await appPrisma.complaintEvidence.findUnique({ where: { id: malId } });
    await storageService.putObject(malRec!.storageKey, pngBuf, "image/png");

    const scanSpy = vi.spyOn(malwareScanner, "scanBuffer").mockResolvedValueOnce({
      status: "INFECTED",
      isClean: false,
      virusName: "Eicar-Test-Signature",
      scannedAt: new Date(),
    });
    await request(app)
      .post(`/api/v1/customers/complaints/${complaintId}/evidence/${malId}/confirm`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({})
      .expect(422);
    scanSpy.mockRestore();

    const malAfter = await appPrisma.complaintEvidence.findUnique({ where: { id: malId } });
    expect(malAfter?.ingestionStatus).toBe(DocumentIngestionStatus.REJECTED);
  });

  it("4. Admin Investigation, Resolution History, Audit Rollback & Concurrency", async () => {
    const bookingId = await createCompletedBooking();
    const createRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/complaints`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: ComplaintCategory.PRICING_DISPUTE,
        description: "Customer asked for scope clarification on tap parts",
      })
      .expect(201);
    const complaintId = createRes.body.data.id;

    // Assign investigator
    await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/assign`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ assignedAdminId: opsAdminUserId, reason: "Assigning operations lead" })
      .expect(200);

    // Request provider info -> AWAITING_PROVIDER_RESPONSE
    await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/request-information`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ targetParty: "PROVIDER", message: "Please explain replacement part scope" })
      .expect(200);

    // Provider responds -> UNDER_REVIEW
    const respRes = await request(app)
      .post(`/api/v1/providers/complaints/${complaintId}/responses`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({ message: "Standard spindle kit was included in base scope" })
      .expect(201);
    expect(respRes.body.data.complaint.status).toBe(ComplaintStatus.UNDER_REVIEW);

    // Concurrent resolutions with expectedStatus: only 1 succeeds (201), 1 fails (409)
    const [res1, res2] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/complaints/${complaintId}/resolutions`)
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .send({
          resolutionType: ComplaintResolutionType.ADDITIONAL_INSPECTION_REQUIRED,
          decisionSummary: "Needs follow-up inspection note",
          reason: "Verifying parts list with supervisor",
          expectedStatus: ComplaintStatus.UNDER_REVIEW,
        }),
      request(app)
        .post(`/api/v1/admin/complaints/${complaintId}/resolutions`)
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .send({
          resolutionType: ComplaintResolutionType.EXPLANATION_PROVIDED,
          decisionSummary: "Concurrent final resolution",
          reason: "Explained scope to customer",
          expectedStatus: ComplaintStatus.UNDER_REVIEW,
        }),
    ]);
    expect([res1.status, res2.status].sort()).toEqual([201, 409]);

    // Audit failure rolls back resolution
    const auditSpy = vi
      .spyOn(adminAuditModule, "appendAdminAuditLog")
      .mockRejectedValueOnce(new Error("Simulated audit chain failure"));

    await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/resolutions`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        resolutionType: ComplaintResolutionType.CLOSED_AFTER_INVESTIGATION,
        decisionSummary: "Should roll back on audit failure",
        reason: "Testing transactional audit rollback",
      })
      .expect(500);
    auditSpy.mockRestore();

    const resCount = await appPrisma.complaintResolution.count({ where: { complaintId } });
    expect(resCount).toBe(1);
  });

  it("5. Controlled Booking Reopening, Corrective Work & Close-vs-Reopen Concurrency", async () => {
    const bookingId = await createCompletedBooking();
    const createRes = await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/complaints`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: ComplaintCategory.WORK_QUALITY,
        description: "Tap still leaks after initial service, corrective visit needed",
      })
      .expect(201);
    const complaintId = createRes.body.data.id;

    // 1. Active complaint WITHOUT a qualifying resolution cannot reopen booking
    const noQualRes = await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/reopen-booking`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "Attempting reopen without qualifying resolution" });
    expect(noQualRes.status).toBe(409);
    expect(noQualRes.body.error.code).toBe("QUALIFYING_RESOLUTION_REQUIRED");

    // 2. Record qualifying ADDITIONAL_WORK_REQUESTED resolution
    await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/resolutions`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        resolutionType: ComplaintResolutionType.ADDITIONAL_WORK_REQUESTED,
        decisionSummary: "Corrective tap replacement authorized",
        reason: "Customer provided clear defect evidence",
      })
      .expect(201);

    // 3. Unauthorized administrator (SUPPORT_ADMIN) cannot reopen
    await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/reopen-booking`)
      .set("Authorization", `Bearer ${supportAdminToken}`)
      .send({ reason: "Unauthorized reopen attempt" })
      .expect(403);

    // 4. Audit failure rolls back booking reopening metadata and booking status
    const auditSpy = vi
      .spyOn(adminAuditModule, "appendAdminAuditLog")
      .mockRejectedValueOnce(new Error("Simulated audit chain failure during reopen"));
    await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/reopen-booking`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "Rollback test on audit failure" })
      .expect(500);
    auditSpy.mockRestore();

    const rolledBackComplaint = await appPrisma.complaint.findUnique({ where: { id: complaintId } });
    expect(rolledBackComplaint?.reopenedBookingAt).toBeNull();
    const rolledBackBooking = await appPrisma.booking.findUnique({ where: { id: bookingId } });
    expect(rolledBackBooking?.status).toBe(BookingStatus.WORK_COMPLETED);

    // 5. Concurrent reopening attempts produce one 200 and one 409
    const [reopen1, reopen2] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/complaints/${complaintId}/reopen-booking`)
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .send({ reason: "Approved corrective visit for persistent tap leak" }),
      request(app)
        .post(`/api/v1/admin/complaints/${complaintId}/reopen-booking`)
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .send({ reason: "Concurrent duplicate reopen attempt" }),
    ]);
    expect([reopen1.status, reopen2.status].sort()).toEqual([200, 409]);

    const reopenedBooking = await appPrisma.booking.findUnique({ where: { id: bookingId } });
    expect(reopenedBooking?.status).toBe(BookingStatus.PROVIDER_ASSIGNMENT_PENDING);
    expect(reopenedBooking?.providerId).toBeNull();

    // 6. Previous provider (provider1) cannot mutate reopened booking
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/start`)
      .set("Authorization", `Bearer ${provider1Token}`)
      .send({})
      .expect(403);

    // 7. Complaint cannot close while corrective work remains pending
    const prematureClose = await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/close`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "Premature close attempt before corrective work" });
    expect(prematureClose.status).toBe(409);
    expect(prematureClose.body.error.code).toBe("REOPEN_WORK_PENDING");

    // 8. Admin assigns provider2 for corrective work -> linked via CORRECTIVE_ADMIN
    const assignRes = await request(app)
      .post(`/api/v1/admin/bookings/${bookingId}/assign-provider`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ providerId: provider2Id })
      .expect(200);
    expect(assignRes.body.data.assignment.assignmentMethod).toBe("CORRECTIVE_ADMIN");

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
    const intent2 = await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/upload-intent`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({
        stage: PhotoStage.AFTER_SERVICE,
        mimeType: "image/png",
        fileSizeBytes: pngBuf.length,
      })
      .expect(201);
    const photo2Id = intent2.body.data.photo.id;
    const photo2 = await appPrisma.bookingPhoto.findUnique({ where: { id: photo2Id } });
    await storageService.putObject(photo2!.storageKey!, pngBuf, "image/png");
    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/evidence/${photo2Id}/confirm`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({})
      .expect(200);

    await request(app)
      .post(`/api/v1/providers/bookings/${bookingId}/completion-request`)
      .set("Authorization", `Bearer ${provider2Token}`)
      .send({ summary: "Corrective tap replacement completed", evidencePhotoIds: [photo2Id] })
      .expect(201);

    // 9. Corrective work completion WITHOUT customer OTP confirmation cannot resolve complaint
    const unconfirmedResolve = await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/resolutions`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        resolutionType: ComplaintResolutionType.RESOLVED_AFTER_RESPONSE,
        decisionSummary: "Attempting resolve before customer OTP confirmation",
        reason: "Provider submitted completion request",
      });
    expect(unconfirmedResolve.status).toBe(409);
    expect(unconfirmedResolve.body.error.code).toBe("CORRECTIVE_WORK_NOT_CONFIRMED");

    // 10. Customer confirms completion via OTP -> permits final resolution and closure
    const otp2 = completionDelivery.getLatestOtpForBooking(bookingId);
    await request(app)
      .post(`/api/v1/customers/bookings/${bookingId}/confirm-completion`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({ otp: otp2 })
      .expect(200);

    await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/resolutions`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        resolutionType: ComplaintResolutionType.RESOLVED_AFTER_RESPONSE,
        decisionSummary: "Corrective work completed and confirmed by customer",
        reason: "Customer confirmed corrective completion OTP",
      })
      .expect(201);

    await request(app)
      .post(`/api/v1/admin/complaints/${complaintId}/close`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "Closing resolved complaint" })
      .expect(200);

    // 11. Original completion, corrective completion, assignment history & audit match final state
    const [completionCount, assignmentCount, activityCount, auditReopenCount] = await Promise.all([
      appPrisma.bookingCompletionRequest.count({ where: { bookingId } }),
      appPrisma.providerAssignment.count({ where: { bookingId } }),
      appPrisma.complaintActivity.count({
        where: { complaintId, actionType: "CORRECTIVE_PROVIDER_ASSIGNED" },
      }),
      appPrisma.adminActivityLog.count({
        where: { targetEntityId: bookingId, actionType: "ADMIN_COMPLAINT_BOOKING_REOPENED" },
      }),
    ]);
    expect(completionCount).toBe(2);
    expect(assignmentCount).toBe(2);
    expect(activityCount).toBe(1);
    expect(auditReopenCount).toBe(1);

    // 12. Concurrent Close vs Reopen on a fresh complaint with qualifying resolution
    const booking2Id = await createCompletedBooking();
    const cmp2 = await request(app)
      .post(`/api/v1/customers/bookings/${booking2Id}/complaints`)
      .set("Authorization", `Bearer ${customer1Token}`)
      .send({
        category: ComplaintCategory.WORK_QUALITY,
        description: "Testing close vs reopen concurrency",
      })
      .expect(201);
    const cmp2Id = cmp2.body.data.id;

    await request(app)
      .post(`/api/v1/admin/complaints/${cmp2Id}/resolutions`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        resolutionType: ComplaintResolutionType.ADDITIONAL_INSPECTION_REQUIRED,
        decisionSummary: "Inspection authorized",
        reason: "Qualifying resolution for concurrency test",
      })
      .expect(201);

    const [closeAttempt, reopenAttempt] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/complaints/${cmp2Id}/close`)
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .send({ reason: "Concurrent close attempt" }),
      request(app)
        .post(`/api/v1/admin/complaints/${cmp2Id}/reopen-booking`)
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .send({ reason: "Concurrent reopen attempt" }),
    ]);

    expect([closeAttempt.status, reopenAttempt.status].sort()).toEqual([200, 409]);
  });

  it("6. Qualifying Resolution Freshness: latest effective decision governs reopening authorization", async () => {
    const makeComplaint = async () => {
      const bId = await createCompletedBooking();
      const res = await request(app)
        .post(`/api/v1/customers/bookings/${bId}/complaints`)
        .set("Authorization", `Bearer ${customer1Token}`)
        .send({
          category: ComplaintCategory.WORK_QUALITY,
          description: "Freshness test complaint",
        })
        .expect(201);
      return { bookingId: bId, complaintId: res.body.data.id as string };
    };

    // ── Sub-check 1: Latest qualifying resolution permits reopening ──────────────
    // Record a non-qualifying decision first (in active RESOLUTION_PROPOSED state),
    // then supersede it with a newer qualifying decision (ADDITIONAL_WORK_REQUESTED).
    const { bookingId: bA, complaintId: cA } = await makeComplaint();

    await request(app)
      .post(`/api/v1/admin/complaints/${cA}/resolutions`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        resolutionType: ComplaintResolutionType.EXPLANATION_PROVIDED,
        decisionSummary: "Initial explanation proposed pending review",
        reason: "Initial non-qualifying proposal before further findings",
        targetStatus: ComplaintStatus.RESOLUTION_PROPOSED,
      })
      .expect(201);

    const latestQualRes = await request(app)
      .post(`/api/v1/admin/complaints/${cA}/resolutions`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        resolutionType: ComplaintResolutionType.ADDITIONAL_WORK_REQUESTED,
        decisionSummary: "Corrective work now authorized after review",
        reason: "Latest qualifying decision supersedes initial proposal",
      })
      .expect(201);
    const latestQualResolutionId = latestQualRes.body.data.resolution.id as string;

    const latestQualifyingReopen = await request(app)
      .post(`/api/v1/admin/complaints/${cA}/reopen-booking`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "Latest qualifying decision authorizes reopen" });
    expect(latestQualifyingReopen.status).toBe(200);

    const [cAState, bAState, bAHistory] = await Promise.all([
      appPrisma.complaint.findUnique({ where: { id: cA } }),
      appPrisma.booking.findUnique({ where: { id: bA } }),
      appPrisma.bookingStatusHistory.findFirst({
        where: { bookingId: bA, toStatus: BookingStatus.PROVIDER_ASSIGNMENT_PENDING },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    expect(cAState?.status).toBe(ComplaintStatus.REOPEN_WORK_REQUESTED);
    expect(cAState?.reopenedBookingAt).not.toBeNull();
    expect(bAState?.status).toBe(BookingStatus.PROVIDER_ASSIGNMENT_PENDING);
    expect((bAHistory?.metadata as { qualifyingResolutionId?: string } | null)?.qualifyingResolutionId).toBe(
      latestQualResolutionId
    );

    // ── Sub-check 2: Older qualifying resolution superseded by non-qualifying decision rejects reopening ──
    // 1st resolution: qualifying (ADDITIONAL_INSPECTION_REQUIRED -> INVESTIGATING).
    // 2nd resolution: non-qualifying (EXPLANATION_PROVIDED -> active RESOLUTION_PROPOSED),
    // keeping complaint ACTIVE so the freshness gate itself (not terminal status) is isolated.
    const { bookingId: bB, complaintId: cB } = await makeComplaint();

    await request(app)
      .post(`/api/v1/admin/complaints/${cB}/resolutions`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        resolutionType: ComplaintResolutionType.ADDITIONAL_INSPECTION_REQUIRED,
        decisionSummary: "Inspection required based on initial report",
        reason: "Qualifying decision that will later be superseded",
      })
      .expect(201);

    await request(app)
      .post(`/api/v1/admin/complaints/${cB}/resolutions`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        resolutionType: ComplaintResolutionType.EXPLANATION_PROVIDED,
        decisionSummary: "Provider explanation proposed; no further site work needed",
        reason: "Superseding non-qualifying decision while complaint stays active",
        targetStatus: ComplaintStatus.RESOLUTION_PROPOSED,
      })
      .expect(201);

    const [
      bBBefore,
      bBHistoryBefore,
      cBBefore,
      cBResCountBefore,
      cBActCountBefore,
      bBAuditCountBefore,
    ] = await Promise.all([
      appPrisma.booking.findUnique({ where: { id: bB } }),
      appPrisma.bookingStatusHistory.count({ where: { bookingId: bB } }),
      appPrisma.complaint.findUnique({ where: { id: cB } }),
      appPrisma.complaintResolution.count({ where: { complaintId: cB } }),
      appPrisma.complaintActivity.count({ where: { complaintId: cB } }),
      appPrisma.adminActivityLog.count({
        where: { targetEntityId: bB, actionType: "ADMIN_COMPLAINT_BOOKING_REOPENED" },
      }),
    ]);

    const supersededReopen = await request(app)
      .post(`/api/v1/admin/complaints/${cB}/reopen-booking`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "Attempting reopen using stale qualifying resolution" });
    expect(supersededReopen.status).toBe(409);
    expect(supersededReopen.body.error.code).toBe("QUALIFYING_RESOLUTION_REQUIRED");

    // ── Sub-check 3: No qualifying resolution rejects reopening ──────────────────
    const { bookingId: bC, complaintId: cC } = await makeComplaint();

    const [
      bCBefore,
      bCHistoryBefore,
      cCBefore,
      cCResCountBefore,
      cCActCountBefore,
      bCAuditCountBefore,
    ] = await Promise.all([
      appPrisma.booking.findUnique({ where: { id: bC } }),
      appPrisma.bookingStatusHistory.count({ where: { bookingId: bC } }),
      appPrisma.complaint.findUnique({ where: { id: cC } }),
      appPrisma.complaintResolution.count({ where: { complaintId: cC } }),
      appPrisma.complaintActivity.count({ where: { complaintId: cC } }),
      appPrisma.adminActivityLog.count({
        where: { targetEntityId: bC, actionType: "ADMIN_COMPLAINT_BOOKING_REOPENED" },
      }),
    ]);

    const noResolutionReopen = await request(app)
      .post(`/api/v1/admin/complaints/${cC}/reopen-booking`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "No resolution exists yet" });
    expect(noResolutionReopen.status).toBe(409);
    expect(noResolutionReopen.body.error.code).toBe("QUALIFYING_RESOLUTION_REQUIRED");

    // ── Sub-check 4: Rejected reopening leaves booking, complaint, resolution history, activity & audit unchanged ──
    const [
      bBAfter,
      bBHistoryAfter,
      cBAfter,
      cBResCountAfter,
      cBActCountAfter,
      bBAuditCountAfter,
      bCAfter,
      bCHistoryAfter,
      cCAfter,
      cCResCountAfter,
      cCActCountAfter,
      bCAuditCountAfter,
    ] = await Promise.all([
      appPrisma.booking.findUnique({ where: { id: bB } }),
      appPrisma.bookingStatusHistory.count({ where: { bookingId: bB } }),
      appPrisma.complaint.findUnique({ where: { id: cB } }),
      appPrisma.complaintResolution.count({ where: { complaintId: cB } }),
      appPrisma.complaintActivity.count({ where: { complaintId: cB } }),
      appPrisma.adminActivityLog.count({
        where: { targetEntityId: bB, actionType: "ADMIN_COMPLAINT_BOOKING_REOPENED" },
      }),
      appPrisma.booking.findUnique({ where: { id: bC } }),
      appPrisma.bookingStatusHistory.count({ where: { bookingId: bC } }),
      appPrisma.complaint.findUnique({ where: { id: cC } }),
      appPrisma.complaintResolution.count({ where: { complaintId: cC } }),
      appPrisma.complaintActivity.count({ where: { complaintId: cC } }),
      appPrisma.adminActivityLog.count({
        where: { targetEntityId: bC, actionType: "ADMIN_COMPLAINT_BOOKING_REOPENED" },
      }),
    ]);

    // Superseded active complaint (2 append-only resolutions preserved, 0 reopen side effects)
    expect(bBAfter?.status).toBe(bBBefore?.status);
    expect(bBAfter?.assignmentStatus).toBe(bBBefore?.assignmentStatus);
    expect(bBAfter?.providerId).toBe(bBBefore?.providerId);
    expect(bBAfter?.isEndOtpVerified).toBe(bBBefore?.isEndOtpVerified);
    expect(bBHistoryAfter).toBe(bBHistoryBefore);
    expect(cBAfter?.status).toBe(ComplaintStatus.RESOLUTION_PROPOSED);
    expect(cBAfter?.status).toBe(cBBefore?.status);
    expect(cBAfter?.reopenedBookingAt).toBeNull();
    expect(cBResCountAfter).toBe(2);
    expect(cBResCountAfter).toBe(cBResCountBefore);
    expect(cBActCountAfter).toBe(cBActCountBefore);
    expect(bBAuditCountAfter).toBe(bBAuditCountBefore);
    expect(bBAuditCountAfter).toBe(0);

    // Zero-resolution complaint (0 resolutions, 0 reopen side effects)
    expect(bCAfter?.status).toBe(bCBefore?.status);
    expect(bCAfter?.assignmentStatus).toBe(bCBefore?.assignmentStatus);
    expect(bCAfter?.providerId).toBe(bCBefore?.providerId);
    expect(bCAfter?.isEndOtpVerified).toBe(bCBefore?.isEndOtpVerified);
    expect(bCHistoryAfter).toBe(bCHistoryBefore);
    expect(cCAfter?.status).toBe(ComplaintStatus.SUBMITTED);
    expect(cCAfter?.status).toBe(cCBefore?.status);
    expect(cCAfter?.reopenedBookingAt).toBeNull();
    expect(cCResCountAfter).toBe(0);
    expect(cCResCountAfter).toBe(cCResCountBefore);
    expect(cCActCountAfter).toBe(cCActCountBefore);
    expect(bCAuditCountAfter).toBe(bCAuditCountBefore);
    expect(bCAuditCountAfter).toBe(0);
  });
});
