import { Request, Response, NextFunction } from "express";
import { ProviderAvailability } from "@prisma/client";
import { z } from "zod";
import { adminProviderOpsService } from "../services/admin-provider-ops.service";
import { sendError, sendSuccess } from "../utils/response";
import {
  getAdminActor,
  getAdminRequestMeta,
  reasonBodySchema,
  uuidSchema,
} from "../utils/admin-validation";

const availabilityBodySchema = z.object({
  availability: z.nativeEnum(ProviderAvailability),
  reason: z.string().trim().min(10, "Reason must be at least 10 characters").max(500),
});

const replaceServicesBodySchema = z.object({
  serviceIds: z.array(uuidSchema).min(1, "At least one serviceId is required").max(50),
  reason: z.string().trim().min(10, "Reason must be at least 10 characters").max(500),
});

const replaceAreasBodySchema = z.object({
  cityHubId: uuidSchema,
  serviceAreaIds: z.array(uuidSchema).min(1, "At least one serviceAreaId is required").max(50),
  primaryAreaId: uuidSchema.optional(),
  reason: z.string().trim().min(10, "Reason must be at least 10 characters").max(500),
});

const eligibilityQuerySchema = z.object({
  bookingId: uuidSchema.optional(),
  serviceId: uuidSchema.optional(),
  serviceAreaId: uuidSchema.optional(),
});

export class AdminProviderOpsController {
  public async getEligibility(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      const query = eligibilityQuerySchema.safeParse(req.query);
      if (!id.success || !query.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid provider ID or eligibility query parameters.", 400);
        return;
      }
      const result = await adminProviderOpsService.getProviderEligibility(
        getAdminActor(req),
        id.data,
        query.data
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async deactivate(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      const body = reasonBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid provider ID and reason (>=10 chars) are required.", 400);
        return;
      }
      const result = await adminProviderOpsService.deactivateProviderAccount(
        getAdminActor(req),
        id.data,
        body.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async activate(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      const body = reasonBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid provider ID and reason (>=10 chars) are required.", 400);
        return;
      }
      const result = await adminProviderOpsService.activateProviderAccount(
        getAdminActor(req),
        id.data,
        body.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async updateAvailability(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      const body = availabilityBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(res, "VALIDATION_ERROR", "Valid provider ID, availability, and reason are required.", 400);
        return;
      }
      const result = await adminProviderOpsService.updateProviderAvailability(
        getAdminActor(req),
        id.data,
        body.data.availability,
        body.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getServices(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid provider ID.", 400);
        return;
      }
      const result = await adminProviderOpsService.getProviderServices(getAdminActor(req), id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async replaceServices(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      const body = replaceServicesBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Valid provider ID, serviceIds, and reason (>=10 chars) are required.",
          400,
          body.success ? undefined : body.error.flatten()
        );
        return;
      }
      const result = await adminProviderOpsService.replaceProviderServices(
        getAdminActor(req),
        id.data,
        body.data.serviceIds,
        body.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async getAreas(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      if (!id.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid provider ID.", 400);
        return;
      }
      const result = await adminProviderOpsService.getProviderAreas(getAdminActor(req), id.data);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }

  public async replaceAreas(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = uuidSchema.safeParse(req.params.id);
      const body = replaceAreasBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Valid provider ID, cityHubId, serviceAreaIds, and reason (>=10 chars) are required.",
          400,
          body.success ? undefined : body.error.flatten()
        );
        return;
      }
      const result = await adminProviderOpsService.replaceProviderAreas(
        getAdminActor(req),
        id.data,
        {
          cityHubId: body.data.cityHubId,
          serviceAreaIds: body.data.serviceAreaIds,
          primaryAreaId: body.data.primaryAreaId,
        },
        body.data.reason,
        getAdminRequestMeta(req)
      );
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const adminProviderOpsController = new AdminProviderOpsController();
