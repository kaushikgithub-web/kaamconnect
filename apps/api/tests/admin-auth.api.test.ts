import crypto from "crypto";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import { AdminRole, InvitationStatus, UserRole, UserStatus } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { adminAuthService } from "../src/services/admin-auth.service";
import { mockEmailProvider } from "../src/services/email";
import { generateTotpCode } from "../src/utils/totp";
import { generateAccessToken, signAdminAccessToken } from "../src/utils/jwt";
import { hashPassword } from "../src/utils/crypto";

const app = createApp();

describe("Admin Authentication, Invitation & MFA API Endpoints (Batch 2D-B2)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let users: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let adminProfiles: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let adminInvitations: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let adminSessions: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let adminRecoveryCodes: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let adminOutbox: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let auditLogs: any[] = [];

  let dbClockMs = Date.now();
  let superAdminUserId: string;
  let superAdminProfileId: string;
  let superAdminSessionId: string;
  let superAdminToken: string;

  beforeEach(async () => {
    users = [];
    adminProfiles = [];
    adminInvitations = [];
    adminSessions = [];
    adminRecoveryCodes = [];
    adminOutbox = [];
    auditLogs = [];
    dbClockMs = Date.now();
    mockEmailProvider.clear();
    vi.restoreAllMocks();

    superAdminUserId = crypto.randomUUID();
    superAdminProfileId = crypto.randomUUID();
    superAdminSessionId = crypto.randomUUID();

    users.push({
      id: superAdminUserId,
      phone: null,
      email: "superadmin@kaamconnect.com",
      passwordHash: await hashPassword("SuperAdmin@2026!#"),
      role: UserRole.ADMIN,
      status: UserStatus.ACTIVE,
      isEmailVerified: true,
      isPhoneVerified: false,
      failedLoginAttempts: 0,
      lockoutUntil: null,
      lastLoginAt: null,
      lastLoginIp: null,
      tokenVersion: 1,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    adminProfiles.push({
      id: superAdminProfileId,
      userId: superAdminUserId,
      role: AdminRole.SUPER_ADMIN,
      fullName: "Root Super Admin",
      employeeId: "KC-ROOT-001",
      department: "Platform Security",
      isTotpEnabled: true,
      totpSecretEncrypted: "enc",
      totpAuthTag: "tag",
      totpIv: "iv",
      totpKeyVersion: "v1",
      twoFactorEnrolledAt: new Date(),
      lastTotpStep: null,
      pendingTotpSecretEncrypted: null,
      pendingTotpAuthTag: null,
      pendingTotpIv: null,
      pendingTotpKeyVersion: null,
      pendingTotpExpiresAt: null,
      pendingMfaChallengeJti: null,
      isWebAuthnEnabled: false,
      failedMfaAttempts: 0,
      mfaLockoutUntil: null,
      canUnmaskPii: true,
      maxReviewsPerHour: 50,
    });

    adminSessions.push({
      id: superAdminSessionId,
      adminProfileId: superAdminProfileId,
      refreshTokenHash: "root-session-hash",
      familyId: crypto.randomUUID(),
      expiresAt: new Date(dbClockMs + 8 * 3600 * 1000),
      isRevoked: false,
      revokedAt: null,
      revocationReason: null,
      lastActivityAt: new Date(),
      createdAt: new Date(),
    });

    superAdminToken = signAdminAccessToken({
      sub: superAdminUserId,
      adminProfileId: superAdminProfileId,
      role: AdminRole.SUPER_ADMIN,
      sessionId: superAdminSessionId,
      tokenVersion: 1,
      aal: "AAL2",
    });

    // Mock $transaction with an async mutex AND snapshot-based rollback on throw
    // to faithfully model PostgreSQL FOR UPDATE serialization + ROLLBACK semantics
    let txQueue: Promise<unknown> = Promise.resolve();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma, "$transaction").mockImplementation(async (arg: any) => {
      const run = async () => {
        const snapUsers = structuredClone(users);
        const snapProfiles = structuredClone(adminProfiles);
        const snapInvitations = structuredClone(adminInvitations);
        const snapSessions = structuredClone(adminSessions);
        const snapRecovery = structuredClone(adminRecoveryCodes);
        const snapAudit = structuredClone(auditLogs);
        try {
          if (Array.isArray(arg)) return await Promise.all(arg);
          return await arg(prisma);
        } catch (err) {
          users = snapUsers;
          adminProfiles = snapProfiles;
          adminInvitations = snapInvitations;
          adminSessions = snapSessions;
          adminRecoveryCodes = snapRecovery;
          auditLogs = snapAudit;
          throw err;
        }
      };
      const next = txQueue.then(run, run);
      txQueue = next.catch(() => {});
      return next;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma, "$executeRawUnsafe").mockResolvedValue(0 as any);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma, "$queryRaw").mockImplementation(async (strings: any, ...values: any[]) => {
      const sql = Array.isArray(strings) ? strings.join(" ") : String(strings);

      if (sql.includes('FROM public."audit_chain_head"')) {
        const lastHash =
          auditLogs.length > 0
            ? auditLogs[auditLogs.length - 1].recordHash
            : "0".repeat(64);
        return [{ sequenceNumber: BigInt(auditLogs.length), recordHash: lastHash }];
      }

      if (sql.includes("kaamconnect_append_audit_log")) {
        const [
          eventId,
          adminUserId,
          actionType,
          targetEntityType,
          targetEntityId,
          description,
          ipAddress,
          userAgent,
          diffSnapshot,
          canonicalPayload,
          recordHash,
          expectedPrevHash,
        ] = values;
        const lastHash =
          auditLogs.length > 0
            ? auditLogs[auditLogs.length - 1].recordHash
            : "0".repeat(64);
        if (expectedPrevHash !== lastHash) {
          throw new Error("Audit chain fork detected");
        }
        const computed = crypto
          .createHash("sha256")
          .update(`${lastHash}:${canonicalPayload}`, "utf8")
          .digest("hex");
        if (computed !== recordHash) {
          throw new Error("Audit cryptographic hash mismatch");
        }
        const seq = BigInt(auditLogs.length + 1);
        const createdAt = new Date(dbClockMs);
        auditLogs.push({
          id: eventId,
          sequenceNumber: seq,
          prevHash: lastHash,
          recordHash,
          canonicalPayload,
          adminUserId,
          actionType,
          targetEntityType,
          targetEntityId,
          description,
          ipAddress,
          userAgent,
          diffSnapshot,
          createdAt,
        });
        return [
          {
            sequence_number: seq,
            prev_hash: lastHash,
            record_hash: recordHash,
            log_id: eventId,
            created_at: createdAt,
          },
        ];
      }

      if (sql.includes("interval '30 minutes'")) {
        return [{ expires_at: new Date(dbClockMs + 30 * 60 * 1000) }];
      }
      if (sql.includes("interval '10 minutes'")) {
        return [{ expires_at: new Date(dbClockMs + 10 * 60 * 1000) }];
      }
      if (sql.includes("pg_catalog.clock_timestamp() AS now")) {
        return [{ now: new Date(dbClockMs) }];
      }

      if (sql.includes("kaamconnect_accept_admin_invitation")) {
        const tokenHash = values[0];
        const inv = adminInvitations.find((i) => i.invitationTokenHash === tokenHash);
        if (!inv) throw new Error("Invalid invitation token");
        if (inv.status === InvitationStatus.ACCEPTED) {
          throw new Error("Invitation has already been accepted (single-use violation)");
        }
        if (inv.isRevoked || inv.status === InvitationStatus.REVOKED) {
          throw new Error("Invitation has been revoked");
        }
        if (inv.expiresAt.getTime() <= dbClockMs) {
          throw new Error("Invitation expired");
        }
        inv.status = InvitationStatus.ACCEPTED;
        inv.acceptedAt = new Date(dbClockMs);
        return [
          {
            invitation_id: inv.id,
            email: inv.email,
            assigned_role: inv.assignedRole,
            department: inv.department,
            invited_by_admin_id: inv.invitedByAdminId,
            accepted_at: inv.acceptedAt,
          },
        ];
      }

      if (sql.includes('FROM public."admin_invitations"')) {
        const id = values[0];
        const inv = adminInvitations.find((i) => i.id === id);
        return inv ? [inv] : [];
      }

      if (sql.includes('FROM public."admin_profiles"')) {
        const id = values[0];
        const prof = adminProfiles.find((p) => p.id === id);
        return prof ? [prof] : [];
      }

      if (sql.includes('FROM public."admin_sessions"')) {
        const hash = values[0];
        const sess = adminSessions.find((s) => s.refreshTokenHash === hash);
        return sess ? [sess] : [];
      }

      if (sql.includes('UPDATE public."admin_invitation_outbox"')) {
        const id = values[0];
        const row = adminOutbox.find(
          (o) =>
            o.id === id &&
            o.attempts < o.maxAttempts &&
            (o.status === "PENDING" || o.status === "PROCESSING")
        );
        if (!row) return [];
        row.status = "PROCESSING";
        row.attempts += 1;
        return [row];
      }

      return [];
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma, "$executeRaw").mockImplementation(async (strings: any, ...values: any[]) => {
      const sql = Array.isArray(strings) ? strings.join(" ") : String(strings);
      if (sql.includes('UPDATE public."admin_invitation_outbox"')) {
        if (sql.includes("'DELIVERED'")) {
          const id = values[0];
          const row = adminOutbox.find((o) => o.id === id);
          if (row) {
            row.status = "DELIVERED";
            row.deliveredAt = new Date(dbClockMs);
            row.lastError = null;
            row.encryptedToken = null;
            row.tokenIv = null;
            row.tokenAuthTag = null;
            row.tokenKeyVersion = null;
          }
          return 1;
        }
        if (sql.includes("'FAILED'")) {
          const [lastError, id] = values;
          const row = adminOutbox.find((o) => o.id === id);
          if (row) {
            row.status = "FAILED";
            row.lastError = lastError;
            row.encryptedToken = null;
          }
          return 1;
        }
        const [lastError, id] = values;
        const row = adminOutbox.find((o) => o.id === id);
        if (row) {
          row.status = "PENDING";
          row.lastError = lastError;
        }
        return 1;
      }
      return 0;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminInvitationOutbox, "create").mockImplementation(async (args: any) => {
      const created = {
        id: args.data.id || crypto.randomUUID(),
        attempts: 0,
        maxAttempts: 3,
        status: "PENDING",
        lastError: null,
        deliveredAt: null,
        createdAt: new Date(dbClockMs),
        updatedAt: new Date(dbClockMs),
        ...args.data,
      };
      adminOutbox.push(created);
      return created;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminInvitationOutbox, "findUnique").mockImplementation(async (args: any) => {
      return adminOutbox.find((o) => o.id === args.where.id) || null;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.user, "findUnique").mockImplementation(async (args: any) => {
      const found = args.where.email
        ? users.find((u) => u.email === args.where.email)
        : users.find((u) => u.id === args.where.id);
      if (!found) return null;
      const prof = adminProfiles.find((p) => p.userId === found.id) || null;
      return { ...found, adminProfile: prof };
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.user, "create").mockImplementation(async (args: any) => {
      const created = {
        id: args.data.id || crypto.randomUUID(),
        failedLoginAttempts: 0,
        lockoutUntil: null,
        tokenVersion: 1,
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...args.data,
      };
      users.push(created);
      return created;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.user, "update").mockImplementation(async (args: any) => {
      const idx = users.findIndex((u) => u.id === args.where.id);
      if (idx === -1) throw new Error("User not found");
      users[idx] = { ...users[idx], ...args.data };
      return users[idx];
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminProfile, "findUnique").mockImplementation(async (args: any) => {
      const found = args.where.id
        ? adminProfiles.find((p) => p.id === args.where.id)
        : args.where.employeeId
        ? adminProfiles.find((p) => p.employeeId === args.where.employeeId)
        : null;
      if (!found) return null;
      const user = users.find((u) => u.id === found.userId) || null;
      return { ...found, user };
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminProfile, "create").mockImplementation(async (args: any) => {
      const created = {
        id: args.data.id || crypto.randomUUID(),
        isTotpEnabled: false,
        isWebAuthnEnabled: false,
        failedMfaAttempts: 0,
        mfaLockoutUntil: null,
        lastTotpStep: null,
        ...args.data,
      };
      adminProfiles.push(created);
      return created;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminProfile, "update").mockImplementation(async (args: any) => {
      const idx = adminProfiles.findIndex((p) => p.id === args.where.id);
      if (idx === -1) throw new Error("AdminProfile not found");
      const data = { ...args.data };
      if (data.failedMfaAttempts?.increment) {
        data.failedMfaAttempts = adminProfiles[idx].failedMfaAttempts + data.failedMfaAttempts.increment;
      }
      adminProfiles[idx] = { ...adminProfiles[idx], ...data };
      return adminProfiles[idx];
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminInvitation, "findFirst").mockImplementation(async (args: any) => {
      return (
        adminInvitations.find((i) => {
          if (args.where.email && i.email !== args.where.email) return false;
          if (args.where.employeeId && i.employeeId !== args.where.employeeId) return false;
          if (args.where.status && i.status !== args.where.status) return false;
          if (args.where.isRevoked !== undefined && i.isRevoked !== args.where.isRevoked) return false;
          return true;
        }) || null
      );
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminInvitation, "findUnique").mockImplementation(async (args: any) => {
      return adminInvitations.find((i) => i.id === args.where.id) || null;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminInvitation, "create").mockImplementation(async (args: any) => {
      const created = {
        id: crypto.randomUUID(),
        isActive: true,
        replacesInvitationId: null,
        isRevoked: false,
        revokedAt: null,
        acceptedAt: null,
        createdAt: new Date(),
        ...args.data,
      };
      adminInvitations.push(created);
      return created;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminInvitation, "update").mockImplementation(async (args: any) => {
      const idx = adminInvitations.findIndex((i) => i.id === args.where.id);
      if (idx === -1) throw new Error("Invitation not found");
      adminInvitations[idx] = { ...adminInvitations[idx], ...args.data };
      return adminInvitations[idx];
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminSession, "findUnique").mockImplementation(async (args: any) => {
      if (args.where.id) return adminSessions.find((s) => s.id === args.where.id) || null;
      if (args.where.refreshTokenHash) {
        return adminSessions.find((s) => s.refreshTokenHash === args.where.refreshTokenHash) || null;
      }
      return null;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminSession, "create").mockImplementation(async (args: any) => {
      const created = {
        id: crypto.randomUUID(),
        isRevoked: false,
        revokedAt: null,
        revocationReason: null,
        createdAt: new Date(),
        ...args.data,
      };
      adminSessions.push(created);
      return created;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminSession, "update").mockImplementation(async (args: any) => {
      const idx = adminSessions.findIndex((s) => s.id === args.where.id);
      if (idx === -1) throw new Error("Session not found");
      adminSessions[idx] = { ...adminSessions[idx], ...args.data };
      return adminSessions[idx];
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminSession, "updateMany").mockImplementation(async (args: any) => {
      let count = 0;
      adminSessions = adminSessions.map((s) => {
        if (args.where.familyId && s.familyId !== args.where.familyId) return s;
        if (args.where.adminProfileId && s.adminProfileId !== args.where.adminProfileId) return s;
        if (args.where.id?.not && s.id === args.where.id.not) return s;
        if (args.where.isRevoked !== undefined && s.isRevoked !== args.where.isRevoked) return s;
        count++;
        return { ...s, ...args.data };
      });
      return { count };
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminRecoveryCode, "createMany").mockImplementation(async (args: any) => {
      for (const item of args.data) {
        adminRecoveryCodes.push({
          id: crypto.randomUUID(),
          usedAt: null,
          createdAt: new Date(),
          ...item,
        });
      }
      return { count: args.data.length };
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminRecoveryCode, "findMany").mockImplementation(async (args: any) => {
      return adminRecoveryCodes.filter(
        (rc) =>
          rc.adminProfileId === args.where.adminProfileId &&
          (args.where.usedAt === null ? rc.usedAt === null : true)
      );
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminRecoveryCode, "update").mockImplementation(async (args: any) => {
      const idx = adminRecoveryCodes.findIndex((rc) => rc.id === args.where.id);
      if (idx === -1) throw new Error("Recovery code not found");
      adminRecoveryCodes[idx] = { ...adminRecoveryCodes[idx], ...args.data };
      return adminRecoveryCodes[idx];
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma.adminRecoveryCode, "deleteMany").mockImplementation(async (args: any) => {
      const before = adminRecoveryCodes.length;
      adminRecoveryCodes = adminRecoveryCodes.filter(
        (rc) => rc.adminProfileId !== args.where.adminProfileId
      );
      return { count: before - adminRecoveryCodes.length };
    });
  });

  it("enforces domain separation: customer JWT is rejected on admin endpoints", async () => {
    const customerToken = generateAccessToken({
      sub: "cust-123",
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      sessionId: "sess-1",
      tokenVersion: 1,
    });

    const res = await request(app)
      .get("/api/v1/admin/auth/me")
      .set("Authorization", `Bearer ${customerToken}`);

    expect(res.status).toBe(401);
  });

  it("completes full onboarding -> login -> MFA -> refresh rotation -> replay detection -> recovery code -> logout", async () => {
    // 1. SUPER_ADMIN creates invitation
    const createRes = await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "priya.sharma@kaamconnect.com",
        fullName: "Priya Sharma",
        assignedRole: AdminRole.KYC_REVIEWER,
        department: "Trust & Safety",
        employeeId: "KC-EMP-102",
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.status).toBe("PENDING");
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0].actionType).toBe("ADMIN_INVITATION_CREATED");

    const sentEmail = mockEmailProvider.getLatestForEmail("priya.sharma@kaamconnect.com");
    expect(sentEmail).toBeDefined();
    const rawInviteToken = sentEmail!.invitationToken;

    // 2. Accept invitation -> PENDING_VERIFICATION + enrollmentToken + TOTP setup
    const acceptRes = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({
        token: rawInviteToken,
        password: "PriyaSecureAdmin@2026!",
      });

    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.accountStatus).toBe("PENDING_VERIFICATION");
    const { enrollmentToken, totpSetup } = acceptRes.body.data;
    expect(enrollmentToken).toBeTruthy();
    expect(totpSetup.secretBase32).toBeTruthy();

    // Cannot log in before completing MFA enrollment
    const prematureLogin = await request(app)
      .post("/api/v1/admin/auth/login-initiate")
      .send({
        email: "priya.sharma@kaamconnect.com",
        password: "PriyaSecureAdmin@2026!",
      });
    expect(prematureLogin.status).toBe(403);
    expect(prematureLogin.body.error.code).toBe("MFA_ENROLLMENT_REQUIRED");

    // 3. Complete MFA enrollment
    const enrollCode = generateTotpCode(totpSetup.secretBase32);
    const completeRes = await request(app)
      .post("/api/v1/admin/auth/complete-mfa")
      .send({
        enrollmentToken,
        totpCode: enrollCode,
      });

    expect(completeRes.status).toBe(200);
    expect(completeRes.body.data.accountStatus).toBe("ACTIVE");
    const recoveryCodes: string[] = completeRes.body.data.backupRecoveryCodes;
    expect(recoveryCodes).toHaveLength(10);

    // Non-SUPER_ADMIN cannot create invitations (RBAC check)
    // First log in Priya:
    const loginInit = await request(app)
      .post("/api/v1/admin/auth/login-initiate")
      .send({
        email: "priya.sharma@kaamconnect.com",
        password: "PriyaSecureAdmin@2026!",
      });
    expect(loginInit.status).toBe(200);
    expect(loginInit.body.data.mfaRequired).toBe(true);
    const { mfaToken } = loginInit.body.data;

    // Advance DB clock by 31s so we are in a fresh TOTP step after enrollment
    dbClockMs += 31_000;
    const loginStep = Math.floor(dbClockMs / 1000 / 30);
    const loginTotp = generateTotpCode(totpSetup.secretBase32, loginStep);

    const verifyRes = await request(app)
      .post("/api/v1/admin/auth/login-verify-mfa")
      .send({
        mfaToken,
        code: loginTotp,
      });

    expect(verifyRes.status).toBe(200);
    const { accessToken, csrfToken } = verifyRes.body.data;
    expect(accessToken).toBeTruthy();
    expect(csrfToken).toBeTruthy();
    const cookiesHeader = verifyRes.headers["set-cookie"] as unknown as string[];
    expect(cookiesHeader.some((c) => c.includes("kaamconnect_admin_refresh"))).toBe(true);

    // Replaying same mfaToken must fail
    const replayMfa = await request(app)
      .post("/api/v1/admin/auth/login-verify-mfa")
      .send({ mfaToken, code: loginTotp });
    expect(replayMfa.status).toBe(401);

    // KYC_REVIEWER cannot invite admins
    const forbiddenInvite = await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({
        email: "other@kaamconnect.com",
        fullName: "Other Admin",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      });
    expect(forbiddenInvite.status).toBe(403);

    // 4. Refresh session: missing X-CSRF-Token should be blocked when CSRF cookie is sent
    const cookieJar = cookiesHeader.map((c) => c.split(";")[0]).join("; ");
    const badRefresh = await request(app)
      .post("/api/v1/admin/auth/refresh")
      .set("Cookie", cookieJar)
      .send({});
    expect(badRefresh.status).toBe(403);
    expect(badRefresh.body.error.code).toBe("CSRF_TOKEN_MISSING");

    // Valid refresh rotates cookie
    const goodRefresh = await request(app)
      .post("/api/v1/admin/auth/refresh")
      .set("Cookie", cookieJar)
      .set("X-CSRF-Token", csrfToken)
      .send({});
    expect(goodRefresh.status).toBe(200);
    expect(goodRefresh.body.data.accessToken).toBeTruthy();

    // Replay of old refresh cookie revokes entire family
    const replayRefresh = await request(app)
      .post("/api/v1/admin/auth/refresh")
      .set("Cookie", cookieJar)
      .set("X-CSRF-Token", csrfToken)
      .send({});
    expect(replayRefresh.status).toBe(401);
    expect(replayRefresh.body.error.code).toBe("REFRESH_TOKEN_REUSED");

    // 5. Login with single-use backup recovery code
    const loginInit2 = await request(app)
      .post("/api/v1/admin/auth/login-initiate")
      .send({
        email: "priya.sharma@kaamconnect.com",
        password: "PriyaSecureAdmin@2026!",
      });
    expect(loginInit2.status).toBe(200);

    const recoveryLogin = await request(app)
      .post("/api/v1/admin/auth/login-verify-mfa")
      .send({
        mfaToken: loginInit2.body.data.mfaToken,
        code: recoveryCodes[0],
        isBackupCode: true,
      });
    expect(recoveryLogin.status).toBe(200);

    // 6. Logout
    const logoutRes = await request(app)
      .post("/api/v1/admin/auth/logout")
      .set("Authorization", `Bearer ${recoveryLogin.body.data.accessToken}`)
      .send({});
    expect(logoutRes.status).toBe(200);
  });

  it("rejects MFA enrollment after 30-minute DB clock deadline", async () => {
    const createRes = await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "expired.mfa@kaamconnect.com",
        fullName: "Expired MFA",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      });
    expect(createRes.status).toBe(201);

    const rawToken = mockEmailProvider.getLatestForEmail("expired.mfa@kaamconnect.com")!.invitationToken;
    const acceptRes = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: rawToken, password: "StrongPassword@2026!" });
    expect(acceptRes.status).toBe(200);

    // Advance DB clock by 31 minutes
    dbClockMs += 31 * 60 * 1000;
    const code = generateTotpCode(
      acceptRes.body.data.totpSetup.secretBase32,
      Math.floor(dbClockMs / 1000 / 30)
    );

    const completeRes = await request(app)
      .post("/api/v1/admin/auth/complete-mfa")
      .send({
        enrollmentToken: acceptRes.body.data.enrollmentToken,
        totpCode: code,
      });

    expect(completeRes.status).toBe(410);
    expect(completeRes.body.error.code).toBe("MFA_ENROLLMENT_EXPIRED");
  });

  it("enforces atomicity under concurrency for complete-mfa, login-verify-mfa (TOTP & recovery), and refresh rotation", async () => {
    // Create & accept invitation
    await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "concurrent.admin@kaamconnect.com",
        fullName: "Concurrent Admin",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      });

    const rawToken = mockEmailProvider.getLatestForEmail("concurrent.admin@kaamconnect.com")!.invitationToken;
    const acceptRes = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: rawToken, password: "ConcurrentAdmin@2026!" });
    expect(acceptRes.status).toBe(200);

    const { enrollmentToken, totpSetup } = acceptRes.body.data;
    const enrollCode = generateTotpCode(totpSetup.secretBase32, Math.floor(dbClockMs / 1000 / 30));

    // 1. Concurrent complete-mfa: only 1 can succeed
    const [mfa1, mfa2] = await Promise.all([
      request(app).post("/api/v1/admin/auth/complete-mfa").send({ enrollmentToken, totpCode: enrollCode }),
      request(app).post("/api/v1/admin/auth/complete-mfa").send({ enrollmentToken, totpCode: enrollCode }),
    ]);
    const mfaStatuses = [mfa1.status, mfa2.status].sort();
    expect(mfaStatuses).toEqual([200, 409]);
    const recoveryCodes: string[] = (mfa1.status === 200 ? mfa1 : mfa2).body.data.backupRecoveryCodes;

    // 2. Concurrent login-verify-mfa with same mfaToken & TOTP step
    const loginInit = await request(app)
      .post("/api/v1/admin/auth/login-initiate")
      .send({ email: "concurrent.admin@kaamconnect.com", password: "ConcurrentAdmin@2026!" });
    expect(loginInit.status).toBe(200);

    dbClockMs += 31_000;
    const totpStepCode = generateTotpCode(totpSetup.secretBase32, Math.floor(dbClockMs / 1000 / 30));
    const [v1, v2] = await Promise.all([
      request(app).post("/api/v1/admin/auth/login-verify-mfa").send({
        mfaToken: loginInit.body.data.mfaToken,
        code: totpStepCode,
      }),
      request(app).post("/api/v1/admin/auth/login-verify-mfa").send({
        mfaToken: loginInit.body.data.mfaToken,
        code: totpStepCode,
      }),
    ]);
    expect([v1.status, v2.status].sort()).toEqual([200, 401]);
    const winnerVerify = v1.status === 200 ? v1 : v2;

    // 3. Concurrent refresh rotation with same refresh cookie
    const cookiesHeader = winnerVerify.headers["set-cookie"] as unknown as string[];
    const cookieJar = cookiesHeader.map((c) => c.split(";")[0]).join("; ");
    const csrfToken = winnerVerify.body.data.csrfToken;

    const [r1, r2] = await Promise.all([
      request(app)
        .post("/api/v1/admin/auth/refresh")
        .set("Cookie", cookieJar)
        .set("X-CSRF-Token", csrfToken)
        .send({}),
      request(app)
        .post("/api/v1/admin/auth/refresh")
        .set("Cookie", cookieJar)
        .set("X-CSRF-Token", csrfToken)
        .send({}),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 401]);

    // 4. Single-use recovery code verification
    const liB = await request(app)
      .post("/api/v1/admin/auth/login-initiate")
      .send({ email: "concurrent.admin@kaamconnect.com", password: "ConcurrentAdmin@2026!" });
    expect(liB.status).toBe(200);
    const recOk = await request(app)
      .post("/api/v1/admin/auth/login-verify-mfa")
      .send({ mfaToken: liB.body.data.mfaToken, code: recoveryCodes[0], isBackupCode: true });
    expect(recOk.status).toBe(200);

    const liC = await request(app)
      .post("/api/v1/admin/auth/login-initiate")
      .send({ email: "concurrent.admin@kaamconnect.com", password: "ConcurrentAdmin@2026!" });
    const recReuse = await request(app)
      .post("/api/v1/admin/auth/login-verify-mfa")
      .send({ mfaToken: liC.body.data.mfaToken, code: recoveryCodes[0], isBackupCode: true });
    expect(recReuse.status).toBe(401);
    expect(recReuse.body.error.code).toBe("INVALID_RECOVERY_CODE");
  });

  it("rejects suspended admins, tokenVersion mismatches, untrusted origins, and cross-site requests", async () => {
    // Suspend root admin -> /me must return 403
    users[0].status = UserStatus.SUSPENDED;
    const suspendedRes = await request(app)
      .get("/api/v1/admin/auth/me")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(suspendedRes.status).toBe(403);
    expect(suspendedRes.body.error.code).toBe("ACCOUNT_INACTIVE");

    // Restore active, bump tokenVersion -> /me must return 401 TOKEN_REVOKED
    users[0].status = UserStatus.ACTIVE;
    users[0].tokenVersion = 2;
    const revokedRes = await request(app)
      .get("/api/v1/admin/auth/me")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error.code).toBe("TOKEN_REVOKED");

    // Untrusted Origin blocked by CORS (403) before reaching handler
    const badOrigin = await request(app)
      .post("/api/v1/admin/auth/login-initiate")
      .set("Origin", "https://evil.example.com")
      .send({ email: "superadmin@kaamconnect.com", password: "wrong" });
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.error.code).toBe("CORS_FORBIDDEN");

    // Sec-Fetch-Site: cross-site blocked
    const crossSite = await request(app)
      .post("/api/v1/admin/auth/login-initiate")
      .set("Sec-Fetch-Site", "cross-site")
      .send({ email: "superadmin@kaamconnect.com", password: "wrong" });
    expect(crossSite.status).toBe(403);
    expect(crossSite.body.error.code).toBe("CROSS_SITE_REQUEST_BLOCKED");
  });

  it("blocks SUPER_ADMIN invitations in service, HTTP, resend, and manipulated payloads", async () => {
    // 1. HTTP create SUPER_ADMIN blocked
    const httpRes = await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "rogue.super@kaamconnect.com",
        fullName: "Rogue Super",
        assignedRole: AdminRole.SUPER_ADMIN,
        department: "Security",
      });
    expect(httpRes.status).toBe(403);
    expect(httpRes.body.error.code).toBe("DUAL_AUTHORIZATION_REQUIRED");

    // 2. Direct service call blocked
    await expect(
      adminAuthService.createInvitation(
        {
          userId: superAdminUserId,
          adminProfileId: superAdminProfileId,
          role: AdminRole.SUPER_ADMIN,
        },
        {
          email: "direct.super@kaamconnect.com",
          fullName: "Direct Super",
          assignedRole: AdminRole.SUPER_ADMIN,
          department: "Security",
        },
        {}
      )
    ).rejects.toMatchObject({ statusCode: 403, code: "DUAL_AUTHORIZATION_REQUIRED" });

    // 3. Resend of pre-existing SUPER_ADMIN invitation blocked
    const legacySuperInvId = crypto.randomUUID();
    adminInvitations.push({
      id: legacySuperInvId,
      invitedByAdminId: superAdminProfileId,
      email: "legacy.super@kaamconnect.com",
      fullName: "Legacy Super",
      assignedRole: AdminRole.SUPER_ADMIN,
      employeeId: null,
      department: "Security",
      invitationTokenHash: "hash-legacy",
      status: InvitationStatus.PENDING,
      isActive: true,
      isRevoked: false,
      expiresAt: new Date(dbClockMs + 3600 * 1000),
      createdAt: new Date(),
    });
    const resendSuperRes = await request(app)
      .post(`/api/v1/admin/invitations/${legacySuperInvId}/resend`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({});
    expect(resendSuperRes.status).toBe(403);
    expect(resendSuperRes.body.error.code).toBe("DUAL_AUTHORIZATION_REQUIRED");

    // 4. Manipulated acceptance payload cannot override assignedRole
    await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "support.role@kaamconnect.com",
        fullName: "Support Role",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      });
    const rawInvite = mockEmailProvider.getLatestForEmail("support.role@kaamconnect.com")!.invitationToken;
    const acceptManipulated = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({
        token: rawInvite,
        password: "SupportPassword@2026!",
        assignedRole: AdminRole.SUPER_ADMIN,
        role: AdminRole.SUPER_ADMIN,
      });
    expect(acceptManipulated.status).toBe(200);
    const createdProfile = adminProfiles.find((p) => p.fullName === "Support Role");
    expect(createdProfile.role).toBe(AdminRole.SUPPORT_ADMIN);
  });

  it("protects existing shared customer, provider, dual, and disabled identities during acceptInvitation", async () => {
    const existingCustomerHash = await hashPassword("CustomerPass@2026!");
    const existingProviderHash = await hashPassword("ProviderPass@2026!");
    const existingDualHash = await hashPassword("DualPass@2026!");

    // Seed Customer, Provider, Dual, and Disabled users
    const custUser = {
      id: crypto.randomUUID(),
      phone: "9876543210",
      email: "cust.shared@kaamconnect.com",
      passwordHash: existingCustomerHash,
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      isEmailVerified: true,
      isPhoneVerified: true,
      failedLoginAttempts: 0,
      lockoutUntil: null,
      tokenVersion: 3,
      deletedAt: null,
    };
    const provUser = {
      id: crypto.randomUUID(),
      phone: "9876543211",
      email: "prov.shared@kaamconnect.com",
      passwordHash: existingProviderHash,
      role: UserRole.PROVIDER,
      status: UserStatus.ACTIVE,
      isEmailVerified: true,
      isPhoneVerified: true,
      failedLoginAttempts: 0,
      lockoutUntil: null,
      tokenVersion: 4,
      deletedAt: null,
    };
    const dualUser = {
      id: crypto.randomUUID(),
      phone: "9876543212",
      email: "dual.shared@kaamconnect.com",
      passwordHash: existingDualHash,
      role: UserRole.PROVIDER,
      status: UserStatus.ACTIVE,
      isEmailVerified: true,
      isPhoneVerified: true,
      failedLoginAttempts: 0,
      lockoutUntil: null,
      tokenVersion: 5,
      deletedAt: null,
    };
    const disabledUser = {
      id: crypto.randomUUID(),
      phone: "9876543213",
      email: "disabled.shared@kaamconnect.com",
      passwordHash: existingCustomerHash,
      role: UserRole.CUSTOMER,
      status: UserStatus.SUSPENDED,
      isEmailVerified: true,
      isPhoneVerified: true,
      failedLoginAttempts: 0,
      lockoutUntil: null,
      tokenVersion: 1,
      deletedAt: null,
    };
    users.push(custUser, provUser, dualUser, disabledUser);

    for (const [email, role] of [
      ["cust.shared@kaamconnect.com", AdminRole.SUPPORT_ADMIN],
      ["prov.shared@kaamconnect.com", AdminRole.KYC_REVIEWER],
      ["dual.shared@kaamconnect.com", AdminRole.OPERATIONS_ADMIN],
      ["disabled.shared@kaamconnect.com", AdminRole.SUPPORT_ADMIN],
    ] as const) {
      const invRes = await request(app)
        .post("/api/v1/admin/invitations")
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({ email, fullName: email, assignedRole: role, department: "Ops" });
      expect(invRes.status).toBe(201);
    }

    // 1. Existing Customer: password, phone, role, status, tokenVersion untouched
    const custToken = mockEmailProvider.getLatestForEmail("cust.shared@kaamconnect.com")!.invitationToken;
    const custAccept = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: custToken, password: "NewAttemptedPassword@2026!" });
    expect(custAccept.status).toBe(200);
    expect(custUser.passwordHash).toBe(existingCustomerHash);
    expect(custUser.phone).toBe("9876543210");
    expect(custUser.role).toBe(UserRole.CUSTOMER);
    expect(custUser.status).toBe(UserStatus.ACTIVE);
    expect(custUser.tokenVersion).toBe(3);

    // 2. Existing Provider: untouched
    const provToken = mockEmailProvider.getLatestForEmail("prov.shared@kaamconnect.com")!.invitationToken;
    const provAccept = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: provToken, password: "NewAttemptedPassword@2026!" });
    expect(provAccept.status).toBe(200);
    expect(provUser.passwordHash).toBe(existingProviderHash);
    expect(provUser.role).toBe(UserRole.PROVIDER);
    expect(provUser.status).toBe(UserStatus.ACTIVE);

    // 3. Existing Dual identity: untouched
    const dualToken = mockEmailProvider.getLatestForEmail("dual.shared@kaamconnect.com")!.invitationToken;
    const dualAccept = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: dualToken, password: "NewAttemptedPassword@2026!" });
    expect(dualAccept.status).toBe(200);
    expect(dualUser.passwordHash).toBe(existingDualHash);
    expect(dualUser.tokenVersion).toBe(5);
    expect(dualUser.status).toBe(UserStatus.ACTIVE);

    // 4. Concurrent acceptance of same invitation: only 1 succeeds
    await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "race.accept@kaamconnect.com",
        fullName: "Race Accept",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Ops",
      });
    const raceToken = mockEmailProvider.getLatestForEmail("race.accept@kaamconnect.com")!.invitationToken;
    const [acc1, acc2] = await Promise.all([
      request(app)
        .post("/api/v1/admin/auth/invitation/accept")
        .send({ token: raceToken, password: "RacePassword@2026!" }),
      request(app)
        .post("/api/v1/admin/auth/invitation/accept")
        .send({ token: raceToken, password: "RacePassword@2026!" }),
    ]);
    expect([acc1.status, acc2.status].sort()).toEqual([200, 409]);

    // 5. Disabled existing user: rejected with 403 INCOMPATIBLE_IDENTITY, invitation rolled back to PENDING, and audit logged separately
    const disInvId = adminInvitations.find((i) => i.email === "disabled.shared@kaamconnect.com").id;
    const disToken = mockEmailProvider.getLatestForEmail("disabled.shared@kaamconnect.com")!.invitationToken;
    const disAccept = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: disToken, password: "NewAttemptedPassword@2026!" });
    expect(disAccept.status).toBe(403);
    expect(disAccept.body.error.code).toBe("INCOMPATIBLE_IDENTITY");
    const disInvAfter = adminInvitations.find((i) => i.id === disInvId);
    expect(disInvAfter.status).toBe(InvitationStatus.PENDING);
    expect(disInvAfter.acceptedAt).toBeNull();
    expect(adminProfiles.find((p) => p.userId === disabledUser.id)).toBeUndefined();
    expect(auditLogs.some((l) => l.actionType === "ADMIN_INVITATION_ACCEPTANCE_REJECTED")).toBe(true);
  });

  it("rolls back invitation on deleted existing User and surfaces rejection audit failure without accepting", async () => {
    // Test B — Deleted existing User (deletedAt populated)
    const deletedUser = {
      id: crypto.randomUUID(),
      phone: "9876543299",
      email: "deleted.shared@kaamconnect.com",
      passwordHash: await hashPassword("DeletedPass@2026!"),
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      isEmailVerified: true,
      isPhoneVerified: true,
      failedLoginAttempts: 0,
      lockoutUntil: null,
      tokenVersion: 1,
      deletedAt: new Date(),
    };
    users.push(deletedUser);

    await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "deleted.shared@kaamconnect.com",
        fullName: "Deleted Shared",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      });

    const delInvId = adminInvitations.find((i) => i.email === "deleted.shared@kaamconnect.com").id;
    const delToken = mockEmailProvider.getLatestForEmail("deleted.shared@kaamconnect.com")!.invitationToken;

    const delAccept = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: delToken, password: "NewAttemptedPassword@2026!" });

    expect(delAccept.status).toBe(403);
    expect(delAccept.body.error.code).toBe("INCOMPATIBLE_IDENTITY");
    const delInvAfter = adminInvitations.find((i) => i.id === delInvId);
    expect(delInvAfter.status).toBe(InvitationStatus.PENDING);
    expect(delInvAfter.acceptedAt).toBeNull();
    expect(adminProfiles.find((p) => p.userId === deletedUser.id)).toBeUndefined();
    expect(
      auditLogs.some(
        (l) =>
          l.actionType === "ADMIN_INVITATION_ACCEPTANCE_REJECTED" &&
          l.targetEntityId === delInvId
      )
    ).toBe(true);

    // Test C — Audit failure after acceptance rollback: invitation remains PENDING and error is surfaced
    const origQueryRaw = prisma.$queryRaw;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma, "$executeRawUnsafe").mockResolvedValue(0 as any);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(prisma, "$queryRaw").mockImplementation(async (strings: any, ...values: any[]) => {
      const sql = Array.isArray(strings) ? strings.join(" ") : String(strings);
      if (sql.includes("kaamconnect_append_audit_log")) {
        throw new Error("Simulated audit chain write failure");
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (origQueryRaw as any)(strings, ...values);
    });

    const auditFailRes = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: delToken, password: "NewAttemptedPassword@2026!" });

    expect(auditFailRes.status).toBe(500);
    const delInvAfterAuditFail = adminInvitations.find((i) => i.id === delInvId);
    expect(delInvAfterAuditFail.status).toBe(InvitationStatus.PENDING);
    expect(delInvAfterAuditFail.acceptedAt).toBeNull();
  });

  it("requires active TOTP verification, session binding, and atomicity for TOTP replacement", async () => {
    // Onboard admin
    await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "totp.replace@kaamconnect.com",
        fullName: "Totp Replace",
        assignedRole: AdminRole.KYC_REVIEWER,
        department: "Trust",
      });
    const invToken = mockEmailProvider.getLatestForEmail("totp.replace@kaamconnect.com")!.invitationToken;
    const accRes = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: invToken, password: "ReplacePass@2026!" });
    const oldSecret = accRes.body.data.totpSetup.secretBase32;

    await request(app)
      .post("/api/v1/admin/auth/complete-mfa")
      .send({
        enrollmentToken: accRes.body.data.enrollmentToken,
        totpCode: generateTotpCode(oldSecret, Math.floor(dbClockMs / 1000 / 30)),
      });

    // Login
    const li = await request(app)
      .post("/api/v1/admin/auth/login-initiate")
      .send({ email: "totp.replace@kaamconnect.com", password: "ReplacePass@2026!" });
    dbClockMs += 31_000;
    const loginStepCode = generateTotpCode(oldSecret, Math.floor(dbClockMs / 1000 / 30));
    const lv = await request(app)
      .post("/api/v1/admin/auth/login-verify-mfa")
      .send({ mfaToken: li.body.data.mfaToken, code: loginStepCode });
    const accessToken = lv.body.data.accessToken;

    // 1. Missing currentTotpCode -> 400
    const missingCode = await request(app)
      .post("/api/v1/admin/auth/mfa/totp/replace-initiate")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ currentPassword: "ReplacePass@2026!" });
    expect(missingCode.status).toBe(400);

    // 2. Replayed currentTotpCode (same step used for login) -> 401
    const replayedCode = await request(app)
      .post("/api/v1/admin/auth/mfa/totp/replace-initiate")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ currentPassword: "ReplacePass@2026!", currentTotpCode: loginStepCode });
    expect(replayedCode.status).toBe(401);

    // 3. Invalid currentTotpCode -> 401
    const invalidCode = await request(app)
      .post("/api/v1/admin/auth/mfa/totp/replace-initiate")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ currentPassword: "ReplacePass@2026!", currentTotpCode: "000000" });
    expect(invalidCode.status).toBe(401);

    // 4. Valid next-step currentTotpCode -> succeeds
    dbClockMs += 31_000;
    const validCurrCode = generateTotpCode(oldSecret, Math.floor(dbClockMs / 1000 / 30));
    const initRes = await request(app)
      .post("/api/v1/admin/auth/mfa/totp/replace-initiate")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ currentPassword: "ReplacePass@2026!", currentTotpCode: validCurrCode });
    expect(initRes.status).toBe(200);
    const { replaceToken, totpSetup: newSetup } = initRes.body.data;

    // 5. Wrong session binding -> 403 FORBIDDEN
    const prof = adminProfiles.find((p) => p.fullName === "Totp Replace");
    const otherSessionId = crypto.randomUUID();
    adminSessions.push({
      id: otherSessionId,
      adminProfileId: prof.id,
      refreshTokenHash: "other-sess",
      familyId: crypto.randomUUID(),
      expiresAt: new Date(dbClockMs + 3600 * 1000),
      isRevoked: false,
    });
    const otherSessionToken = signAdminAccessToken({
      sub: prof.userId,
      adminProfileId: prof.id,
      role: AdminRole.KYC_REVIEWER,
      sessionId: otherSessionId,
      tokenVersion: 1,
      aal: "AAL2",
    });
    const newCode = generateTotpCode(newSetup.secretBase32, Math.floor(dbClockMs / 1000 / 30));
    const wrongSessRes = await request(app)
      .post("/api/v1/admin/auth/mfa/totp/replace-confirm")
      .set("Authorization", `Bearer ${otherSessionToken}`)
      .send({ replaceToken, totpCode: newCode });
    expect(wrongSessRes.status).toBe(403);

    // 6. Concurrent confirmation -> only 1 succeeds
    const [c1, c2] = await Promise.all([
      request(app)
        .post("/api/v1/admin/auth/mfa/totp/replace-confirm")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({ replaceToken, totpCode: newCode }),
      request(app)
        .post("/api/v1/admin/auth/mfa/totp/replace-confirm")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({ replaceToken, totpCode: newCode }),
    ]);
    expect([c1.status, c2.status].sort()).toEqual([200, 401]);
  });

  it("rolls back invitation acceptance when User.create or AdminProfile.create fails, keeping invitation usable", async () => {
    // 1. Create invitation
    await request(app)
      .post("/api/v1/admin/invitations")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        email: "rollback.test@kaamconnect.com",
        fullName: "Rollback Test",
        assignedRole: AdminRole.SUPPORT_ADMIN,
        department: "Support",
      });

    const rawToken = mockEmailProvider.getLatestForEmail("rollback.test@kaamconnect.com")!.invitationToken;
    const invBefore = adminInvitations.find((i) => i.email === "rollback.test@kaamconnect.com");
    expect(invBefore.status).toBe(InvitationStatus.PENDING);

    // 2. Simulate User.create failure -> entire tx rolls back, invitation remains PENDING
    const origUserCreate = prisma.user.create;
    vi.spyOn(prisma.user, "create").mockRejectedValueOnce(new Error("Simulated User DB failure"));
    const userFailRes = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: rawToken, password: "RollbackPass@2026!" });
    expect(userFailRes.status).toBe(500);
    expect(adminInvitations.find((i) => i.id === invBefore.id).status).toBe(InvitationStatus.PENDING);
    expect(users.find((u) => u.email === "rollback.test@kaamconnect.com")).toBeUndefined();
    vi.spyOn(prisma.user, "create").mockImplementation(origUserCreate);

    // 3. Simulate AdminProfile.create failure -> entire tx rolls back (both invitation & User!)
    const origProfileCreate = prisma.adminProfile.create;
    vi.spyOn(prisma.adminProfile, "create").mockRejectedValueOnce(
      new Error("Simulated AdminProfile DB failure")
    );
    const profFailRes = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: rawToken, password: "RollbackPass@2026!" });
    expect(profFailRes.status).toBe(500);
    expect(adminInvitations.find((i) => i.id === invBefore.id).status).toBe(InvitationStatus.PENDING);
    expect(users.find((u) => u.email === "rollback.test@kaamconnect.com")).toBeUndefined();
    expect(adminProfiles.find((p) => p.fullName === "Rollback Test")).toBeUndefined();
    vi.spyOn(prisma.adminProfile, "create").mockImplementation(origProfileCreate);

    // 4. Retry acceptance -> succeeds cleanly because invitation remained PENDING
    const retryRes = await request(app)
      .post("/api/v1/admin/auth/invitation/accept")
      .send({ token: rawToken, password: "RollbackPass@2026!" });
    expect(retryRes.status).toBe(200);
    expect(adminInvitations.find((i) => i.id === invBefore.id).status).toBe(InvitationStatus.ACCEPTED);
  });
});
