import {
  ProviderAvailability,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { AdminActorContext } from "./admin-directory.service";
import { RequestMeta } from "./admin-auth.service";
import { appendAdminAuditLog } from "./admin-audit.service";
import {
  dispatchEligibilityService,
  evaluateOnlineReadiness,
} from "./dispatch-eligibility.service";
import { notificationPublisherService } from "./notifications";

export class AdminProviderOpsService {
  /**
   * Read-only diagnostic wrapper over the centralized dispatch eligibility service.
   */
  public async getProviderEligibility(
    actor: AdminActorContext,
    providerId: string,
    bookingRequirement?: {
      bookingId?: string;
      serviceId?: string;
      serviceAreaId?: string;
    }
  ) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_READ);

    const provider = await prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: {
        id: true,
        verificationStatus: true,
        isSuspended: true,
        deactivatedAt: true,
        availability: true,
        emergencyPhone: true,
        user: { select: { status: true, deletedAt: true } },
        services: { where: { isActive: true }, select: { serviceId: true } },
        serviceAreas: {
          include: {
            serviceArea: {
              select: {
                isActive: true,
                cityHub: { select: { isActive: true } },
              },
            },
          },
        },
      },
    });

    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
    }

    const activeServiceAreaCountWithActiveHub = provider.serviceAreas.filter(
      (sa) => sa.serviceArea.isActive && sa.serviceArea.cityHub.isActive
    ).length;

    const onlineReadiness = evaluateOnlineReadiness({
      verificationStatus: provider.verificationStatus,
      isSuspended: provider.isSuspended,
      userStatus: provider.user.status,
      emergencyPhone: provider.emergencyPhone,
      activeServiceCount: provider.services.length,
      activeServiceAreaCountWithActiveHub,
    });

    const dispatchEligibility = await dispatchEligibilityService.checkProviderEligibility(
      providerId,
      bookingRequirement
    );

    return {
      providerId: provider.id,
      verificationStatus: provider.verificationStatus,
      accountStatus: provider.user.status,
      isAccountDeleted: Boolean(provider.user.deletedAt),
      deactivatedAt: provider.deactivatedAt,
      isSuspended: provider.isSuspended,
      availability: provider.availability,
      onlineReadiness,
      dispatchEligibility,
    };
  }

  /**
   * Deactivate a provider account (distinct from operational suspension).
   * Sets User.status = INACTIVE, increments tokenVersion to invalidate sessions,
   * sets ProviderProfile.deactivatedAt, and forces availability = OFFLINE.
   */
  public async deactivateProviderAccount(
    actor: AdminActorContext,
    providerId: string,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_OPERATIONS_MANAGE);

    return prisma.$transaction(async (tx) => {
      const provider = await tx.providerProfile.findUnique({
        where: { id: providerId },
        select: {
          id: true,
          userId: true,
          availability: true,
          isSuspended: true,
          deactivatedAt: true,
          user: { select: { status: true, deletedAt: true } },
        },
      });

      if (!provider) {
        throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
      }

      if (provider.user.deletedAt) {
        throw new AppError("Deleted provider account cannot be modified.", 409, "ACCOUNT_DELETED");
      }

      if (provider.user.status === UserStatus.INACTIVE) {
        throw new AppError("Provider account is already deactivated.", 409, "ALREADY_DEACTIVATED");
      }

      const now = new Date();
      await tx.user.update({
        where: { id: provider.userId },
        data: {
          status: UserStatus.INACTIVE,
          tokenVersion: { increment: 1 },
        },
      });

      const updated = await tx.providerProfile.update({
        where: { id: providerId },
        data: {
          deactivatedAt: now,
          availability: ProviderAvailability.OFFLINE,
        },
        select: {
          id: true,
          userId: true,
          availability: true,
          isSuspended: true,
          deactivatedAt: true,
          verificationStatus: true,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_PROVIDER_ACCOUNT_DEACTIVATED",
          targetEntityType: "PROVIDER_PROFILE",
          targetEntityId: providerId,
          description: `Deactivated provider account ${providerId}: ${reason}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: {
              userStatus: provider.user.status,
              availability: provider.availability,
              deactivatedAt: provider.deactivatedAt?.toISOString() ?? null,
            },
            after: {
              userStatus: UserStatus.INACTIVE,
              availability: ProviderAvailability.OFFLINE,
              deactivatedAt: now.toISOString(),
            },
          },
          metadata: { reason },
        },
        tx
      );

      await notificationPublisherService.publishInTx(tx, {
        recipientUserId: provider.userId,
        templateKey: "PROVIDER_ACCOUNT_SUSPENDED",
        idempotencyKey: `provider:${providerId}:deactivated:${now.getTime()}:provider`,
        deepLink: `/provider/status`,
        variables: { reason },
      });

      return {
        ...updated,
        userStatus: UserStatus.INACTIVE,
      };
    });
  }

  /**
   * Activate (re-enable) a deactivated provider account.
   * Never alters verificationStatus, isSuspended, isLegalHold, and never marks provider ONLINE.
   */
  public async activateProviderAccount(
    actor: AdminActorContext,
    providerId: string,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_OPERATIONS_MANAGE);

    return prisma.$transaction(async (tx) => {
      const provider = await tx.providerProfile.findUnique({
        where: { id: providerId },
        select: {
          id: true,
          userId: true,
          availability: true,
          isSuspended: true,
          deactivatedAt: true,
          verificationStatus: true,
          user: { select: { status: true, deletedAt: true } },
        },
      });

      if (!provider) {
        throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
      }

      if (provider.user.deletedAt) {
        throw new AppError("Deleted provider account cannot be activated.", 409, "ACCOUNT_DELETED");
      }

      if (provider.user.status === UserStatus.ACTIVE && !provider.deactivatedAt) {
        throw new AppError("Provider account is already active.", 409, "ALREADY_ACTIVE");
      }

      await tx.user.update({
        where: { id: provider.userId },
        data: { status: UserStatus.ACTIVE },
      });

      const updated = await tx.providerProfile.update({
        where: { id: providerId },
        data: {
          deactivatedAt: null,
          availability: ProviderAvailability.OFFLINE,
        },
        select: {
          id: true,
          userId: true,
          availability: true,
          isSuspended: true,
          deactivatedAt: true,
          verificationStatus: true,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_PROVIDER_ACCOUNT_ACTIVATED",
          targetEntityType: "PROVIDER_PROFILE",
          targetEntityId: providerId,
          description: `Activated provider account ${providerId}: ${reason}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: {
              userStatus: provider.user.status,
              deactivatedAt: provider.deactivatedAt?.toISOString() ?? null,
            },
            after: {
              userStatus: UserStatus.ACTIVE,
              deactivatedAt: null,
              availability: ProviderAvailability.OFFLINE,
            },
          },
          metadata: { reason },
        },
        tx
      );

      await notificationPublisherService.publishInTx(tx, {
        recipientUserId: provider.userId,
        templateKey: "PROVIDER_ACCOUNT_REACTIVATED",
        idempotencyKey: `provider:${providerId}:activated:${Date.now()}:provider`,
        deepLink: `/provider/status`,
        variables: { note: reason },
      });

      return {
        ...updated,
        userStatus: UserStatus.ACTIVE,
      };
    });
  }

  /**
   * Administrative availability update.
   * Setting ONLINE is strictly gated by centralized evaluateOnlineReadiness (KYC, active, not suspended, emergency phone, active services/areas).
   */
  public async updateProviderAvailability(
    actor: AdminActorContext,
    providerId: string,
    availability: ProviderAvailability,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_OPERATIONS_MANAGE);

    return prisma.$transaction(async (tx) => {
      const provider = await tx.providerProfile.findUnique({
        where: { id: providerId },
        include: {
          user: { select: { status: true, deletedAt: true } },
          services: { where: { isActive: true }, select: { serviceId: true } },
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

      if (provider.user.deletedAt) {
        throw new AppError("Deleted provider account cannot be modified.", 409, "ACCOUNT_DELETED");
      }

      if (availability === ProviderAvailability.ONLINE || availability === ProviderAvailability.BUSY) {
        if (provider.verificationStatus !== VerificationStatus.VERIFIED) {
          throw new AppError(
            "Unverified providers cannot be marked ONLINE or BUSY.",
            409,
            "PROVIDER_NOT_VERIFIED"
          );
        }

        const activeServiceAreaCountWithActiveHub = provider.serviceAreas.filter(
          (sa) => sa.serviceArea.isActive && sa.serviceArea.cityHub.isActive
        ).length;

        const readiness = evaluateOnlineReadiness({
          verificationStatus: provider.verificationStatus,
          isSuspended: provider.isSuspended,
          userStatus: provider.user.status,
          emergencyPhone: provider.emergencyPhone,
          activeServiceCount: provider.services.length,
          activeServiceAreaCountWithActiveHub,
        });

        if (!readiness.canGoOnline) {
          throw new AppError(
            "Provider does not meet dispatch readiness prerequisites.",
            409,
            "DISPATCH_READINESS_FAILED",
            true,
            { failedPrerequisites: readiness.failedPrerequisites }
          );
        }
      }

      const updated = await tx.providerProfile.update({
        where: { id: providerId },
        data: { availability },
        select: {
          id: true,
          availability: true,
          isSuspended: true,
          verificationStatus: true,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_PROVIDER_AVAILABILITY_UPDATED",
          targetEntityType: "PROVIDER_PROFILE",
          targetEntityId: providerId,
          description: `Updated provider ${providerId} availability from ${provider.availability} to ${availability}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { availability: provider.availability },
            after: { availability },
          },
          metadata: { reason },
        },
        tx
      );

      return updated;
    });
  }

  public async getProviderServices(actor: AdminActorContext, providerId: string) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_READ);

    const provider = await prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: { id: true },
    });
    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
    }

    return prisma.providerService.findMany({
      where: { providerId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        serviceId: true,
        isCustomRate: true,
        customDailyRate: true,
        customHourlyRate: true,
        isActive: true,
        createdAt: true,
        service: {
          select: {
            id: true,
            slug: true,
            nameEn: true,
            nameHi: true,
            isActive: true,
            category: {
              select: { id: true, slug: true, nameEn: true, isActive: true },
            },
          },
        },
      },
    });
  }

  /**
   * Replace provider's active service associations.
   * Only active services in active categories may be assigned.
   * Preserves verificationStatus, isSuspended, and historical bookings.
   */
  public async replaceProviderServices(
    actor: AdminActorContext,
    providerId: string,
    serviceIds: string[],
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_CATALOGUE_MANAGE);

    const uniqueServiceIds = Array.from(new Set(serviceIds));
    if (uniqueServiceIds.length !== serviceIds.length) {
      throw new AppError("Duplicate serviceIds are not permitted.", 400, "DUPLICATE_SERVICE_IDS");
    }

    return prisma.$transaction(async (tx) => {
      const provider = await tx.providerProfile.findUnique({
        where: { id: providerId },
        select: {
          id: true,
          services: { select: { serviceId: true, isActive: true } },
        },
      });
      if (!provider) {
        throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
      }

      const activeServices = await tx.service.findMany({
        where: {
          id: { in: uniqueServiceIds },
          isActive: true,
          category: { isActive: true },
        },
        select: { id: true },
      });

      if (activeServices.length !== uniqueServiceIds.length) {
        throw new AppError(
          "One or more services do not exist, are inactive, or belong to an inactive category.",
          409,
          "INVALID_OR_INACTIVE_SERVICES"
        );
      }

      const existingIds = new Set(provider.services.map((s) => s.serviceId));
      const desiredIds = new Set(uniqueServiceIds);

      // Deactivate removed associations rather than deleting if referenced, or delete removed mappings safely
      await tx.providerService.deleteMany({
        where: {
          providerId,
          serviceId: { notIn: uniqueServiceIds },
        },
      });

      // Ensure desired ones exist and are active
      for (const serviceId of uniqueServiceIds) {
        if (existingIds.has(serviceId)) {
          await tx.providerService.update({
            where: { providerId_serviceId: { providerId, serviceId } },
            data: { isActive: true },
          });
        } else {
          await tx.providerService.create({
            data: { providerId, serviceId, isActive: true },
          });
        }
      }

      const updated = await tx.providerService.findMany({
        where: { providerId },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          serviceId: true,
          isActive: true,
          service: { select: { id: true, slug: true, nameEn: true } },
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_PROVIDER_SERVICES_UPDATED",
          targetEntityType: "PROVIDER_PROFILE",
          targetEntityId: providerId,
          description: `Updated services for provider ${providerId} (${desiredIds.size} active services)`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { serviceIds: provider.services.map((s) => s.serviceId) },
            after: { serviceIds: uniqueServiceIds },
          },
          metadata: { reason },
        },
        tx
      );

      return updated;
    });
  }

  public async getProviderAreas(actor: AdminActorContext, providerId: string) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_READ);

    const provider = await prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: { id: true },
    });
    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
    }

    return prisma.providerServiceArea.findMany({
      where: { providerId },
      orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      select: {
        id: true,
        serviceAreaId: true,
        isPrimary: true,
        createdAt: true,
        serviceArea: {
          select: {
            id: true,
            localityNameEn: true,
            localityNameHi: true,
            pincode: true,
            isActive: true,
            cityHub: {
              select: { id: true, slug: true, nameEn: true, isActive: true },
            },
          },
        },
      },
    });
  }

  /**
   * Replace provider's service-area coverage.
   * All areas must be active, belong to the specified active CityHub (no cross-CityHub assignments).
   */
  public async replaceProviderAreas(
    actor: AdminActorContext,
    providerId: string,
    input: { cityHubId: string; serviceAreaIds: string[]; primaryAreaId?: string },
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_CATALOGUE_MANAGE);

    const uniqueAreaIds = Array.from(new Set(input.serviceAreaIds));
    if (uniqueAreaIds.length !== input.serviceAreaIds.length) {
      throw new AppError("Duplicate serviceAreaIds are not permitted.", 400, "DUPLICATE_AREA_IDS");
    }

    if (input.primaryAreaId && !uniqueAreaIds.includes(input.primaryAreaId)) {
      throw new AppError(
        "primaryAreaId must be included in serviceAreaIds.",
        400,
        "INVALID_PRIMARY_AREA"
      );
    }

    return prisma.$transaction(async (tx) => {
      const provider = await tx.providerProfile.findUnique({
        where: { id: providerId },
        select: {
          id: true,
          serviceAreas: { select: { serviceAreaId: true, isPrimary: true } },
        },
      });
      if (!provider) {
        throw new AppError("Provider profile not found.", 404, "PROVIDER_NOT_FOUND");
      }

      const cityHub = await tx.cityHub.findUnique({
        where: { id: input.cityHubId },
        select: { id: true, isActive: true },
      });
      if (!cityHub || !cityHub.isActive) {
        throw new AppError(
          "Selected CityHub does not exist or is inactive.",
          409,
          "INVALID_OR_INACTIVE_CITY_HUB"
        );
      }

      const validAreas = await tx.serviceArea.findMany({
        where: {
          id: { in: uniqueAreaIds },
          cityHubId: input.cityHubId,
          isActive: true,
        },
        select: { id: true },
      });

      if (validAreas.length !== uniqueAreaIds.length) {
        throw new AppError(
          "One or more service areas are inactive, missing, or belong to a different CityHub.",
          409,
          "CROSS_CITY_HUB_OR_INACTIVE_AREA"
        );
      }

      await tx.providerServiceArea.deleteMany({
        where: { providerId },
      });

      const primaryId = input.primaryAreaId ?? uniqueAreaIds[0];
      await tx.providerServiceArea.createMany({
        data: uniqueAreaIds.map((serviceAreaId) => ({
          providerId,
          serviceAreaId,
          isPrimary: serviceAreaId === primaryId,
        })),
      });

      const updated = await tx.providerServiceArea.findMany({
        where: { providerId },
        orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
        select: {
          id: true,
          serviceAreaId: true,
          isPrimary: true,
          serviceArea: {
            select: {
              id: true,
              localityNameEn: true,
              pincode: true,
              cityHubId: true,
            },
          },
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_PROVIDER_AREAS_UPDATED",
          targetEntityType: "PROVIDER_PROFILE",
          targetEntityId: providerId,
          description: `Updated service areas for provider ${providerId} in CityHub ${input.cityHubId}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { serviceAreaIds: provider.serviceAreas.map((a) => a.serviceAreaId) },
            after: { cityHubId: input.cityHubId, serviceAreaIds: uniqueAreaIds },
          },
          metadata: { reason },
        },
        tx
      );

      return updated;
    });
  }
}

export const adminProviderOpsService = new AdminProviderOpsService();
