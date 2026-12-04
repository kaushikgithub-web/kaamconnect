import { NextFunction, Request, Response } from "express";
import { PricingModel, PricingType } from "@prisma/client";
import { z } from "zod";
import { discoveryService } from "../services/discovery.service";
import { sendError, sendSuccess } from "../utils/response";
import {
  booleanQuerySchema,
  paginationSchema,
  safeTextSchema,
  uuidSchema,
} from "../utils/admin-validation";

const listCityHubsQuerySchema = paginationSchema
  .extend({
    search: safeTextSchema(1, 80, "search").optional(),
  })
  .strict();

const listServiceAreasQuerySchema = paginationSchema
  .extend({
    cityHubId: uuidSchema.optional(),
    pincode: z.string().trim().regex(/^\d{6}$/, "Must be a 6-digit Indian pincode").optional(),
    search: safeTextSchema(1, 80, "search").optional(),
  })
  .strict();

const listCategoriesQuerySchema = paginationSchema
  .extend({
    isPopular: booleanQuerySchema.optional(),
    search: safeTextSchema(1, 80, "search").optional(),
    sortBy: z.enum(["nameEn", "startingPrice", "createdAt"]).optional(),
    sortOrder: z.enum(["asc", "desc"]).optional(),
  })
  .strict();

const listServicesQuerySchema = paginationSchema
  .extend({
    categoryId: uuidSchema.optional(),
    categorySlug: z.string().trim().min(2).max(60).optional(),
    pricingType: z.nativeEnum(PricingType).optional(),
    pricingModel: z.nativeEnum(PricingModel).optional(),
    isPopular: booleanQuerySchema.optional(),
    search: safeTextSchema(1, 80, "search").optional(),
    sortBy: z.enum(["nameEn", "price", "createdAt"]).optional(),
    sortOrder: z.enum(["asc", "desc"]).optional(),
  })
  .strict();

export class DiscoveryController {
  public async listCityHubs(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listCityHubsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid city hub query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await discoveryService.listActiveCityHubs(parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listCityHubAreas(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const hubId = uuidSchema.safeParse(req.params.cityHubId);
      const parsed = listServiceAreasQuerySchema.safeParse(req.query);
      if (!hubId.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid cityHubId or service area query parameters.", 400);
        return;
      }
      const result = await discoveryService.listActiveServiceAreas({
        ...parsed.data,
        cityHubId: hubId.data,
      });
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listServiceAreas(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listServiceAreasQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid service area query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await discoveryService.listActiveServiceAreas(parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listCategories(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listCategoriesQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid category query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await discoveryService.listActiveCategories(parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async listServices(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listServicesQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid service query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await discoveryService.listActiveServices(parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getServiceDetail(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const serviceId = uuidSchema.safeParse(req.params.serviceId);
      if (!serviceId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid serviceId parameter.", 400);
        return;
      }
      const result = await discoveryService.getActiveServiceDetail(serviceId.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const discoveryController = new DiscoveryController();
