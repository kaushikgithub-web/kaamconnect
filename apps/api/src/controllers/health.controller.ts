import { Request, Response } from "express";
import { env } from "../config/env";
import { HealthResponse } from "../types";

export function getHealth(req: Request, res: Response): void {
  const payload: HealthResponse = {
    success: true,
    name: "KaamConnect API",
    status: "healthy",
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
    uptime: Math.floor(process.uptime()),
  };

  res.status(200).json(payload);
}
