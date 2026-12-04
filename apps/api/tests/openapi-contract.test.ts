import fs from "fs";
import path from "path";
import { PassThrough } from "stream";
import express from "express";
import pino from "pino";
import request from "supertest";
import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { LOG_REDACT_PATHS } from "../src/config/logger";
import { errorMiddleware } from "../src/middleware/error.middleware";
import { buildOpenApiSpec } from "../src/openapi/spec-builder";
import { extractExpressRoutes } from "../src/openapi/route-inspector";

function collectSchemaRefs(node: unknown, out: string[] = []): string[] {
  if (!node || typeof node !== "object") {
    return out;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectSchemaRefs(item, out);
    }
    return out;
  }
  const rec = node as Record<string, unknown>;
  if (typeof rec.$ref === "string") {
    out.push(rec.$ref);
  }
  for (const val of Object.values(rec)) {
    collectSchemaRefs(val, out);
  }
  return out;
}

describe("Batch 2D-K: OpenAPI 3.1 Contract & Error Envelope Verification", () => {
  const specPath = path.resolve(__dirname, "../docs/openapi/openapi.v1.json");

  it("matches every live Express route with zero missing or hallucinated endpoints", () => {
    expect(fs.existsSync(specPath)).toBe(true);
    const committedSpec = JSON.parse(fs.readFileSync(specPath, "utf8"));
    const app = createApp();
    const generatedSpec = buildOpenApiSpec(app);

    // Exact spec equality prevents route/spec drift after edits
    expect(committedSpec).toEqual(generatedSpec);
    expect(committedSpec.openapi).toBe("3.1.0");

    const mounted = extractExpressRoutes(app);
    const mountedKeys = new Set(mounted.map((r) => `${r.method} ${r.openApiPath}`));

    const documentedKeys = new Set<string>();
    for (const [p, ops] of Object.entries(
      committedSpec.paths as Record<string, Record<string, unknown>>
    )) {
      for (const method of Object.keys(ops)) {
        documentedKeys.add(`${method.toUpperCase()} ${p}`);
      }
    }

    const missingInSpec = [...mountedKeys].filter((k) => !documentedKeys.has(k));
    const extraInSpec = [...documentedKeys].filter((k) => !mountedKeys.has(k));
    expect(missingInSpec).toEqual([]);
    expect(extraInSpec).toEqual([]);
    expect(mountedKeys.size).toBeGreaterThanOrEqual(300);
  });

  it("resolves all internal OpenAPI $ref pointers cleanly and excludes sensitive schema fields", () => {
    const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
    const refs = collectSchemaRefs(spec);

    for (const ref of refs) {
      expect(ref.startsWith("#/components/")).toBe(true);
      const parts = ref.replace(/^#\//, "").split("/");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let cursor: any = spec;
      for (const part of parts) {
        cursor = cursor?.[part];
      }
      expect(cursor).toBeDefined();
    }

    const sensitiveSchemaProps = [
      "passwordHash",
      "otpHash",
      "startOtpHash",
      "endOtpHash",
      "gatewayToken",
      "bankAccountNumber",
      "storageKey",
    ];
    for (const schemaName of [
      "AuthSessionResponse",
      "IdentityContextResponse",
      "CustomerProfileResponse",
    ]) {
      const schemaText = JSON.stringify(spec.components.schemas[schemaName]);
      for (const forbidden of sensitiveSchemaProps) {
        expect(schemaText).not.toContain(`"${forbidden}"`);
      }
    }
  });

  it("sanitizes PrismaClientKnownRequestError responses without leaking SQL or schema details", async () => {
    const testApp = express();
    testApp.get("/p2002", () => {
      throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed on (`secret_col`)", {
        code: "P2002",
        clientVersion: "6.4.1",
      });
    });
    testApp.get("/p2025", () => {
      throw new Prisma.PrismaClientKnownRequestError("Record to update not found.", {
        code: "P2025",
        clientVersion: "6.4.1",
      });
    });
    testApp.get("/p2003", () => {
      throw new Prisma.PrismaClientKnownRequestError("Foreign key constraint failed on table bookings", {
        code: "P2003",
        clientVersion: "6.4.1",
      });
    });
    testApp.use(errorMiddleware);

    const r1 = await request(testApp).get("/p2002").expect(409);
    expect(r1.body.success).toBe(false);
    expect(r1.body.error.code).toBe("CONFLICT");
    expect(JSON.stringify(r1.body)).not.toContain("secret_col");

    const r2 = await request(testApp).get("/p2025").expect(404);
    expect(r2.body.error.code).toBe("NOT_FOUND");

    const r3 = await request(testApp).get("/p2003").expect(400);
    expect(r3.body.error.code).toBe("INVALID_REFERENCE");
    expect(JSON.stringify(r3.body)).not.toContain("bookings");
  });

  it("classifies protected routes accurately and never marks Neon diagnostics or protected endpoints as public", () => {
    const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
    const paths = spec.paths as Record<string, Record<string, Record<string, unknown>>>;

    // 1. All /api/v1/neon/* routes must require AdminBearerAuth + ADMIN_AUDIT_READ
    const neonPaths = Object.keys(paths).filter((p) => p.startsWith("/api/v1/neon/"));
    expect(neonPaths).toHaveLength(7);
    for (const p of neonPaths) {
      const op = paths[p].get;
      expect(op["x-persona"]).toBe("ADMIN");
      expect(op.security).toEqual([{ AdminBearerAuth: [] }]);
      expect(op["x-required-permission"]).toBe("ADMIN_AUDIT_READ");
    }

    // 2. Customer, Devices, Protected Auth, and Protected Admin routes never carry empty security
    for (const [p, ops] of Object.entries(paths)) {
      for (const op of Object.values(ops)) {
        if (p.startsWith("/api/v1/customers/")) {
          expect(op["x-persona"]).toBe("CUSTOMER");
          expect(op.security).toEqual([{ CustomerOrPartnerBearerAuth: [] }]);
        } else if (p.startsWith("/api/v1/devices")) {
          expect(op["x-persona"]).toBe("SHARED_AUTH");
          expect(op.security).toEqual([{ CustomerOrPartnerBearerAuth: [] }]);
        } else if (
          p.startsWith("/api/v1/admin/") &&
          ![
            "/api/v1/admin/auth/invitation/accept",
            "/api/v1/admin/auth/complete-mfa",
            "/api/v1/admin/auth/login-initiate",
            "/api/v1/admin/auth/login-verify-mfa",
            "/api/v1/admin/auth/refresh",
            "/api/v1/admin/auth/logout",
          ].includes(p)
        ) {
          expect(op["x-persona"]).toBe("ADMIN");
          expect(op.security).toEqual([{ AdminBearerAuth: [] }]);
        }
      }
    }

    // 3. Only expected tags appear and all referenced securitySchemes exist
    const declaredTags = new Set((spec.tags as Array<{ name: string }>).map((t) => t.name));
    expect(declaredTags.has("Neon Diagnostics")).toBe(false);
    const declaredSchemes = new Set(Object.keys(spec.components.securitySchemes));

    for (const ops of Object.values(paths)) {
      for (const op of Object.values(ops)) {
        for (const tag of op.tags as string[]) {
          expect(declaredTags.has(tag)).toBe(true);
        }
        for (const secObj of op.security as Array<Record<string, unknown>>) {
          for (const scheme of Object.keys(secObj)) {
            expect(declaredSchemes.has(scheme)).toBe(true);
          }
        }
      }
    }
  });

  it("redacts X-Refresh-Token, X-Mobile-Refresh-Token, cookies, authorization and body refreshToken in Pino logs", () => {
    expect(LOG_REDACT_PATHS).toContain('req.headers["x-refresh-token"]');
    expect(LOG_REDACT_PATHS).toContain('res.headers["x-mobile-refresh-token"]');
    expect(LOG_REDACT_PATHS).toContain('res.headers["set-cookie"]');
    expect(LOG_REDACT_PATHS).toContain("req.body.refreshToken");

    const logged: string[] = [];
    const memStream = new PassThrough();
    memStream.on("data", (d) => logged.push(d.toString("utf8")));

    const appLogger = pino(
      {
        level: "info",
        redact: {
          paths: LOG_REDACT_PATHS,
          censor: "[REDACTED]",
        },
      },
      memStream
    );

    const secretRt = "raw-mobile-refresh-token-secret-123456";
    const secretJwt = "Bearer jwt-access-secret-123456";
    const secretCookie = "kaamconnect_rt_dev=raw-cookie-secret-123456";

    appLogger.info(
      {
        req: {
          headers: {
            authorization: secretJwt,
            cookie: secretCookie,
            "x-refresh-token": secretRt,
          },
          body: { refreshToken: secretRt },
        },
        res: {
          headers: {
            "x-mobile-refresh-token": secretRt,
            "set-cookie": secretCookie,
          },
        },
        refreshToken: secretRt,
      },
      "Audit transport redaction test"
    );

    const combinedLog = logged.join("");
    expect(combinedLog).not.toContain(secretRt);
    expect(combinedLog).not.toContain(secretJwt);
    expect(combinedLog).not.toContain(secretCookie);
    expect(combinedLog).toContain("[REDACTED]");
  });
});
