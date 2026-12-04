import { Currency, PricingModel, PricingType, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { decimalToPaise, paiseToDecimalString } from "../utils/money";
import { pricingSnapshotService, resolvePricingModel } from "./pricing-snapshot.service";

export interface DiscoveryPagination {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export class DiscoveryService {
  public async listActiveCityHubs(query: {
    page: number;
    limit: number;
    search?: string;
  }) {
    const where: Prisma.CityHubWhereInput = {
      isActive: true,
      ...(query.search
        ? {
            OR: [
              { nameEn: { contains: query.search, mode: "insensitive" } },
              { nameHi: { contains: query.search, mode: "insensitive" } },
              { slug: { contains: query.search, mode: "insensitive" } },
              { state: { contains: query.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.cityHub.findMany({
        where,
        orderBy: [{ nameEn: "asc" }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          slug: true,
          nameEn: true,
          nameHi: true,
          state: true,
          isActive: true,
          _count: {
            select: {
              serviceAreas: { where: { isActive: true } },
            },
          },
        },
      }),
      prisma.cityHub.count({ where }),
    ]);

    return {
      items: items.map((hub) => ({
        id: hub.id,
        slug: hub.slug,
        nameEn: hub.nameEn,
        nameHi: hub.nameHi,
        state: hub.state,
        isActive: hub.isActive,
        activeServiceAreasCount: hub._count.serviceAreas,
      })),
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  public async listActiveServiceAreas(query: {
    page: number;
    limit: number;
    cityHubId?: string;
    pincode?: string;
    search?: string;
  }) {
    if (query.cityHubId) {
      const hub = await prisma.cityHub.findUnique({
        where: { id: query.cityHubId },
        select: { id: true, isActive: true },
      });
      if (!hub || !hub.isActive) {
        throw new AppError("Active CityHub not found.", 404, "CITY_HUB_NOT_FOUND");
      }
    }

    const where: Prisma.ServiceAreaWhereInput = {
      isActive: true,
      cityHub: { isActive: true },
      ...(query.cityHubId ? { cityHubId: query.cityHubId } : {}),
      ...(query.pincode ? { pincode: query.pincode } : {}),
      ...(query.search
        ? {
            OR: [
              { localityNameEn: { contains: query.search, mode: "insensitive" } },
              { localityNameHi: { contains: query.search, mode: "insensitive" } },
              { pincode: { contains: query.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.serviceArea.findMany({
        where,
        orderBy: [{ localityNameEn: "asc" }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          cityHubId: true,
          localityNameEn: true,
          localityNameHi: true,
          pincode: true,
          isActive: true,
          cityHub: {
            select: {
              id: true,
              slug: true,
              nameEn: true,
              nameHi: true,
              state: true,
            },
          },
        },
      }),
      prisma.serviceArea.count({ where }),
    ]);

    return {
      items,
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  public async listActiveCategories(query: {
    page: number;
    limit: number;
    isPopular?: boolean;
    search?: string;
    sortBy?: "nameEn" | "startingPrice" | "createdAt";
    sortOrder?: "asc" | "desc";
  }) {
    const where: Prisma.ServiceCategoryWhereInput = {
      isActive: true,
      ...(query.isPopular !== undefined ? { isPopular: query.isPopular } : {}),
      ...(query.search
        ? {
            OR: [
              { nameEn: { contains: query.search, mode: "insensitive" } },
              { nameHi: { contains: query.search, mode: "insensitive" } },
              { slug: { contains: query.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const sortField = query.sortBy ?? "nameEn";
    const sortDir = query.sortOrder ?? "asc";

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
          platformFee: true,
          _count: {
            select: {
              services: { where: { isActive: true } },
            },
          },
        },
      }),
      prisma.serviceCategory.count({ where }),
    ]);

    return {
      items: items.map((cat) => {
        const startingPricePaise = decimalToPaise(cat.startingPrice);
        const platformFeePaise = cat.platformFee ? decimalToPaise(cat.platformFee) : 0;
        return {
          id: cat.id,
          slug: cat.slug,
          nameEn: cat.nameEn,
          nameHi: cat.nameHi,
          iconName: cat.iconName,
          descriptionEn: cat.descriptionEn,
          descriptionHi: cat.descriptionHi,
          startingPrice: paiseToDecimalString(startingPricePaise),
          startingPricePaise,
          pricingType: cat.pricingType,
          pricingModel: resolvePricingModel(cat.pricingType),
          unit: cat.unit,
          imageUrl: cat.imageUrl,
          isPopular: cat.isPopular,
          currency: Currency.INR,
          platformFee: paiseToDecimalString(platformFeePaise),
          platformFeePaise,
          activeServicesCount: cat._count.services,
        };
      }),
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  public async listActiveServices(query: {
    page: number;
    limit: number;
    categoryId?: string;
    categorySlug?: string;
    pricingType?: PricingType;
    pricingModel?: PricingModel;
    isPopular?: boolean;
    search?: string;
    sortBy?: "nameEn" | "price" | "createdAt";
    sortOrder?: "asc" | "desc";
  }) {
    const resolvedPricingType: PricingType | undefined =
      query.pricingType ??
      (query.pricingModel === PricingModel.INSPECTION_QUOTE
        ? PricingType.QUOTE
        : query.pricingModel === PricingModel.FIXED_PRICE
          ? PricingType.FIXED
          : undefined);

    const where: Prisma.ServiceWhereInput = {
      isActive: true,
      category: {
        isActive: true,
        ...(query.categorySlug ? { slug: query.categorySlug } : {}),
      },
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(resolvedPricingType ? { pricingType: resolvedPricingType } : {}),
      ...(query.isPopular !== undefined ? { isPopular: query.isPopular } : {}),
      ...(query.search
        ? {
            OR: [
              { nameEn: { contains: query.search, mode: "insensitive" } },
              { nameHi: { contains: query.search, mode: "insensitive" } },
              { slug: { contains: query.search, mode: "insensitive" } },
              { descriptionEn: { contains: query.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const sortField = query.sortBy ?? "nameEn";
    const sortDir = query.sortOrder ?? "asc";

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
          descriptionEn: true,
          descriptionHi: true,
          price: true,
          pricingType: true,
          unit: true,
          estimatedDuration: true,
          isPopular: true,
          inspectionPrice: true,
          inspectionFeeRefundable: true,
          inspectionFeePolicy: true,
          includedItems: true,
          excludedItems: true,
          additionalChargesInfoEn: true,
          additionalChargesInfoHi: true,
          taxRateBps: true,
          version: true,
          category: {
            select: {
              id: true,
              slug: true,
              nameEn: true,
              nameHi: true,
              platformFee: true,
            },
          },
        },
      }),
      prisma.service.count({ where }),
    ]);

    return {
      items: items.map((svc) => {
        const pricingModel = resolvePricingModel(svc.pricingType);
        const baseAmountPaise =
          pricingModel === PricingModel.FIXED_PRICE ? decimalToPaise(svc.price) : 0;
        const inspectionFeePaise =
          pricingModel === PricingModel.INSPECTION_QUOTE && svc.inspectionPrice
            ? decimalToPaise(svc.inspectionPrice)
            : 0;
        const platformFeePaise = svc.category.platformFee
          ? decimalToPaise(svc.category.platformFee)
          : 0;

        return {
          id: svc.id,
          categoryId: svc.categoryId,
          slug: svc.slug,
          nameEn: svc.nameEn,
          nameHi: svc.nameHi,
          descriptionEn: svc.descriptionEn,
          descriptionHi: svc.descriptionHi,
          pricingType: svc.pricingType,
          pricingModel,
          currency: Currency.INR,
          price: paiseToDecimalString(baseAmountPaise),
          baseAmountPaise,
          inspectionPrice:
            inspectionFeePaise > 0 ? paiseToDecimalString(inspectionFeePaise) : null,
          inspectionFeePaise,
          inspectionFeeRefundable: svc.inspectionFeeRefundable,
          inspectionFeePolicy: svc.inspectionFeePolicy,
          platformFee: paiseToDecimalString(platformFeePaise),
          platformFeePaise,
          taxRateBps: svc.taxRateBps,
          unit: svc.unit,
          estimatedDuration: svc.estimatedDuration,
          isPopular: svc.isPopular,
          includedItems: svc.includedItems,
          excludedItems: svc.excludedItems ?? [],
          additionalChargesInfoEn: svc.additionalChargesInfoEn,
          additionalChargesInfoHi: svc.additionalChargesInfoHi,
          version: svc.version,
          category: {
            id: svc.category.id,
            slug: svc.category.slug,
            nameEn: svc.category.nameEn,
            nameHi: svc.category.nameHi,
          },
        };
      }),
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  public async getActiveServiceDetail(serviceId: string) {
    const [pricing, serviceMeta] = await Promise.all([
      pricingSnapshotService.getPublicOrCustomerServicePricing(serviceId),
      prisma.service.findUnique({
        where: { id: serviceId },
        select: {
          id: true,
          descriptionEn: true,
          descriptionHi: true,
          isPopular: true,
          category: {
            select: {
              id: true,
              slug: true,
              nameEn: true,
              nameHi: true,
            },
          },
        },
      }),
    ]);

    return {
      ...pricing,
      descriptionEn: serviceMeta?.descriptionEn ?? null,
      descriptionHi: serviceMeta?.descriptionHi ?? null,
      isPopular: serviceMeta?.isPopular ?? false,
      category: serviceMeta?.category ?? null,
    };
  }
}

export const discoveryService = new DiscoveryService();
