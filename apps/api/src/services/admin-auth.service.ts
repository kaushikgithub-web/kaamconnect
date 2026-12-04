import crypto from "crypto";
import { AdminRole, InvitationStatus, Prisma, UserRole, UserStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { AppError } from "../types";
import {
  dummyVerifyPassword,
  generateRandomToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "../utils/crypto";
import {
  buildTotpUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  verifyRecoveryCode,
  verifyTotpCode,
} from "../utils/totp";
import {
  signAdminAccessToken,
  signAdminChallengeToken,
  verifyAdminChallengeToken,
} from "../utils/jwt";
import { appendAdminAuditLog } from "./admin-audit.service";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { adminInvitationOutboxService } from "./admin-invitation-outbox.service";

const INVITATION_TTL_HOURS = 48;
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_MINUTES = 15;
const MAX_MFA_ATTEMPTS = 5;
const MFA_LOCKOUT_MINUTES = 15;

export interface RequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface CreateInvitationInput {
  email: string;
  fullName: string;
  assignedRole: AdminRole;
  department: string;
  employeeId?: string;
}

class IncompatibleIdentityRollbackError extends Error {
  public readonly userId: string;
  public readonly invitationId: string;
  public readonly assignedRole: AdminRole;
  public readonly reason: string;

  constructor(params: {
    userId: string;
    invitationId: string;
    assignedRole: AdminRole;
    reason: string;
  }) {
    super(params.reason);
    this.userId = params.userId;
    this.invitationId = params.invitationId;
    this.assignedRole = params.assignedRole;
    this.reason = params.reason;
  }
}

export class AdminAuthService {
  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private buildInvitationUrl(rawToken: string): string {
    const baseUrl = (env.ADMIN_FRONTEND_URL || env.FRONTEND_URL).replace(/\/$/, "");
    return `${baseUrl}/admin/accept-invitation?token=${encodeURIComponent(rawToken)}`;
  }

  private async getDbClockTimestamp(tx: Prisma.TransactionClient): Promise<Date> {
    const rows = await tx.$queryRaw<Array<{ now: Date }>>`
      SELECT pg_catalog.clock_timestamp() AS now
    `;
    return rows[0].now;
  }

  /**
   * 1. Create Admin Invitation (SUPER_ADMIN only)
   */
  public async createInvitation(
    actor: { userId: string; adminProfileId: string; role: AdminRole },
    input: CreateInvitationInput,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.ADMIN_INVITATIONS_CREATE);

    if (input.assignedRole === AdminRole.SUPER_ADMIN) {
      throw new AppError(
        "SUPER_ADMIN invitations require dual authorization and are blocked in this release.",
        403,
        "DUAL_AUTHORIZATION_REQUIRED"
      );
    }

    const email = this.normalizeEmail(input.email);
    const fullName = input.fullName.trim();
    const department = input.department.trim();
    const employeeId = input.employeeId?.trim() || null;

    const rawToken = generateRandomToken(32); // 256-bit CSPRNG
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 60 * 60 * 1000);

    const { created: invitation, outbox } = await prisma.$transaction(async (tx) => {
      // Check if an admin user already exists with this email
      const existingUser = await tx.user.findUnique({
        where: { email },
        include: { adminProfile: true },
      });

      if (existingUser?.adminProfile) {
        throw new AppError(
          "An administrator account already exists for this email.",
          409,
          "ADMIN_ALREADY_EXISTS"
        );
      }

      // Check for active PENDING invitation for same email
      const existingPending = await tx.adminInvitation.findFirst({
        where: {
          email,
          status: InvitationStatus.PENDING,
          isRevoked: false,
        },
      });

      if (existingPending) {
        throw new AppError(
          "A pending invitation already exists for this email. Revoke or resend it instead.",
          409,
          "INVITATION_ALREADY_PENDING"
        );
      }

      // Check employeeId uniqueness across AdminProfile and PENDING invitations
      if (employeeId) {
        const existingEmpProfile = await tx.adminProfile.findUnique({
          where: { employeeId },
        });
        if (existingEmpProfile) {
          throw new AppError(
            "An administrator with this employee ID already exists.",
            409,
            "EMPLOYEE_ID_IN_USE"
          );
        }

        const existingEmpInvite = await tx.adminInvitation.findFirst({
          where: {
            employeeId,
            status: InvitationStatus.PENDING,
          },
        });
        if (existingEmpInvite) {
          throw new AppError(
            "A pending invitation already uses this employee ID.",
            409,
            "EMPLOYEE_ID_IN_USE"
          );
        }
      }

      const created = await tx.adminInvitation.create({
        data: {
          invitedByAdminId: actor.adminProfileId,
          email,
          fullName,
          assignedRole: input.assignedRole,
          employeeId,
          department,
          invitationTokenHash: tokenHash,
          status: InvitationStatus.PENDING,
          expiresAt,
        },
      });

      const outboxRecord = await adminInvitationOutboxService.enqueueInTx(tx, {
        invitationId: created.id,
        recipientEmail: created.email,
        rawToken,
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_INVITATION_CREATED",
          targetEntityType: "ADMIN_INVITATION",
          targetEntityId: created.id,
          description: `Created admin invitation for ${email} (${input.assignedRole})`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            assignedRole: input.assignedRole,
            department,
            employeeId,
            outboxId: outboxRecord.id,
          },
        },
        tx
      );

      return { created, outbox: outboxRecord };
    });

    const dispatchResult = await adminInvitationOutboxService.dispatchById(outbox.id);

    return {
      invitationId: invitation.id,
      email: invitation.email,
      fullName: invitation.fullName,
      assignedRole: invitation.assignedRole,
      department: invitation.department,
      employeeId: invitation.employeeId,
      expiresAt: invitation.expiresAt,
      status: invitation.status,
      outboxId: outbox.id,
      deliveryStatus: dispatchResult.deliveryStatus,
    };
  }

  /**
   * 2. Resend Admin Invitation (Revokes old PENDING invitation & issues a new one)
   */
  public async resendInvitation(
    actor: { userId: string; adminProfileId: string; role: AdminRole },
    invitationId: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.ADMIN_INVITATIONS_RESEND);

    const rawToken = generateRandomToken(32);
    const tokenHash = hashToken(rawToken);
    const newExpiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 60 * 60 * 1000);

    const { newInvitation, outbox } = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          email: string;
          fullName: string;
          assignedRole: AdminRole;
          employeeId: string | null;
          department: string;
          status: string;
          isRevoked: boolean;
          isActive: boolean;
          expiresAt: Date;
        }>
      >`
        SELECT "id", "email", "fullName", "assignedRole", "employeeId", "department",
               "status"::text AS status, "isRevoked", "isActive", "expiresAt"
        FROM public."admin_invitations"
        WHERE "id" = ${invitationId}::uuid
        FOR UPDATE
      `;

      const existing = rows[0];
      if (!existing) {
        throw new AppError("Invitation not found.", 404, "INVITATION_NOT_FOUND");
      }

      if (existing.status !== "PENDING" || existing.isRevoked || !existing.isActive) {
        throw new AppError(
          `Only active PENDING invitations can be resent (current status: ${existing.status}).`,
          409,
          "INVITATION_NOT_PENDING"
        );
      }

      if (existing.assignedRole === AdminRole.SUPER_ADMIN) {
        throw new AppError(
          "SUPER_ADMIN invitations require dual authorization and cannot be resent in this release.",
          403,
          "DUAL_AUTHORIZATION_REQUIRED"
        );
      }

      const dbNow = await this.getDbClockTimestamp(tx);
      if (existing.expiresAt <= dbNow) {
        throw new AppError(
          "Expired invitations cannot be resent; create a new invitation instead.",
          410,
          "INVITATION_EXPIRED"
        );
      }

      const existingReplacement = await tx.adminInvitation.findFirst({
        where: {
          replacesInvitationId: existing.id,
          status: InvitationStatus.PENDING,
        },
        select: { id: true },
      });
      if (existingReplacement) {
        throw new AppError(
          "A replacement invitation is already pending delivery for this invitation.",
          409,
          "RESEND_ALREADY_IN_PROGRESS"
        );
      }

      // Stage inactive replacement invitation; old invitation remains usable until email delivery succeeds
      const created = await tx.adminInvitation.create({
        data: {
          invitedByAdminId: actor.adminProfileId,
          email: existing.email,
          fullName: existing.fullName,
          assignedRole: existing.assignedRole,
          employeeId: existing.employeeId,
          department: existing.department,
          invitationTokenHash: tokenHash,
          status: InvitationStatus.PENDING,
          isActive: false,
          replacesInvitationId: existing.id,
          expiresAt: newExpiresAt,
        },
      });

      const outboxRecord = await adminInvitationOutboxService.enqueueInTx(tx, {
        invitationId: created.id,
        recipientEmail: created.email,
        rawToken,
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_INVITATION_RESENT",
          targetEntityType: "ADMIN_INVITATION",
          targetEntityId: created.id,
          description: `Staged replacement invitation for ${existing.email} (replaces ${existing.id})`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            previousInvitationId: existing.id,
            newInvitationId: created.id,
            outboxId: outboxRecord.id,
          },
        },
        tx
      );

      return { newInvitation: created, outbox: outboxRecord };
    });

    const dispatchResult = await adminInvitationOutboxService.dispatchById(outbox.id);

    return {
      invitationId: newInvitation.id,
      email: newInvitation.email,
      assignedRole: newInvitation.assignedRole,
      newExpiresAt: newInvitation.expiresAt,
      status: dispatchResult.deliveryStatus === "DELIVERED" ? InvitationStatus.PENDING : InvitationStatus.REVOKED,
      isActive: dispatchResult.deliveryStatus === "DELIVERED",
      outboxId: outbox.id,
      deliveryStatus: dispatchResult.deliveryStatus,
      message:
        dispatchResult.deliveryStatus === "DELIVERED"
          ? "Fresh invitation token generated and dispatched."
          : "Replacement invitation delivery failed; previous invitation remains valid.",
    };
  }

  /**
   * 3. Revoke Admin Invitation
   */
  public async revokeInvitation(
    actor: { userId: string; adminProfileId: string; role: AdminRole },
    invitationId: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.ADMIN_INVITATIONS_REVOKE);

    await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string; email: string; status: string; isRevoked: boolean }>
      >`
        SELECT "id", "email", "status"::text AS status, "isRevoked"
        FROM public."admin_invitations"
        WHERE "id" = ${invitationId}::uuid
        FOR UPDATE
      `;

      const existing = rows[0];
      if (!existing) {
        throw new AppError("Invitation not found.", 404, "INVITATION_NOT_FOUND");
      }

      if (existing.status !== "PENDING" || existing.isRevoked) {
        throw new AppError(
          `Cannot revoke invitation in status ${existing.status}.`,
          409,
          "INVITATION_ALREADY_FINALIZED"
        );
      }

      const dbNow = await this.getDbClockTimestamp(tx);

      await tx.adminInvitation.update({
        where: { id: existing.id },
        data: {
          status: InvitationStatus.REVOKED,
          isRevoked: true,
          revokedAt: dbNow,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_INVITATION_REVOKED",
          targetEntityType: "ADMIN_INVITATION",
          targetEntityId: existing.id,
          description: `Revoked admin invitation for ${existing.email}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );
    });

    return { message: "Invitation successfully revoked." };
  }

  /**
   * 4. Accept Admin Invitation (Step 1 of onboarding: password + pending TOTP setup)
   */
  public async acceptInvitation(
    input: { token: string; password: string },
    meta: RequestMeta
  ) {
    const tokenHash = hashToken(input.token.trim());
    const passwordHash = await hashPassword(input.password);
    const secretBase32 = generateTotpSecret();
    const encryptedTotp = encryptTotpSecret(secretBase32);

    let result: {
      email: string;
      enrollmentToken: string;
      expiresInSeconds: number;
      pendingTotpExpiresAt: Date;
    };

    try {
      result = await prisma.$transaction(async (tx) => {
      let acceptedRows: Array<{
        invitation_id: string;
        email: string;
        assigned_role: AdminRole;
        department: string;
        invited_by_admin_id: string;
        accepted_at: Date;
      }>;

      try {
        acceptedRows = await tx.$queryRaw`
          SELECT * FROM kaamconnect_accept_admin_invitation(${tokenHash}::varchar(128))
        `;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("expired")) {
          throw new AppError("Invitation has expired.", 410, "INVITATION_EXPIRED");
        }
        if (msg.includes("revoked")) {
          throw new AppError("Invitation has been revoked.", 410, "INVITATION_REVOKED");
        }
        if (msg.includes("already been accepted")) {
          throw new AppError("Invitation has already been accepted.", 409, "INVITATION_ALREADY_ACCEPTED");
        }
        throw new AppError("Invalid or unusable invitation token.", 400, "INVALID_INVITATION_TOKEN");
      }

      const accepted = acceptedRows[0];
      const invRecord = await tx.adminInvitation.findUnique({
        where: { id: accepted.invitation_id },
        select: { fullName: true, employeeId: true },
      });

      if (!invRecord) {
        throw new AppError("Invitation record missing.", 500, "INTERNAL_SERVER_ERROR");
      }

      const email = this.normalizeEmail(accepted.email);
      const existingUser = await tx.user.findUnique({
        where: { email },
        include: { adminProfile: true },
      });

      if (existingUser?.adminProfile) {
        throw new AppError(
          "An administrator profile already exists for this account.",
          409,
          "ADMIN_ALREADY_EXISTS"
        );
      }

      if (
        existingUser &&
        (existingUser.deletedAt !== null || existingUser.status !== UserStatus.ACTIVE)
      ) {
        throw new IncompatibleIdentityRollbackError({
          userId: existingUser.id,
          invitationId: accepted.invitation_id,
          assignedRole: accepted.assigned_role,
          reason: `Existing user status ${existingUser.status} (deleted=${Boolean(existingUser.deletedAt)}) is incompatible with admin onboarding`,
        });
      }

      const user = existingUser
        ? existingUser.isEmailVerified && existingUser.passwordHash !== null
          ? existingUser
          : await tx.user.update({
              where: { id: existingUser.id },
              data: {
                ...(existingUser.isEmailVerified ? {} : { isEmailVerified: true }),
                ...(existingUser.passwordHash === null ? { passwordHash } : {}),
              },
            })
        : await tx.user.create({
            data: {
              email,
              phone: null,
              passwordHash,
              role: UserRole.ADMIN,
              isEmailVerified: true,
              isPhoneVerified: false,
              status: UserStatus.PENDING_VERIFICATION,
            },
          });

      const deadlineRows = await tx.$queryRaw<Array<{ expires_at: Date }>>`
        SELECT (pg_catalog.clock_timestamp() + interval '30 minutes') AS expires_at
      `;
      const pendingTotpExpiresAt = deadlineRows[0].expires_at;

      const adminProfileId = crypto.randomUUID();
      const enrollment = signAdminChallengeToken({
        sub: user.id,
        adminProfileId,
        tokenType: "admin_mfa_enrollment",
      });

      const adminProfile = await tx.adminProfile.create({
        data: {
          id: adminProfileId,
          userId: user.id,
          role: accepted.assigned_role,
          fullName: invRecord.fullName,
          employeeId: invRecord.employeeId,
          department: accepted.department,
          isTotpEnabled: false,
          pendingTotpSecretEncrypted: encryptedTotp.encrypted,
          pendingTotpAuthTag: encryptedTotp.authTag,
          pendingTotpIv: encryptedTotp.iv,
          pendingTotpKeyVersion: encryptedTotp.keyVersion,
          pendingTotpExpiresAt,
          pendingMfaChallengeJti: enrollment.jti,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: user.id,
          actorRole: accepted.assigned_role,
          actionType: "ADMIN_INVITATION_ACCEPTED",
          targetEntityType: "ADMIN_INVITATION",
          targetEntityId: accepted.invitation_id,
          description: `Admin invitation accepted by ${email}; pending MFA enrollment`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            adminProfileId: adminProfile.id,
            assignedRole: accepted.assigned_role,
          },
        },
        tx
      );

      return {
        email,
        enrollmentToken: enrollment.token,
        expiresInSeconds: enrollment.expiresInSeconds,
        pendingTotpExpiresAt,
      };
      });
    } catch (err) {
      if (err instanceof IncompatibleIdentityRollbackError) {
        await appendAdminAuditLog({
          adminUserId: err.userId,
          actorRole: err.assignedRole,
          actionType: "ADMIN_INVITATION_ACCEPTANCE_REJECTED",
          targetEntityType: "ADMIN_INVITATION",
          targetEntityId: err.invitationId,
          description: err.reason,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });

        throw new AppError(
          "Existing account is disabled or incompatible with administrator onboarding.",
          403,
          "INCOMPATIBLE_IDENTITY"
        );
      }
      throw err;
    }

    return {
      accountStatus: "PENDING_VERIFICATION",
      enrollmentToken: result.enrollmentToken,
      expiresInSeconds: result.expiresInSeconds,
      enrollmentExpiresAt: result.pendingTotpExpiresAt,
      totpSetup: {
        qrCodeUri: buildTotpUri({
          secretBase32,
          email: result.email,
        }),
        secretBase32,
      },
      message: "Password registered. Complete mandatory TOTP MFA enrollment within 30 minutes.",
    };
  }

  /**
   * 5. Complete MFA Enrollment (Step 2 of onboarding: verify first TOTP, activate account, issue 10 recovery codes)
   */
  public async completeMfaEnrollment(
    input: { enrollmentToken: string; totpCode: string },
    meta: RequestMeta
  ) {
    const decoded = verifyAdminChallengeToken(input.enrollmentToken, "admin_mfa_enrollment");

    // Pre-generate recovery codes outside lock/tx if needed, or after TOTP verify
    const txResult = await prisma.$transaction(async (tx) => {
      const profileRows = await tx.$queryRaw<
        Array<{
          id: string;
          userId: string;
          role: AdminRole;
          isTotpEnabled: boolean;
          pendingTotpSecretEncrypted: string | null;
          pendingTotpAuthTag: string | null;
          pendingTotpIv: string | null;
          pendingTotpKeyVersion: string | null;
          pendingTotpExpiresAt: Date | null;
          pendingMfaChallengeJti: string | null;
          failedMfaAttempts: number;
        }>
      >`
        SELECT "id", "userId", "role", "isTotpEnabled",
               "pendingTotpSecretEncrypted", "pendingTotpAuthTag", "pendingTotpIv",
               "pendingTotpKeyVersion", "pendingTotpExpiresAt", "pendingMfaChallengeJti",
               "failedMfaAttempts"
        FROM public."admin_profiles"
        WHERE "id" = ${decoded.adminProfileId}::uuid
        FOR UPDATE
      `;

      const profile = profileRows[0];
      if (!profile || profile.userId !== decoded.sub) {
        throw new AppError("Administrator profile not found.", 404, "ADMIN_NOT_FOUND");
      }

      if (profile.isTotpEnabled) {
        throw new AppError("MFA enrollment has already been completed.", 409, "MFA_ALREADY_ENROLLED");
      }

      if (!profile.pendingMfaChallengeJti || profile.pendingMfaChallengeJti !== decoded.jti) {
        throw new AppError("Enrollment challenge is invalid or already used.", 401, "INVALID_CHALLENGE_TOKEN");
      }

      const dbNow = await this.getDbClockTimestamp(tx);
      if (!profile.pendingTotpExpiresAt || profile.pendingTotpExpiresAt <= dbNow) {
        throw new AppError(
          "MFA enrollment window (30 minutes) has expired. Request a new invitation.",
          410,
          "MFA_ENROLLMENT_EXPIRED"
        );
      }

      if (
        !profile.pendingTotpSecretEncrypted ||
        !profile.pendingTotpAuthTag ||
        !profile.pendingTotpIv ||
        !profile.pendingTotpKeyVersion
      ) {
        throw new AppError("Pending TOTP setup not found.", 400, "PENDING_TOTP_MISSING");
      }

      const secretBase32 = decryptTotpSecret({
        encrypted: profile.pendingTotpSecretEncrypted,
        authTag: profile.pendingTotpAuthTag,
        iv: profile.pendingTotpIv,
        keyVersion: profile.pendingTotpKeyVersion,
      });

      const verifyRes = verifyTotpCode(secretBase32, input.totpCode, {
        window: 1,
        nowMs: dbNow.getTime(),
      });

      if (!verifyRes.valid || verifyRes.step === undefined) {
        await tx.adminProfile.update({
          where: { id: profile.id },
          data: { failedMfaAttempts: { increment: 1 } },
        });
        return { ok: false as const };
      }

      const { plaintextCodes, codeHashes } = await generateRecoveryCodes(10);

      await tx.adminProfile.update({
        where: { id: profile.id },
        data: {
          isTotpEnabled: true,
          totpSecretEncrypted: profile.pendingTotpSecretEncrypted,
          totpAuthTag: profile.pendingTotpAuthTag,
          totpIv: profile.pendingTotpIv,
          totpKeyVersion: profile.pendingTotpKeyVersion,
          twoFactorEnrolledAt: dbNow,
          lastTotpStep: verifyRes.step,
          pendingTotpSecretEncrypted: null,
          pendingTotpAuthTag: null,
          pendingTotpIv: null,
          pendingTotpKeyVersion: null,
          pendingTotpExpiresAt: null,
          pendingMfaChallengeJti: null,
          failedMfaAttempts: 0,
          mfaLockoutUntil: null,
        },
      });

      const currentUser = await tx.user.findUnique({
        where: { id: profile.userId },
        select: { status: true },
      });

      if (currentUser?.status === UserStatus.PENDING_VERIFICATION) {
        await tx.user.update({
          where: { id: profile.userId },
          data: { status: UserStatus.ACTIVE },
        });
      }

      await tx.adminRecoveryCode.createMany({
        data: codeHashes.map((codeHash) => ({
          adminProfileId: profile.id,
          codeHash,
        })),
      });

      await appendAdminAuditLog(
        {
          adminUserId: profile.userId,
          actorRole: profile.role,
          actionType: "ADMIN_MFA_ENROLLED",
          targetEntityType: "ADMIN_PROFILE",
          targetEntityId: profile.id,
          description: "Completed TOTP MFA enrollment and activated administrator account",
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return {
        ok: true as const,
        plaintextCodes,
      };
    });

    if (!txResult.ok) {
      throw new AppError("Invalid TOTP verification code.", 401, "INVALID_TOTP_CODE");
    }

    return {
      accountStatus: "ACTIVE",
      backupRecoveryCodes: txResult.plaintextCodes,
      message: "MFA activated. Securely save your backup recovery codes.",
    };
  }

  /**
   * 6. Admin Login Step 1: Verify email + password, issue single-use mfaToken
   */
  public async loginInitiate(
    input: { email: string; password: string },
    meta: RequestMeta
  ) {
    const email = this.normalizeEmail(input.email);

    const user = await prisma.user.findUnique({
      where: { email },
      include: { adminProfile: true },
    });

    if (!user || !user.adminProfile || !user.passwordHash || user.deletedAt) {
      await dummyVerifyPassword(input.password);
      throw new AppError("Invalid email or password.", 401, "INVALID_CREDENTIALS");
    }

    const now = new Date();
    if (user.lockoutUntil && user.lockoutUntil > now) {
      throw new AppError(
        "Account temporarily locked due to repeated failed login attempts.",
        423,
        "ACCOUNT_LOCKED"
      );
    }

    const passwordValid = await verifyPassword(user.passwordHash, input.password);
    if (!passwordValid) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const shouldLock = nextAttempts >= MAX_LOGIN_ATTEMPTS;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: nextAttempts,
          lockoutUntil: shouldLock
            ? new Date(Date.now() + LOGIN_LOCKOUT_MINUTES * 60 * 1000)
            : null,
        },
      });
      throw new AppError("Invalid email or password.", 401, "INVALID_CREDENTIALS");
    }

    if (user.status === UserStatus.SUSPENDED || user.status === UserStatus.INACTIVE) {
      throw new AppError("Administrator account is inactive or suspended.", 403, "ACCOUNT_INACTIVE");
    }

    if (user.status === UserStatus.PENDING_VERIFICATION || !user.adminProfile.isTotpEnabled) {
      throw new AppError(
        "MFA enrollment is required before signing in.",
        403,
        "MFA_ENROLLMENT_REQUIRED"
      );
    }

    const challenge = signAdminChallengeToken({
      sub: user.id,
      adminProfileId: user.adminProfile.id,
      tokenType: "admin_mfa_challenge",
    });

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: 0,
          lockoutUntil: null,
        },
      });

      await tx.adminProfile.update({
        where: { id: user.adminProfile!.id },
        data: {
          pendingMfaChallengeJti: challenge.jti,
        },
      });
    });

    return {
      mfaRequired: true,
      mfaToken: challenge.token,
      mfaExpiresInSeconds: challenge.expiresInSeconds,
      supportedMfaTypes: user.adminProfile.isWebAuthnEnabled ? ["TOTP", "WEBAUTHN"] : ["TOTP"],
    };
  }

  /**
   * 7. Admin Login Step 2: Verify TOTP or single-use backup recovery code, create AdminSession
   */
  public async loginVerifyMfa(
    input: { mfaToken: string; code: string; isBackupCode?: boolean },
    meta: RequestMeta
  ) {
    const decoded = verifyAdminChallengeToken(input.mfaToken, "admin_mfa_challenge");
    const rawRefreshToken = generateRandomToken(64);
    const refreshTokenHash = hashToken(rawRefreshToken);
    const familyId = crypto.randomUUID();

    const txResult = await prisma.$transaction(async (tx) => {
      const profileRows = await tx.$queryRaw<
        Array<{
          id: string;
          userId: string;
          role: AdminRole;
          fullName: string;
          employeeId: string | null;
          department: string;
          isTotpEnabled: boolean;
          totpSecretEncrypted: string | null;
          totpAuthTag: string | null;
          totpIv: string | null;
          totpKeyVersion: string | null;
          lastTotpStep: bigint | null;
          pendingMfaChallengeJti: string | null;
          failedMfaAttempts: number;
          mfaLockoutUntil: Date | null;
        }>
      >`
        SELECT "id", "userId", "role", "fullName", "employeeId", "department",
               "isTotpEnabled", "totpSecretEncrypted", "totpAuthTag", "totpIv",
               "totpKeyVersion", "lastTotpStep", "pendingMfaChallengeJti",
               "failedMfaAttempts", "mfaLockoutUntil"
        FROM public."admin_profiles"
        WHERE "id" = ${decoded.adminProfileId}::uuid
        FOR UPDATE
      `;

      const profile = profileRows[0];
      if (!profile || profile.userId !== decoded.sub) {
        throw new AppError("Administrator profile not found.", 404, "ADMIN_NOT_FOUND");
      }

      const user = await tx.user.findUnique({
        where: { id: profile.userId },
      });

      if (!user || user.deletedAt || user.status !== UserStatus.ACTIVE) {
        throw new AppError("Administrator account is not active.", 403, "ACCOUNT_INACTIVE");
      }

      const dbNow = await this.getDbClockTimestamp(tx);

      if (profile.mfaLockoutUntil && profile.mfaLockoutUntil > dbNow) {
        throw new AppError(
          "MFA verification temporarily locked due to repeated failed attempts.",
          423,
          "MFA_LOCKED"
        );
      }

      if (!profile.pendingMfaChallengeJti || profile.pendingMfaChallengeJti !== decoded.jti) {
        throw new AppError(
          "MFA challenge has already been used or superseded.",
          401,
          "CHALLENGE_ALREADY_USED"
        );
      }

      let matchedRecoveryCodeId: string | null = null;
      let newLastTotpStep: bigint | null = profile.lastTotpStep;

      if (input.isBackupCode) {
        const unusedCodes = await tx.adminRecoveryCode.findMany({
          where: { adminProfileId: profile.id, usedAt: null },
        });

        for (const rc of unusedCodes) {
          if (await verifyRecoveryCode(rc.codeHash, input.code)) {
            matchedRecoveryCodeId = rc.id;
            break;
          }
        }

        if (!matchedRecoveryCodeId) {
          const nextAttempts = profile.failedMfaAttempts + 1;
          await tx.adminProfile.update({
            where: { id: profile.id },
            data: {
              failedMfaAttempts: nextAttempts,
              mfaLockoutUntil:
                nextAttempts >= MAX_MFA_ATTEMPTS
                  ? new Date(dbNow.getTime() + MFA_LOCKOUT_MINUTES * 60 * 1000)
                  : null,
            },
          });
          return { ok: false as const, code: "INVALID_RECOVERY_CODE", message: "Invalid backup recovery code." };
        }

        await tx.adminRecoveryCode.update({
          where: { id: matchedRecoveryCodeId },
          data: { usedAt: dbNow },
        });
      } else {
        if (
          !profile.isTotpEnabled ||
          !profile.totpSecretEncrypted ||
          !profile.totpAuthTag ||
          !profile.totpIv ||
          !profile.totpKeyVersion
        ) {
          throw new AppError("TOTP is not configured for this administrator.", 400, "TOTP_NOT_ENABLED");
        }

        const secret = decryptTotpSecret({
          encrypted: profile.totpSecretEncrypted,
          authTag: profile.totpAuthTag,
          iv: profile.totpIv,
          keyVersion: profile.totpKeyVersion,
        });

        const totpResult = verifyTotpCode(secret, input.code, {
          window: 1,
          lastUsedStep: profile.lastTotpStep,
          nowMs: dbNow.getTime(),
        });

        if (!totpResult.valid || totpResult.step === undefined) {
          const nextAttempts = profile.failedMfaAttempts + 1;
          await tx.adminProfile.update({
            where: { id: profile.id },
            data: {
              failedMfaAttempts: nextAttempts,
              mfaLockoutUntil:
                nextAttempts >= MAX_MFA_ATTEMPTS
                  ? new Date(dbNow.getTime() + MFA_LOCKOUT_MINUTES * 60 * 1000)
                  : null,
            },
          });
          return { ok: false as const, code: "INVALID_TOTP_CODE", message: "Invalid or already used TOTP code." };
        }

        newLastTotpStep = totpResult.step;
      }

      await tx.adminProfile.update({
        where: { id: profile.id },
        data: {
          lastTotpStep: newLastTotpStep,
          pendingMfaChallengeJti: null,
          failedMfaAttempts: 0,
          mfaLockoutUntil: null,
        },
      });

      await tx.user.update({
        where: { id: user.id },
        data: {
          lastLoginAt: dbNow,
          lastLoginIp: meta.ipAddress || null,
        },
      });

      const sessionExpiresAt = new Date(
        dbNow.getTime() + env.ADMIN_REFRESH_TOKEN_EXPIRES_IN_HOURS * 60 * 60 * 1000
      );

      const session = await tx.adminSession.create({
        data: {
          adminProfileId: profile.id,
          refreshTokenHash,
          familyId,
          ipAddress: meta.ipAddress || null,
          userAgent: meta.userAgent ? meta.userAgent.slice(0, 255) : null,
          expiresAt: sessionExpiresAt,
          lastActivityAt: dbNow,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: user.id,
          actorRole: profile.role,
          actionType: input.isBackupCode ? "ADMIN_LOGIN_RECOVERY_CODE" : "ADMIN_LOGIN_SUCCESS",
          targetEntityType: "ADMIN_SESSION",
          targetEntityId: session.id,
          description: input.isBackupCode
            ? "Administrator signed in using a single-use backup recovery code"
            : "Administrator signed in with TOTP MFA",
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            familyId,
            recoveryCodeId: matchedRecoveryCodeId,
          },
        },
        tx
      );

      const accessToken = signAdminAccessToken({
        sub: user.id,
        adminProfileId: profile.id,
        role: profile.role,
        sessionId: session.id,
        tokenVersion: user.tokenVersion,
        aal: "AAL2",
      });

      return {
        ok: true as const,
        accessToken,
        refreshToken: rawRefreshToken,
        expiresInSeconds: 600,
        admin: {
          id: user.id,
          adminProfileId: profile.id,
          email: user.email,
          fullName: profile.fullName,
          role: profile.role,
          employeeId: profile.employeeId,
          department: profile.department,
        },
      };
    });

    if (!txResult.ok) {
      throw new AppError(txResult.message, 401, txResult.code);
    }

    return txResult;
  }

  /**
   * 8. Refresh Admin Session (Rotating refresh token with family replay detection)
   */
  public async refreshSession(rawRefreshToken: string, meta: RequestMeta) {
    const tokenHash = hashToken(rawRefreshToken);
    const nextRawToken = generateRandomToken(64);
    const nextTokenHash = hashToken(nextRawToken);

    const txResult = await prisma.$transaction(async (tx) => {
      const sessionRows = await tx.$queryRaw<
        Array<{
          id: string;
          adminProfileId: string;
          familyId: string;
          expiresAt: Date;
          isRevoked: boolean;
        }>
      >`
        SELECT "id", "adminProfileId", "familyId", "expiresAt", "isRevoked"
        FROM public."admin_sessions"
        WHERE "refreshTokenHash" = ${tokenHash}
        FOR UPDATE
      `;

      const session = sessionRows[0];
      if (!session) {
        return { ok: false as const, status: 401, code: "INVALID_REFRESH_TOKEN", message: "Invalid refresh token." };
      }

      const profile = await tx.adminProfile.findUnique({
        where: { id: session.adminProfileId },
        include: { user: true },
      });

      if (!profile || !profile.user || profile.user.deletedAt || profile.user.status !== UserStatus.ACTIVE) {
        return { ok: false as const, status: 403, code: "ACCOUNT_INACTIVE", message: "Administrator account is not active." };
      }

      const dbNow = await this.getDbClockTimestamp(tx);

      if (session.isRevoked) {
        // Replay detected: revoke entire token family
        await tx.adminSession.updateMany({
          where: { familyId: session.familyId, isRevoked: false },
          data: {
            isRevoked: true,
            revokedAt: dbNow,
            revocationReason: "REFRESH_TOKEN_REUSE_DETECTED",
          },
        });

        await appendAdminAuditLog(
          {
            adminUserId: profile.user.id,
            actorRole: profile.role,
            actionType: "ADMIN_SESSION_REPLAY_DETECTED",
            targetEntityType: "ADMIN_SESSION",
            targetEntityId: session.id,
            description: "Refresh token reuse detected; revoked entire session family",
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            metadata: { familyId: session.familyId },
          },
          tx
        );

        return {
          ok: false as const,
          status: 401,
          code: "REFRESH_TOKEN_REUSED",
          message: "Session invalidated due to refresh token reuse.",
        };
      }

      if (session.expiresAt <= dbNow) {
        await tx.adminSession.update({
          where: { id: session.id },
          data: {
            isRevoked: true,
            revokedAt: dbNow,
            revocationReason: "EXPIRED",
          },
        });
        return { ok: false as const, status: 401, code: "REFRESH_TOKEN_EXPIRED", message: "Refresh token has expired." };
      }

      // Rotate current session
      await tx.adminSession.update({
        where: { id: session.id },
        data: {
          isRevoked: true,
          revokedAt: dbNow,
          revocationReason: "ROTATED",
        },
      });

      const newSession = await tx.adminSession.create({
        data: {
          adminProfileId: profile.id,
          refreshTokenHash: nextTokenHash,
          familyId: session.familyId,
          ipAddress: meta.ipAddress || null,
          userAgent: meta.userAgent ? meta.userAgent.slice(0, 255) : null,
          expiresAt: session.expiresAt, // Preserve 8-hour absolute session cap
          lastActivityAt: dbNow,
        },
      });

      const accessToken = signAdminAccessToken({
        sub: profile.user.id,
        adminProfileId: profile.id,
        role: profile.role,
        sessionId: newSession.id,
        tokenVersion: profile.user.tokenVersion,
        aal: "AAL2",
      });

      return {
        ok: true as const,
        accessToken,
        expiresInSeconds: 600,
        refreshToken: nextRawToken,
      };
    });

    if (!txResult.ok) {
      throw new AppError(txResult.message, txResult.status, txResult.code);
    }

    return txResult;
  }

  /**
   * 9. Logout Admin Session
   */
  public async logout(
    params: { sessionId?: string; rawRefreshToken?: string; adminUserId?: string; adminRole?: AdminRole },
    meta: RequestMeta
  ) {
    await prisma.$transaction(async (tx) => {
      const dbNow = await this.getDbClockTimestamp(tx);
      let targetSession: { id: string; adminProfileId: string } | null = null;

      if (params.sessionId) {
        const s = await tx.adminSession.findUnique({
          where: { id: params.sessionId },
          select: { id: true, adminProfileId: true, isRevoked: true },
        });
        if (s && !s.isRevoked) {
          targetSession = s;
        }
      } else if (params.rawRefreshToken) {
        const tokenHash = hashToken(params.rawRefreshToken);
        const s = await tx.adminSession.findUnique({
          where: { refreshTokenHash: tokenHash },
          select: { id: true, adminProfileId: true, isRevoked: true },
        });
        if (s && !s.isRevoked) {
          targetSession = s;
        }
      }

      if (targetSession) {
        await tx.adminSession.update({
          where: { id: targetSession.id },
          data: {
            isRevoked: true,
            revokedAt: dbNow,
            revocationReason: "USER_LOGOUT",
          },
        });

        const profile = await tx.adminProfile.findUnique({
          where: { id: targetSession.adminProfileId },
          select: { userId: true, role: true },
        });

        if (profile) {
          await appendAdminAuditLog(
            {
              adminUserId: profile.userId,
              actorRole: profile.role,
              actionType: "ADMIN_LOGOUT",
              targetEntityType: "ADMIN_SESSION",
              targetEntityId: targetSession.id,
              description: "Administrator logged out and revoked session",
              ipAddress: meta.ipAddress,
              userAgent: meta.userAgent,
            },
            tx
          );
        }
      }
    });

    return { message: "Administrative session terminated." };
  }

  /**
   * 10. Initiate Self-Service TOTP Replacement (requires current password AND active TOTP)
   */
  public async initiateTotpReplace(
    actor: { userId: string; adminProfileId: string; sessionId: string; role: AdminRole },
    input: { currentPassword: string; currentTotpCode: string },
    meta: RequestMeta
  ) {
    const user = await prisma.user.findUnique({
      where: { id: actor.userId },
      select: { id: true, email: true, passwordHash: true, status: true, deletedAt: true },
    });

    if (!user || !user.passwordHash || user.deletedAt || user.status !== UserStatus.ACTIVE) {
      throw new AppError("Administrator account not found.", 404, "ADMIN_NOT_FOUND");
    }

    const passwordValid = await verifyPassword(user.passwordHash, input.currentPassword);
    if (!passwordValid) {
      throw new AppError("Invalid current password.", 401, "INVALID_CREDENTIALS");
    }

    const secretBase32 = generateTotpSecret();
    const encrypted = encryptTotpSecret(secretBase32);
    const challenge = signAdminChallengeToken({
      sub: user.id,
      adminProfileId: actor.adminProfileId,
      sessionId: actor.sessionId,
      tokenType: "admin_mfa_replace",
    });

    const txResult = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          isTotpEnabled: boolean;
          totpSecretEncrypted: string | null;
          totpAuthTag: string | null;
          totpIv: string | null;
          totpKeyVersion: string | null;
          lastTotpStep: bigint | null;
          failedMfaAttempts: number;
          mfaLockoutUntil: Date | null;
        }>
      >`
        SELECT "id", "isTotpEnabled", "totpSecretEncrypted", "totpAuthTag",
               "totpIv", "totpKeyVersion", "lastTotpStep",
               "failedMfaAttempts", "mfaLockoutUntil"
        FROM public."admin_profiles"
        WHERE "id" = ${actor.adminProfileId}::uuid
        FOR UPDATE
      `;

      const profile = rows[0];
      if (
        !profile ||
        !profile.isTotpEnabled ||
        !profile.totpSecretEncrypted ||
        !profile.totpAuthTag ||
        !profile.totpIv ||
        !profile.totpKeyVersion
      ) {
        throw new AppError("Active TOTP is not configured.", 400, "TOTP_NOT_ENABLED");
      }

      const dbNow = await this.getDbClockTimestamp(tx);
      if (profile.mfaLockoutUntil && profile.mfaLockoutUntil > dbNow) {
        throw new AppError(
          "MFA verification temporarily locked due to repeated failed attempts.",
          423,
          "MFA_LOCKED"
        );
      }

      const activeSecret = decryptTotpSecret({
        encrypted: profile.totpSecretEncrypted,
        authTag: profile.totpAuthTag,
        iv: profile.totpIv,
        keyVersion: profile.totpKeyVersion,
      });

      const verifyRes = verifyTotpCode(activeSecret, input.currentTotpCode, {
        window: 1,
        lastUsedStep: profile.lastTotpStep,
        nowMs: dbNow.getTime(),
      });

      if (!verifyRes.valid || verifyRes.step === undefined) {
        const nextAttempts = profile.failedMfaAttempts + 1;
        await tx.adminProfile.update({
          where: { id: profile.id },
          data: {
            failedMfaAttempts: nextAttempts,
            mfaLockoutUntil:
              nextAttempts >= MAX_MFA_ATTEMPTS
                ? new Date(dbNow.getTime() + MFA_LOCKOUT_MINUTES * 60 * 1000)
                : null,
          },
        });
        return { ok: false as const };
      }

      const deadlineRows = await tx.$queryRaw<Array<{ expires_at: Date }>>`
        SELECT (pg_catalog.clock_timestamp() + interval '10 minutes') AS expires_at
      `;
      const pendingTotpExpiresAt = deadlineRows[0].expires_at;

      await tx.adminProfile.update({
        where: { id: profile.id },
        data: {
          lastTotpStep: verifyRes.step,
          failedMfaAttempts: 0,
          mfaLockoutUntil: null,
          pendingTotpSecretEncrypted: encrypted.encrypted,
          pendingTotpAuthTag: encrypted.authTag,
          pendingTotpIv: encrypted.iv,
          pendingTotpKeyVersion: encrypted.keyVersion,
          pendingTotpExpiresAt,
          pendingMfaChallengeJti: challenge.jti,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: user.id,
          actorRole: actor.role,
          actionType: "ADMIN_TOTP_REPLACE_INITIATED",
          targetEntityType: "ADMIN_PROFILE",
          targetEntityId: profile.id,
          description: "Initiated self-service TOTP authenticator replacement",
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return { ok: true as const, pendingTotpExpiresAt };
    });

    if (!txResult.ok) {
      throw new AppError("Invalid or already used current TOTP code.", 401, "INVALID_TOTP_CODE");
    }

    return {
      replaceToken: challenge.token,
      expiresInSeconds: challenge.expiresInSeconds,
      expiresAt: txResult.pendingTotpExpiresAt,
      totpSetup: {
        qrCodeUri: buildTotpUri({
          secretBase32,
          email: user.email || actor.userId,
        }),
        secretBase32,
      },
    };
  }

  /**
   * 11. Confirm Self-Service TOTP Replacement
   */
  public async confirmTotpReplace(
    actor: { userId: string; adminProfileId: string; sessionId: string; role: AdminRole },
    input: { replaceToken: string; totpCode: string },
    meta: RequestMeta
  ) {
    const decoded = verifyAdminChallengeToken(input.replaceToken, "admin_mfa_replace");
    if (
      decoded.sub !== actor.userId ||
      decoded.adminProfileId !== actor.adminProfileId ||
      decoded.sessionId !== actor.sessionId
    ) {
      throw new AppError(
        "Challenge token does not belong to current administrator session.",
        403,
        "FORBIDDEN"
      );
    }

    const txResult = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          pendingTotpSecretEncrypted: string | null;
          pendingTotpAuthTag: string | null;
          pendingTotpIv: string | null;
          pendingTotpKeyVersion: string | null;
          pendingTotpExpiresAt: Date | null;
          pendingMfaChallengeJti: string | null;
        }>
      >`
        SELECT "id", "pendingTotpSecretEncrypted", "pendingTotpAuthTag", "pendingTotpIv",
               "pendingTotpKeyVersion", "pendingTotpExpiresAt", "pendingMfaChallengeJti"
        FROM public."admin_profiles"
        WHERE "id" = ${actor.adminProfileId}::uuid
        FOR UPDATE
      `;

      const profile = rows[0];
      if (!profile || profile.pendingMfaChallengeJti !== decoded.jti) {
        throw new AppError("Replacement challenge is invalid or already used.", 401, "INVALID_CHALLENGE_TOKEN");
      }

      const dbNow = await this.getDbClockTimestamp(tx);
      if (!profile.pendingTotpExpiresAt || profile.pendingTotpExpiresAt <= dbNow) {
        throw new AppError("TOTP replacement window expired.", 410, "TOTP_REPLACE_EXPIRED");
      }

      if (
        !profile.pendingTotpSecretEncrypted ||
        !profile.pendingTotpAuthTag ||
        !profile.pendingTotpIv ||
        !profile.pendingTotpKeyVersion
      ) {
        throw new AppError("Pending TOTP secret missing.", 400, "PENDING_TOTP_MISSING");
      }

      const secret = decryptTotpSecret({
        encrypted: profile.pendingTotpSecretEncrypted,
        authTag: profile.pendingTotpAuthTag,
        iv: profile.pendingTotpIv,
        keyVersion: profile.pendingTotpKeyVersion,
      });

      const verifyRes = verifyTotpCode(secret, input.totpCode, {
        window: 1,
        nowMs: dbNow.getTime(),
      });

      if (!verifyRes.valid || verifyRes.step === undefined) {
        return { ok: false as const };
      }

      await tx.adminProfile.update({
        where: { id: profile.id },
        data: {
          totpSecretEncrypted: profile.pendingTotpSecretEncrypted,
          totpAuthTag: profile.pendingTotpAuthTag,
          totpIv: profile.pendingTotpIv,
          totpKeyVersion: profile.pendingTotpKeyVersion,
          lastTotpStep: verifyRes.step,
          twoFactorEnrolledAt: dbNow,
          pendingTotpSecretEncrypted: null,
          pendingTotpAuthTag: null,
          pendingTotpIv: null,
          pendingTotpKeyVersion: null,
          pendingTotpExpiresAt: null,
          pendingMfaChallengeJti: null,
        },
      });

      // Revoke all other active sessions for this admin
      await tx.adminSession.updateMany({
        where: {
          adminProfileId: profile.id,
          id: { not: actor.sessionId },
          isRevoked: false,
        },
        data: {
          isRevoked: true,
          revokedAt: dbNow,
          revocationReason: "TOTP_REPLACED",
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_TOTP_REPLACED",
          targetEntityType: "ADMIN_PROFILE",
          targetEntityId: profile.id,
          description: "Completed TOTP authenticator replacement and revoked other sessions",
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return { ok: true as const };
    });

    if (!txResult.ok) {
      throw new AppError("Invalid TOTP verification code.", 401, "INVALID_TOTP_CODE");
    }

    return { message: "TOTP authenticator updated successfully." };
  }

  /**
   * 12. Regenerate Backup Recovery Codes (requires valid current TOTP code)
   */
  public async regenerateRecoveryCodes(
    actor: { userId: string; adminProfileId: string; role: AdminRole },
    totpCode: string,
    meta: RequestMeta
  ) {
    const txResult = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          isTotpEnabled: boolean;
          totpSecretEncrypted: string | null;
          totpAuthTag: string | null;
          totpIv: string | null;
          totpKeyVersion: string | null;
          lastTotpStep: bigint | null;
        }>
      >`
        SELECT "id", "isTotpEnabled", "totpSecretEncrypted", "totpAuthTag",
               "totpIv", "totpKeyVersion", "lastTotpStep"
        FROM public."admin_profiles"
        WHERE "id" = ${actor.adminProfileId}::uuid
        FOR UPDATE
      `;

      const profile = rows[0];
      if (
        !profile ||
        !profile.isTotpEnabled ||
        !profile.totpSecretEncrypted ||
        !profile.totpAuthTag ||
        !profile.totpIv ||
        !profile.totpKeyVersion
      ) {
        throw new AppError("TOTP is not enabled.", 400, "TOTP_NOT_ENABLED");
      }

      const dbNow = await this.getDbClockTimestamp(tx);
      const secret = decryptTotpSecret({
        encrypted: profile.totpSecretEncrypted,
        authTag: profile.totpAuthTag,
        iv: profile.totpIv,
        keyVersion: profile.totpKeyVersion,
      });

      const verifyRes = verifyTotpCode(secret, totpCode, {
        window: 1,
        lastUsedStep: profile.lastTotpStep,
        nowMs: dbNow.getTime(),
      });

      if (!verifyRes.valid || verifyRes.step === undefined) {
        return { ok: false as const };
      }

      const { plaintextCodes, codeHashes } = await generateRecoveryCodes(10);

      await tx.adminProfile.update({
        where: { id: profile.id },
        data: { lastTotpStep: verifyRes.step },
      });

      await tx.adminRecoveryCode.deleteMany({
        where: { adminProfileId: profile.id },
      });

      await tx.adminRecoveryCode.createMany({
        data: codeHashes.map((codeHash) => ({
          adminProfileId: profile.id,
          codeHash,
        })),
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_RECOVERY_CODES_REGENERATED",
          targetEntityType: "ADMIN_PROFILE",
          targetEntityId: profile.id,
          description: "Regenerated 10 backup recovery codes",
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return { ok: true as const, plaintextCodes };
    });

    if (!txResult.ok) {
      throw new AppError("Invalid TOTP verification code.", 401, "INVALID_TOTP_CODE");
    }

    return {
      backupRecoveryCodes: txResult.plaintextCodes,
      message: "New backup recovery codes generated. Previous codes are now invalid.",
    };
  }
}

export const adminAuthService = new AdminAuthService();
