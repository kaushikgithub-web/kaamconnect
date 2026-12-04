import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { adminGeographyService } from "../services/admin-geography.service";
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

const listGeographyQuerySchema = paginationSchema.extend({
  isActive: booleanQuerySchema.optional(),
  search: z.string().trim().max(100).optional(),
});

const createCityHubSchema = z
  .object({
    slug: slugSchema.max(50),
    nameEn: safeTextSchema(2, 80, "nameEn"),
    nameHi: safeTextSchema(2, 100, "nameHi"),
    state: safeTextSchema(2, 80, "state").optional(),
  })
  .strict();

const updateCityHubSchema = createCityHubSchema.partial().strict();

const pincodeSchema = z.string().trim().regex(/^\d{6}$/, "Pincode must be a 6-digit number");

const createServiceAreaSchema = z
  .object({
    localityNameEn: safeTextSchema(2, 100, "localityNameEn"),
    localityNameHi: safeTextSchema(2, 150, "localityNameHi"),
    pincode: pincodeSchema,
    centerLatitude: z.coerce.number().min(-90).max(90).nullable().optional(),
    centerLongitude: z.coerce.number().min(-180).max(180).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

const updateServiceAreaSchema = z
  .object({
    localityNameEn: safeTextSchema(2, 100, "localityNameEn").optional(),
    localityNameHi: safeTextSchema(2, 150, "localityNameHi").optional(),
    pincode: pincodeSchema.optional(),
    centerLatitude: z.coerce.number().min(-90).max(90).nullable().optional(),
    centerLongitude: z.coerce.number().min(-180).max(180).nullable().optional(),
  })
  .strict();

export class AdminGeographyController {
  public async listCityHubs(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = listGeographyQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid query parameters.", 400, parsed.error.flatten());
        return;
      }
      const result = await adminGeographyService.listCityHubs(getAdminActor(req), parsed.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getCityHub(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.cityHubId);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid cityHubId.", 400);
        return;
      }
      const result = await adminGeographyService.getCityHubById(getAdminActor(req), id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async createCityHub(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = createCityHubSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid CityHub payload.", 400, parsed.error.flatten());
        return;
      }
      const result = await adminGeographyService.createCityHub(
        getAdminActor(req),
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async updateCityHub(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.cityHubId);
      const parsed = updateCityHubSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid cityHubId or update payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await adminGeographyService.updateCityHub(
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

  public async setCityHubActive(
    req: Request,
    res: Response,
    next: NextFunction,
    isActive: boolean
  ): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.cityHubId);
      const body = reasonBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid cityHubId and reason (>=10 chars) are required.", 400);
        return;
      }
      const result = await adminGeographyService.setCityHubActiveState(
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

  public async listServiceAreas(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.cityHubId);
      const parsed = listGeographyQuerySchema.safeParse(req.query);
      if (!id.success || !parsed.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid cityHubId or query parameters.", 400);
        return;
      }
      const result = await adminGeographyService.listServiceAreas(
        getAdminActor(req),
        id.data,
        parsed.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async createServiceArea(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.cityHubId);
      const parsed = createServiceAreaSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid cityHubId or service area payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await adminGeographyService.createServiceArea(
        getAdminActor(req),
        id.data,
        parsed.data,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  public async updateServiceArea(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.areaId);
      const parsed = updateServiceAreaSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid areaId or update payload.",
          400,
          parsed.success ? undefined : parsed.error.flatten()
        );
        return;
      }
      const result = await adminGeographyService.updateServiceArea(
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

  public async setServiceAreaActive(
    req: Request,
    res: Response,
    next: NextFunction,
    isActive: boolean
  ): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.areaId);
      const body = reasonBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid areaId and reason (>=10 chars) are required.", 400);
        return;
      }
      const result = await adminGeographyService.setServiceAreaActiveState(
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

export const adminGeographyController = new AdminGeographyController();
