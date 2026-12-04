import { BookingStatus, Prisma, UserStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { AdminActorContext, PaginationQuery } from "./admin-directory.service";
import { RequestMeta } from "./admin-auth.service";
import { appendAdminAuditLog } from "./admin-audit.service";

const TERMINAL_BOOKING_STATUSES: BookingStatus[] = [
  BookingStatus.CANCELLED,
  BookingStatus.SETTLED,
  BookingStatus.REFUNDED,
];

function isUniqueConstraintError(err: unknown): boolean {
  return (
    Boolean(err) &&
    typeof err === "object" &&
    (err as { code?: string }).code === "P2002"
  );
}

export interface CreateCityHubInput {
  slug: string;
  nameEn: string;
  nameHi: string;
  state?: string;
}

export interface UpdateCityHubInput {
  slug?: string;
  nameEn?: string;
  nameHi?: string;
  state?: string;
}

export interface CreateServiceAreaInput {
  localityNameEn: string;
  localityNameHi: string;
  pincode: string;
  centerLatitude?: number | null;
  centerLongitude?: number | null;
  isActive?: boolean;
}

export interface UpdateServiceAreaInput {
  localityNameEn?: string;
  localityNameHi?: string;
  pincode?: string;
  centerLatitude?: number | null;
  centerLongitude?: number | null;
}

export class AdminGeographyService {
  // ==========================================
  // CityHubs
  // ==========================================

  public async listCityHubs(
    actor: AdminActorContext,
    query: PaginationQuery & {
      isActive?: boolean;
      search?: string;
    }
  ) {
    assertAdminPermission(actor, AdminPermission.GEOGRAPHY_READ);

    const where: Prisma.CityHubWhereInput = {
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.search
        ? {
            OR: [
              { nameEn: { contains: query.search, mode: "insensitive" } },
              { slug: { contains: query.search, mode: "insensitive" } },
              { state: { contains: query.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.cityHub.findMany({
        where,
        orderBy: [{ isActive: "desc" }, { nameEn: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          slug: true,
          nameEn: true,
          nameHi: true,
          state: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { serviceAreas: true, bookings: true } },
        },
      }),
      prisma.cityHub.count({ where }),
    ]);

    return { items, total, page: query.page, limit: query.limit };
  }

  public async getCityHubById(actor: AdminActorContext, cityHubId: string) {
    assertAdminPermission(actor, AdminPermission.GEOGRAPHY_READ);

    const hub = await prisma.cityHub.findUnique({
      where: { id: cityHubId },
      select: {
        id: true,
        slug: true,
        nameEn: true,
        nameHi: true,
        state: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        serviceAreas: {
          orderBy: { localityNameEn: "asc" },
          select: {
            id: true,
            localityNameEn: true,
            localityNameHi: true,
            pincode: true,
            isActive: true,
          },
        },
      },
    });

    if (!hub) {
      throw new AppError("CityHub not found.", 404, "CITY_HUB_NOT_FOUND");
    }

    return hub;
  }

  public async createCityHub(
    actor: AdminActorContext,
    input: CreateCityHubInput,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.GEOGRAPHY_WRITE);

    // Launch configuration: Lucknow is active; other CityHubs start inactive until explicitly approved/activated.
    const isActive = input.slug === "lucknow";

    try {
      return await prisma.$transaction(async (tx) => {
        const created = await tx.cityHub.create({
          data: {
            slug: input.slug,
            nameEn: input.nameEn,
            nameHi: input.nameHi,
            state: input.state ?? "Uttar Pradesh",
            isActive,
          },
          select: {
            id: true,
            slug: true,
            nameEn: true,
            nameHi: true,
            state: true,
            isActive: true,
            createdAt: true,
          },
        });

        await appendAdminAuditLog(
          {
            adminUserId: actor.userId,
            actorRole: actor.role,
            actionType: "ADMIN_CITY_HUB_CREATED",
            targetEntityType: "CITY_HUB",
            targetEntityId: created.id,
            description: `Created CityHub ${created.slug} (isActive=${created.isActive})`,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            diffSnapshot: { after: { slug: created.slug, isActive: created.isActive } },
          },
          tx
        );

        return created;
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AppError(`CityHub slug '${input.slug}' already exists.`, 409, "DUPLICATE_SLUG");
      }
      throw err;
    }
  }

  public async updateCityHub(
    actor: AdminActorContext,
    cityHubId: string,
    input: UpdateCityHubInput,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.GEOGRAPHY_WRITE);

    try {
      return await prisma.$transaction(async (tx) => {
        const existing = await tx.cityHub.findUnique({
          where: { id: cityHubId },
          select: { id: true, slug: true, nameEn: true, state: true },
        });
        if (!existing) {
          throw new AppError("CityHub not found.", 404, "CITY_HUB_NOT_FOUND");
        }

        const updated = await tx.cityHub.update({
          where: { id: cityHubId },
          data: {
            ...(input.slug !== undefined ? { slug: input.slug } : {}),
            ...(input.nameEn !== undefined ? { nameEn: input.nameEn } : {}),
            ...(input.nameHi !== undefined ? { nameHi: input.nameHi } : {}),
            ...(input.state !== undefined ? { state: input.state } : {}),
          },
          select: {
            id: true,
            slug: true,
            nameEn: true,
            nameHi: true,
            state: true,
            isActive: true,
            updatedAt: true,
          },
        });

        await appendAdminAuditLog(
          {
            adminUserId: actor.userId,
            actorRole: actor.role,
            actionType: "ADMIN_CITY_HUB_UPDATED",
            targetEntityType: "CITY_HUB",
            targetEntityId: cityHubId,
            description: `Updated CityHub ${updated.slug}`,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            diffSnapshot: {
              before: { slug: existing.slug, nameEn: existing.nameEn, state: existing.state },
              after: { slug: updated.slug, nameEn: updated.nameEn, state: updated.state },
            },
          },
          tx
        );

        return updated;
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AppError(`CityHub slug '${input.slug}' already exists.`, 409, "DUPLICATE_SLUG");
      }
      throw err;
    }
  }

  public async setCityHubActiveState(
    actor: AdminActorContext,
    cityHubId: string,
    isActive: boolean,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.GEOGRAPHY_WRITE);

    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; slug: string; isActive: boolean }>>`
        SELECT "id", "slug", "isActive"
        FROM public."city_hubs"
        WHERE "id" = ${cityHubId}::uuid
        FOR UPDATE
      `;

      if (!rows || rows.length === 0) {
        throw new AppError("CityHub not found.", 404, "CITY_HUB_NOT_FOUND");
      }

      const current = rows[0];
      if (current.isActive === isActive) {
        throw new AppError(
          isActive ? "CityHub is already active." : "CityHub is already inactive.",
          409,
          isActive ? "ALREADY_ACTIVE" : "ALREADY_INACTIVE"
        );
      }

      if (!isActive) {
        const [activeProviderCoverageCount, pendingBookingCount] = await Promise.all([
          tx.providerServiceArea.count({
            where: {
              serviceArea: { cityHubId, isActive: true },
              provider: {
                isSuspended: false,
                user: { status: UserStatus.ACTIVE, deletedAt: null },
              },
            },
          }),
          tx.booking.count({
            where: {
              cityHubId,
              status: { notIn: TERMINAL_BOOKING_STATUSES },
            },
          }),
        ]);

        if (activeProviderCoverageCount > 0 || pendingBookingCount > 0) {
          throw new AppError(
            "Cannot deactivate CityHub while active provider coverage or non-terminal bookings exist.",
            409,
            "CITY_HUB_DEACTIVATION_CONFLICT",
            true,
            { activeProviderCoverageCount, pendingBookingCount }
          );
        }
      }

      const updated = await tx.cityHub.update({
        where: { id: cityHubId },
        data: { isActive },
        select: {
          id: true,
          slug: true,
          nameEn: true,
          isActive: true,
          updatedAt: true,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: isActive ? "ADMIN_CITY_HUB_ACTIVATED" : "ADMIN_CITY_HUB_DEACTIVATED",
          targetEntityType: "CITY_HUB",
          targetEntityId: cityHubId,
          description: `${isActive ? "Activated" : "Deactivated"} CityHub ${current.slug}: ${reason}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { isActive: current.isActive },
            after: { isActive },
          },
          metadata: { reason },
        },
        tx
      );

      return updated;
    });
  }

  // ==========================================
  // Service Areas
  // ==========================================

  public async listServiceAreas(
    actor: AdminActorContext,
    cityHubId: string,
    query: PaginationQuery & {
      isActive?: boolean;
      search?: string;
    }
  ) {
    assertAdminPermission(actor, AdminPermission.GEOGRAPHY_READ);

    const hub = await prisma.cityHub.findUnique({
      where: { id: cityHubId },
      select: { id: true },
    });
    if (!hub) {
      throw new AppError("CityHub not found.", 404, "CITY_HUB_NOT_FOUND");
    }

    const where: Prisma.ServiceAreaWhereInput = {
      cityHubId,
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.search
        ? {
            OR: [
              { localityNameEn: { contains: query.search, mode: "insensitive" } },
              { pincode: { contains: query.search } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.serviceArea.findMany({
        where,
        orderBy: [{ isActive: "desc" }, { localityNameEn: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          cityHubId: true,
          localityNameEn: true,
          localityNameHi: true,
          pincode: true,
          centerLatitude: true,
          centerLongitude: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { providerServiceAreas: true, bookings: true } },
        },
      }),
      prisma.serviceArea.count({ where }),
    ]);

    return { items, total, page: query.page, limit: query.limit };
  }

  public async createServiceArea(
    actor: AdminActorContext,
    cityHubId: string,
    input: CreateServiceAreaInput,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.GEOGRAPHY_WRITE);

    return prisma.$transaction(async (tx) => {
      const hub = await tx.cityHub.findUnique({
        where: { id: cityHubId },
        select: { id: true, slug: true, isActive: true },
      });
      if (!hub) {
        throw new AppError("CityHub not found.", 404, "CITY_HUB_NOT_FOUND");
      }

      const desiredActive = input.isActive ?? hub.isActive;
      if (desiredActive && !hub.isActive) {
        throw new AppError(
          "Cannot activate a service area under an inactive CityHub.",
          409,
          "CITY_HUB_INACTIVE"
        );
      }

      const duplicate = await tx.serviceArea.findFirst({
        where: {
          cityHubId,
          pincode: input.pincode,
          localityNameEn: { equals: input.localityNameEn, mode: "insensitive" },
        },
        select: { id: true },
      });

      if (duplicate) {
        throw new AppError(
          `Service area '${input.localityNameEn}' (${input.pincode}) already exists in this CityHub.`,
          409,
          "DUPLICATE_SERVICE_AREA"
        );
      }

      const created = await tx.serviceArea.create({
        data: {
          cityHubId,
          localityNameEn: input.localityNameEn,
          localityNameHi: input.localityNameHi,
          pincode: input.pincode,
          centerLatitude: input.centerLatitude ?? null,
          centerLongitude: input.centerLongitude ?? null,
          isActive: desiredActive,
        },
        select: {
          id: true,
          cityHubId: true,
          localityNameEn: true,
          localityNameHi: true,
          pincode: true,
          centerLatitude: true,
          centerLongitude: true,
          isActive: true,
          createdAt: true,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_SERVICE_AREA_CREATED",
          targetEntityType: "SERVICE_AREA",
          targetEntityId: created.id,
          description: `Created service area ${created.localityNameEn} (${created.pincode}) in CityHub ${hub.slug}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            after: {
              cityHubId,
              localityNameEn: created.localityNameEn,
              pincode: created.pincode,
              isActive: created.isActive,
            },
          },
        },
        tx
      );

      return created;
    });
  }

  public async updateServiceArea(
    actor: AdminActorContext,
    areaId: string,
    input: UpdateServiceAreaInput,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.GEOGRAPHY_WRITE);

    return prisma.$transaction(async (tx) => {
      const existing = await tx.serviceArea.findUnique({
        where: { id: areaId },
        select: {
          id: true,
          cityHubId: true,
          localityNameEn: true,
          pincode: true,
        },
      });
      if (!existing) {
        throw new AppError("Service area not found.", 404, "SERVICE_AREA_NOT_FOUND");
      }

      const nextName = input.localityNameEn ?? existing.localityNameEn;
      const nextPincode = input.pincode ?? existing.pincode;

      if (input.localityNameEn !== undefined || input.pincode !== undefined) {
        const duplicate = await tx.serviceArea.findFirst({
          where: {
            id: { not: areaId },
            cityHubId: existing.cityHubId,
            pincode: nextPincode,
            localityNameEn: { equals: nextName, mode: "insensitive" },
          },
          select: { id: true },
        });
        if (duplicate) {
          throw new AppError(
            `Service area '${nextName}' (${nextPincode}) already exists in this CityHub.`,
            409,
            "DUPLICATE_SERVICE_AREA"
          );
        }
      }

      const updated = await tx.serviceArea.update({
        where: { id: areaId },
        data: {
          ...(input.localityNameEn !== undefined ? { localityNameEn: input.localityNameEn } : {}),
          ...(input.localityNameHi !== undefined ? { localityNameHi: input.localityNameHi } : {}),
          ...(input.pincode !== undefined ? { pincode: input.pincode } : {}),
          ...(input.centerLatitude !== undefined ? { centerLatitude: input.centerLatitude } : {}),
          ...(input.centerLongitude !== undefined ? { centerLongitude: input.centerLongitude } : {}),
        },
        select: {
          id: true,
          cityHubId: true,
          localityNameEn: true,
          localityNameHi: true,
          pincode: true,
          centerLatitude: true,
          centerLongitude: true,
          isActive: true,
          updatedAt: true,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_SERVICE_AREA_UPDATED",
          targetEntityType: "SERVICE_AREA",
          targetEntityId: areaId,
          description: `Updated service area ${updated.localityNameEn} (${updated.pincode})`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { localityNameEn: existing.localityNameEn, pincode: existing.pincode },
            after: { localityNameEn: updated.localityNameEn, pincode: updated.pincode },
          },
        },
        tx
      );

      return updated;
    });
  }

  public async setServiceAreaActiveState(
    actor: AdminActorContext,
    areaId: string,
    isActive: boolean,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.GEOGRAPHY_WRITE);

    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string; cityHubId: string; localityNameEn: string; isActive: boolean }>
      >`
        SELECT "id", "cityHubId", "localityNameEn", "isActive"
        FROM public."service_areas"
        WHERE "id" = ${areaId}::uuid
        FOR UPDATE
      `;

      if (!rows || rows.length === 0) {
        throw new AppError("Service area not found.", 404, "SERVICE_AREA_NOT_FOUND");
      }

      const current = rows[0];
      if (current.isActive === isActive) {
        throw new AppError(
          isActive ? "Service area is already active." : "Service area is already inactive.",
          409,
          isActive ? "ALREADY_ACTIVE" : "ALREADY_INACTIVE"
        );
      }

      if (isActive) {
        const hub = await tx.cityHub.findUnique({
          where: { id: current.cityHubId },
          select: { isActive: true },
        });
        if (!hub || !hub.isActive) {
          throw new AppError(
            "Cannot activate a service area under an inactive CityHub.",
            409,
            "CITY_HUB_INACTIVE"
          );
        }
      } else {
        const [activeProviderCoverageCount, pendingBookingCount] = await Promise.all([
          tx.providerServiceArea.count({
            where: {
              serviceAreaId: areaId,
              provider: {
                isSuspended: false,
                user: { status: UserStatus.ACTIVE, deletedAt: null },
              },
            },
          }),
          tx.booking.count({
            where: {
              serviceAreaId: areaId,
              status: { notIn: TERMINAL_BOOKING_STATUSES },
            },
          }),
        ]);

        if (activeProviderCoverageCount > 0 || pendingBookingCount > 0) {
          throw new AppError(
            "Cannot deactivate service area while active provider coverage or non-terminal bookings exist.",
            409,
            "SERVICE_AREA_DEACTIVATION_CONFLICT",
            true,
            { activeProviderCoverageCount, pendingBookingCount }
          );
        }
      }

      const updated = await tx.serviceArea.update({
        where: { id: areaId },
        data: { isActive },
        select: {
          id: true,
          cityHubId: true,
          localityNameEn: true,
          pincode: true,
          isActive: true,
          updatedAt: true,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: isActive ? "ADMIN_SERVICE_AREA_ACTIVATED" : "ADMIN_SERVICE_AREA_DEACTIVATED",
          targetEntityType: "SERVICE_AREA",
          targetEntityId: areaId,
          description: `${isActive ? "Activated" : "Deactivated"} service area ${current.localityNameEn}: ${reason}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { isActive: current.isActive },
            after: { isActive },
          },
          metadata: { reason },
        },
        tx
      );

      return updated;
    });
  }
}

export const adminGeographyService = new AdminGeographyService();
