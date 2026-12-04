import { describe, it, expect } from "vitest";
import { neonService } from "../src/services/neon/neon.service";

describe("Neon Cloud Backend Primitives Integration", () => {
  it("1. Lakebase Postgres: should connect and execute queries against PostgreSQL 18 on Neon", async () => {
    const status = await neonService.checkPostgres();
    expect(status.service).toBe("postgres");
    expect(status.status).toBe("connected");
    expect(status.details.database).toBe("neondb");
    expect(status.details.currentUser).toBe("neondb_owner");
    expect(String(status.details.version)).toContain("PostgreSQL 18");
  }, 15000);

  it("2. Neon Object Storage: should write, read, list, and delete test object in assets bucket", async () => {
    const status = await neonService.checkStorage();
    expect(status.service).toBe("object-storage");
    expect(status.status).toBe("connected");
    expect(status.details.bucket).toBe("assets");
    expect(status.details.readWriteVerified).toBe(true);
  }, 15000);

  it("3. Neon AI Gateway: should authenticate with Databricks Unity AI Gateway and list models", async () => {
    const status = await neonService.checkAiGateway();
    expect(status.service).toBe("ai-gateway");
    expect(status.status).toBe("connected");
    expect(typeof status.details.totalModels).toBe("number");
    expect(Number(status.details.totalModels)).toBeGreaterThan(0);
  }, 15000);

  it("4. Neon Functions: should invoke deployed hello function and receive 200 OK", async () => {
    const status = await neonService.checkFunctions();
    expect(status.service).toBe("functions");
    expect(status.status).toBe("connected");
    expect(status.details.statusCode).toBe(200);
    expect(status.details.responsePayload).toContain("Hello from Neon Functions");
  }, 15000);

  it("5. Neon Realtime: should create Realtime server and seal a deterministic SQL query", async () => {
    const status = await neonService.checkRealtime();
    if (status.status !== "connected") {
      console.error("Realtime check failed with error:", status.error);
    }
    expect(status.service).toBe("realtime");
    expect(status.status).toBe("connected");
    expect(status.details.querySealingVerified).toBe(true);
  }, 15000);

  it("6. Neon Auth: should fetch and verify Managed Better Auth JWKS keys", async () => {
    const status = await neonService.checkAuth();
    expect(status.service).toBe("auth");
    expect(status.status).toBe("connected");
    expect(Number(status.details.keyCount)).toBeGreaterThan(0);
  }, 15000);

  it("7. Full End-to-End Test: allConnected must be true across all 6 services", async () => {
    const report = await neonService.testAllServices();
    expect(report.allConnected).toBe(true);
    expect(report.services).toHaveLength(6);
    for (const s of report.services) {
      expect(s.status).toBe("connected");
    }
  }, 30000);
});
