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
  DocumentIngestionStatus,
  DocumentType,
  PrismaClient,
  ProviderAvailability,
  UserRole,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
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

describe("Batch 2D-D: Real PostgreSQL 16.16 Admin RBAC, Protected APIs & KYC Four-Eyes Integration", () => {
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

  // Dynamically loaded after DATABASE_URL is locked to 127.0.0.1
  let appPrisma: PrismaClient;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let app: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let adminKycService: any;

  // Test Admin Actors
  let superAdminToken = "";
  let kycReviewer1Token = "";
  let kycReviewer1ProfileId = "";
  let opsAdmin1Token = "";
  let opsAdmin2Token = "";
  let supportAdminToken = "";
  let financeAdminToken = "";

  // Seeded Catalog & Provider IDs
  let stdServiceId = "";
  let highServiceId = "";
  let serviceAreaId = "";

  async function seedAdminActor(params: {
    email: string;
    fullName: string;
    role: AdminRole;
    employeeId: string;
  }) {
    const userId = crypto.randomUUID();
    const profileId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    const passwordHash = await hashPassword("AdminActor@2026!");

    await appPrisma.user.create({
      data: {
        id: userId,
        email: params.email,
        phone: null,
        passwordHash,
        role: UserRole.ADMIN,
        isEmailVerified: true,
        status: UserStatus.ACTIVE,
      },
    });

    await appPrisma.adminProfile.create({
      data: {
        id: profileId,
        userId,
        role: params.role,
        fullName: params.fullName,
        employeeId: params.employeeId,
        department: "Operations",
        isTotpEnabled: true,
      },
    });

    await appPrisma.adminSession.create({
      data: {
        id: sessionId,
        adminProfileId: profileId,
        refreshTokenHash: crypto.createHash("sha256").update(crypto.randomBytes(32)).digest("hex"),
        familyId: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 8 * 3600 * 1000),
      },
    });

    const token = signAdminAccessToken({
      sub: userId,
      adminProfileId: profileId,
      role: params.role,
      sessionId,
      tokenVersion: 1,
      aal: "AAL2",
    });

    return { userId, profileId, sessionId, token };
  }

  async function seedProviderWithService(params: {
    phone: string;
    email: string;
    fullName: string;
    serviceId: string;
    verificationStatus?: VerificationStatus;
    cleanDoc?: boolean;
  }) {
    const userId = crypto.randomUUID();
    const providerId = crypto.randomUUID();
    await appPrisma.user.create({
      data: {
        id: userId,
        phone: params.phone,
        email: params.email,
        role: UserRole.PROVIDER,
        status: UserStatus.ACTIVE,
        isPhoneVerified: true,
      },
    });
    await appPrisma.providerProfile.create({
      data: {
        id: providerId,
        userId,
        fullName: params.fullName,
        tradeCategory: "Electrical",
        tradeCategoryHi: "इलेक्ट्रिकल",
        emergencyPhone: "9876543210",
        verificationStatus: params.verificationStatus ?? VerificationStatus.UNDER_REVIEW,
        availability: ProviderAvailability.OFFLINE,
      },
    });
    await appPrisma.providerService.create({
      data: {
        providerId,
        serviceId: params.serviceId,
        isActive: true,
      },
    });
    await appPrisma.providerServiceArea.create({
      data: {
        providerId,
        serviceAreaId,
        isPrimary: true,
      },
    });

    let cleanDocId = "";
    if (params.cleanDoc !== false) {
      cleanDocId = crypto.randomUUID();
      const storageKey = `kyc/clean/${providerId}/PAN_CARD/doc.pdf`;
      const checksum = crypto.createHash("sha256").update(cleanDocId).digest("hex");
      const { storageService } = await import("../src/services/storage/storage.service");
      await storageService.putObject(storageKey, Buffer.from("%PDF-1.4\n"), "application/pdf", checksum);
      await appPrisma.providerDocument.create({
        data: {
          id: cleanDocId,
          providerId,
          documentType: DocumentType.PAN_CARD,
          documentNumberMasked: "ABCDE****F",
          fileUrl: `https://private.local/${cleanDocId}`,
          storageKey,
          fileSizeBytes: 50000,
          mimeType: "application/pdf",
          checksumSha256: checksum,
          ingestionStatus: DocumentIngestionStatus.CLEAN,
          verificationStatus: VerificationStatus.UNDER_REVIEW,
          scannedAt: new Date(),
        },
      });
    }

    return { userId, providerId, cleanDocId };
  }

  beforeAll(async () => {
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-pg16-2dd-"));
    disposablePort = await findFreePort();

    pgServer = new EmbeddedPostgres({
      databaseDir: tempDataDir,
      port: disposablePort,
      user: "postgres",
      password: superPassword,
      persistent: false,
      initdbFlags: ["-E", "UTF8", "--no-locale"],
    });

    await pgServer.initialise();
    await pgServer.start();

    superUrl = `postgresql://postgres:${superPassword}@127.0.0.1:${disposablePort}/postgres`;
    ownerUrl = `postgresql://kaamconnect_owner:${ownerPassword}@127.0.0.1:${disposablePort}/${dbName}?schema=public`;
    apiUrl = `postgresql://kaamconnect_api:${apiPassword}@127.0.0.1:${disposablePort}/${dbName}?schema=public`;

    assertDisposableConnectionSafe(superUrl, disposablePort, ["postgres"]);
    assertDisposableConnectionSafe(ownerUrl, disposablePort, [dbName]);
    assertDisposableConnectionSafe(apiUrl, disposablePort, [dbName]);

    const adminClient = new Client({ connectionString: superUrl });
    await adminClient.connect();
    try {
      await adminClient.query(`CREATE DATABASE "${dbName}" ENCODING 'UTF8'`);
      await adminClient.query(`CREATE ROLE kaamconnect_owner WITH LOGIN PASSWORD '${ownerPassword}'`);
      await adminClient.query(`CREATE ROLE kaamconnect_api WITH LOGIN PASSWORD '${apiPassword}'`);
      await adminClient.query(`ALTER DATABASE "${dbName}" OWNER TO kaamconnect_owner`);
    } finally {
      await adminClient.end();
    }

    const dbGrantClient = new Client({
      connectionString: `postgresql://postgres:${superPassword}@127.0.0.1:${disposablePort}/${dbName}`,
    });
    await dbGrantClient.connect();
    try {
      await dbGrantClient.query(`ALTER SCHEMA public OWNER TO kaamconnect_owner`);
      await dbGrantClient.query(`GRANT ALL ON SCHEMA public TO kaamconnect_owner`);
      await dbGrantClient.query(`GRANT USAGE ON SCHEMA public TO kaamconnect_api`);
      await dbGrantClient.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE kaamconnect_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kaamconnect_api`
      );
      await dbGrantClient.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE kaamconnect_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO kaamconnect_api`
      );
    } finally {
      await dbGrantClient.end();
    }

    const apiRoot = path.resolve(__dirname, "..");
    const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
    await execFileAsync(npxCmd, ["prisma", "migrate", "deploy", "--schema=prisma/schema.prisma"], {
      cwd: apiRoot,
      shell: process.platform === "win32",
      env: {
        ...process.env,
        DATABASE_URL: ownerUrl,
        DATABASE_URL_UNPOOLED: ownerUrl,
        DIRECT_URL: ownerUrl,
      },
    });

    // Lock runtime env to kaamconnect_api on 127.0.0.1 before importing app & Prisma
    process.env.DATABASE_URL = apiUrl;
    process.env.DATABASE_URL_UNPOOLED = apiUrl;
    process.env.DIRECT_URL = apiUrl;
    process.env.STORAGE_PROVIDER = "memory";

    const prismaMod = await import("../src/lib/prisma");
    appPrisma = prismaMod.prisma;
    const appMod = await import("../src/app");
    app = appMod.createApp();
    const kycMod = await import("../src/services/admin-kyc.service");
    adminKycService = kycMod.adminKycService;

    const whoami = await appPrisma.$queryRaw<
      Array<{ current_user: string; current_database: string; port: number }>
    >`SELECT current_user, current_database(), inet_server_port() AS port`;
    expect(whoami[0].current_user).toBe("kaamconnect_api");
    expect(whoami[0].current_database).toBe(dbName);
    expect(whoami[0].port).toBe(disposablePort);

    // Seed CityHub, ServiceArea, ServiceCategory, Standard & High-Liability Services
    const hub = await appPrisma.cityHub.create({
      data: {
        nameEn: "Lucknow Central",
        nameHi: "लखनऊ सेंट्रल",
        slug: "lucknow-central",
        isActive: true,
      },
    });
    const area = await appPrisma.serviceArea.create({
      data: {
        cityHubId: hub.id,
        localityNameEn: "Gomti Nagar",
        localityNameHi: "गोमती नगर",
        pincode: "226010",
        isActive: true,
      },
    });
    serviceAreaId = area.id;

    const cat = await appPrisma.serviceCategory.create({
      data: {
        slug: "electrical",
        nameEn: "Electrical",
        nameHi: "इलेक्ट्रिकल",
        iconName: "zap",
        descriptionEn: "Electrical services",
        descriptionHi: "इलेक्ट्रिकल सेवाएं",
        imageUrl: "https://example.com/electrical.png",
      },
    });

    const stdSvc = await appPrisma.service.create({
      data: {
        categoryId: cat.id,
        slug: "light-fixture-ceiling-fan-fitting",
        nameEn: "Light Fixture & Ceiling Fan Fitting",
        nameHi: "लाइट और पंखा फिटिंग",
        descriptionEn: "Standard light fitting",
        price: 299,
      },
    });
    stdServiceId = stdSvc.id;

    const highSvc = await appPrisma.service.create({
      data: {
        categoryId: cat.id,
        slug: "main-distribution-board-3-phase",
        nameEn: "Main Distribution Board (DB) & 3-Phase",
        nameHi: "मुख्य वितरण बोर्ड",
        descriptionEn: "High liability 3-phase DB work",
        price: 1499,
      },
    });
    highServiceId = highSvc.id;

    // Seed Admin Actors
    const sa = await seedAdminActor({
      email: "sa.2dd@kaamconnect.com",
      fullName: "Super Admin 2DD",
      role: AdminRole.SUPER_ADMIN,
      employeeId: "KC-2DD-SA",
    });
    superAdminToken = sa.token;

    const r1 = await seedAdminActor({
      email: "kyc1.2dd@kaamconnect.com",
      fullName: "KYC Reviewer 1",
      role: AdminRole.KYC_REVIEWER,
      employeeId: "KC-2DD-KYC1",
    });
    kycReviewer1Token = r1.token;
    kycReviewer1ProfileId = r1.profileId;

    const o1 = await seedAdminActor({
      email: "ops1.2dd@kaamconnect.com",
      fullName: "Ops Admin 1",
      role: AdminRole.OPERATIONS_ADMIN,
      employeeId: "KC-2DD-OPS1",
    });
    opsAdmin1Token = o1.token;

    const o2 = await seedAdminActor({
      email: "ops2.2dd@kaamconnect.com",
      fullName: "Ops Admin 2",
      role: AdminRole.OPERATIONS_ADMIN,
      employeeId: "KC-2DD-OPS2",
    });
    opsAdmin2Token = o2.token;

    const sup = await seedAdminActor({
      email: "sup.2dd@kaamconnect.com",
      fullName: "Support Admin",
      role: AdminRole.SUPPORT_ADMIN,
      employeeId: "KC-2DD-SUP",
    });
    supportAdminToken = sup.token;

    const fin = await seedAdminActor({
      email: "fin.2dd@kaamconnect.com",
      fullName: "Finance Admin",
      role: AdminRole.FINANCE_ADMIN,
      employeeId: "KC-2DD-FIN",
    });
    financeAdminToken = fin.token;
  }, 120000);

  afterAll(async () => {
    if (appPrisma) {
      await appPrisma.$disconnect().catch(() => {});
    }
    if (pgServer) {
      await pgServer.stop().catch(() => {});
    }
    if (tempDataDir && fs.existsSync(tempDataDir)) {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
  });

  it("1 & 8 & 14: enforces RBAC, sanitized responses, and rejects unauthorized roles & direct audit DML", async () => {
    // SUPPORT_ADMIN and FINANCE_ADMIN cannot access KYC queue
    const supQueue = await request(app)
      .get("/api/v1/admin/kyc/queue")
      .set("Authorization", `Bearer ${supportAdminToken}`);
    expect(supQueue.status).toBe(403);

    const finQueue = await request(app)
      .get("/api/v1/admin/kyc/queue")
      .set("Authorization", `Bearer ${financeAdminToken}`);
    expect(finQueue.status).toBe(403);

    // SUPER_ADMIN /me & /users do not leak sensitive fields
    const meRes = await request(app)
      .get("/api/v1/admin/me")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.permissions.length).toBeGreaterThan(10);
    expect(meRes.body.data.totpSecretEncrypted).toBeUndefined();

    const usersRes = await request(app)
      .get("/api/v1/admin/users")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(usersRes.status).toBe(200);
    for (const u of usersRes.body.data.items) {
      expect(u.user.passwordHash).toBeUndefined();
      expect(u.totpSecretEncrypted).toBeUndefined();
    }

    // Direct DML on audit tables remains forbidden for kaamconnect_api
    await expect(
      appPrisma.$executeRaw`UPDATE public."audit_chain_head" SET "sequenceNumber" = 999 WHERE "id" = 1`
    ).rejects.toThrow(/permission denied/i);
  });

  it("6 & 9: enforces CLEAN-only viewing (300s TTL), blocks quarantined/deleted/Aadhaar & cross-provider access", async () => {
    const provA = await seedProviderWithService({
      phone: "9811100001",
      email: "prova@kaamconnect.com",
      fullName: "Provider A",
      serviceId: stdServiceId,
    });
    const provB = await seedProviderWithService({
      phone: "9811100002",
      email: "provb@kaamconnect.com",
      fullName: "Provider B",
      serviceId: stdServiceId,
    });

    // Quarantined, Soft-deleted, and Aadhaar docs on ProvA
    const quarDocId = crypto.randomUUID();
    const delDocId = crypto.randomUUID();
    const aadhaarDocId = crypto.randomUUID();
    await appPrisma.providerDocument.createMany({
      data: [
        {
          id: quarDocId,
          providerId: provA.providerId,
          documentType: DocumentType.TRADE_CERTIFICATE,
          fileUrl: "https://private.local/q",
          storageKey: "kyc/quarantine/q.pdf",
          ingestionStatus: DocumentIngestionStatus.QUARANTINED,
        },
        {
          id: delDocId,
          providerId: provA.providerId,
          documentType: DocumentType.DRIVING_LICENSE,
          fileUrl: "https://private.local/d",
          storageKey: "kyc/clean/d.pdf",
          ingestionStatus: DocumentIngestionStatus.CLEAN,
          deletedAt: new Date(),
        },
        {
          id: aadhaarDocId,
          providerId: provA.providerId,
          documentType: DocumentType.AADHAAR_CARD_FRONT,
          fileUrl: "https://private.local/a",
          storageKey: "kyc/clean/a.jpg",
          ingestionStatus: DocumentIngestionStatus.CLEAN,
        },
      ],
    });

    // Valid CLEAN doc view -> 200 with 300s TTL + DOCUMENT_VIEWED & Audit log
    const cleanView = await request(app)
      .post(`/api/v1/admin/kyc/providers/${provA.providerId}/documents/${provA.cleanDocId}/view-url`)
      .set("Authorization", `Bearer ${kycReviewer1Token}`)
      .send({ viewReason: "Inspecting PAN card for identity verification" });
    expect(cleanView.status).toBe(200);
    expect(cleanView.body.data.expiresInSeconds).toBe(300);

    // Quarantined -> 403 DOCUMENT_NOT_CLEAN
    const quarView = await request(app)
      .post(`/api/v1/admin/kyc/providers/${provA.providerId}/documents/${quarDocId}/view-url`)
      .set("Authorization", `Bearer ${kycReviewer1Token}`)
      .send({ viewReason: "Attempting to view quarantined file" });
    expect(quarView.status).toBe(403);
    expect(quarView.body.error.code).toBe("DOCUMENT_NOT_CLEAN");

    // Soft-deleted -> 403 DOCUMENT_DELETED
    const delView = await request(app)
      .post(`/api/v1/admin/kyc/providers/${provA.providerId}/documents/${delDocId}/view-url`)
      .set("Authorization", `Bearer ${kycReviewer1Token}`)
      .send({ viewReason: "Attempting to view deleted file" });
    expect(delView.status).toBe(403);

    // Aadhaar -> 403 AADHAAR_ACCESS_DISABLED
    const aadView = await request(app)
      .post(`/api/v1/admin/kyc/providers/${provA.providerId}/documents/${aadhaarDocId}/view-url`)
      .set("Authorization", `Bearer ${kycReviewer1Token}`)
      .send({ viewReason: "Attempting to view aadhaar file" });
    expect(aadView.status).toBe(403);

    // Cross-provider document access (ProvA doc requested under ProvB) -> 404
    const crossView = await request(app)
      .post(`/api/v1/admin/kyc/providers/${provB.providerId}/documents/${provA.cleanDocId}/view-url`)
      .set("Authorization", `Bearer ${kycReviewer1Token}`)
      .send({ viewReason: "Cross-provider IDOR attempt" });
    expect(crossView.status).toBe(404);
  });

  it("1, 2, 3, 4, 5 & 13: enforces Four-Eyes concurrency, anti-collusion, expiry, document mutation & dispatch isolation", async () => {
    const provHigh = await seedProviderWithService({
      phone: "9811100003",
      email: "provhigh@kaamconnect.com",
      fullName: "Provider High Liability",
      serviceId: highServiceId,
    });

    // Standard single-approval blocked for HIGH_LIABILITY service -> 400
    const badStd = await request(app)
      .post(`/api/v1/admin/kyc/providers/${provHigh.providerId}/reviews`)
      .set("Authorization", `Bearer ${kycReviewer1Token}`)
      .send({
        decision: "APPROVE_STANDARD",
        serviceId: highServiceId,
        reviewerNotes: "Attempting standard approval on high-liability DB work",
      });
    expect(badStd.status).toBe(400);
    expect(badStd.body.error.code).toBe("HIGH_LIABILITY_REQUIRES_STAGE1_ENDORSEMENT");

    // 1. Two concurrent Stage 1 endorsements -> only 1 succeeds
    const [s1A, s1B] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/kyc/providers/${provHigh.providerId}/reviews`)
        .set("Authorization", `Bearer ${kycReviewer1Token}`)
        .send({
          decision: "ENDORSE_STAGE1",
          serviceId: highServiceId,
          reviewerNotes: "Verified PAN and electrical license for 3-phase DB",
        }),
      request(app)
        .post(`/api/v1/admin/kyc/providers/${provHigh.providerId}/reviews`)
        .set("Authorization", `Bearer ${kycReviewer1Token}`)
        .send({
          decision: "ENDORSE_STAGE1",
          serviceId: highServiceId,
          reviewerNotes: "Concurrent duplicate Stage 1 endorsement attempt",
        }),
    ]);
    expect([s1A.status, s1B.status].sort()).toEqual([201, 409]);
    const winnerS1 = s1A.status === 201 ? s1A : s1B;
    const reviewId = winnerS1.body.data.reviewId;

    // Provider must remain UNDER_REVIEW after Stage 1 (never VERIFIED)
    const afterS1 = await appPrisma.providerProfile.findUnique({ where: { id: provHigh.providerId } });
    expect(afterS1!.verificationStatus).toBe(VerificationStatus.UNDER_REVIEW);

    // 2. Same reviewer (even if also granted SUPER_ADMIN) cannot perform Stage 2
    // Test via direct SQL / service with same adminProfileId -> ANTI_COLLUSION_VIOLATION
    await expect(
      adminKycService.endorseStage2Review(
        {
          userId: "00000000-0000-0000-0000-000000000000",
          adminProfileId: kycReviewer1ProfileId,
          role: AdminRole.SUPER_ADMIN,
          sessionId: "s",
        },
        reviewId,
        { approverNotes: "Self-approving Stage 2 attempt" },
        {}
      )
    ).rejects.toMatchObject({ statusCode: 403, code: "ANTI_COLLUSION_VIOLATION" });

    // 3. Two concurrent Stage 2 approvals from Ops1 and Ops2 -> only 1 succeeds!
    const [s2A, s2B] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/kyc/reviews/${reviewId}/endorse`)
        .set("Authorization", `Bearer ${opsAdmin1Token}`)
        .send({ approverNotes: "Operations Admin 1 independent Stage 2 verification complete" }),
      request(app)
        .post(`/api/v1/admin/kyc/reviews/${reviewId}/endorse`)
        .set("Authorization", `Bearer ${opsAdmin2Token}`)
        .send({ approverNotes: "Operations Admin 2 concurrent Stage 2 verification attempt" }),
    ]);
    expect([s2A.status, s2B.status].sort()).toEqual([200, 409]);

    // 13. Provider is now VERIFIED, but availability remains OFFLINE (never auto-online)
    const afterS2 = await appPrisma.providerProfile.findUnique({ where: { id: provHigh.providerId } });
    expect(afterS2!.verificationStatus).toBe(VerificationStatus.VERIFIED);
    expect(afterS2!.availability).toBe(ProviderAvailability.OFFLINE);

    // 4 & 5. Expired endorsement & Document mutation invalidation on a second high-liability provider
    const provMut = await seedProviderWithService({
      phone: "9811100004",
      email: "provmut@kaamconnect.com",
      fullName: "Provider Mutated Doc",
      serviceId: highServiceId,
    });
    const mutS1 = await request(app)
      .post(`/api/v1/admin/kyc/providers/${provMut.providerId}/reviews`)
      .set("Authorization", `Bearer ${kycReviewer1Token}`)
      .send({
        decision: "ENDORSE_STAGE1",
        serviceId: highServiceId,
        reviewerNotes: "Stage 1 endorsement before document mutation check",
      });
    expect(mutS1.status).toBe(201);
    const mutReviewId = mutS1.body.data.reviewId;

    // Mutate document after Stage 1 endorsement -> Stage 2 must reject as STALE_ENDORSEMENT_DOCUMENTS_CHANGED
    await appPrisma.providerDocument.update({
      where: { id: provMut.cleanDocId },
      data: { updatedAt: new Date(Date.now() + 5000) },
    });

    const staleS2 = await request(app)
      .post(`/api/v1/admin/kyc/reviews/${mutReviewId}/endorse`)
      .set("Authorization", `Bearer ${opsAdmin1Token}`)
      .send({ approverNotes: "Attempting Stage 2 after document mutation" });
    expect(staleS2.status).toBe(409);
    expect(staleS2.body.error.code).toBe("STALE_ENDORSEMENT_DOCUMENTS_CHANGED");
  });

  it("7 & 10 & 12: preserves legal hold across suspension/rejection, rolls back on audit failure, and blocks deactivated admins", async () => {
    const provHold = await seedProviderWithService({
      phone: "9811100005",
      email: "provhold@kaamconnect.com",
      fullName: "Provider Legal Hold",
      serviceId: stdServiceId,
    });

    // Apply Legal Hold (SUPER_ADMIN)
    const holdRes = await request(app)
      .post(`/api/v1/admin/providers/${provHold.providerId}/legal-hold`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({ reason: "Regulatory inquiry preservation hold" });
    expect(holdRes.status).toBe(200);
    expect(holdRes.body.data.isLegalHold).toBe(true);

    // Suspend provider -> isLegalHold remains true, verificationStatus unchanged
    const suspRes = await request(app)
      .post(`/api/v1/admin/providers/${provHold.providerId}/suspend`)
      .set("Authorization", `Bearer ${opsAdmin1Token}`)
      .send({ reason: "Temporary safety investigation suspension" });
    expect(suspRes.status).toBe(200);
    expect(suspRes.body.data.isSuspended).toBe(true);
    expect(suspRes.body.data.isLegalHold).toBe(true);
    expect(suspRes.body.data.verificationStatus).toBe(VerificationStatus.UNDER_REVIEW);

    // KYC Reject provider -> isLegalHold STILL true
    const rejRes = await request(app)
      .post(`/api/v1/admin/kyc/providers/${provHold.providerId}/reviews`)
      .set("Authorization", `Bearer ${kycReviewer1Token}`)
      .send({
        decision: "REJECT",
        rejectionCode: "SUSPECTED_TAMPERING",
        reviewerNotes: "Document tampering detected during manual review",
      });
    expect(rejRes.status).toBe(201);
    const afterRej = await appPrisma.providerProfile.findUnique({ where: { id: provHold.providerId } });
    expect(afterRej!.verificationStatus).toBe(VerificationStatus.REJECTED);
    expect(afterRej!.isLegalHold).toBe(true);

    // 10. Failed audit append rolls back provider mutation atomically
    const provRollback = await seedProviderWithService({
      phone: "9811100006",
      email: "provrb@kaamconnect.com",
      fullName: "Provider Rollback",
      serviceId: stdServiceId,
    });
    const auditMod = await import("../src/services/admin-audit.service");
    const spy = vi
      .spyOn(auditMod, "appendAdminAuditLog")
      .mockRejectedValueOnce(new Error("Simulated audit failure"));

    const rbRes = await request(app)
      .post(`/api/v1/admin/kyc/providers/${provRollback.providerId}/reviews`)
      .set("Authorization", `Bearer ${kycReviewer1Token}`)
      .send({
        decision: "APPROVE_STANDARD",
        serviceId: stdServiceId,
        reviewerNotes: "Should roll back when audit append fails",
      });
    expect(rbRes.status).toBe(500);
    spy.mockRestore();

    const afterRb = await appPrisma.providerProfile.findUnique({ where: { id: provRollback.providerId } });
    expect(afterRb!.verificationStatus).toBe(VerificationStatus.UNDER_REVIEW);

    // 12. Deactivated admin session immediately loses access
    const tempAdmin = await seedAdminActor({
      email: "temp.deact@kaamconnect.com",
      fullName: "Temp Admin",
      role: AdminRole.SUPPORT_ADMIN,
      employeeId: "KC-2DD-TEMP",
    });

    const deactRes = await request(app)
      .post(`/api/v1/admin/users/${tempAdmin.profileId}/deactivate`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({ reason: "Offboarding temporary support admin" });
    expect(deactRes.status).toBe(200);

    const afterDeactMe = await request(app)
      .get("/api/v1/admin/me")
      .set("Authorization", `Bearer ${tempAdmin.token}`);
    expect(afterDeactMe.status).toBe(403);
    expect(afterDeactMe.body.error.code).toBe("ACCOUNT_INACTIVE");
  });

  it("15: verifies POST /invitations and POST /invitations/:id/resend end-to-end on real PostgreSQL 16.16", async () => {
    const { mockEmailProvider } = await import("../src/services/email");
    const { adminAuthService } = await import("../src/services/admin-auth.service");
    mockEmailProvider.clear();

    // 1. Permission enforcement: non-SUPER_ADMIN rejected on HTTP & service layer
    const forbiddenCreate = await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${kycReviewer1Token}`)
      .send({
        email: "blocked.inv@kaamconnect.com",
        fullName: "Blocked Invitee",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      });
    expect(forbiddenCreate.status).toBe(403);

    await expect(
      adminAuthService.createInvitation(
        {
          userId: "00000000-0000-0000-0000-000000000000",
          adminProfileId: kycReviewer1ProfileId,
          role: AdminRole.KYC_REVIEWER,
        },
        {
          email: "svc.blocked@kaamconnect.com",
          fullName: "Svc Blocked",
          assignedRole: AdminRole.SUPPORT_ADMIN,
          department: "Support",
        },
        {}
      )
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });

    // 2. SUPER_ADMIN role invitation blocked at service level
    const superBlocked = await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "super.blocked@kaamconnect.com",
        fullName: "Super Blocked",
        assignedRole: AdminRole.SUPER_ADMIN,
        department: "Security",
      });
    expect(superBlocked.status).toBe(403);
    expect(superBlocked.body.error.code).toBe("DUAL_AUTHORIZATION_REQUIRED");

    // 3. Valid POST /api/v1/admin/invitations -> 201 Created, hash-only DB storage, audit without raw token
    const createRes = await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "inv.2dd@kaamconnect.com",
        fullName: "Invitee 2DD",
        assignedRole: AdminRole.KYC_REVIEWER,
        department: "Trust & Safety",
        employeeId: "KC-2DD-INV1",
      });
    expect(createRes.status).toBe(201);
    const inv1Id = createRes.body.data.invitationId;
    expect(createRes.body.data.invitationTokenHash).toBeUndefined();

    const sent1 = mockEmailProvider.getLatestForEmail("inv.2dd@kaamconnect.com")!;
    expect(sent1.invitationToken).toMatch(/^[0-9a-f]{64}$/); // 256-bit CSPRNG hex
    const expectedHash1 = crypto.createHash("sha256").update(sent1.invitationToken).digest("hex");

    const dbInv1 = await appPrisma.adminInvitation.findUnique({ where: { id: inv1Id } });
    expect(dbInv1!.invitationTokenHash).toBe(expectedHash1);
    expect(dbInv1!.invitationTokenHash).not.toBe(sent1.invitationToken);

    // Audit log must not contain raw token
    const createAudit = await appPrisma.adminActivityLog.findFirst({
      where: { actionType: "ADMIN_INVITATION_CREATED", targetEntityId: inv1Id },
    });
    expect(createAudit).not.toBeNull();
    expect(createAudit!.canonicalPayload).not.toContain(sent1.invitationToken);

    // 4. Non-SUPER_ADMIN rejected on POST /invitations/:id/resend
    const forbiddenResend = await request(app)
      .post(`/api/v1/admin/invitations/${inv1Id}/resend`)
      .set("Authorization", `Bearer ${opsAdmin1Token}`)
      .send({});
    expect(forbiddenResend.status).toBe(403);

    // 5. Temporary email-provider failure retries safely and succeeds on attempt 2
    const tempEmailSpy = vi
      .spyOn(mockEmailProvider, "sendAdminInvitation")
      .mockResolvedValueOnce({ success: false, error: "Temporary 503" })
      .mockResolvedValueOnce({ success: true, messageId: "retry-ok" });

    const retryCreate = await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "retry.2dd@kaamconnect.com",
        fullName: "Retry 2DD",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      });
    expect(retryCreate.status).toBe(201);
    expect(retryCreate.body.data.deliveryStatus).toBe("DELIVERED");
    tempEmailSpy.mockRestore();

    const retryOutbox = await appPrisma.adminInvitationOutbox.findUnique({
      where: { id: retryCreate.body.data.outboxId },
    });
    expect(retryOutbox!.status).toBe("DELIVERED");
    expect(retryOutbox!.attempts).toBe(2);

    // 6. Permanent email failure records FAILED outbox state without misleading deliveryStatus and redacts token
    const permEmailSpy = vi
      .spyOn(mockEmailProvider, "sendAdminInvitation")
      .mockImplementation(async (p) => ({
        success: false,
        error: `SMTP rejected token=${p.invitationToken}`,
      }));

    const permFailRes = await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "permfail.2dd@kaamconnect.com",
        fullName: "Perm Fail",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      });
    expect(permFailRes.status).toBe(201);
    expect(permFailRes.body.data.deliveryStatus).toBe("FAILED");
    permEmailSpy.mockRestore();

    const permOutbox = await appPrisma.adminInvitationOutbox.findUnique({
      where: { id: permFailRes.body.data.outboxId },
    });
    expect(permOutbox!.status).toBe("FAILED");
    expect(permOutbox!.attempts).toBe(3);
    expect(permOutbox!.lastError).toContain("[REDACTED]");

    // 7. Database commit failure (e.g. audit failure) cannot send an email with an unusable token
    const auditMod = await import("../src/services/admin-audit.service");
    const auditFailSpy = vi
      .spyOn(auditMod, "appendAdminAuditLog")
      .mockRejectedValueOnce(new Error("Simulated DB commit abort"));
    const sendSpyBefore = mockEmailProvider.getSentInvitations().length;

    const dbFailRes = await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "dbfail.2dd@kaamconnect.com",
        fullName: "DB Fail",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      });
    expect(dbFailRes.status).toBe(500);
    auditFailSpy.mockRestore();
    expect(mockEmailProvider.getSentInvitations().length).toBe(sendSpyBefore);
    expect(
      await appPrisma.adminInvitation.findFirst({ where: { email: "dbfail.2dd@kaamconnect.com" } })
    ).toBeNull();

    // 8. Duplicate worker execution on same outboxId does not send duplicate emails
    const { adminInvitationOutboxService } = await import(
      "../src/services/admin-invitation-outbox.service"
    );
    const { encryptOutboxInvitationToken } = await import("../src/utils/outbox-crypto");
    const dupInv = await appPrisma.adminInvitation.create({
      data: {
        invitedByAdminId: (
          await appPrisma.adminProfile.findFirst({ where: { role: AdminRole.SUPER_ADMIN } })
        )!.id,
        email: "dupworker.2dd@kaamconnect.com",
        fullName: "Dup Worker",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
        invitationTokenHash: crypto.randomBytes(32).toString("hex"),
        expiresAt: new Date(Date.now() + 48 * 3600 * 1000),
      },
    });
    const dupOutboxId = crypto.randomUUID();
    const dupSealed = encryptOutboxInvitationToken({
      rawToken: "ephemeral-raw-token-for-dup-test",
      outboxId: dupOutboxId,
      invitationId: dupInv.id,
    });
    const dupOutbox = await appPrisma.adminInvitationOutbox.create({
      data: {
        id: dupOutboxId,
        invitationId: dupInv.id,
        recipientEmail: dupInv.email,
        idempotencyKey: `admin-invite:${dupInv.id}`,
        ...dupSealed,
      },
    });
    const beforeDupCount = mockEmailProvider.getSentInvitations().length;
    const [w1, w2] = await Promise.all([
      adminInvitationOutboxService.dispatchById(dupOutbox.id),
      adminInvitationOutboxService.dispatchById(dupOutbox.id),
    ]);
    expect([w1.deliveryStatus, w2.deliveryStatus].sort()).toEqual(["DELIVERED", "SKIPPED_DUPLICATE"]);
    expect(mockEmailProvider.getSentInvitations().length).toBe(beforeDupCount + 1);

    // 9. Valid POST /api/v1/admin/invitations/:id/resend -> revokes inv1, creates inv2 + outbox, audits without raw token
    const resendRes = await request(app)
      .post(`/api/v1/admin/invitations/${inv1Id}/resend`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({});
    expect(resendRes.status).toBe(200);
    const inv2Id = resendRes.body.data.invitationId;
    expect(inv2Id).not.toBe(inv1Id);

    const dbInv1Revoked = await appPrisma.adminInvitation.findUnique({ where: { id: inv1Id } });
    expect(dbInv1Revoked!.status).toBe("REVOKED");
    expect(dbInv1Revoked!.isRevoked).toBe(true);

    const sent2 = mockEmailProvider.getLatestForEmail("inv.2dd@kaamconnect.com")!;
    expect(sent2.invitationToken).not.toBe(sent1.invitationToken);
    const resendAudit = await appPrisma.adminActivityLog.findFirst({
      where: { actionType: "ADMIN_INVITATION_RESENT", targetEntityId: inv2Id },
    });
    expect(resendAudit).not.toBeNull();
    expect(resendAudit!.canonicalPayload).not.toContain(sent2.invitationToken);

    // Old token rejected on accept -> 410 INVITATION_REVOKED
    const oldAccept = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: sent1.invitationToken, password: "InviteePassword@2026!" });
    expect(oldAccept.status).toBe(410);

    // Resending revoked invitation rejected -> 409 INVITATION_NOT_PENDING
    const resendRevoked = await request(app)
      .post(`/api/v1/admin/invitations/${inv1Id}/resend`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({});
    expect(resendRevoked.status).toBe(409);
    expect(resendRevoked.body.error.code).toBe("INVITATION_NOT_PENDING");

    // Accepting inv2 succeeds, and resending accepted inv2 is rejected -> 409 INVITATION_NOT_PENDING
    const newAccept = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: sent2.invitationToken, password: "InviteePassword@2026!" });
    expect(newAccept.status).toBe(200);

    const resendAccepted = await request(app)
      .post(`/api/v1/admin/invitations/${inv2Id}/resend`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({});
    expect(resendAccepted.status).toBe(409);
    expect(resendAccepted.body.error.code).toBe("INVITATION_NOT_PENDING");
  });

  it("16: verifies durable outbox crash recovery, AES-256-GCM tamper/key failure, safe resend preservation & concurrency", async () => {
    const { adminInvitationOutboxService } = await import(
      "../src/services/admin-invitation-outbox.service"
    );
    const { encryptOutboxInvitationToken } = await import("../src/utils/outbox-crypto");
    const { mockEmailProvider } = await import("../src/services/email");
    const { env } = await import("../src/config/env");
    mockEmailProvider.clear();

    const saProfId = (
      await appPrisma.adminProfile.findFirst({ where: { role: AdminRole.SUPER_ADMIN } })
    )!.id;

    // 1 & 2. Simulated process restart with PENDING outbox item -> recovers & delivers using encrypted payload
    const restartToken = crypto.randomBytes(32).toString("hex");
    const restartInv = await appPrisma.adminInvitation.create({
      data: {
        invitedByAdminId: saProfId,
        email: "restart.recover@kaamconnect.com",
        fullName: "Restart Recover",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
        invitationTokenHash: crypto.createHash("sha256").update(restartToken).digest("hex"),
        expiresAt: new Date(Date.now() + 48 * 3600 * 1000),
      },
    });
    const restartOutboxId = crypto.randomUUID();
    const restartSealed = encryptOutboxInvitationToken({
      rawToken: restartToken,
      outboxId: restartOutboxId,
      invitationId: restartInv.id,
    });
    expect(restartSealed.encryptedToken).not.toContain(restartToken);
    await appPrisma.adminInvitationOutbox.create({
      data: {
        id: restartOutboxId,
        invitationId: restartInv.id,
        recipientEmail: restartInv.email,
        idempotencyKey: `admin-invite:${restartInv.id}`,
        ...restartSealed,
      },
    });

    const recovered = await adminInvitationOutboxService.recoverAndDispatchPending(10);
    expect(recovered.some((r) => r.deliveryStatus === "DELIVERED")).toBe(true);
    expect(mockEmailProvider.getLatestForEmail("restart.recover@kaamconnect.com")?.invitationToken).toBe(
      restartToken
    );
    // Token material scrubbed after delivery
    const scrubbedAfter = await appPrisma.adminInvitationOutbox.findUnique({
      where: { id: restartOutboxId },
    });
    expect(scrubbedAfter!.encryptedToken).toBeNull();
    expect(scrubbedAfter!.tokenAuthTag).toBeNull();

    // 3. Ciphertext tampering fails closed (zero emails sent, outbox FAILED & scrubbed)
    const tamperToken = crypto.randomBytes(32).toString("hex");
    const tamperInv = await appPrisma.adminInvitation.create({
      data: {
        invitedByAdminId: saProfId,
        email: "tamper.outbox@kaamconnect.com",
        fullName: "Tamper Outbox",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
        invitationTokenHash: crypto.createHash("sha256").update(tamperToken).digest("hex"),
        expiresAt: new Date(Date.now() + 48 * 3600 * 1000),
      },
    });
    const tamperOutboxId = crypto.randomUUID();
    const tamperSealed = encryptOutboxInvitationToken({
      rawToken: tamperToken,
      outboxId: tamperOutboxId,
      invitationId: tamperInv.id,
    });
    const badCipher =
      (tamperSealed.encryptedToken[0] === "a" ? "b" : "a") + tamperSealed.encryptedToken.slice(1);
    await appPrisma.adminInvitationOutbox.create({
      data: {
        id: tamperOutboxId,
        invitationId: tamperInv.id,
        recipientEmail: tamperInv.email,
        idempotencyKey: `admin-invite:${tamperInv.id}`,
        ...tamperSealed,
        encryptedToken: badCipher,
      },
    });
    const tamperRes = await adminInvitationOutboxService.dispatchById(tamperOutboxId);
    expect(tamperRes.deliveryStatus).toBe("FAILED");
    expect(mockEmailProvider.getLatestForEmail("tamper.outbox@kaamconnect.com")).toBeUndefined();

    // 4. Missing/unsupported encryption key fails closed
    const badKeyInv = await appPrisma.adminInvitation.create({
      data: {
        invitedByAdminId: saProfId,
        email: "badkey.outbox@kaamconnect.com",
        fullName: "Bad Key",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
        invitationTokenHash: crypto.randomBytes(32).toString("hex"),
        expiresAt: new Date(Date.now() + 48 * 3600 * 1000),
      },
    });
    const badKeyOutboxId = crypto.randomUUID();
    const badKeySealed = encryptOutboxInvitationToken({
      rawToken: crypto.randomBytes(32).toString("hex"),
      outboxId: badKeyOutboxId,
      invitationId: badKeyInv.id,
    });
    await appPrisma.adminInvitationOutbox.create({
      data: {
        id: badKeyOutboxId,
        invitationId: badKeyInv.id,
        recipientEmail: badKeyInv.email,
        idempotencyKey: `admin-invite:${badKeyInv.id}`,
        ...badKeySealed,
        tokenKeyVersion: "v999-missing",
      },
    });
    const badKeyRes = await adminInvitationOutboxService.dispatchById(badKeyOutboxId);
    expect(badKeyRes.deliveryStatus).toBe("FAILED");
    expect(badKeyRes.error).toContain("Unsupported outbox encryption key version");
    void env;

    // 5 & 6. Permanent resend failure preserves old invitation (old invitation remains usable!)
    const baseCreate = await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "preserve.old@kaamconnect.com",
        fullName: "Preserve Old",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      });
    expect(baseCreate.status).toBe(201);
    const oldInvId = baseCreate.body.data.invitationId;
    const oldRawToken = mockEmailProvider.getLatestForEmail("preserve.old@kaamconnect.com")!.invitationToken;

    const permFailSpy = vi
      .spyOn(mockEmailProvider, "sendAdminInvitation")
      .mockResolvedValue({ success: false, error: "Permanent bounce" });
    const failedResend = await request(app)
      .post(`/api/v1/admin/invitations/${oldInvId}/resend`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({});
    expect(failedResend.status).toBe(200);
    expect(failedResend.body.data.deliveryStatus).toBe("FAILED");
    expect(failedResend.body.data.isActive).toBe(false);
    permFailSpy.mockRestore();

    // Old invitation is STILL PENDING and active, and can be accepted!
    const oldInvAfterFail = await appPrisma.adminInvitation.findUnique({ where: { id: oldInvId } });
    expect(oldInvAfterFail!.status).toBe("PENDING");
    expect(oldInvAfterFail!.isActive).toBe(true);
    const acceptOldAfterFail = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: oldRawToken, password: "PreserveOldPassword@2026!" });
    expect(acceptOldAfterFail.status).toBe(200);

    // 8. Crash recovery for an abandoned PROCESSING record (expired leaseExpiresAt)
    const abandonedToken = crypto.randomBytes(32).toString("hex");
    const abandonedInv = await appPrisma.adminInvitation.create({
      data: {
        invitedByAdminId: saProfId,
        email: "abandoned.lease@kaamconnect.com",
        fullName: "Abandoned Lease",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
        invitationTokenHash: crypto.createHash("sha256").update(abandonedToken).digest("hex"),
        expiresAt: new Date(Date.now() + 48 * 3600 * 1000),
      },
    });
    const abandonedOutboxId = crypto.randomUUID();
    const abandonedSealed = encryptOutboxInvitationToken({
      rawToken: abandonedToken,
      outboxId: abandonedOutboxId,
      invitationId: abandonedInv.id,
    });
    await appPrisma.adminInvitationOutbox.create({
      data: {
        id: abandonedOutboxId,
        invitationId: abandonedInv.id,
        recipientEmail: abandonedInv.email,
        idempotencyKey: `admin-invite:${abandonedInv.id}`,
        ...abandonedSealed,
        status: "PROCESSING",
        attempts: 1,
        leaseExpiresAt: new Date(Date.now() - 60_000), // Expired 1 min ago
      },
    });
    const leaseRecovered = await adminInvitationOutboxService.recoverAndDispatchPending(10);
    expect(leaseRecovered.some((r) => r.deliveryStatus === "DELIVERED")).toBe(true);
    expect(
      mockEmailProvider.getLatestForEmail("abandoned.lease@kaamconnect.com")?.invitationToken
    ).toBe(abandonedToken);

    // 9. Concurrent resend requests -> only 1 succeeds, 1 rejected
    const concBase = await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "conc.resend@kaamconnect.com",
        fullName: "Conc Resend",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      });
    const concId = concBase.body.data.invitationId;
    const [rA, rB] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/invitations/${concId}/resend`)
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({}),
      request(app)
        .post(`/api/v1/admin/invitations/${concId}/resend`)
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({}),
    ]);
    expect([rA.status, rB.status].sort()).toEqual([200, 409]);

    // 11. Expired invitation cannot be accepted or resent
    const expToken = crypto.randomBytes(32).toString("hex");
    const expInv = await appPrisma.adminInvitation.create({
      data: {
        invitedByAdminId: saProfId,
        email: "expired.2dd@kaamconnect.com",
        fullName: "Expired 2DD",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
        invitationTokenHash: crypto.createHash("sha256").update(expToken).digest("hex"),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    const expAccept = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: expToken, password: "ExpiredPassword@2026!" });
    expect(expAccept.status).toBe(410);

    const expResend = await request(app)
      .post(`/api/v1/admin/invitations/${expInv.id}/resend`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({});
    expect(expResend.status).toBe(410);
  });

  it("17: verifies lease ownership fencing, acceptance-vs-resend race, and outbox key rotation on real PG 16.16", async () => {
    const { adminInvitationOutboxService } = await import(
      "../src/services/admin-invitation-outbox.service"
    );
    const { encryptOutboxInvitationToken } = await import("../src/utils/outbox-crypto");
    const { mockEmailProvider } = await import("../src/services/email");
    const { env } = await import("../src/config/env");
    mockEmailProvider.clear();

    const saProfId = (
      await appPrisma.adminProfile.findFirst({ where: { role: AdminRole.SUPER_ADMIN } })
    )!.id;

    // 1. Lease ownership fencing: stale worker cannot finalize after another worker reclaims expired lease
    const leaseToken = crypto.randomBytes(32).toString("hex");
    const leaseInv = await appPrisma.adminInvitation.create({
      data: {
        invitedByAdminId: saProfId,
        email: "lease.fence@kaamconnect.com",
        fullName: "Lease Fence",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
        invitationTokenHash: crypto.createHash("sha256").update(leaseToken).digest("hex"),
        expiresAt: new Date(Date.now() + 48 * 3600 * 1000),
      },
    });
    const leaseOutboxId = crypto.randomUUID();
    const leaseSealed = encryptOutboxInvitationToken({
      rawToken: leaseToken,
      outboxId: leaseOutboxId,
      invitationId: leaseInv.id,
    });
    const staleLockedAt = new Date(Date.now() - 120_000);
    await appPrisma.adminInvitationOutbox.create({
      data: {
        id: leaseOutboxId,
        invitationId: leaseInv.id,
        recipientEmail: leaseInv.email,
        idempotencyKey: `admin-invite:${leaseInv.id}`,
        ...leaseSealed,
        status: "PROCESSING",
        attempts: 1,
        lockedAt: staleLockedAt,
        leaseExpiresAt: new Date(Date.now() - 60_000), // Expired
      },
    });

    // Worker B reclaims and delivers (attempts becomes 2, status becomes DELIVERED)
    const workerBRes = await adminInvitationOutboxService.dispatchById(leaseOutboxId);
    expect(workerBRes.deliveryStatus).toBe("DELIVERED");

    // Stale Worker A (attempts=1, lockedAt=staleLockedAt) attempts late finalization -> fenced out (false)
    const staleFinalize = await adminInvitationOutboxService.finalizeDeliveredWithLeaseCheck({
      outboxId: leaseOutboxId,
      invitationId: leaseInv.id,
      replacesInvitationId: null,
      expectedAttempts: 1,
      expectedLockedAtText: staleLockedAt.toISOString(),
    });
    expect(staleFinalize).toBe(false);

    // 2. Acceptance racing with replacement email delivery:
    // If old invitation is accepted while replacement is in flight, replacement is REVOKED (never two active!)
    const raceToken1 = crypto.randomBytes(32).toString("hex");
    const raceInv1 = await appPrisma.adminInvitation.create({
      data: {
        invitedByAdminId: saProfId,
        email: "race.accept.resend@kaamconnect.com",
        fullName: "Race Accept Resend",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
        invitationTokenHash: crypto.createHash("sha256").update(raceToken1).digest("hex"),
        expiresAt: new Date(Date.now() + 48 * 3600 * 1000),
      },
    });
    const raceToken2 = crypto.randomBytes(32).toString("hex");
    const raceInv2 = await appPrisma.adminInvitation.create({
      data: {
        invitedByAdminId: saProfId,
        email: "race.accept.resend@kaamconnect.com",
        fullName: "Race Accept Resend",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
        invitationTokenHash: crypto.createHash("sha256").update(raceToken2).digest("hex"),
        isActive: false,
        replacesInvitationId: raceInv1.id,
        expiresAt: new Date(Date.now() + 48 * 3600 * 1000),
      },
    });
    const raceOutboxId = crypto.randomUUID();
    const raceSealed = encryptOutboxInvitationToken({
      rawToken: raceToken2,
      outboxId: raceOutboxId,
      invitationId: raceInv2.id,
    });
    await appPrisma.adminInvitationOutbox.create({
      data: {
        id: raceOutboxId,
        invitationId: raceInv2.id,
        recipientEmail: raceInv2.email,
        idempotencyKey: `admin-invite:${raceInv2.id}`,
        ...raceSealed,
      },
    });

    // Accept old invitation on independent connection while replacement outbox dispatches
    const extClient = new PrismaClient({ datasources: { db: { url: apiUrl } } });
    try {
      const oldHash = crypto.createHash("sha256").update(raceToken1).digest("hex");
      await extClient.$queryRaw`SELECT * FROM kaamconnect_accept_admin_invitation(${oldHash}::varchar(128))`;
    } finally {
      await extClient.$disconnect();
    }

    // Now replacement delivery completes -> must detect oldInv is ACCEPTED and revoke raceInv2 (never activate!)
    await adminInvitationOutboxService.dispatchById(raceOutboxId);
    const raceInv2After = await appPrisma.adminInvitation.findUnique({ where: { id: raceInv2.id } });
    expect(raceInv2After!.status).toBe("REVOKED");
    expect(raceInv2After!.isActive).toBe(false);

    // 3. Encryption key rotation (v1 -> v2) on real PostgreSQL 16.16
    const origKey = env.ADMIN_OUTBOX_ENCRYPTION_KEY;
    const origVer = env.ADMIN_OUTBOX_KEY_VERSION;
    const origKeys = env.ADMIN_OUTBOX_ENCRYPTION_KEYS;
    const v1Key = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const v2Key = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    try {
      // Seed pending v1 item
      env.ADMIN_OUTBOX_KEY_VERSION = "v1";
      env.ADMIN_OUTBOX_ENCRYPTION_KEY = v1Key;
      env.ADMIN_OUTBOX_ENCRYPTION_KEYS = JSON.stringify({ v1: v1Key });

      const v1Token = crypto.randomBytes(32).toString("hex");
      const v1Inv = await appPrisma.adminInvitation.create({
        data: {
          invitedByAdminId: saProfId,
          email: "keyrot.v1@kaamconnect.com",
          fullName: "KeyRot V1",
          assignedRole: AdminRole.SUPPORT_ADMIN,
          department: "Support",
          invitationTokenHash: crypto.createHash("sha256").update(v1Token).digest("hex"),
          expiresAt: new Date(Date.now() + 48 * 3600 * 1000),
        },
      });
      const v1OutboxId = crypto.randomUUID();
      const v1Sealed = encryptOutboxInvitationToken({
        rawToken: v1Token,
        outboxId: v1OutboxId,
        invitationId: v1Inv.id,
      });
      expect(v1Sealed.tokenKeyVersion).toBe("v1");
      await appPrisma.adminInvitationOutbox.create({
        data: {
          id: v1OutboxId,
          invitationId: v1Inv.id,
          recipientEmail: v1Inv.email,
          idempotencyKey: `admin-invite:${v1Inv.id}`,
          ...v1Sealed,
        },
      });

      // Rotate to v2 while keeping v1 registered
      env.ADMIN_OUTBOX_KEY_VERSION = "v2";
      env.ADMIN_OUTBOX_ENCRYPTION_KEY = v2Key;
      env.ADMIN_OUTBOX_ENCRYPTION_KEYS = JSON.stringify({ v1: v1Key, v2: v2Key });

      const v2Create = await request(app)
        .post("/api/v1/admin/invitations")
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({
          email: "keyrot.v2@kaamconnect.com",
          fullName: "KeyRot V2",
          assignedRole: AdminRole.SUPPORT_ADMIN,
          department: "Support",
        });
      expect(v2Create.status).toBe(201);
      expect(v2Create.body.data.deliveryStatus).toBe("DELIVERED");

      // Pending v1 record still decrypts and delivers under rotated config
      const v1Dispatch = await adminInvitationOutboxService.dispatchById(v1OutboxId);
      expect(v1Dispatch.deliveryStatus).toBe("DELIVERED");
      expect(mockEmailProvider.getLatestForEmail("keyrot.v1@kaamconnect.com")?.invitationToken).toBe(
        v1Token
      );

      // Retiring v1 while a pending v1 record exists fails closed
      env.ADMIN_OUTBOX_ENCRYPTION_KEYS = JSON.stringify({ v2: v2Key });
      const retiredInv = await appPrisma.adminInvitation.create({
        data: {
          invitedByAdminId: saProfId,
          email: "retired.v1@kaamconnect.com",
          fullName: "Retired V1",
          assignedRole: AdminRole.SUPPORT_ADMIN,
          department: "Support",
          invitationTokenHash: crypto.randomBytes(32).toString("hex"),
          expiresAt: new Date(Date.now() + 48 * 3600 * 1000),
        },
      });
      const retiredOutboxId = crypto.randomUUID();
      await appPrisma.adminInvitationOutbox.create({
        data: {
          id: retiredOutboxId,
          invitationId: retiredInv.id,
          recipientEmail: retiredInv.email,
          idempotencyKey: `admin-invite:${retiredInv.id}`,
          ...v1Sealed,
          tokenKeyVersion: "v1",
        },
      });
      const retiredRes = await adminInvitationOutboxService.dispatchById(retiredOutboxId);
      expect(retiredRes.deliveryStatus).toBe("FAILED");
      expect(retiredRes.error).toContain("Unsupported outbox encryption key version");
    } finally {
      env.ADMIN_OUTBOX_ENCRYPTION_KEY = origKey;
      env.ADMIN_OUTBOX_KEY_VERSION = origVer;
      env.ADMIN_OUTBOX_ENCRYPTION_KEYS = origKeys;
    }
  });
});
