import { describe, it, expect } from "vitest";
import request from "supertest";
import { app } from "../src/app";

describe("Health Check Endpoints", () => {
  it("GET /health should return HTTP 200 with valid health payload", async () => {
    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("success", true);
    expect(res.body).toHaveProperty("name", "KaamConnect API");
    expect(res.body).toHaveProperty("status", "healthy");
    expect(res.body).toHaveProperty("environment");
    expect(res.body).toHaveProperty("timestamp");
    expect(typeof res.body.uptime).toBe("number");
  });

  it("GET /api/v1/health should return HTTP 200 with identical health payload", async () => {
    const res = await request(app).get("/api/v1/health");

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("success", true);
    expect(res.body).toHaveProperty("name", "KaamConnect API");
    expect(res.body).toHaveProperty("status", "healthy");
    expect(res.body).toHaveProperty("environment");
    expect(res.body).toHaveProperty("timestamp");
  });

  it("should assign and return an x-request-id header", async () => {
    const res = await request(app).get("/health");

    expect(res.headers["x-request-id"]).toBeDefined();
    expect(typeof res.headers["x-request-id"]).toBe("string");
  });

  it("should preserve client-supplied x-request-id if provided", async () => {
    const customId = "custom-test-req-12345";
    const res = await request(app)
      .get("/health")
      .set("x-request-id", customId);

    expect(res.headers["x-request-id"]).toBe(customId);
  });
});
