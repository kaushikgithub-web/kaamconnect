import { describe, it, expect } from "vitest";
import request from "supertest";
import { app } from "../src/app";

describe("404 Not Found Middleware", () => {
  it("should return HTTP 404 for unknown root route", async () => {
    const res = await request(app).get("/non-existent-route-xyz");

    expect(res.status).toBe(404);
    expect(res.body).toHaveProperty("success", false);
    expect(res.body.error).toHaveProperty("code", "NOT_FOUND");
    expect(res.body.error.message).toContain("non-existent-route-xyz");
    expect(res.body).toHaveProperty("timestamp");
  });

  it("should return HTTP 404 for unknown /api/v1 route", async () => {
    const res = await request(app).get("/api/v1/unknown-service-abc");

    expect(res.status).toBe(404);
    expect(res.body).toHaveProperty("success", false);
    expect(res.body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("should return HTTP 404 for unsupported HTTP method", async () => {
    const res = await request(app).delete("/health");

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});
