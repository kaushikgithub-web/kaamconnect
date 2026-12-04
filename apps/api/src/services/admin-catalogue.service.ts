import { PricingType, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { AdminActorContext, PaginationQuery } from "./admin-directory.service";
import { RequestMeta } from "./admin-auth.service";
import { appendAdminAuditLog } from "./admin-audit.service";

function isUniqueConstraintError(err: unknown): boolean {
  return (
    Boolean(err) &&
    typeof err === "object" &&
    (err as { code?: string }).code === "P2002"
  );
}

export interface CreateCategoryInput {
  slug: string;
  nameEn: string;
  nameHi: string;
  iconName: string;
  descriptionEn: string;
  descriptionHi: string;
  startingPrice?: number;
  pricingType?: PricingType;
  unit?: string;
  imageUrl: string;
  isPopular?: boolean;
  isActive?: boolean;
}

export interface UpdateCategoryInput {
  slug?: string;
  nameEn?: string;
  nameHi?: string;
  iconName?: string;
  descriptionEn?: string;
  descriptionHi?: string;
  startingPrice?: number;
  pricingType?: PricingType;
  unit?: string;
  imageUrl?: string;
  isPopular?: boolean;
}

export interface CreateServiceInput {
  categoryId: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string;
  descriptionHi?: string | null;
  price: number;
  pricingType?: PricingType;
  unit?: string;
  estimatedDuration?: string;
  isPopular?: boolean;
  inspectionPrice?: number | null;
  inspectionFeeRefundable?: boolean;
  inspectionFeePolicy?: string | null;
  taxRateBps?: number;
  includedItems?: string[];
  excludedItems?: string[];
  additionalChargesInfoEn?: string | null;
  additionalChargesInfoHi?: string | null;
  isActive?: boolean;
}

export interface UpdateServiceInput {
  categoryId?: string;
  slug?: string;
  nameEn?: string;
  nameHi?: string;
  descriptionEn?: string;
  descriptionHi?: string | null;
  price?: number;
  pricingType?: PricingType;
  unit?: string;
  estimatedDuration?: string;
  isPopular?: boolean;
  inspectionPrice?: number | null;
  inspectionFeeRefundable?: boolean;
  inspectionFeePolicy?: string | null;
  taxRateBps?: number;
  includedItems?: string[];
  excludedItems?: string[];
  additionalChargesInfoEn?: string | null;
  additionalChargesInfoHi?: string | null;
}

export class AdminCatalogueService {
  // ==========================================
  // Service Categories
  // ==========================================

  public async listCategories(
    actor: AdminActorContext,
    query: PaginationQuery & {
      isActive?: boolean;
      isPopular?: boolean;
      search?: string;
      sortBy?: "createdAt" | "nameEn" | "startingPrice";
      sortOrder?: "asc" | "desc";
    }
  ) {
    assertAdminPermission(actor, AdminPermission.CATALOGUE_READ);

    const where: Prisma.ServiceCategoryWhereInput = {
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.isPopular !== undefined ? { isPopular: query.isPopular } : {}),
      ...(query.search
        ? {
            OR: [
              { nameEn: { contains: query.search, mode: "insensitive" } },
              { slug: { contains: query.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const sortField = query.sortBy ?? "createdAt";
    const sortDir = query.sortOrder ?? "desc";

    const [items, total] = await Promise.all([
      prisma.serviceCategory.findMany({
        where,
        orderBy: [{ [sortField]: sortDir }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          slug: true,
          nameEn: true,
          nameHi: true,
          iconName: true,
          descriptionEn: true,
          descriptionHi: true,
          startingPrice: true,
          pricingType: true,
          unit: true,
          imageUrl: true,
          isPopular: true,
          activeCount: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { services: true } },
        },
      }),
      prisma.serviceCategory.count({ where }),
    ]);

    return { items, total, page: query.page, limit: query.limit };
  }

  public async getCategoryById(actor: AdminActorContext, categoryId: string) {
    assertAdminPermission(actor, AdminPermission.CATALOGUE_READ);

    const category = await prisma.serviceCategory.findUnique({
      where: { id: categoryId },
      select: {
        id: true,
        slug: true,
        nameEn: true,
        nameHi: true,
        iconName: true,
        descriptionEn: true,
        descriptionHi: true,
        startingPrice: true,
        pricingType: true,
        unit: true,
        imageUrl: true,
        isPopular: true,
        activeCount: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        services: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            slug: true,
            nameEn: true,
            price: true,
            pricingType: true,
            isActive: true,
          },
        },
      },
    });

    if (!category) {
      throw new AppError("Service category not found.", 404, "CATEGORY_NOT_FOUND");
    }

    return category;
  }

  public async createCategory(
    actor: AdminActorContext,
    input: CreateCategoryInput,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.CATALOGUE_WRITE);

    try {
      return await prisma.$transaction(async (tx) => {
        const created = await tx.serviceCategory.create({
          data: {
            slug: input.slug,
            nameEn: input.nameEn,
            nameHi: input.nameHi,
            iconName: input.iconName,
            descriptionEn: input.descriptionEn,
            descriptionHi: input.descriptionHi,
            ...(input.startingPrice !== undefined ? { startingPrice: input.startingPrice } : {}),
            ...(input.pricingType !== undefined ? { pricingType: input.pricingType } : {}),
            ...(input.unit !== undefined ? { unit: input.unit } : {}),
            imageUrl: input.imageUrl,
            isPopular: input.isPopular ?? false,
            isActive: input.isActive ?? true,
          },
          select: {
            id: true,
            slug: true,
            nameEn: true,
            nameHi: true,
            iconName: true,
            descriptionEn: true,
            descriptionHi: true,
            startingPrice: true,
            pricingType: true,
            unit: true,
            imageUrl: true,
            isPopular: true,
            isActive: true,
            createdAt: true,
          },
        });

        await appendAdminAuditLog(
          {
            adminUserId: actor.userId,
            actorRole: actor.role,
            actionType: "ADMIN_SERVICE_CATEGORY_CREATED",
            targetEntityType: "SERVICE_CATEGORY",
            targetEntityId: created.id,
            description: `Created service category ${created.slug}`,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            diffSnapshot: { after: { slug: created.slug, nameEn: created.nameEn, isActive: created.isActive } },
          },
          tx
        );

        return created;
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AppError(
          `Service category slug '${input.slug}' already exists.`,
          409,
          "DUPLICATE_SLUG"
        );
      }
      throw err;
    }
  }

  public async updateCategory(
    actor: AdminActorContext,
    categoryId: string,
    input: UpdateCategoryInput,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.CATALOGUE_WRITE);

    try {
      return await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id"
          FROM public."service_categories"
          WHERE "id" = ${categoryId}::uuid
          FOR UPDATE
        `;

        const existing = await tx.serviceCategory.findUnique({
          where: { id: categoryId },
          select: {
            id: true,
            slug: true,
            nameEn: true,
            startingPrice: true,
            pricingType: true,
            isPopular: true,
          },
        });

        if (!existing) {
          throw new AppError("Service category not found.", 404, "CATEGORY_NOT_FOUND");
        }

        const updated = await tx.serviceCategory.update({
          where: { id: categoryId },
          data: {
            ...(input.slug !== undefined ? { slug: input.slug } : {}),
            ...(input.nameEn !== undefined ? { nameEn: input.nameEn } : {}),
            ...(input.nameHi !== undefined ? { nameHi: input.nameHi } : {}),
            ...(input.iconName !== undefined ? { iconName: input.iconName } : {}),
            ...(input.descriptionEn !== undefined ? { descriptionEn: input.descriptionEn } : {}),
            ...(input.descriptionHi !== undefined ? { descriptionHi: input.descriptionHi } : {}),
            ...(input.startingPrice !== undefined ? { startingPrice: input.startingPrice } : {}),
            ...(input.pricingType !== undefined ? { pricingType: input.pricingType } : {}),
            ...(input.unit !== undefined ? { unit: input.unit } : {}),
            ...(input.imageUrl !== undefined ? { imageUrl: input.imageUrl } : {}),
            ...(input.isPopular !== undefined ? { isPopular: input.isPopular } : {}),
          },
          select: {
            id: true,
            slug: true,
            nameEn: true,
            nameHi: true,
            iconName: true,
            descriptionEn: true,
            descriptionHi: true,
            startingPrice: true,
            pricingType: true,
            unit: true,
            imageUrl: true,
            isPopular: true,
            isActive: true,
            updatedAt: true,
          },
        });

        await appendAdminAuditLog(
          {
            adminUserId: actor.userId,
            actorRole: actor.role,
            actionType: "ADMIN_SERVICE_CATEGORY_UPDATED",
            targetEntityType: "SERVICE_CATEGORY",
            targetEntityId: categoryId,
            description: `Updated service category ${updated.slug}`,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            diffSnapshot: {
              before: { slug: existing.slug, nameEn: existing.nameEn },
              after: { slug: updated.slug, nameEn: updated.nameEn },
            },
          },
          tx
        );

        return updated;
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AppError(
          `Service category slug '${input.slug}' already exists.`,
          409,
          "DUPLICATE_SLUG"
        );
      }
      throw err;
    }
  }

  public async setCategoryActiveState(
    actor: AdminActorContext,
    categoryId: string,
    isActive: boolean,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.CATALOGUE_WRITE);

    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; slug: string; isActive: boolean }>>`
        SELECT "id", "slug", "isActive"
        FROM public."service_categories"
        WHERE "id" = ${categoryId}::uuid
        FOR UPDATE
      `;

      if (!rows || rows.length === 0) {
        throw new AppError("Service category not found.", 404, "CATEGORY_NOT_FOUND");
      }

      const current = rows[0];
      if (current.isActive === isActive) {
        throw new AppError(
          isActive ? "Service category is already active." : "Service category is already inactive.",
          409,
          isActive ? "ALREADY_ACTIVE" : "ALREADY_INACTIVE"
        );
      }

      const updated = await tx.serviceCategory.update({
        where: { id: categoryId },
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
          actionType: isActive
            ? "ADMIN_SERVICE_CATEGORY_ACTIVATED"
            : "ADMIN_SERVICE_CATEGORY_DEACTIVATED",
          targetEntityType: "SERVICE_CATEGORY",
          targetEntityId: categoryId,
          description: `${isActive ? "Activated" : "Deactivated"} service category ${current.slug}: ${reason}`,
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
  // Services
  // ==========================================

  public async listServices(
    actor: AdminActorContext,
    query: PaginationQuery & {
      categoryId?: string;
      isActive?: boolean;
      pricingType?: PricingType;
      search?: string;
      sortBy?: "createdAt" | "nameEn" | "price";
      sortOrder?: "asc" | "desc";
    }
  ) {
    assertAdminPermission(actor, AdminPermission.CATALOGUE_READ);

    const where: Prisma.ServiceWhereInput = {
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.pricingType ? { pricingType: query.pricingType } : {}),
      ...(query.search
        ? {
            OR: [
              { nameEn: { contains: query.search, mode: "insensitive" } },
              { slug: { contains: query.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const sortField = query.sortBy ?? "createdAt";
    const sortDir = query.sortOrder ?? "desc";

    const [items, total] = await Promise.all([
      prisma.service.findMany({
        where,
        orderBy: [{ [sortField]: sortDir }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          categoryId: true,
          slug: true,
          nameEn: true,
          nameHi: true,
          price: true,
          pricingType: true,
          unit: true,
          estimatedDuration: true,
          isPopular: true,
          inspectionPrice: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          category: {
            select: { id: true, slug: true, nameEn: true, isActive: true },
          },
        },
      }),
      prisma.service.count({ where }),
    ]);

    return { items, total, page: query.page, limit: query.limit };
  }

  public async getServiceById(actor: AdminActorContext, serviceId: string) {
    assertAdminPermission(actor, AdminPermission.CATALOGUE_READ);

    const service = await prisma.service.findUnique({
      where: { id: serviceId },
      select: {
        id: true,
        categoryId: true,
        slug: true,
        nameEn: true,
        nameHi: true,
        descriptionEn: true,
        descriptionHi: true,
        price: true,
        pricingType: true,
        unit: true,
        estimatedDuration: true,
        isPopular: true,
        inspectionPrice: true,
        includedItems: true,
        excludedItems: true,
        additionalChargesInfoEn: true,
        additionalChargesInfoHi: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        category: {
          select: { id: true, slug: true, nameEn: true, isActive: true },
        },
        _count: {
          select: { providerServices: true, bookings: true },
        },
      },
    });

    if (!service) {
      throw new AppError("Service not found.", 404, "SERVICE_NOT_FOUND");
    }

    return service;
  }

  public async createService(
    actor: AdminActorContext,
    input: CreateServiceInput,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.CATALOGUE_WRITE);

    try {
      return await prisma.$transaction(async (tx) => {
        const category = await tx.serviceCategory.findUnique({
          where: { id: input.categoryId },
          select: { id: true, isActive: true },
        });
        if (!category) {
          throw new AppError("Service category not found.", 404, "CATEGORY_NOT_FOUND");
        }
        if ((input.isActive ?? true) && !category.isActive) {
          throw new AppError(
            "Cannot create an active service under an inactive category.",
            409,
            "INACTIVE_CATEGORY"
          );
        }

        const created = await tx.service.create({
          data: {
            categoryId: input.categoryId,
            slug: input.slug,
            nameEn: input.nameEn,
            nameHi: input.nameHi,
            descriptionEn: input.descriptionEn,
            descriptionHi: input.descriptionHi ?? null,
            price: input.price,
            pricingType: input.pricingType ?? PricingType.FIXED,
            unit: input.unit ?? "per job",
            estimatedDuration: input.estimatedDuration ?? "45 mins",
            isPopular: input.isPopular ?? false,
            inspectionPrice: input.inspectionPrice ?? null,
            inspectionFeeRefundable: input.inspectionFeeRefundable ?? true,
            inspectionFeePolicy: input.inspectionFeePolicy ?? null,
            taxRateBps: input.taxRateBps ?? 0,
            includedItems: input.includedItems ?? [],
            excludedItems: input.excludedItems ?? [],
            additionalChargesInfoEn: input.additionalChargesInfoEn ?? null,
            additionalChargesInfoHi: input.additionalChargesInfoHi ?? null,
            isActive: input.isActive ?? true,
          },
          select: {
            id: true,
            categoryId: true,
            slug: true,
            nameEn: true,
            nameHi: true,
            price: true,
            pricingType: true,
            unit: true,
            estimatedDuration: true,
            isPopular: true,
            isActive: true,
            createdAt: true,
          },
        });

        await appendAdminAuditLog(
          {
            adminUserId: actor.userId,
            actorRole: actor.role,
            actionType: "ADMIN_SERVICE_CREATED",
            targetEntityType: "SERVICE",
            targetEntityId: created.id,
            description: `Created service ${created.slug} in category ${input.categoryId}`,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            diffSnapshot: {
              after: {
                slug: created.slug,
                categoryId: created.categoryId,
                price: created.price.toString(),
                isActive: created.isActive,
              },
            },
          },
          tx
        );

        return created;
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AppError(`Service slug '${input.slug}' already exists.`, 409, "DUPLICATE_SLUG");
      }
      throw err;
    }
  }

  public async updateService(
    actor: AdminActorContext,
    serviceId: string,
    input: UpdateServiceInput,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.CATALOGUE_WRITE);

    try {
      return await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id"
          FROM public."services"
          WHERE "id" = ${serviceId}::uuid
          FOR UPDATE
        `;

        const existing = await tx.service.findUnique({
          where: { id: serviceId },
          select: {
            id: true,
            categoryId: true,
            slug: true,
            nameEn: true,
            price: true,
            isActive: true,
          },
        });

        if (!existing) {
          throw new AppError("Service not found.", 404, "SERVICE_NOT_FOUND");
        }

        if (input.categoryId && input.categoryId !== existing.categoryId) {
          const targetCategory = await tx.serviceCategory.findUnique({
            where: { id: input.categoryId },
            select: { id: true, isActive: true },
          });
          if (!targetCategory) {
            throw new AppError("Target service category not found.", 404, "CATEGORY_NOT_FOUND");
          }
          if (existing.isActive && !targetCategory.isActive) {
            throw new AppError(
              "Cannot move an active service to an inactive category.",
              409,
              "INACTIVE_CATEGORY"
            );
          }
        }

        const updated = await tx.service.update({
          where: { id: serviceId },
          data: {
            ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
            ...(input.slug !== undefined ? { slug: input.slug } : {}),
            ...(input.nameEn !== undefined ? { nameEn: input.nameEn } : {}),
            ...(input.nameHi !== undefined ? { nameHi: input.nameHi } : {}),
            ...(input.descriptionEn !== undefined ? { descriptionEn: input.descriptionEn } : {}),
            ...(input.descriptionHi !== undefined ? { descriptionHi: input.descriptionHi } : {}),
            ...(input.price !== undefined ? { price: input.price } : {}),
            ...(input.pricingType !== undefined ? { pricingType: input.pricingType } : {}),
            ...(input.unit !== undefined ? { unit: input.unit } : {}),
            ...(input.estimatedDuration !== undefined
              ? { estimatedDuration: input.estimatedDuration }
              : {}),
            ...(input.isPopular !== undefined ? { isPopular: input.isPopular } : {}),
            ...(input.inspectionPrice !== undefined ? { inspectionPrice: input.inspectionPrice } : {}),
            ...(input.inspectionFeeRefundable !== undefined
              ? { inspectionFeeRefundable: input.inspectionFeeRefundable }
              : {}),
            ...(input.inspectionFeePolicy !== undefined
              ? { inspectionFeePolicy: input.inspectionFeePolicy }
              : {}),
            ...(input.taxRateBps !== undefined ? { taxRateBps: input.taxRateBps } : {}),
            ...(input.includedItems !== undefined ? { includedItems: input.includedItems } : {}),
            ...(input.excludedItems !== undefined ? { excludedItems: input.excludedItems } : {}),
            ...(input.additionalChargesInfoEn !== undefined
              ? { additionalChargesInfoEn: input.additionalChargesInfoEn }
              : {}),
            ...(input.additionalChargesInfoHi !== undefined
              ? { additionalChargesInfoHi: input.additionalChargesInfoHi }
              : {}),
            version: { increment: 1 },
          },
          select: {
            id: true,
            categoryId: true,
            slug: true,
            nameEn: true,
            nameHi: true,
            price: true,
            pricingType: true,
            unit: true,
            estimatedDuration: true,
            isPopular: true,
            inspectionPrice: true,
            inspectionFeeRefundable: true,
            inspectionFeePolicy: true,
            taxRateBps: true,
            version: true,
            isActive: true,
            updatedAt: true,
          },
        });

        await appendAdminAuditLog(
          {
            adminUserId: actor.userId,
            actorRole: actor.role,
            actionType: "ADMIN_SERVICE_UPDATED",
            targetEntityType: "SERVICE",
            targetEntityId: serviceId,
            description: `Updated service ${updated.slug}`,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            diffSnapshot: {
              before: {
                slug: existing.slug,
                nameEn: existing.nameEn,
                price: existing.price.toString(),
              },
              after: {
                slug: updated.slug,
                nameEn: updated.nameEn,
                price: updated.price.toString(),
              },
            },
          },
          tx
        );

        return updated;
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AppError(`Service slug '${input.slug}' already exists.`, 409, "DUPLICATE_SLUG");
      }
      throw err;
    }
  }

  public async setServiceActiveState(
    actor: AdminActorContext,
    serviceId: string,
    isActive: boolean,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.CATALOGUE_WRITE);

    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string; slug: string; categoryId: string; isActive: boolean }>
      >`
        SELECT "id", "slug", "categoryId", "isActive"
        FROM public."services"
        WHERE "id" = ${serviceId}::uuid
        FOR UPDATE
      `;

      if (!rows || rows.length === 0) {
        throw new AppError("Service not found.", 404, "SERVICE_NOT_FOUND");
      }

      const current = rows[0];
      if (current.isActive === isActive) {
        throw new AppError(
          isActive ? "Service is already active." : "Service is already inactive.",
          409,
          isActive ? "ALREADY_ACTIVE" : "ALREADY_INACTIVE"
        );
      }

      if (isActive) {
        const category = await tx.serviceCategory.findUnique({
          where: { id: current.categoryId },
          select: { isActive: true },
        });
        if (!category || !category.isActive) {
          throw new AppError(
            "Cannot activate a service whose parent category is inactive.",
            409,
            "INACTIVE_CATEGORY"
          );
        }
      }

      const updated = await tx.service.update({
        where: { id: serviceId },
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
          actionType: isActive ? "ADMIN_SERVICE_ACTIVATED" : "ADMIN_SERVICE_DEACTIVATED",
          targetEntityType: "SERVICE",
          targetEntityId: serviceId,
          description: `${isActive ? "Activated" : "Deactivated"} service ${current.slug}: ${reason}`,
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

export const adminCatalogueService = new AdminCatalogueService();
