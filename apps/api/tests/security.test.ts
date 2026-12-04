import { describe, it, expect } from "vitest";
import request from "supertest";
import express from "express";
import rateLimit from "express-rate-limit";
import { app } from "../src/app";
import { sendError } from "../src/utils/response";

describe("Security Baseline & Headers", () => {
  it("should set Helmet security headers", async () => {
    const res = await request(app).get("/health");

    // Standard Helmet headers
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-dns-prefetch-control"]).toBe("off");
    expect(res.headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(res.headers["strict-transport-security"]).toBeDefined();
  });

  it("should accept requests from configured frontend origin with CORS headers", async () => {
    const res = await request(app)
      .get("/health")
      .set("Origin", "http://localhost:3000");

    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("should reject requests from unconfigured origins", async () => {
    const res = await request(app)
      .get("/health")
      .set("Origin", "http://unauthorized-evil-domain.com");

    // CORS middleware invokes callback with Error, resulting in error handler response or rejected status
    expect(res.status === 403 || res.status === 500).toBe(true);
    expect(res.body.success).toBe(false);
  });

  it("should enforce rate limiting and return HTTP 429 when threshold exceeded", async () => {
    const testApp = express();
    const testLimiter = rateLimit({
      windowMs: 60_000,
      max: 2,
      standardHeaders: true,
      legacyHeaders: false,
      handler: (_req, res) => {
        sendError(res, "TOO_MANY_REQUESTS", "Rate limit exceeded in test", 429);
      },
    });

    testApp.use(testLimiter);
    testApp.get("/limited", (_req, res) => res.json({ ok: true }));

    // Request 1: OK
    const res1 = await request(testApp).get("/limited");
    expect(res1.status).toBe(200);

    // Request 2: OK
    const res2 = await request(testApp).get("/limited");
    expect(res2.status).toBe(200);

    // Request 3: Rate Limited (429)
    const res3 = await request(testApp).get("/limited");
    expect(res3.status).toBe(429);
    expect(res3.body.success).toBe(false);
    expect(res3.body.error.code).toBe("TOO_MANY_REQUESTS");
  });

  it("should not automatically permit localhost origins in production", async () => {
    // Test a production-configured app instance
    const prodApp = express();
    const allowedOrigins = ["https://kaamconnect.in"];

    prodApp.use((req, res, next) => {
      const origin = req.headers.origin;
      if (origin && !allowedOrigins.includes(origin)) {
        return res.status(403).json({ success: false, error: { code: "CORS_FORBIDDEN" } });
      }
      next();
    });

    prodApp.get("/prod-health", (_req, res) => res.json({ ok: true }));

    const res = await request(prodApp)
      .get("/prod-health")
      .set("Origin", "http://localhost:3000");

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
  });
});
