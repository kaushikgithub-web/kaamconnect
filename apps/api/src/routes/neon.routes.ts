import { Router, Request, Response, NextFunction } from "express";
import rateLimit from "express-rate-limit";
import { neonService, NeonServiceStatus } from "../services/neon/neon.service";
import { requireAdminAuth, requireAdminPermission } from "../middleware/admin-auth.middleware";
import { AdminPermission } from "../security/admin-permissions";
import { sendError } from "../utils/response";

export const neonRouter = Router();

const isTest = process.env.NODE_ENV === "test";

const neonDiagLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 1000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    sendError(
      res,
      "TOO_MANY_REQUESTS",
      "Too many diagnostic requests. Please try again later.",
      429
    );
  },
});

const SAFE_DETAIL_KEYS = new Set([
  "statusCode",
  "readWriteVerified",
  "querySealingVerified",
]);

function sanitizeNeonStatus(item: NeonServiceStatus) {
  const safeDetails: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(item.details || {})) {
    if (SAFE_DETAIL_KEYS.has(key)) {
      safeDetails[key] = val;
    }
  }

  return {
    service: item.service,
    status: item.status,
    ...(typeof item.latencyMs === "number" ? { latencyMs: item.latencyMs } : {}),
    ...(Object.keys(safeDetails).length > 0 ? { checks: safeDetails } : {}),
    ...(item.status !== "connected" ? { errorCode: "SERVICE_UNAVAILABLE" } : {}),
  };
}

// Protect all diagnostic endpoints: strictly Admin AAL2/AAL3 MFA + ADMIN_AUDIT_READ + rate limit.
// Never expose connection strings, hostnames, database/user names, row counts, or raw errors.
neonRouter.use(neonDiagLimiter, requireAdminAuth, requireAdminPermission(AdminPermission.ADMIN_AUDIT_READ));

neonRouter.get("/status", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const report = await neonService.testAllServices();
    const httpStatus = report.allConnected ? 200 : 207;
    res.status(httpStatus).json({
      success: report.allConnected,
      data: {
        timestamp: report.timestamp,
        allConnected: report.allConnected,
        services: report.services.map(sanitizeNeonStatus),
      },
    });
  } catch (err) {
    next(err);
  }
});

neonRouter.get("/postgres", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const status = await neonService.checkPostgres();
    res.status(status.status === "connected" ? 200 : 503).json({
      success: status.status === "connected",
      data: sanitizeNeonStatus(status),
    });
  } catch (err) {
    next(err);
  }
});

neonRouter.get("/storage", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const status = await neonService.checkStorage();
    res.status(status.status === "connected" ? 200 : 503).json({
      success: status.status === "connected",
      data: sanitizeNeonStatus(status),
    });
  } catch (err) {
    next(err);
  }
});

neonRouter.get("/ai-gateway", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const status = await neonService.checkAiGateway();
    res.status(status.status === "connected" ? 200 : 503).json({
      success: status.status === "connected",
      data: sanitizeNeonStatus(status),
    });
  } catch (err) {
    next(err);
  }
});

neonRouter.get("/functions", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const status = await neonService.checkFunctions();
    res.status(status.status === "connected" ? 200 : 503).json({
      success: status.status === "connected",
      data: sanitizeNeonStatus(status),
    });
  } catch (err) {
    next(err);
  }
});

neonRouter.get("/realtime", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const status = await neonService.checkRealtime();
    res.status(status.status === "connected" ? 200 : 503).json({
      success: status.status === "connected",
      data: sanitizeNeonStatus(status),
    });
  } catch (err) {
    next(err);
  }
});

neonRouter.get("/auth", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const status = await neonService.checkAuth();
    res.status(status.status === "connected" ? 200 : 503).json({
      success: status.status === "connected",
      data: sanitizeNeonStatus(status),
    });
  } catch (err) {
    next(err);
  }
});
