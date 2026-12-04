import {
  AdminRole,
  InvitationStatus,
  Prisma,
  ProviderAvailability,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import {
  AdminPermission,
  assertAdminPermission,
  assertCanManageAdminAccount,
  getPermissionsForRole,
  hasAdminPermission,
} from "../security/admin-permissions";
import { classifyProviderDossierRisk } from "../security/kyc-risk-matrix";
import {
  dispatchEligibilityService,
  evaluateOnlineReadiness,
} from "./dispatch-eligibility.service";
import { maskPhoneNumber } from "../utils/admin-validation";
import { appendAdminAuditLog } from "./admin-audit.service";
import { RequestMeta } from "./admin-auth.service";

export interface AdminActorContext {
  userId: string;
  adminProfileId: string;
  role: AdminRole;
  sessionId: string;
}

export interface PaginationQuery {
  page: number;
  limit: number;
}

export class AdminDirectoryService {
  public async getMyProfile(actor: AdminActorContext) {
    const profile = await prisma.adminProfile.findUnique({
      where: { id: actor.adminProfileId },
      select: {
        id: true,
        userId: true,
        role: true,
        fullName: true,
        employeeId: true,
        department: true,
        isTotpEnabled: true,
        isWebAuthnEnabled: true,
        twoFactorEnrolledAt: true,
        canUnmaskPii: true,
        maxReviewsPerHour: true,
        createdAt: true,
        user: {
          select: {
            email: true,
            status: true,
            lastLoginAt: true,
          },
        },
      },
    });

    if (!profile) {
      throw new AppError("Administrator profile not found.", 404, "ADMIN_NOT_FOUND");
    }

    return {
      ...profile,
      permissions: getPermissionsForRole(profile.role),
    };
  }

  public async listMySessions(actor: AdminActorContext) {
    assertAdminPermission(actor, AdminPermission.ADMIN_SESSIONS_SELF);

    const sessions = await prisma.adminSession.findMany({
      where: { adminProfileId: actor.adminProfileId },
      orderBy: { createdAt: "desc" },
      take: 25,
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        expiresAt: true,
        isRevoked: true,
        revokedAt: true,
        revocationReason: true,
        lastActivityAt: true,
        createdAt: true,
      },
    });

    return sessions.map((s) => ({
      ...s,
      isCurrent: s.id === actor.sessionId,
    }));
  }

  public async revokeSession(
    actor: AdminActorContext,
    targetSessionId: string,
    meta: RequestMeta
  ) {
    const session = await prisma.adminSession.findUnique({
      where: { id: targetSessionId },
      select: {
        id: true,
        adminProfileId: true,
        isRevoked: true,
      },
    });

    if (!session) {
      throw new AppError("Administrative session not found.", 404, "SESSION_NOT_FOUND");
    }

    const isOwnSession = session.adminProfileId === actor.adminProfileId;
    if (!isOwnSession) {
      assertAdminPermission(actor, AdminPermission.ADMIN_SESSIONS_REVOKE_ANY);
    } else {
      assertAdminPermission(actor, AdminPermission.ADMIN_SESSIONS_SELF);
    }

    if (session.isRevoked) {
      return { sessionId: session.id, alreadyRevoked: true };
    }

    await prisma.$transaction(async (tx) => {
      await tx.adminSession.update({
        where: { id: session.id },
        data: {
          isRevoked: true,
          revokedAt: new Date(),
          revocationReason: isOwnSession ? "SELF_REVOKED" : "ADMIN_REVOKED",
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_SESSION_REVOKED",
          targetEntityType: "ADMIN_SESSION",
          targetEntityId: session.id,
          description: isOwnSession
            ? "Administrator revoked own session"
            : "Super Admin revoked another administrator's session",
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );
    });

    return { sessionId: session.id, revoked: true };
  }

  public async logoutAllSessions(actor: AdminActorContext, meta: RequestMeta) {
    assertAdminPermission(actor, AdminPermission.ADMIN_SESSIONS_SELF);

    const revokedCount = await prisma.$transaction(async (tx) => {
      const now = new Date();
      const updated = await tx.adminSession.updateMany({
        where: {
          adminProfileId: actor.adminProfileId,
          isRevoked: false,
        },
        data: {
          isRevoked: true,
          revokedAt: now,
          revocationReason: "LOGOUT_ALL",
        },
      });

      await tx.user.update({
        where: { id: actor.userId },
        data: { tokenVersion: { increment: 1 } },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_LOGOUT_ALL",
          targetEntityType: "ADMIN_PROFILE",
          targetEntityId: actor.adminProfileId,
          description: `Revoked ${updated.count} active administrative sessions and bumped tokenVersion`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return updated.count;
    });

    return { revokedCount, message: "All administrative sessions terminated." };
  }

  public async listAdminUsers(
    actor: AdminActorContext,
    query: PaginationQuery & {
      role?: AdminRole;
      status?: UserStatus;
      search?: string;
      sortBy?: "createdAt" | "fullName" | "role";
      sortOrder?: "asc" | "desc";
    }
  ) {
    assertAdminPermission(actor, AdminPermission.ADMIN_USERS_READ);

    const where: Prisma.AdminProfileWhereInput = {
      ...(query.role ? { role: query.role } : {}),
      ...(query.status ? { user: { status: query.status, deletedAt: null } } : { user: { deletedAt: null } }),
      ...(query.search
        ? {
            OR: [
              { fullName: { contains: query.search, mode: "insensitive" } },
              { department: { contains: query.search, mode: "insensitive" } },
              { user: { email: { contains: query.search, mode: "insensitive" } } },
            ],
          }
        : {}),
    };

    const sortBy = query.sortBy || "createdAt";
    const sortOrder = query.sortOrder || "desc";

    const [items, total] = await Promise.all([
      prisma.adminProfile.findMany({
        where,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        orderBy: { [sortBy]: sortOrder },
        select: {
          id: true,
          userId: true,
          role: true,
          fullName: true,
          employeeId: true,
          department: true,
          isTotpEnabled: true,
          canUnmaskPii: true,
          createdAt: true,
          user: {
            select: {
              email: true,
              status: true,
              lastLoginAt: true,
            },
          },
        },
      }),
      prisma.adminProfile.count({ where }),
    ]);

    return { items, total, page: query.page, limit: query.limit };
  }

  public async getAdminUserById(actor: AdminActorContext, targetId: string) {
    assertAdminPermission(actor, AdminPermission.ADMIN_USERS_READ);

    const profile = await prisma.adminProfile.findUnique({
      where: { id: targetId },
      select: {
        id: true,
        userId: true,
        role: true,
        fullName: true,
        employeeId: true,
        department: true,
        isTotpEnabled: true,
        isWebAuthnEnabled: true,
        twoFactorEnrolledAt: true,
        canUnmaskPii: true,
        maxReviewsPerHour: true,
        createdAt: true,
        updatedAt: true,
        user: {
          select: {
            email: true,
            status: true,
            lastLoginAt: true,
            deletedAt: true,
          },
        },
      },
    });

    if (!profile) {
      throw new AppError("Administrator account not found.", 404, "ADMIN_NOT_FOUND");
    }

    return profile;
  }

  public async getAdminUserActivity(
    actor: AdminActorContext,
    targetAdminProfileId: string,
    query: PaginationQuery
  ) {
    assertAdminPermission(actor, AdminPermission.ADMIN_AUDIT_READ);

    const profile = await prisma.adminProfile.findUnique({
      where: { id: targetAdminProfileId },
      select: { userId: true },
    });

    if (!profile) {
      throw new AppError("Administrator account not found.", 404, "ADMIN_NOT_FOUND");
    }

    const where: Prisma.AdminActivityLogWhereInput = { adminUserId: profile.userId };
    const [items, total] = await Promise.all([
      prisma.adminActivityLog.findMany({
        where,
        orderBy: { sequenceNumber: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          sequenceNumber: true,
          actionType: true,
          targetEntityType: true,
          targetEntityId: true,
          description: true,
          recordHash: true,
          createdAt: true,
        },
      }),
      prisma.adminActivityLog.count({ where }),
    ]);

    return {
      items: items.map((row) => ({
        ...row,
        sequenceNumber: Number(row.sequenceNumber),
      })),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  public async deactivateAdminUser(
    actor: AdminActorContext,
    targetAdminProfileId: string,
    reason: string,
    meta: RequestMeta
  ) {
    return prisma.$transaction(async (tx) => {
      const target = await tx.adminProfile.findUnique({
        where: { id: targetAdminProfileId },
        include: { user: { select: { id: true, status: true, deletedAt: true } } },
      });

      if (!target || target.user.deletedAt) {
        throw new AppError("Administrator account not found.", 404, "ADMIN_NOT_FOUND");
      }

      assertCanManageAdminAccount(actor, { id: target.id, role: target.role });

      if (target.user.status === UserStatus.INACTIVE || target.user.status === UserStatus.SUSPENDED) {
        throw new AppError("Administrator account is already inactive.", 409, "ALREADY_INACTIVE");
      }

      await tx.user.update({
        where: { id: target.userId },
        data: {
          status: UserStatus.INACTIVE,
          tokenVersion: { increment: 1 },
        },
      });

      await tx.adminSession.updateMany({
        where: { adminProfileId: target.id, isRevoked: false },
        data: {
          isRevoked: true,
          revokedAt: new Date(),
          revocationReason: "ADMIN_DEACTIVATED",
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_USER_DEACTIVATED",
          targetEntityType: "ADMIN_PROFILE",
          targetEntityId: target.id,
          description: `Deactivated admin ${target.fullName}: ${reason}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { targetUserId: target.userId, reason },
        },
        tx
      );

      return { adminProfileId: target.id, status: UserStatus.INACTIVE };
    });
  }

  public async reactivateAdminUser(
    actor: AdminActorContext,
    targetAdminProfileId: string,
    reason: string,
    meta: RequestMeta
  ) {
    return prisma.$transaction(async (tx) => {
      const target = await tx.adminProfile.findUnique({
        where: { id: targetAdminProfileId },
        include: { user: { select: { id: true, status: true, deletedAt: true } } },
      });

      if (!target || target.user.deletedAt) {
        throw new AppError("Administrator account not found.", 404, "ADMIN_NOT_FOUND");
      }

      assertCanManageAdminAccount(actor, { id: target.id, role: target.role });

      if (target.user.status === UserStatus.ACTIVE) {
        throw new AppError("Administrator account is already active.", 409, "ALREADY_ACTIVE");
      }

      const nextStatus = target.isTotpEnabled ? UserStatus.ACTIVE : UserStatus.PENDING_VERIFICATION;

      await tx.user.update({
        where: { id: target.userId },
        data: { status: nextStatus },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_USER_REACTIVATED",
          targetEntityType: "ADMIN_PROFILE",
          targetEntityId: target.id,
          description: `Reactivated admin ${target.fullName}: ${reason}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { targetUserId: target.userId, nextStatus, reason },
        },
        tx
      );

      return { adminProfileId: target.id, status: nextStatus };
    });
  }

  public async listInvitations(
    actor: AdminActorContext,
    query: PaginationQuery & { status?: InvitationStatus; assignedRole?: AdminRole }
  ) {
    assertAdminPermission(actor, AdminPermission.ADMIN_INVITATIONS_READ);

    const where: Prisma.AdminInvitationWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.assignedRole ? { assignedRole: query.assignedRole } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.adminInvitation.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          email: true,
          fullName: true,
          assignedRole: true,
          employeeId: true,
          department: true,
          status: true,
          isRevoked: true,
          expiresAt: true,
          acceptedAt: true,
          revokedAt: true,
          createdAt: true,
          invitedByAdminId: true,
        },
      }),
      prisma.adminInvitation.count({ where }),
    ]);

    return { items, total, page: query.page, limit: query.limit };
  }

  public async listProviders(
    actor: AdminActorContext,
    query: PaginationQuery & {
      verificationStatus?: VerificationStatus;
      isSuspended?: boolean;
      availability?: ProviderAvailability;
      userStatus?: UserStatus;
      cityHubId?: string;
      serviceAreaId?: string;
      serviceId?: string;
      tradeCategory?: string;
      registeredFrom?: Date;
      registeredTo?: Date;
      search?: string;
      sortBy?: "createdAt" | "fullName" | "rating" | "completedJobs";
      sortOrder?: "asc" | "desc";
    }
  ) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_READ);

    const searchValue = query.search?.trim();
    const isUuidSearch =
      searchValue !== undefined &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(searchValue);

    const where: Prisma.ProviderProfileWhereInput = {
      ...(query.verificationStatus ? { verificationStatus: query.verificationStatus } : {}),
      ...(query.isSuspended !== undefined ? { isSuspended: query.isSuspended } : {}),
      ...(query.availability ? { availability: query.availability } : {}),
      ...(query.tradeCategory ? { tradeCategory: query.tradeCategory } : {}),
      ...(query.userStatus
        ? { user: { status: query.userStatus, deletedAt: null } }
        : { user: { deletedAt: null } }),
      ...(query.serviceId
        ? { services: { some: { serviceId: query.serviceId, isActive: true } } }
        : {}),
      ...(query.serviceAreaId || query.cityHubId
        ? {
            serviceAreas: {
              some: {
                ...(query.serviceAreaId ? { serviceAreaId: query.serviceAreaId } : {}),
                ...(query.cityHubId ? { serviceArea: { cityHubId: query.cityHubId } } : {}),
              },
            },
          }
        : {}),
      ...(query.registeredFrom || query.registeredTo
        ? {
            createdAt: {
              ...(query.registeredFrom ? { gte: query.registeredFrom } : {}),
              ...(query.registeredTo ? { lte: query.registeredTo } : {}),
            },
          }
        : {}),
      ...(searchValue
        ? {
            OR: [
              { fullName: { contains: searchValue, mode: "insensitive" } },
              { tradeCategory: { contains: searchValue, mode: "insensitive" } },
              { user: { phone: { contains: searchValue } } },
              ...(isUuidSearch ? [{ id: searchValue }, { userId: searchValue }] : []),
            ],
          }
        : {}),
    };

    const sortField = query.sortBy ?? "createdAt";
    const sortDir = query.sortOrder ?? "desc";
    const orderBy: Prisma.ProviderProfileOrderByWithRelationInput[] = [
      { [sortField]: sortDir },
      { id: "asc" },
    ];

    const [rows, total] = await Promise.all([
      prisma.providerProfile.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          userId: true,
          fullName: true,
          tradeCategory: true,
          onboardingStep: true,
          verificationStatus: true,
          availability: true,
          isSuspended: true,
          isLegalHold: true,
          deactivatedAt: true,
          rating: true,
          completedJobs: true,
          createdAt: true,
          user: {
            select: {
              status: true,
              phone: true,
            },
          },
        },
      }),
      prisma.providerProfile.count({ where }),
    ]);

    const items = rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      fullName: row.fullName,
      phoneMasked: maskPhoneNumber(row.user.phone),
      accountStatus: row.user.status,
      tradeCategory: row.tradeCategory,
      onboardingStep: row.onboardingStep,
      verificationStatus: row.verificationStatus,
      availability: row.availability,
      isSuspended: row.isSuspended,
      isLegalHold: row.isLegalHold,
      deactivatedAt: row.deactivatedAt,
      rating: row.rating,
      completedJobs: row.completedJobs,
      createdAt: row.createdAt,
    }));

    return { items, total, page: query.page, limit: query.limit };
  }

  public async getProviderById(actor: AdminActorContext, providerId: string) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_READ);

    const [provider, bookingCounts, latestKycReview] = await Promise.all([
      prisma.providerProfile.findUnique({
        where: { id: providerId },
        select: {
          id: true,
          userId: true,
          fullName: true,
          tradeCategory: true,
          tradeCategoryHi: true,
          onboardingStep: true,
          onboardingCompletedAt: true,
          verificationStatus: true,
          availability: true,
          isSuspended: true,
          isLegalHold: true,
          deactivatedAt: true,
          emergencyPhone: true,
          rating: true,
          reviewsCount: true,
          experienceYears: true,
          completedJobs: true,
          workRadiusKm: true,
          createdAt: true,
          updatedAt: true,
          user: {
            select: {
              status: true,
              phone: true,
              isPhoneVerified: true,
              isEmailVerified: true,
              deletedAt: true,
            },
          },
          services: {
            where: { isActive: true },
            select: {
              serviceId: true,
              isActive: true,
              service: { select: { id: true, slug: true, nameEn: true, isActive: true } },
            },
          },
          serviceAreas: {
            select: {
              serviceAreaId: true,
              isPrimary: true,
              serviceArea: {
                select: {
                  id: true,
                  localityNameEn: true,
                  pincode: true,
                  isActive: true,
                  cityHub: { select: { id: true, slug: true, nameEn: true, isActive: true } },
                },
              },
            },
          },
        },
      }),
      Promise.all([
        prisma.booking.count({ where: { providerId } }),
        prisma.providerAssignment.count({
          where: { providerId, status: { in: ["ASSIGNED", "ACCEPTED"] } },
        }),
      ]),
      prisma.kycReviewAction.findFirst({
        where: { providerId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          action: true,
          createdAt: true,
        },
      }),
    ]);

    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
    }

    const eligibility = await dispatchEligibilityService.checkProviderEligibility(provider.id);
    const cleanEmergency = provider.emergencyPhone?.replace(/\D/g, "");
    const primaryArea = provider.serviceAreas.find((sa) => sa.isPrimary) ?? provider.serviceAreas[0];

    return {
      id: provider.id,
      userId: provider.userId,
      fullName: provider.fullName,
      phoneMasked: maskPhoneNumber(provider.user.phone),
      tradeCategory: provider.tradeCategory,
      tradeCategoryHi: provider.tradeCategoryHi,
      onboardingStep: provider.onboardingStep,
      onboardingCompletedAt: provider.onboardingCompletedAt,
      verificationStatus: provider.verificationStatus,
      availability: provider.availability,
      isSuspended: provider.isSuspended,
      isLegalHold: provider.isLegalHold,
      deactivatedAt: provider.deactivatedAt,
      rating: provider.rating,
      reviewsCount: provider.reviewsCount,
      experienceYears: provider.experienceYears,
      completedJobs: provider.completedJobs,
      workRadiusKm: provider.workRadiusKm,
      emergencyContactReady: Boolean(cleanEmergency && cleanEmergency.length === 10),
      createdAt: provider.createdAt,
      updatedAt: provider.updatedAt,
      user: {
        status: provider.user.status,
        isPhoneVerified: provider.user.isPhoneVerified,
        isEmailVerified: provider.user.isEmailVerified,
        isDeleted: Boolean(provider.user.deletedAt),
      },
      cityHub: primaryArea?.serviceArea.cityHub ?? null,
      services: provider.services,
      serviceAreas: provider.serviceAreas,
      dispatchEligibility: {
        eligible: eligibility.eligible,
        failedConditions: eligibility.failedConditions ?? [],
      },
      bookingSummary: {
        totalBookings: bookingCounts[0],
        activeAssignments: bookingCounts[1],
        completedJobs: provider.completedJobs,
      },
      kycSummary: {
        verificationStatus: provider.verificationStatus,
        latestReview: latestKycReview,
      },
    };
  }

  public async getProviderVerification(actor: AdminActorContext, providerId: string) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_READ);

    const provider = await prisma.providerProfile.findUnique({
      where: { id: providerId },
      include: {
        user: { select: { status: true } },
        services: {
          where: { isActive: true },
          include: { service: { select: { slug: true, nameEn: true } } },
        },
        serviceAreas: {
          include: {
            serviceArea: {
              select: { isActive: true, cityHub: { select: { isActive: true } } },
            },
          },
        },
      },
    });

    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
    }

    const risk = classifyProviderDossierRisk(provider.services.map((s) => s.service));
    const activeAreasWithActiveHub = provider.serviceAreas.filter(
      (sa) => sa.serviceArea.isActive && sa.serviceArea.cityHub.isActive
    ).length;

    const readiness = evaluateOnlineReadiness({
      verificationStatus: provider.verificationStatus,
      isSuspended: provider.isSuspended,
      userStatus: provider.user.status,
      emergencyPhone: provider.emergencyPhone,
      activeServiceCount: provider.services.length,
      activeServiceAreaCountWithActiveHub: activeAreasWithActiveHub,
    });

    return {
      providerId: provider.id,
      verificationStatus: provider.verificationStatus,
      isSuspended: provider.isSuspended,
      isLegalHold: provider.isLegalHold,
      availability: provider.availability,
      riskTier: risk.riskTier,
      requiresFourEyes: risk.requiresFourEyes,
      onlineReadiness: readiness,
    };
  }

  public async getProviderDocuments(actor: AdminActorContext, providerId: string) {
    if (
      !hasAdminPermission(actor.role, AdminPermission.PROVIDERS_READ) &&
      !hasAdminPermission(actor.role, AdminPermission.KYC_PROVIDER_READ)
    ) {
      throw new AppError("Forbidden", 403, "FORBIDDEN");
    }

    const provider = await prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: { id: true },
    });
    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
    }

    // Never expose storageKey or fileUrl
    return prisma.providerDocument.findMany({
      where: { providerId, deletedAt: null },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        documentType: true,
        documentNumberMasked: true,
        mimeType: true,
        fileSizeBytes: true,
        checksumSha256: true,
        ingestionStatus: true,
        verificationStatus: true,
        rejectionReason: true,
        isLegalHold: true,
        scannedAt: true,
        verifiedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  public async getProviderReviewHistory(actor: AdminActorContext, providerId: string) {
    assertAdminPermission(actor, AdminPermission.KYC_HISTORY_READ);

    const provider = await prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: { id: true },
    });
    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
    }

    return prisma.kycReviewAction.findMany({
      where: { providerId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        providerId: true,
        stage1ReviewerId: true,
        stage2ApproverId: true,
        stage1ActionId: true,
        action: true,
        documentId: true,
        serviceId: true,
        rejectionCode: true,
        reviewerNotes: true,
        endorsementExpiresAt: true,
        diffSnapshot: true,
        createdAt: true,
      },
    });
  }
}

export const adminDirectoryService = new AdminDirectoryService();
