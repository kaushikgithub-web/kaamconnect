import { Request, Response, NextFunction } from "express";
import crypto from "crypto";

/* eslint-disable @typescript-eslint/no-namespace */
declare global {
  namespace Express {
    interface Request {
      id?: string;
    }
  }
}
/* eslint-enable @typescript-eslint/no-namespace */

export function requestIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const existingId = req.headers["x-request-id"];
  const requestId =
    typeof existingId === "string" && existingId.trim()
      ? existingId
      : crypto.randomUUID();

  req.id = requestId;
  res.setHeader("x-request-id", requestId);
  next();
}
