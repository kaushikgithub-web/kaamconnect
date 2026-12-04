import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { DocumentType } from "@prisma/client";
import { providerDocumentService } from "../services/provider-document.service";
import { sendSuccess, sendError } from "../utils/response";
import { AppError } from "../types";

// Strict Zod schema for upload intent - rejects unknown or administrative fields
const uploadIntentSchema = z
  .object({
    documentType: z.nativeEnum(DocumentType),
    fileSizeBytes: z.number().int().positive().max(5242880, "File size cannot exceed 5MB"),
    mimeType: z.enum(["image/jpeg", "image/png", "application/pdf"]),
    documentNumberMasked: z.string().trim().max(50).optional().nullable(),
  })
  .strict();

// Strict Zod schema for confirming upload - rejects any injected admin verification fields
const confirmUploadSchema = z
  .object({
    documentId: z.string().uuid("Invalid document ID format"),
    documentNumberMasked: z.string().trim().max(50).optional().nullable(),
  })
  .strict();

export class ProviderDocumentController {
  /**
   * POST /api/v1/providers/documents/upload-intent
   */
  async requestUploadIntent(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.provider) {
        throw new AppError("Provider context missing.", 403, "PROVIDER_PROFILE_REQUIRED");
      }

      const parseResult = uploadIntentSchema.safeParse(req.body);
      if (!parseResult.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid upload authorization request payload.",
          400,
          parseResult.error.errors
        );
        return;
      }

      const result = await providerDocumentService.requestUploadIntent(
        req.provider.id,
        parseResult.data
      );

      sendSuccess(res, result, 201, "Document upload intent authorized.");
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/providers/documents/confirm
   */
  async confirmUpload(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.provider) {
        throw new AppError("Provider context missing.", 403, "PROVIDER_PROFILE_REQUIRED");
      }

      const parseResult = confirmUploadSchema.safeParse(req.body);
      if (!parseResult.success) {
        sendError(
          res,
          "VALIDATION_ERROR",
          "Invalid confirmation request payload. Administrative fields are strictly prohibited.",
          400,
          parseResult.error.errors
        );
        return;
      }

      const result = await providerDocumentService.confirmUpload(
        req.provider.id,
        parseResult.data
      );

      sendSuccess(res, result, 200, "Document binary validated, scanned, and verified clean.");
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/providers/documents/:documentId/status
   */
  async getDocumentStatus(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.provider) {
        throw new AppError("Provider context missing.", 403, "PROVIDER_PROFILE_REQUIRED");
      }

      const documentId = req.params.documentId;
      if (!documentId) {
        throw new AppError("Document ID is required.", 400, "VALIDATION_ERROR");
      }

      const status = await providerDocumentService.getDocumentStatus(
        req.provider.id,
        documentId
      );

      sendSuccess(res, status);
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/providers/documents
   */
  async listDocuments(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.provider) {
        throw new AppError("Provider context missing.", 403, "PROVIDER_PROFILE_REQUIRED");
      }

      const documents = await providerDocumentService.listDocuments(req.provider.id);
      sendSuccess(res, documents);
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/providers/documents/:documentId/view
   */
  async getSecureViewUrl(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.provider) {
        throw new AppError("Provider context missing.", 403, "PROVIDER_PROFILE_REQUIRED");
      }

      const documentId = req.params.documentId;
      if (!documentId) {
        throw new AppError("Document ID is required.", 400, "VALIDATION_ERROR");
      }

      const viewResult = await providerDocumentService.getSecureViewUrl(
        req.provider.id,
        documentId
      );

      sendSuccess(res, viewResult);
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/providers/documents/:documentId
   */
  async deleteDocument(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.provider) {
        throw new AppError("Provider context missing.", 403, "PROVIDER_PROFILE_REQUIRED");
      }

      const documentId = req.params.documentId;
      if (!documentId) {
        throw new AppError("Document ID is required.", 400, "VALIDATION_ERROR");
      }

      const result = await providerDocumentService.deleteDocument(
        req.provider.id,
        documentId
      );

      sendSuccess(res, result);
    } catch (error) {
      next(error);
    }
  }
}

export const providerDocumentController = new ProviderDocumentController();
