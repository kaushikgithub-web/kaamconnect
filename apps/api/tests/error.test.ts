import { describe, it, expect } from "vitest";
import request from "supertest";
import express from "express";
import { z } from "zod";
import { app } from "../src/app";
import { errorMiddleware } from "../src/middleware/error.middleware";
import { AppError } from "../src/types";

describe("Centralized Error Handling", () => {
  it("should return HTTP 400 when invalid JSON is sent", async () => {
    const res = await request(app)
      .post("/health")
      .set("Content-Type", "application/json")
      .send("{ malformed-json: true, }");

    // SyntaxError from express.json is caught by errorMiddleware and returns 400
    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty("success", false);
    expect(res.body.error).toHaveProperty("code", "INVALID_JSON");
  });

  it("should handle custom AppError with specified code and status", async () => {
    const testApp = express();
    testApp.use(express.json());

    testApp.get("/test-app-error", (_req, _res, next) => {
      next(new AppError("Resource locked for maintenance", 423, "RESOURCE_LOCKED", true, { lockId: "LCK-1" }));
    });

    testApp.use(errorMiddleware);

    const res = await request(testApp).get("/test-app-error");

    expect(res.status).toBe(423);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("RESOURCE_LOCKED");
    expect(res.body.error.message).toBe("Resource locked for maintenance");
    expect(res.body.error.details).toEqual({ lockId: "LCK-1" });
  });

  it("should handle Zod validation errors with field details", async () => {
    const testApp = express();
    testApp.use(express.json());

    const bodySchema = z.object({
      phone: z.string().regex(/^[6-9]\d{9}$/, "Invalid Indian mobile number"),
      category: z.string().min(2),
    });

    testApp.post("/test-validation", (req, _res, next) => {
      try {
        bodySchema.parse(req.body);
        _res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    });

    testApp.use(errorMiddleware);

    const res = await request(testApp)
      .post("/test-validation")
      .send({ phone: "123", category: "" });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(Array.isArray(res.body.error.details)).toBe(true);
  });

  it("should catch unhandled exceptions and return HTTP 500 without leaking stack in production", async () => {
    const testApp = express();
    testApp.get("/test-unhandled", () => {
      throw new Error("Unexpected database socket explosion");
    });
    testApp.use(errorMiddleware);

    const res = await request(testApp).get("/test-unhandled");

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("INTERNAL_SERVER_ERROR");
    // Ensure stack trace is not in body.error
    expect(res.body.error.stack).toBeUndefined();
  });
});
