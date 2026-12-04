import { Request, Response, NextFunction } from "express";
import { PricingType } from "@prisma/client";
import { z } from "zod";
import { adminCatalogueService } from "../services/admin-catalogue.service";
import { sendError, sendSuccess } from "../utils/response";
import {
  booleanQuerySchema,
  getAdminActor,
  getAdminRequestMeta,
  paginationSchema,
  reasonBodySchema,
  safeTextSchema,
  slugSchema,
  uuidSchema,
} from "../utils/admin-validation";

const listCategoriesQuerySchema = paginationSchema.extend({
  isActive: booleanQuerySchema.optional(),
  isPopular: booleanQuerySchema.optional(),
  search: z.string().trim().max(100).optional(),
  sortBy: z.enum(["createdAt", "nameEn", "startingPrice"]).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

const createCategorySchema = z
  .object({
    slug: slugSchema.max(60),
    nameEn: safeTextSchema(2, 100, "nameEn"),
    nameHi: safeTextSchema(2, 150, "nameHi"),
    iconName: safeTextSchema(1, 50, "iconName"),
    descriptionEn: safeTextSchema(5, 2000, "descriptionEn"),
    descriptionHi: safeTextSchema(5, 2000, "descriptionHi"),
    startingPrice: z.coerce.number().positive().max(1000000).optional(),
    pricingType: z.nativeEnum(PricingType).optional(),
    unit: safeTextSchema(1, 50, "unit").optional(),
    imageUrl: z.string().trim().url().max(500),
    isPopular: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

const updateCategorySchema = z
  .object({
    slug: slugSchema.max(60).optional(),
    nameEn: safeTextSchema(2, 100, "nameEn").optional(),
    nameHi: safeTextSchema(2, 150, "nameHi").optional(),
    iconName: safeTextSchema(1, 50, "iconName").optional(),
    descriptionEn: safeTextSchema(5, 2000, "descriptionEn").optional(),
    descriptionHi: safeTextSchema(5, 2000, "descriptionHi").optional(),
    startingPrice: z.coerce.number().positive().max(1000000).optional(),
    pricingType: z.nativeEnum(PricingType).optional(),
    unit: safeTextSchema(1, 50, "unit").optional(),
    imageUrl: z.string().trim().url().max(500).optional(),
    isPopular: z.boolean().optional(),
  })
  .strict();

const listServicesQuerySchema = paginationSchema.extend({
  categoryId: uuidSchema.optional(),
  isActive: booleanQuerySchema.optional(),
  pricingType: z.nativeEnum(PricingType).optional(),
  search: z.string().trim().max(100).optional(),
  sortBy: z.enum(["createdAt", "nameEn", "price"]).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

const createServiceSchema = z
  .object({
    categoryId: uuidSchema,
    slug: slugSchema.max(100),
    nameEn: safeTextSchema(2, 150, "nameEn"),
    nameHi: safeTextSchema(2, 200, "nameHi"),
    descriptionEn: safeTextSchema(5, 3000, "descriptionEn"),
    descriptionHi: safeTextSchema(1, 3000, "descriptionHi").nullable().optional(),
    price: z.coerce.number().positive().max(1000000),
    pricingType: z.nativeEnum(PricingType).optional(),
    unit: safeTextSchema(1, 50, "unit").optional(),
    estimatedDuration: safeTextSchema(1, 50, "estimatedDuration").optional(),
    isPopular: z.boolean().optional(),
    inspectionPrice: z.coerce.number().nonnegative().max(100000).nullable().optional(),
    inspectionFeeRefundable: z.boolean().optional(),
    inspectionFeePolicy: safeTextSchema(2, 500, "inspectionFeePolicy").nullable().optional(),
    taxRateBps: z.coerce.number().int().min(0).max(10000).optional(),
    includedItems: z.array(safeTextSchema(1, 200, "includedItem")).max(30).optional(),
    excludedItems: z.array(safeTextSchema(1, 200, "excludedItem")).max(30).optional(),
    additionalChargesInfoEn: safeTextSchema(1, 1000, "additionalChargesInfoEn").nullable().optional(),
    additionalChargesInfoHi: safeTextSchema(1, 1000, "additionalChargesInfoHi").nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

const updateServiceSchema = createServiceSchema.partial().strict();

export class AdminCatalogueController {
  public async listCategories(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listCategoriesQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await adminCatalogueService.listCategories(getAdminActor(req), parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getCategory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.categoryId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid categoryId.", 400);
        return;
      }
      const result = await adminCatalogueService.getCategoryById(getAdminActor(req), id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async createCategory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = createCategorySchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid category payload.", 400, parsed.error.flatten());
        return;
      }
      const result = await adminCatalogueService.createCategory(
        getAdminActor(req),
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async updateCategory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.categoryId);
      const parsed = updateCategorySchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid categoryId or update payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await adminCatalogueService.updateCategory(
        getAdminActor(req),
        id.data,
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async setCategoryActive(
    req: Request,
    res: Response,
    next: NextFunction,
    isActive: boolean
  ): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.categoryId);
      const body = reasonBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid categoryId and reason (>=10 chars) are required.", 400);
        return;
      }
      const result = await adminCatalogueService.setCategoryActiveState(
        getAdminActor(req),
        id.data,
        isActive,
        body.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listServices(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listServicesQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await adminCatalogueService.listServices(getAdminActor(req), parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getService(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.serviceId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid serviceId.", 400);
        return;
      }
      const result = await adminCatalogueService.getServiceById(getAdminActor(req), id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async createService(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = createServiceSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid service payload.", 400, parsed.error.flatten());
        return;
      }
      const result = await adminCatalogueService.createService(
        getAdminActor(req),
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async updateService(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.serviceId);
      const parsed = updateServiceSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid serviceId or update payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await adminCatalogueService.updateService(
        getAdminActor(req),
        id.data,
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async setServiceActive(
    req: Request,
    res: Response,
    next: NextFunction,
    isActive: boolean
  ): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.serviceId);
      const body = reasonBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid serviceId and reason (>=10 chars) are required.", 400);
        return;
      }
      const result = await adminCatalogueService.setServiceActiveState(
        getAdminActor(req),
        id.data,
        isActive,
        body.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const adminCatalogueController = new AdminCatalogueController();
