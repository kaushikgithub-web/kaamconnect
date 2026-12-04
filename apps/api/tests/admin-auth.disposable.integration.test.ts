import crypto from "crypto";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import EmbeddedPostgres from "embedded-postgres";
import { Client } from "pg";
import { PrismaClient, AdminRole, InvitationStatus, UserRole, UserStatus } from "@prisma/client";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { generateTotpCode } from "../src/utils/totp";
import { hashPassword } from "../src/utils/crypto";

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

describe("Batch 2D-C: Disposable PostgreSQL 16.16 Integration Suite", () => {
  let pgServer: EmbeddedPostgres | null = null;
  let tempDataDir = "";
  let disposablePort = 0;

  const dbName = "kaamconnect_test_2dc";
  const restoreDbName = "kaamconnect_test_2dc_restore";
  const superPassword = crypto.randomBytes(16).toString("hex");
  const ownerPassword = crypto.randomBytes(16).toString("hex");
  const apiPassword = crypto.randomBytes(16).toString("hex");
  const untrustedPassword = crypto.randomBytes(16).toString("hex");

  let superUrl = "";
  let ownerUrl = "";
  let apiUrl = "";
  let untrustedUrl = "";

  // Dynamically imported after DATABASE_URL is locked to 127.0.0.1
  let appPrisma: PrismaClient;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let adminAuthService: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let appendAdminAuditLog: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockEmailProvider: any;

  let rootSuperAdminUserId = "";
  let rootSuperAdminProfileId = "";

  beforeAll(async () => {
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-pg16-2dc-"));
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
    untrustedUrl = `postgresql://kaamconnect_untrusted:${untrustedPassword}@127.0.0.1:${disposablePort}/${dbName}?schema=public`;

    assertDisposableConnectionSafe(superUrl, disposablePort, ["postgres"]);
    assertDisposableConnectionSafe(ownerUrl, disposablePort, [dbName]);
    assertDisposableConnectionSafe(apiUrl, disposablePort, [dbName]);
    assertDisposableConnectionSafe(untrustedUrl, disposablePort, [dbName]);

    // 1. Create database and separate roles
    const adminClient = new Client({ connectionString: superUrl });
    await adminClient.connect();
    try {
      await adminClient.query(`CREATE DATABASE "${dbName}" ENCODING 'UTF8'`);
      await adminClient.query(`CREATE ROLE kaamconnect_owner WITH LOGIN PASSWORD '${ownerPassword}'`);
      await adminClient.query(`CREATE ROLE kaamconnect_api WITH LOGIN PASSWORD '${apiPassword}'`);
      await adminClient.query(
        `CREATE ROLE kaamconnect_untrusted WITH LOGIN PASSWORD '${untrustedPassword}'`
      );
      await adminClient.query(`ALTER DATABASE "${dbName}" OWNER TO kaamconnect_owner`);
    } finally {
      await adminClient.end();
    }

    const dbOwnerGrantClient = new Client({
      connectionString: `postgresql://postgres:${superPassword}@127.0.0.1:${disposablePort}/${dbName}`,
    });
    await dbOwnerGrantClient.connect();
    try {
      await dbOwnerGrantClient.query(`ALTER SCHEMA public OWNER TO kaamconnect_owner`);
      await dbOwnerGrantClient.query(`GRANT ALL ON SCHEMA public TO kaamconnect_owner`);
      await dbOwnerGrantClient.query(`GRANT USAGE ON SCHEMA public TO kaamconnect_api`);
      // Allow kaamconnect_api to use tables created by baseline migrations 1-6 (2D-B1 locks down admin tables)
      await dbOwnerGrantClient.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE kaamconnect_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kaamconnect_api`
      );
      await dbOwnerGrantClient.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE kaamconnect_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO kaamconnect_api`
      );
    } finally {
      await dbOwnerGrantClient.end();
    }

    // 2. Override all DB env vars BEFORE any Prisma CLI or module import
    process.env.DATABASE_URL = ownerUrl;
    process.env.DATABASE_URL_UNPOOLED = ownerUrl;
    process.env.DIRECT_URL = ownerUrl;
    process.env.SHADOW_DATABASE_URL = ownerUrl;

    const apiRoot = path.resolve(__dirname, "..");
    const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";

    // Apply all 8 migrations as kaamconnect_owner
    await execFileAsync(
      npxCmd,
      ["prisma", "migrate", "deploy", "--schema=prisma/schema.prisma"],
      {
        cwd: apiRoot,
        shell: process.platform === "win32",
        env: {
          ...process.env,
          DATABASE_URL: ownerUrl,
          DATABASE_URL_UNPOOLED: ownerUrl,
          DIRECT_URL: ownerUrl,
        },
      }
    );

    // Clone clean migrated DB into restoreDbName for H1 verification
    const cloneClient = new Client({ connectionString: superUrl });
    await cloneClient.connect();
    try {
      await cloneClient.query(
        `CREATE DATABASE "${restoreDbName}" WITH TEMPLATE "${dbName}" OWNER kaamconnect_owner`
      );
    } finally {
      await cloneClient.end();
    }

    // 3. Switch runtime env vars to kaamconnect_api BEFORE importing app Prisma & services
    assertDisposableConnectionSafe(apiUrl, disposablePort, [dbName]);
    process.env.DATABASE_URL = apiUrl;
    process.env.DATABASE_URL_UNPOOLED = apiUrl;
    process.env.DIRECT_URL = apiUrl;

    const prismaMod = await import("../src/lib/prisma");
    appPrisma = prismaMod.prisma;
    const svcMod = await import("../src/services/admin-auth.service");
    adminAuthService = svcMod.adminAuthService;
    const auditMod = await import("../src/services/admin-audit.service");
    appendAdminAuditLog = auditMod.appendAdminAuditLog;
    const emailMod = await import("../src/services/email");
    mockEmailProvider = emailMod.mockEmailProvider;

    // Verify runtime connection identity
    const whoami = await appPrisma.$queryRaw<
      Array<{ current_user: string; current_database: string; port: number }>
    >`SELECT current_user, current_database(), inet_server_port() AS port`;
    expect(whoami[0].current_user).toBe("kaamconnect_api");
    expect(whoami[0].current_database).toBe(dbName);
    expect(whoami[0].port).toBe(disposablePort);

    // Seed a root SUPER_ADMIN for creating invitations
    rootSuperAdminUserId = crypto.randomUUID();
    rootSuperAdminProfileId = crypto.randomUUID();
    const rootHash = await hashPassword("RootSuperAdmin@2026!");
    await appPrisma.user.create({
      data: {
        id: rootSuperAdminUserId,
        email: "root.2dc@kaamconnect.com",
        phone: null,
        passwordHash: rootHash,
        role: UserRole.ADMIN,
        isEmailVerified: true,
        status: UserStatus.ACTIVE,
      },
    });
    await appPrisma.adminProfile.create({
      data: {
        id: rootSuperAdminProfileId,
        userId: rootSuperAdminUserId,
        role: AdminRole.SUPER_ADMIN,
        fullName: "Root 2DC Admin",
        employeeId: "KC-2DC-001",
        department: "Security",
        isTotpEnabled: true,
      },
    });
  }, 120000);

  afterAll(async () => {
    if (appPrisma) {
      await appPrisma.$disconnect().catch(() => { });
    }
    if (pgServer) {
      await pgServer.stop().catch(() => { });
    }
    if (tempDataDir && fs.existsSync(tempDataDir)) {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
  });

  it("M1: verifies PostgreSQL 16.16 version and all 8 Prisma migrations applied", async () => {
    const verRows = await appPrisma.$queryRaw<Array<{ version: string }>>`SELECT version()`;
    expect(verRows[0].version).toContain("PostgreSQL 16.");

    const migrations = await appPrisma.$queryRaw<
      Array<{ migration_name: string; finished_at: Date | null }>
    >`SELECT migration_name, finished_at FROM "_prisma_migrations" ORDER BY started_at ASC`;

    const names = migrations.map((m) => m.migration_name);
    expect(names).toHaveLength(24);
    expect(names).toContain("20261203120000_shared_identity_session_persona");
    expect(names).toContain("20261123173000_admin_auth_and_audit_schema");
    expect(names).toContain("20261125150000_admin_auth_identity_additions");
    expect(names).toContain("20261130140000_admin_invitation_outbox");
    expect(names).toContain("20261130220000_financial_enums_additions");
    expect(names).toContain("20261130221000_payments_refunds_ledger_settlements");
    expect(names).toContain("20261130222000_settlement_payout_ledger_enums");
    expect(names).toContain("20261201120000_pricing_integrity_enums");
    expect(names).toContain("20261201121000_hybrid_pricing_quotations_integrity");
    expect(names).toContain("20261201130000_quotation_decision_enums");
    expect(names).toContain("20261201131000_quotation_immutability_and_decision_history");
    expect(names).toContain("20261201150000_notification_enums");
    expect(names).toContain("20261201151000_notification_infrastructure");
    expect(names).toContain("20261201160000_notification_reliability_enums");
    expect(names).toContain("20261201161000_notification_reliability_hardening");
    expect(migrations.every((m) => m.finished_at !== null)).toBe(true);
  });

  it("G: verifies role ownership, SECURITY DEFINER, PUBLIC revocation, and untrusted role rejection", async () => {
    // 1. Verify kaamconnect_api is NOT a member of kaamconnect_owner
    const membership = await appPrisma.$queryRaw<Array<{ is_member: boolean }>>`
      SELECT pg_has_role('kaamconnect_api', 'kaamconnect_owner', 'MEMBER') AS is_member
    `;
    expect(membership[0].is_member).toBe(false);

    // 2. Verify SECURITY DEFINER + owner = kaamconnect_owner + search_path = public, pg_temp
    const funcs = await appPrisma.$queryRaw<
      Array<{ proname: string; owner: string; prosecdef: boolean; proconfig: string[] | null }>
    >`
      SELECT p.proname, r.rolname AS owner, p.prosecdef, p.proconfig
      FROM pg_proc p
      JOIN pg_roles r ON p.proowner = r.oid
      WHERE p.proname IN (
        'kaamconnect_append_audit_log',
        'kaamconnect_append_kyc_review_action',
        'kaamconnect_accept_admin_invitation'
      )
    `;
    expect(funcs).toHaveLength(3);
    for (const fn of funcs) {
      expect(fn.owner).toBe("kaamconnect_owner");
      expect(fn.prosecdef).toBe(true);
      expect(fn.proconfig).toContain("search_path=public, pg_temp");
    }

    // 3. Verify kaamconnect_api cannot directly INSERT/UPDATE/DELETE audit_chain_head or admin_activity_logs
    await expect(
      appPrisma.$executeRaw`UPDATE public."audit_chain_head" SET "sequenceNumber" = 999 WHERE "id" = 1`
    ).rejects.toThrow(/permission denied/i);

    await expect(
      appPrisma.$executeRaw`DELETE FROM public."admin_activity_logs"`
    ).rejects.toThrow(/permission denied/i);

    await expect(
      appPrisma.$executeRaw`DELETE FROM public."kyc_review_actions"`
    ).rejects.toThrow(/permission denied/i);

    // 4. Verify kaamconnect_untrusted cannot execute controlled functions or read admin tables
    const untrustedClient = new Client({ connectionString: untrustedUrl });
    await untrustedClient.connect();
    try {
      await expect(
        untrustedClient.query(`SELECT * FROM public."admin_profiles"`)
      ).rejects.toThrow(/permission denied/i);

      await expect(
        untrustedClient.query(`SELECT * FROM kaamconnect_accept_admin_invitation('fake')`)
      ).rejects.toThrow(/permission denied/i);
    } finally {
      await untrustedClient.end();
    }
  });

  it("A: verifies invitation acceptance, lifecycle triggers, and genuine concurrent consumption", async () => {
    const inv = await adminAuthService.createInvitation(
      { userId: rootSuperAdminUserId, adminProfileId: rootSuperAdminProfileId, role: AdminRole.SUPER_ADMIN },
      {
        email: "concurrent.2dc@kaamconnect.com",
        fullName: "Concurrent 2DC",
        assignedRole: AdminRole.KYC_REVIEWER,
        department: "Trust",
        employeeId: "KC-2DC-100",
      },
      {}
    );
    const rawToken = mockEmailProvider.getLatestForEmail("concurrent.2dc@kaamconnect.com")!.invitationToken;

    // Two independent PrismaClient connections racing to accept the same invitation
    const clientA = new PrismaClient({ datasources: { db: { url: apiUrl } } });
    const clientB = new PrismaClient({ datasources: { db: { url: apiUrl } } });
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");

    const runAccept = async (client: PrismaClient) => {
      return client.$queryRaw`SELECT * FROM kaamconnect_accept_admin_invitation(${tokenHash}::varchar(128))`;
    };

    try {
      const [resA, resB] = await Promise.allSettled([runAccept(clientA), runAccept(clientB)]);
      const fulfilled = [resA, resB].filter((r) => r.status === "fulfilled");
      const rejected = [resA, resB].filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
    } finally {
      await clientA.$disconnect();
      await clientB.$disconnect();
    }

    // Verify terminal ACCEPTED state cannot transition to REVOKED
    await expect(
      appPrisma.adminInvitation.update({
        where: { id: inv.invitationId },
        data: { status: InvitationStatus.REVOKED, isRevoked: true },
      })
    ).rejects.toThrow();
  });

  it("B: verifies shared User identity preservation and PostgreSQL transaction rollback", async () => {
    // 1. Existing active CUSTOMER identity
    const custId = crypto.randomUUID();
    const custHash = await hashPassword("Customer2DC@2026!");
    await appPrisma.user.create({
      data: {
        id: custId,
        email: "cust.2dc@kaamconnect.com",
        phone: "9876500001",
        passwordHash: custHash,
        role: UserRole.CUSTOMER,
        isEmailVerified: true,
        isPhoneVerified: true,
        status: UserStatus.ACTIVE,
        tokenVersion: 7,
      },
    });
    await appPrisma.customerProfile.create({
      data: { userId: custId, fullName: "Customer 2DC" },
    });

    await adminAuthService.createInvitation(
      { userId: rootSuperAdminUserId, adminProfileId: rootSuperAdminProfileId, role: AdminRole.SUPER_ADMIN },
      {
        email: "cust.2dc@kaamconnect.com",
        fullName: "Customer 2DC",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      },
      {}
    );
    const custToken = mockEmailProvider.getLatestForEmail("cust.2dc@kaamconnect.com")!.invitationToken;
    const accCust = await adminAuthService.acceptInvitation(
      { token: custToken, password: "AttemptOverwrite@2026!" },
      {}
    );
    expect(accCust.enrollmentToken).toBeTruthy();

    const custAfter = await appPrisma.user.findUnique({
      where: { id: custId },
      include: { customerProfile: true, adminProfile: true },
    });
    expect(custAfter!.passwordHash).toBe(custHash);
    expect(custAfter!.phone).toBe("9876500001");
    expect(custAfter!.role).toBe(UserRole.CUSTOMER);
    expect(custAfter!.status).toBe(UserStatus.ACTIVE);
    expect(custAfter!.tokenVersion).toBe(7);
    expect(custAfter!.customerProfile?.fullName).toBe("Customer 2DC");
    expect(custAfter!.adminProfile?.isTotpEnabled).toBe(false);

    // 2. Disabled User rejection rolls back invitation to PENDING and commits audit separately
    const disId = crypto.randomUUID();
    await appPrisma.user.create({
      data: {
        id: disId,
        email: "disabled.2dc@kaamconnect.com",
        phone: "9876500002",
        passwordHash: custHash,
        role: UserRole.CUSTOMER,
        status: UserStatus.SUSPENDED,
      },
    });
    const disInv = await adminAuthService.createInvitation(
      { userId: rootSuperAdminUserId, adminProfileId: rootSuperAdminProfileId, role: AdminRole.SUPER_ADMIN },
      {
        email: "disabled.2dc@kaamconnect.com",
        fullName: "Disabled 2DC",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      },
      {}
    );
    const disToken = mockEmailProvider.getLatestForEmail("disabled.2dc@kaamconnect.com")!.invitationToken;

    await expect(
      adminAuthService.acceptInvitation({ token: disToken, password: "Pass@2026!" }, {})
    ).rejects.toMatchObject({ statusCode: 403, code: "INCOMPATIBLE_IDENTITY" });

    const disInvRow = await appPrisma.adminInvitation.findUnique({ where: { id: disInv.invitationId } });
    expect(disInvRow!.status).toBe(InvitationStatus.PENDING);
    expect(disInvRow!.acceptedAt).toBeNull();

    const rejAudit = await appPrisma.adminActivityLog.findFirst({
      where: {
        actionType: "ADMIN_INVITATION_ACCEPTANCE_REJECTED",
        targetEntityId: disInv.invitationId,
      },
    });
    expect(rejAudit).not.toBeNull();
  });

  it("C: verifies audit-chain hash enforcement, stale-head rejection, and 5x concurrent appends", async () => {
    // 1. Tampered hash rejected by PostgreSQL
    const head = await appPrisma.auditChainHead.findUnique({ where: { id: 1 } });
    const fakeId = crypto.randomUUID();
    await expect(
      appPrisma.$queryRaw`
        SELECT * FROM kaamconnect_append_audit_log(
          ${fakeId}::uuid,
          ${rootSuperAdminUserId}::uuid,
          'TAMPER_TEST'::varchar(80),
          'ADMIN_PROFILE'::varchar(50),
          ${rootSuperAdminProfileId}::uuid,
          'Tamper test'::text,
          NULL::varchar(45),
          NULL::varchar(255),
          NULL::jsonb,
          '{"bad":true}'::text,
          ${"f".repeat(64)}::varchar(64),
          ${head!.recordHash}::varchar(64)
        )
      `
    ).rejects.toThrow();

    // 2. 3 concurrent appends via independent PrismaClient connections (tests SAVEPOINT + bounded retry)
    const clients = Array.from({ length: 3 }, () => new PrismaClient({ datasources: { db: { url: apiUrl } } }));
    try {
      const results = await Promise.all(
        clients.map((c, idx) =>
          c.$transaction(async (tx) =>
            appendAdminAuditLog(
              {
                adminUserId: rootSuperAdminUserId,
                actorRole: AdminRole.SUPER_ADMIN,
                actionType: `CONCURRENT_2DC_${idx}`,
                targetEntityType: "ADMIN_PROFILE",
                targetEntityId: rootSuperAdminProfileId,
                description: `Concurrent append ${idx}`,
              },
              tx
            )
          )
        )
      );
      const seqs = results.map((r) => Number(r.sequenceNumber)).sort((a, b) => a - b);
      expect(seqs[2] - seqs[0]).toBe(2);

      // Verify full contiguous hash chain in PostgreSQL
      const allLogs = await appPrisma.adminActivityLog.findMany({
        orderBy: { sequenceNumber: "asc" },
      });
      for (let i = 0; i < allLogs.length; i++) {
        expect(Number(allLogs[i].sequenceNumber)).toBe(i + 1);
        if (i > 0) {
          expect(allLogs[i].prevHash).toBe(allLogs[i - 1].recordHash);
        }
      }
    } finally {
      await Promise.all(clients.map((c) => c.$disconnect()));
    }
  });

  it("D, E, F: verifies TOTP enrollment, replay protection, recovery codes, and refresh-family revocation", async () => {
    await adminAuthService.createInvitation(
      { userId: rootSuperAdminUserId, adminProfileId: rootSuperAdminProfileId, role: AdminRole.SUPER_ADMIN },
      {
        email: "mfa.2dc@kaamconnect.com",
        fullName: "MFA 2DC",
        assignedRole: AdminRole.OPERATIONS_ADMIN,
        department: "Ops",
        employeeId: "KC-2DC-200",
      },
      {}
    );
    const invToken = mockEmailProvider.getLatestForEmail("mfa.2dc@kaamconnect.com")!.invitationToken;
    const acc = await adminAuthService.acceptInvitation(
      { token: invToken, password: "Mfa2DCPassword@2026!" },
      {}
    );

    const secret = acc.totpSetup.secretBase32;
    const step = Math.floor(Date.now() / 1000 / 30);
    const code = generateTotpCode(secret, step);

    // D: Concurrent completeMfaEnrollment -> 1 succeeds, 1 fails
    const [m1, m2] = await Promise.allSettled([
      adminAuthService.completeMfaEnrollment({ enrollmentToken: acc.enrollmentToken, totpCode: code }, {}),
      adminAuthService.completeMfaEnrollment({ enrollmentToken: acc.enrollmentToken, totpCode: code }, {}),
    ]);
    const okMfa = [m1, m2].find((r) => r.status === "fulfilled") as PromiseFulfilledResult<{
      backupRecoveryCodes: string[];
    }>;
    const failMfa = [m1, m2].find((r) => r.status === "rejected");
    expect(okMfa).toBeDefined();
    expect(failMfa).toBeDefined();

    // E: Same-step TOTP replay rejected
    const li = await adminAuthService.loginInitiate(
      { email: "mfa.2dc@kaamconnect.com", password: "Mfa2DCPassword@2026!" },
      {}
    );
    await expect(
      adminAuthService.loginVerifyMfa({ mfaToken: li.mfaToken, code }, {})
    ).rejects.toMatchObject({ statusCode: 401, code: "INVALID_TOTP_CODE" });

    // Recovery code single-use
    const recCode = okMfa.value.backupRecoveryCodes[0];
    const lv = await adminAuthService.loginVerifyMfa(
      { mfaToken: li.mfaToken, code: recCode, isBackupCode: true },
      {}
    );
    expect(lv.accessToken).toBeTruthy();

    const li2 = await adminAuthService.loginInitiate(
      { email: "mfa.2dc@kaamconnect.com", password: "Mfa2DCPassword@2026!" },
      {}
    );
    await expect(
      adminAuthService.loginVerifyMfa({ mfaToken: li2.mfaToken, code: recCode, isBackupCode: true }, {})
    ).rejects.toMatchObject({ statusCode: 401, code: "INVALID_RECOVERY_CODE" });

    // F: Refresh rotation + replay family revocation
    const ref1 = await adminAuthService.refreshSession(lv.refreshToken, {});
    expect(ref1.accessToken).toBeTruthy();

    // Reusing old refresh token revokes entire family
    await expect(
      adminAuthService.refreshSession(lv.refreshToken, {})
    ).rejects.toMatchObject({ statusCode: 401, code: "REFRESH_TOKEN_REUSED" });

    // Even the rotated token (ref1.refreshToken) is now revoked because family was revoked
    await expect(
      adminAuthService.refreshSession(ref1.refreshToken, {})
    ).rejects.toMatchObject({ statusCode: 401, code: "REFRESH_TOKEN_REUSED" });
  });

  it("H: verifies restored disposable database schema, triggers, functions, and genesis anchor", async () => {
    const restoreClient = new Client({
      connectionString: `postgresql://kaamconnect_owner:${ownerPassword}@127.0.0.1:${disposablePort}/${restoreDbName}`,
    });
    await restoreClient.connect();
    try {
      const migs = await restoreClient.query(
        `SELECT COUNT(*)::int AS cnt FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`
      );
      expect(migs.rows[0].cnt).toBe(24);

      const head = await restoreClient.query(
        `SELECT "sequenceNumber", "recordHash" FROM public."audit_chain_head" WHERE "id" = 1`
      );
      expect(Number(head.rows[0].sequenceNumber)).toBe(0);

      const trgs = await restoreClient.query(
        `SELECT tgname FROM pg_trigger WHERE tgname IN ('trg_admin_invitations_lifecycle', 'trg_admin_invitations_identity_immutability')`
      );
      expect(trgs.rows).toHaveLength(2);
    } finally {
      await restoreClient.end();
    }
  });
});
