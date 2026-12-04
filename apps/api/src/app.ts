import express, { Express } from "express";
import helmet from "helmet";
import cors, { CorsOptions } from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import { env } from "./config/env";
import { logger } from "./config/logger";
import { requestIdMiddleware } from "./middleware/requestId.middleware";
import { apiRateLimiter } from "./middleware/rateLimiter.middleware";
import { notFoundMiddleware } from "./middleware/notFound.middleware";
import { errorMiddleware } from "./middleware/error.middleware";
import { getTrustedOrigins } from "./middleware/csrf.middleware";
import { healthRouter } from "./routes/health.routes";
import { v1Router } from "./routes";

export function createApp(): Express {
  const app: Express = express();

  // 1. Trust proxy headers ONLY when explicitly configured
  if (env.TRUST_PROXY) {
    app.set("trust proxy", 1);
  }

  // 2. Security Headers
  app.use(
    helmet({
      contentSecurityPolicy: env.NODE_ENV === "production" ? undefined : false,
      crossOriginEmbedderPolicy: false,
    })
  );

  // 3. CORS Configuration (No wildcard with credentials; exact trusted origins)
  const allowedOrigins = getTrustedOrigins();

  const corsOptions: CorsOptions = {
    origin: (origin, callback) => {
      // Allow server-to-server or tools with no origin header
      if (!origin) return callback(null, true);
      const cleanOrigin = origin.replace(/\/$/, "");
      if (allowedOrigins.includes(cleanOrigin)) {
        return callback(null, true);
      }
      return callback(new Error("CORS policy: Origin not allowed"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-CSRF-Token",
      "x-request-id",
      "sec-fetch-site",
    ],
  };

  app.use(cors(corsOptions));

  // 4. Request ID Assignment
  app.use(requestIdMiddleware);

  // 5. Request Logging (silent in test environment)
  if (env.NODE_ENV !== "test") {
    app.use(
      pinoHttp({
        logger,
        genReqId: (req) => req.id || "unknown",
        customLogLevel: (req, res, err) => {
          if (res.statusCode >= 500 || err) return "error";
          if (res.statusCode >= 400) return "warn";
          return "info";
        },
      })
    );
  }

  // 6. Body Parsers with safe strict payload limits (preserve rawBody for webhook HMAC verification)
  app.use(
    express.json({
      limit: "100kb",
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: "100kb" }));

  // 7. Cookie Parser for secure refresh token handling
  app.use(cookieParser());

  // 8. Health checks (exempt from general rate limiter)
  app.use("/health", healthRouter);

  // 9. Global API Rate Limiter
  app.use(env.API_PREFIX, apiRateLimiter);

  // 10. API v1 Routes
  app.use(env.API_PREFIX, v1Router);

  // 11. 404 Handler
  app.use(notFoundMiddleware);

  // 12. Centralized Error Handler
  app.use(errorMiddleware);

  return app;
}

export const app = createApp();
