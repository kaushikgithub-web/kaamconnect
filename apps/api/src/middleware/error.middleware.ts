import { Request, Response, NextFunction } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { AppError } from "../types";
import { sendError } from "../utils/response";
import { logger } from "../config/logger";
import { env } from "../config/env";

export function errorMiddleware(
  err: Error & { status?: number; type?: string; body?: unknown },
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  // 1. JSON parse syntax error from express.json()
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    sendError(
      res,
      "INVALID_JSON",
      "Malformed JSON in request body. Please verify payload formatting.",
      400
    );
    return;
  }

  // 2. Zod validation error
  if (err instanceof ZodError) {
    const details = err.errors.map((e) => ({
      field: e.path.join("."),
      message: e.message,
      code: e.code,
    }));
    sendError(
      res,
      "VALIDATION_ERROR",
      "Request validation failed. Please check submitted parameters.",
      400,
      details
    );
    return;
  }

  // 3. Known Operational AppError
  if (err instanceof AppError) {
    sendError(res, err.code, err.message, err.statusCode, err.details);
    return;
  }

  // 4. Sanitized Prisma known request errors (never leak SQL, schema, or table details)
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      sendError(res, "CONFLICT", "A conflicting record already exists.", 409);
      return;
    }
    if (err.code === "P2025") {
      sendError(res, "NOT_FOUND", "Requested record could not be found.", 404);
      return;
    }
    if (err.code === "P2003") {
      sendError(res, "INVALID_REFERENCE", "Referenced entity does not exist or is invalid.", 400);
      return;
    }
    if (err.code === "P2023") {
      sendError(res, "VALIDATION_ERROR", "Malformed identifier parameter.", 400);
      return;
    }
  }

  // 4. CORS Error
  if (err.message && err.message.includes("CORS policy")) {
    sendError(
      res,
      "CORS_FORBIDDEN",
      "Cross-Origin Request Blocked: Origin not permitted by KaamConnect CORS policy.",
      403
    );
    return;
  }

  // 5. Unexpected Internal Server Error
  logger.error(
    {
      err: {
        message: err.message,
        stack: err.stack,
        name: err.name,
      },
      req: {
        id: req.id,
        method: req.method,
        url: req.originalUrl,
      },
    },
    "[UnhandledError] Internal Server Exception"
  );

  const isProd = env.NODE_ENV === "production";
  sendError(
    res,
    "INTERNAL_SERVER_ERROR",
    isProd
      ? "An unexpected internal server error occurred. Please contact support."
      : err.message || "An unexpected error occurred.",
    500
  );
}
