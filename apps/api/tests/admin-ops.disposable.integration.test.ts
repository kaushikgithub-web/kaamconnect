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
  PricingType,
  PrismaClient,
  ProviderAvailability,
  UserRole,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hashPassword } from "../src/utils/crypto";
import { signAdminAccessToken } from "../src/utils/jwt";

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

describe("Batch 2D-E: Real PostgreSQL 16.16 Admin Operations, Catalogue, Geography & Booking Assignment Integration", () => {
  let pgServer: EmbeddedPostgres | null = null;
  let tempDataDir = "";
  let disposablePort = 0;

  const dbName = "kaamconnect_test_2dc";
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

  let opsAdminToken = "";
  let supportAdminToken = "";

  let lucknowHubId = "";
  let lucknowArea1Id = "";
  let lucknowArea2Id = "";
  let plumbingCategoryId = "";
  let tapRepairServiceId = "";
  let pipeFixServiceId = "";

  let customerUserId = "";
  let eligibleProvider1Id = "";
  let eligibleProvider2Id = "";
  let unverifiedProviderId = "";

  beforeAll(async () => {
    disposablePort = await findFreePort();
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-pg16-2de-"));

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

    const migrateEnv: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: "test",
      DATABASE_URL: ownerUrl,
      DATABASE_URL_UNPOOLED: ownerUrl,
    };

    const { stderr } = await execFileAsync(process.execPath, [prismaEntrypoint, "migrate", "deploy"], {
      cwd: apiRoot,
      env: migrateEnv,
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
      `);
    } finally {
      await grantClient.end();
    }

    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = apiUrl;
    process.env.DATABASE_URL_UNPOOLED = apiUrl;
    process.env.ADMIN_TOTP_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
    process.env.ADMIN_OUTBOX_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
    process.env.ADMIN_OUTBOX_KEY_VERSION = "v1";
    process.env.ADMIN_JWT_SECRET = crypto.randomBytes(32).toString("hex");

    vi.resetModules();
    const prismaModule = await import("../src/lib/prisma");
    appPrisma = prismaModule.prisma;
    adminAuditModule = await import("../src/services/admin-audit.service");
    const appModule = await import("../src/app");
    app = appModule.createApp();

    const pwHash = await hashPassword("StrongPass@2026!");

    // Seed Admins
    const createAdmin = async (email: string, fullName: string, role: AdminRole) => {
      const user = await appPrisma.user.create({
        data: {
          email,
          passwordHash: pwHash,
          role: UserRole.ADMIN,
          status: UserStatus.ACTIVE,
          isEmailVerified: true,
          tokenVersion: 1,
        },
      });
      const profile = await appPrisma.adminProfile.create({
        data: {
          userId: user.id,
          role,
          fullName,
          department: "Operations",
          isTotpEnabled: true,
          twoFactorEnrolledAt: new Date(),
        },
      });
      const session = await appPrisma.adminSession.create({
        data: {
          adminProfileId: profile.id,
          refreshTokenHash: crypto.randomBytes(32).toString("hex"),
          familyId: crypto.randomUUID(),
          expiresAt: new Date(Date.now() + 3600_000),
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

    opsAdminToken = await createAdmin("ops.2de@kaamconnect.in", "Ops Admin", AdminRole.OPERATIONS_ADMIN);
    supportAdminToken = await createAdmin(
      "support.2de@kaamconnect.in",
      "Support Admin",
      AdminRole.SUPPORT_ADMIN
    );

    // Seed Geography: Lucknow active
    const lucknow = await appPrisma.cityHub.create({
      data: {
        slug: "lucknow",
        nameEn: "Lucknow",
        nameHi: "लखनऊ",
        state: "Uttar Pradesh",
        isActive: true,
      },
    });
    lucknowHubId = lucknow.id;

    const area1 = await appPrisma.serviceArea.create({
      data: {
        cityHubId: lucknow.id,
        localityNameEn: "Gomti Nagar",
        localityNameHi: "गोमती नगर",
        pincode: "226010",
        isActive: true,
      },
    });
    lucknowArea1Id = area1.id;

    const area2 = await appPrisma.serviceArea.create({
      data: {
        cityHubId: lucknow.id,
        localityNameEn: "Hazratganj",
        localityNameHi: "हज़रतगंज",
        pincode: "226001",
        isActive: true,
      },
    });
    lucknowArea2Id = area2.id;

    // Seed Catalogue
    const cat = await appPrisma.serviceCategory.create({
      data: {
        slug: "plumbing",
        nameEn: "Plumbing",
        nameHi: "प्लम्बिंग",
        iconName: "wrench",
        descriptionEn: "Plumbing services",
        descriptionHi: "प्लम्बिंग सेवाएं",
        imageUrl: "https://cdn.kaamconnect.in/plumbing.png",
        isActive: true,
      },
    });
    plumbingCategoryId = cat.id;

    const svc1 = await appPrisma.service.create({
      data: {
        categoryId: cat.id,
        slug: "tap-repair",
        nameEn: "Tap Repair",
        nameHi: "नल मरम्मत",
        descriptionEn: "Fix leaking taps",
        price: 299,
        pricingType: PricingType.FIXED,
        isActive: true,
      },
    });
    tapRepairServiceId = svc1.id;

    const svc2 = await appPrisma.service.create({
      data: {
        categoryId: cat.id,
        slug: "pipe-leak-fix",
        nameEn: "Pipe Leak Fix",
        nameHi: "पाइप लीकेज मरम्मत",
        descriptionEn: "Fix leaking pipes",
        price: 499,
        pricingType: PricingType.FIXED,
        isActive: true,
      },
    });
    pipeFixServiceId = svc2.id;

    // Seed Customer
    const cust = await appPrisma.user.create({
      data: {
        phone: "9111111111",
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
        customerProfile: { create: { fullName: "Aarav Sharma" } },
      },
    });
    customerUserId = cust.id;

    // Seed Providers
    const createProvider = async (
      phone: string,
      fullName: string,
      verificationStatus: VerificationStatus,
      availability: ProviderAvailability
    ) => {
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
          emergencyPhone: "9999988888",
          verificationStatus,
          availability,
        },
      });
      await appPrisma.providerService.create({
        data: { providerId: p.id, serviceId: tapRepairServiceId, isActive: true },
      });
      await appPrisma.providerServiceArea.create({
        data: { providerId: p.id, serviceAreaId: lucknowArea1Id, isPrimary: true },
      });
      return p.id;
    };

    eligibleProvider1Id = await createProvider(
      "9222222221",
      "Ramesh Kumar",
      VerificationStatus.VERIFIED,
      ProviderAvailability.ONLINE
    );
    eligibleProvider2Id = await createProvider(
      "9222222222",
      "Suresh Verma",
      VerificationStatus.VERIFIED,
      ProviderAvailability.ONLINE
    );
    unverifiedProviderId = await createProvider(
      "9222222223",
      "Mahesh Yadav",
      VerificationStatus.PENDING,
      ProviderAvailability.OFFLINE
    );
  }, 60000);

  afterAll(async () => {
    try {
      if (appPrisma) {
        await appPrisma.$disconnect();
      }
    } catch {
      // ignore
    }
    try {
      if (pgServer) {
        await pgServer.stop();
      }
    } catch {
      // ignore
    }
    if (tempDataDir && fs.existsSync(tempDataDir)) {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
  });

  it("1. Provider Operations: reads directory/detail, enforces eligibility, deactivation/activation & association rules", async () => {
    const listRes = await request(app)
      .get(`/api/v1/admin/providers?cityHubId=${lucknowHubId}&verificationStatus=VERIFIED`)
      .set("Authorization", `Bearer ${opsAdminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.items.length).toBe(2);
    expect(listRes.body.data.items[0].phoneMasked).toMatch(/^\*+\d{4}$/);
    expect(listRes.body.data.items[0].passwordHash).toBeUndefined();

    const detailRes = await request(app)
      .get(`/api/v1/admin/providers/${eligibleProvider1Id}`)
      .set("Authorization", `Bearer ${opsAdminToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.dispatchEligibility.eligible).toBe(true);
    expect(detailRes.body.data.emergencyContactReady).toBe(true);

    // Unverified provider cannot be marked ONLINE
    const unverifiedOnline = await request(app)
      .patch(`/api/v1/admin/providers/${unverifiedProviderId}/availability`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        availability: ProviderAvailability.ONLINE,
        reason: "Attempting to force unverified provider online",
      });
    expect(unverifiedOnline.status).toBe(409);
    expect(unverifiedOnline.body.error.code).toBe("PROVIDER_NOT_VERIFIED");

    // Deactivate provider account -> tokenVersion increments, OFFLINE, ineligible
    const deactRes = await request(app)
      .post(`/api/v1/admin/providers/${eligibleProvider2Id}/deactivate`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "Temporary account deactivation for compliance check" });
    expect(deactRes.status).toBe(200);
    expect(deactRes.body.data.userStatus).toBe(UserStatus.INACTIVE);
    expect(deactRes.body.data.availability).toBe(ProviderAvailability.OFFLINE);

    // Activate provider account -> remains OFFLINE (never auto-ONLINE)
    const actRes = await request(app)
      .post(`/api/v1/admin/providers/${eligibleProvider2Id}/activate`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "Compliance check passed, reactivating account" });
    expect(actRes.status).toBe(200);
    expect(actRes.body.data.userStatus).toBe(UserStatus.ACTIVE);
    expect(actRes.body.data.availability).toBe(ProviderAvailability.OFFLINE);

    // Bring provider2 back ONLINE legitimately
    const onlineRes = await request(app)
      .patch(`/api/v1/admin/providers/${eligibleProvider2Id}/availability`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        availability: ProviderAvailability.ONLINE,
        reason: "Provider ready for Lucknow dispatch shift",
      });
    expect(onlineRes.status).toBe(200);
    expect(onlineRes.body.data.availability).toBe(ProviderAvailability.ONLINE);

    // Reject inactive service association
    const inactiveSvc = await appPrisma.service.create({
      data: {
        categoryId: plumbingCategoryId,
        slug: "inactive-legacy-svc",
        nameEn: "Inactive Legacy",
        nameHi: "निष्क्रिय सेवा",
        descriptionEn: "Inactive service",
        price: 100,
        isActive: false,
      },
    });
    const badSvcAssoc = await request(app)
      .put(`/api/v1/admin/providers/${eligibleProvider1Id}/services`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        serviceIds: [inactiveSvc.id],
        reason: "Attempting to assign inactive service",
      });
    expect(badSvcAssoc.status).toBe(409);

    // Valid service association update
    const goodSvcAssoc = await request(app)
      .put(`/api/v1/admin/providers/${eligibleProvider1Id}/services`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        serviceIds: [tapRepairServiceId, pipeFixServiceId],
        reason: "Adding Pipe Leak Fix to verified provider",
      });
    expect(goodSvcAssoc.status).toBe(200);
    expect(goodSvcAssoc.body.data.length).toBe(2);
  });

  it("2. Catalogue: handles creation, duplicate slug, inactive category, historical booking preservation & concurrency", async () => {
    const catRes = await request(app)
      .post("/api/v1/admin/service-categories")
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        slug: "electrical",
        nameEn: "Electrical",
        nameHi: "इलेक्ट्रिकल",
        iconName: "zap",
        descriptionEn: "Electrical repairs and installation",
        descriptionHi: "बिजली मरम्मत सेवाएं",
        imageUrl: "https://cdn.kaamconnect.in/electrical.png",
      });
    expect(catRes.status).toBe(201);
    const elecCatId = catRes.body.data.id;

    // Duplicate slug rejected
    const dupRes = await request(app)
      .post("/api/v1/admin/service-categories")
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        slug: "electrical",
        nameEn: "Electrical Dup",
        nameHi: "इलेक्ट्रिकल",
        iconName: "zap",
        descriptionEn: "Duplicate category",
        descriptionHi: "डुप्लिकेट",
        imageUrl: "https://cdn.kaamconnect.in/electrical.png",
      });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe("DUPLICATE_SLUG");

    const svcRes = await request(app)
      .post("/api/v1/admin/services")
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        categoryId: elecCatId,
        slug: "fan-installation",
        nameEn: "Ceiling Fan Installation",
        nameHi: "पंखा इंस्टॉलेशन",
        descriptionEn: "Install ceiling fan safely",
        price: 349,
      });
    expect(svcRes.status).toBe(201);
    const fanSvcId = svcRes.body.data.id;

    // Create historical booking on fanSvcId
    const histBooking = await appPrisma.booking.create({
      data: {
        bookingReference: `KC-HIST-${Date.now()}`,
        customerId: customerUserId,
        serviceId: fanSvcId,
        cityHubId: lucknowHubId,
        serviceAreaId: lucknowArea1Id,
        status: BookingStatus.WORK_COMPLETED,
        serviceNameSnapshotEn: "Ceiling Fan Installation",
        pricingTypeSnapshot: PricingType.FIXED,
        unitSnapshot: "per job",
        scheduledDate: new Date("2026-12-01"),
        scheduledTimeSlot: "10:00-12:00",
        addressHouseNo: "12/A",
        addressStreet: "Vibhuti Khand",
        addressArea: "Gomti Nagar",
        addressPincode: "226010",
        baseAmount: 349,
        totalAmount: 349,
        customerPhone: "9111111111",
        startOtpHash: "hash1",
        endOtpHash: "hash2",
      },
    });

    // Concurrent deactivation requests: only 1 succeeds, second gets 409 ALREADY_INACTIVE
    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/services/${fanSvcId}/deactivate`)
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .send({ reason: "Seasonal catalogue pause for ceiling fan" }),
      request(app)
        .post(`/api/v1/admin/services/${fanSvcId}/deactivate`)
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .send({ reason: "Concurrent seasonal catalogue pause" }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // Historical booking snapshot remains untouched
    const persistedBooking = await appPrisma.booking.findUnique({
      where: { id: histBooking.id },
    });
    expect(persistedBooking?.serviceNameSnapshotEn).toBe("Ceiling Fan Installation");
    expect(Number(persistedBooking?.totalAmount)).toBe(349);

    // Deactivate category & ensure activating a service under inactive category fails
    const deactCat = await request(app)
      .post(`/api/v1/admin/service-categories/${elecCatId}/deactivate`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "Deactivating electrical category for audit" });
    expect(deactCat.status).toBe(200);

    const actUnderInactiveCat = await request(app)
      .post(`/api/v1/admin/services/${fanSvcId}/activate`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "Trying to activate under inactive category" });
    expect(actUnderInactiveCat.status).toBe(409);
    expect(actUnderInactiveCat.body.error.code).toBe("INACTIVE_CATEGORY");
  });

  it("3. Geography: keeps Lucknow active, creates other CityHubs inactive, enforces cross-hub & deactivation conflicts", async () => {
    // Non-Lucknow CityHub starts inactive
    const kanpurRes = await request(app)
      .post("/api/v1/admin/city-hubs")
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        slug: "kanpur",
        nameEn: "Kanpur",
        nameHi: "कानपुर",
      });
    expect(kanpurRes.status).toBe(201);
    expect(kanpurRes.body.data.isActive).toBe(false);
    const kanpurHubId = kanpurRes.body.data.id;

    // Cannot create active area under inactive CityHub
    const badAreaRes = await request(app)
      .post(`/api/v1/admin/city-hubs/${kanpurHubId}/areas`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        localityNameEn: "Swaroop Nagar",
        localityNameHi: "स्वरूप नगर",
        pincode: "208002",
        isActive: true,
      });
    expect(badAreaRes.status).toBe(409);
    expect(badAreaRes.body.error.code).toBe("CITY_HUB_INACTIVE");

    // Inactive area under inactive hub succeeds, but cannot be activated while hub is inactive
    const inactiveAreaRes = await request(app)
      .post(`/api/v1/admin/city-hubs/${kanpurHubId}/areas`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        localityNameEn: "Swaroop Nagar",
        localityNameHi: "स्वरूप नगर",
        pincode: "208002",
        isActive: false,
      });
    expect(inactiveAreaRes.status).toBe(201);
    const kanpurAreaId = inactiveAreaRes.body.data.id;

    const actAreaRes = await request(app)
      .post(`/api/v1/admin/service-areas/${kanpurAreaId}/activate`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "Attempting to activate area under inactive hub" });
    expect(actAreaRes.status).toBe(409);
    expect(actAreaRes.body.error.code).toBe("CITY_HUB_INACTIVE");

    // Cross-CityHub provider area assignment rejected
    const crossHubRes = await request(app)
      .put(`/api/v1/admin/providers/${eligibleProvider1Id}/areas`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        cityHubId: lucknowHubId,
        serviceAreaIds: [lucknowArea1Id, kanpurAreaId],
        reason: "Attempting invalid cross-city assignment",
      });
    expect(crossHubRes.status).toBe(409);
    expect(crossHubRes.body.error.code).toBe("CROSS_CITY_HUB_OR_INACTIVE_AREA");

    // Deactivating Lucknow area1 blocked because active providers cover it
    const conflictDeactArea = await request(app)
      .post(`/api/v1/admin/service-areas/${lucknowArea1Id}/deactivate`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "Testing deactivation conflict safeguard" });
    expect(conflictDeactArea.status).toBe(409);
    expect(conflictDeactArea.body.error.code).toBe("SERVICE_AREA_DEACTIVATION_CONFLICT");

    // Deactivating unused Lucknow area2 succeeds
    const okDeactArea = await request(app)
      .post(`/api/v1/admin/service-areas/${lucknowArea2Id}/deactivate`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ reason: "No active providers or pending bookings in Hazratganj" });
    expect(okDeactArea.status).toBe(200);
    expect(okDeactArea.body.data.isActive).toBe(false);
  });

  it("4. Booking Assignment: enforces eligibility, concurrency, reassignment history & snapshot immutability", async () => {
    const booking = await appPrisma.booking.create({
      data: {
        bookingReference: `KC-ASSIGN-${Date.now()}`,
        customerId: customerUserId,
        serviceId: tapRepairServiceId,
        cityHubId: lucknowHubId,
        serviceAreaId: lucknowArea1Id,
        status: BookingStatus.REQUESTED,
        serviceNameSnapshotEn: "Tap Repair",
        pricingTypeSnapshot: PricingType.FIXED,
        unitSnapshot: "per job",
        scheduledDate: new Date("2026-12-05"),
        scheduledTimeSlot: "14:00-16:00",
        addressHouseNo: "B-42",
        addressStreet: "Gomti Nagar Ext",
        addressArea: "Gomti Nagar",
        addressPincode: "226010",
        baseAmount: 299,
        totalAmount: 299,
        customerPhone: "9111111111",
        startOtpHash: "secret-start-otp-hash",
        endOtpHash: "secret-end-otp-hash",
      },
    });

    // Reject unverified provider
    const badAssign = await request(app)
      .post(`/api/v1/admin/bookings/${booking.id}/assign-provider`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ providerId: unverifiedProviderId });
    expect(badAssign.status).toBe(409);
    expect(badAssign.body.error.code).toBe("PROVIDER_NOT_DISPATCH_ELIGIBLE");

    // Concurrent assignment attempts: 1 succeeds (200), 1 fails (409 BOOKING_ALREADY_ASSIGNED)
    const [a1, a2] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/bookings/${booking.id}/assign-provider`)
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .send({ providerId: eligibleProvider1Id, reason: "Concurrent assign attempt 1" }),
      request(app)
        .post(`/api/v1/admin/bookings/${booking.id}/assign-provider`)
        .set("Authorization", `Bearer ${opsAdminToken}`)
        .send({ providerId: eligibleProvider2Id, reason: "Concurrent assign attempt 2" }),
    ]);

    const codes = [a1.status, a2.status].sort();
    expect(codes).toEqual([200, 409]);

    const winnerProviderId =
      a1.status === 200 ? eligibleProvider1Id : eligibleProvider2Id;
    const replacementProviderId =
      winnerProviderId === eligibleProvider1Id ? eligibleProvider2Id : eligibleProvider1Id;

    // Reassign to replacementProviderId with explicit flag and reason
    const reassignRes = await request(app)
      .post(`/api/v1/admin/bookings/${booking.id}/assign-provider`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({
        providerId: replacementProviderId,
        isReassignment: true,
        reason: "Original provider reported vehicle breakdown",
      });
    expect(reassignRes.status).toBe(200);
    expect(reassignRes.body.data.isReassignment).toBe(true);
    expect(reassignRes.body.data.booking.providerId).toBe(replacementProviderId);

    // Verify assignment history preserved (1 CANCELLED + 1 ASSIGNED) & no OTP hash leaked in detail API
    const detailRes = await request(app)
      .get(`/api/v1/admin/bookings/${booking.id}`)
      .set("Authorization", `Bearer ${opsAdminToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.startOtpHash).toBeUndefined();
    expect(detailRes.body.data.endOtpHash).toBeUndefined();
    expect(detailRes.body.data.customer.phoneMasked).toBe("******1111");
    expect(detailRes.body.data.assignments.length).toBe(2);
    expect(
      detailRes.body.data.assignments.map((a: { status: AssignmentStatus }) => a.status).sort()
    ).toEqual([AssignmentStatus.ASSIGNED, AssignmentStatus.CANCELLED]);
  });

  it("5. Security & Audit: denies unauthorized roles and rolls back assignment on audit failure", async () => {
    const deniedRes = await request(app)
      .post("/api/v1/admin/city-hubs")
      .set("Authorization", `Bearer ${supportAdminToken}`)
      .send({ slug: "varanasi", nameEn: "Varanasi", nameHi: "वाराणसी" });
    expect(deniedRes.status).toBe(403);

    const booking = await appPrisma.booking.create({
      data: {
        bookingReference: `KC-ROLLBACK-${Date.now()}`,
        customerId: customerUserId,
        serviceId: tapRepairServiceId,
        cityHubId: lucknowHubId,
        serviceAreaId: lucknowArea1Id,
        status: BookingStatus.REQUESTED,
        serviceNameSnapshotEn: "Tap Repair",
        pricingTypeSnapshot: PricingType.FIXED,
        unitSnapshot: "per job",
        scheduledDate: new Date("2026-12-06"),
        scheduledTimeSlot: "16:00-18:00",
        addressHouseNo: "C-10",
        addressStreet: "Mahanagar",
        addressArea: "Gomti Nagar",
        addressPincode: "226010",
        baseAmount: 299,
        totalAmount: 299,
        customerPhone: "9111111111",
        startOtpHash: "hash1",
        endOtpHash: "hash2",
      },
    });

    const spy = vi
      .spyOn(adminAuditModule, "appendAdminAuditLog")
      .mockRejectedValueOnce(new Error("Simulated audit chain failure"));

    const failRes = await request(app)
      .post(`/api/v1/admin/bookings/${booking.id}/assign-provider`)
      .set("Authorization", `Bearer ${opsAdminToken}`)
      .send({ providerId: eligibleProvider1Id });
    expect(failRes.status).toBe(500);
    spy.mockRestore();

    // Confirm full transaction rollback
    const unchanged = await appPrisma.booking.findUnique({
      where: { id: booking.id },
      include: { assignments: true },
    });
    expect(unchanged?.status).toBe(BookingStatus.REQUESTED);
    expect(unchanged?.providerId).toBeNull();
    expect(unchanged?.assignments.length).toBe(0);

    // Confirm audit logs exist for committed mutations
    const auditCount = await appPrisma.adminActivityLog.count({
      where: {
        actionType: {
          in: [
            "ADMIN_PROVIDER_ACCOUNT_DEACTIVATED",
            "ADMIN_SERVICE_CATEGORY_CREATED",
            "ADMIN_CITY_HUB_CREATED",
            "ADMIN_BOOKING_PROVIDER_ASSIGNED",
            "ADMIN_BOOKING_PROVIDER_REASSIGNED",
          ],
        },
      },
    });
    expect(auditCount).toBeGreaterThanOrEqual(5);
  });
});
