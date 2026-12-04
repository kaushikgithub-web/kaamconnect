import https from "node:https";
import dns from "node:dns";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import OpenAI from "openai";
import type {
  createRealtime as CreateRealtimeFn,
  rawSql as RawSqlFn,
} from "@neon/realtime/server";
import { prisma } from "../../lib/prisma";
import { env } from "../../config/env";
import { logger } from "../../config/logger";

try {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
} catch {
  // Ignore if setting DNS servers fails
}

/**
 * Resilient custom fetch for Neon endpoints that bypasses any local DNS router issues.
 */
export async function customFetch(
  url: string | URL | Request,
  init: RequestInit = {}
): Promise<Response> {
  const urlObj = typeof url === "string" ? new URL(url) : url instanceof URL ? url : new URL(url.url);
  const headersRecord: Record<string, string> = {};

  if (init.headers) {
    new Headers(init.headers).forEach((value, key) => {
      headersRecord[key] = value;
    });
  }

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: urlObj.protocol,
        hostname: urlObj.hostname,
        port: urlObj.port || (urlObj.protocol === "https:" ? 443 : 80),
        path: urlObj.pathname + urlObj.search,
        method: init.method || "GET",
        headers: headersRecord,
        lookup: (hostname, opts, cb) => {
          if (typeof opts === "function") {
            cb = opts;
            opts = {};
          }
          dns.resolve4(hostname, (err, addrs) => {
            if (err) return cb(err, "", 4);
            if (opts && (opts as { all?: boolean }).all) {
              return cb(
                null,
                addrs.map((a) => ({ address: a, family: 4 })) as unknown as dns.LookupAddress[]
              );
            }
            return cb(null, addrs[0] || "", 4);
          });
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf-8");
          const responseHeaders = new Headers();
          for (const [key, val] of Object.entries(res.headers)) {
            if (Array.isArray(val)) {
              val.forEach((v) => responseHeaders.append(key, v));
            } else if (val !== undefined) {
              responseHeaders.set(key, val);
            }
          }
          resolve(
            new Response(body, {
              status: res.statusCode || 200,
              statusText: res.statusMessage || "OK",
              headers: responseHeaders,
            })
          );
        });
      }
    );

    req.on("error", reject);
    if (init.body) {
      if (typeof init.body === "string" || Buffer.isBuffer(init.body)) {
        req.write(init.body);
      }
    }
    req.end();
  });
}

export interface NeonServiceStatus {
  service: "postgres" | "object-storage" | "ai-gateway" | "functions" | "realtime" | "auth";
  status: "connected" | "degraded" | "error";
  endpoint?: string;
  details: Record<string, unknown>;
  latencyMs?: number;
  error?: string;
}

async function loadRealtimeModule(): Promise<{
  createRealtime: typeof CreateRealtimeFn;
  rawSql: typeof RawSqlFn;
} | null> {
  try {
    // Standard ESM import (works in Vite / Vitest / tsx)
    const mod = await import("@neon/realtime/server");
    return mod as unknown as {
      createRealtime: typeof CreateRealtimeFn;
      rawSql: typeof RawSqlFn;
    };
  } catch {
    try {
      // Dynamic Function import fallback (works in pure Node CommonJS runtime)
      const dynamicImport = new Function("modulePath", "return import(modulePath)");
      return (await dynamicImport("@neon/realtime/server")) as {
        createRealtime: typeof CreateRealtimeFn;
        rawSql: typeof RawSqlFn;
      };
    } catch (err) {
      logger.warn({ err }, "[NeonService] Unable to dynamically load @neon/realtime/server");
      return null;
    }
  }
}

export class NeonService {
  private s3Client?: S3Client;
  private openaiClient?: OpenAI;

  constructor() {
    this.initStorage();
    this.initAiGateway();
  }

  private initStorage(): void {
    if (env.AWS_ENDPOINT_URL_S3 && env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
      this.s3Client = new S3Client({
        endpoint: env.AWS_ENDPOINT_URL_S3,
        region: env.AWS_REGION || "us-east-2",
        credentials: {
          accessKeyId: env.AWS_ACCESS_KEY_ID,
          secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
        },
        forcePathStyle: true, // Required for Neon Object Storage
      });
    }
  }

  private initAiGateway(): void {
    if (env.NEON_AI_GATEWAY_BASE_URL && env.NEON_AI_GATEWAY_TOKEN) {
      const baseURL = env.NEON_AI_GATEWAY_BASE_URL.endsWith("/v1")
        ? env.NEON_AI_GATEWAY_BASE_URL
        : `${env.NEON_AI_GATEWAY_BASE_URL.replace(/\/+$/, "")}/v1`;

      this.openaiClient = new OpenAI({
        baseURL,
        apiKey: env.NEON_AI_GATEWAY_TOKEN,
        fetch: customFetch as unknown as typeof fetch,
      });
    }
  }

  // ==========================================
  // 1. Lakebase Postgres
  // ==========================================
  async checkPostgres(): Promise<NeonServiceStatus> {
    const start = Date.now();
    try {
      let rows: Array<{ alive: number; db: string; usr: string; ver: string }> = [];
      let usedEndpoint = env.DATABASE_URL;

      try {
        rows = (await prisma.$queryRawUnsafe(
          "SELECT 1 as alive, current_database() as db, current_user as usr, version() as ver"
        )) as Array<{ alive: number; db: string; usr: string; ver: string }>;
      } catch {
        // Fallback to node-postgres (pg) driver
        const dynamicImport = new Function("specifier", "return import(specifier)");
        const { Client } = (await dynamicImport("pg")) as {
          Client: new (opts: Record<string, unknown>) => {
            connect: () => Promise<void>;
            query: (sql: string) => Promise<{
              rows: Array<{ alive: number; db: string; usr: string; ver: string }>;
            }>;
            end: () => Promise<void>;
          };
        };
        const client = new Client({
          connectionString: env.DATABASE_URL_UNPOOLED || env.DATABASE_URL,
          ssl: { rejectUnauthorized: false },
        });
        await client.connect();
        const res = await client.query(
          "SELECT 1 as alive, current_database() as db, current_user as usr, version() as ver"
        );
        rows = res.rows;
        usedEndpoint = env.DATABASE_URL_UNPOOLED || env.DATABASE_URL;
        await client.end();
      }

      const [cityHubCount, userCount, categoryCount] = await Promise.all([
        prisma.cityHub.count().catch(() => 0),
        prisma.user.count().catch(() => 0),
        prisma.serviceCategory.count().catch(() => 0),
      ]);

      const latencyMs = Date.now() - start;
      return {
        service: "postgres",
        status: "connected",
        endpoint: usedEndpoint.replace(/:[^:@]+@/, ":****@"),
        latencyMs,
        details: {
          database: rows[0]?.db,
          currentUser: rows[0]?.usr,
          version: rows[0]?.ver,
          branch: env.NEON_BRANCH || "production",
          branchId: env.NEON_BRANCH_ID,
          tablesCount: {
            cityHubs: cityHubCount,
            users: userCount,
            serviceCategories: categoryCount,
          },
        },
      };
    } catch (err: unknown) {
      const latencyMs = Date.now() - start;
      const errorMessage = err instanceof Error ? err.message : String(err);
      return {
        service: "postgres",
        status: "error",
        latencyMs,
        error: errorMessage,
        details: {},
      };
    }
  }

  // ==========================================
  // 2. Neon Object Storage
  // ==========================================
  async checkStorage(): Promise<NeonServiceStatus> {
    const start = Date.now();
    if (!this.s3Client || !env.AWS_ENDPOINT_URL_S3) {
      return {
        service: "object-storage",
        status: "error",
        error: "S3 Client or AWS_ENDPOINT_URL_S3 not configured",
        details: {},
      };
    }

    const bucket = env.STORAGE_BUCKET_NAME || "assets";
    const testKey = `health-check/probe-${Date.now()}.txt`;
    const testContent = "neon-storage-probe-ok";

    try {
      // 1. Put test object
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: testKey,
          Body: Buffer.from(testContent, "utf-8"),
          ContentType: "text/plain",
        })
      );

      // 2. Read test object back
      const getRes = await this.s3Client.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: testKey,
        })
      );
      const readContent = await getRes.Body?.transformToString();

      // 3. List objects
      const listRes = await this.s3Client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: "health-check/",
          MaxKeys: 10,
        })
      );

      // 4. Delete test object
      await this.s3Client.send(
        new DeleteObjectCommand({
          Bucket: bucket,
          Key: testKey,
        })
      );

      const latencyMs = Date.now() - start;
      return {
        service: "object-storage",
        status: readContent === testContent ? "connected" : "degraded",
        endpoint: env.AWS_ENDPOINT_URL_S3,
        latencyMs,
        details: {
          bucket,
          region: env.AWS_REGION || "us-east-2",
          readWriteVerified: readContent === testContent,
          keyCount: listRes.KeyCount,
        },
      };
    } catch (err: unknown) {
      const latencyMs = Date.now() - start;
      const errorMessage = err instanceof Error ? err.message : String(err);
      return {
        service: "object-storage",
        status: "error",
        endpoint: env.AWS_ENDPOINT_URL_S3,
        latencyMs,
        error: errorMessage,
        details: { bucket },
      };
    }
  }

  // ==========================================
  // 3. Neon AI Gateway
  // ==========================================
  async checkAiGateway(): Promise<NeonServiceStatus> {
    const start = Date.now();
    if (!this.openaiClient || !env.NEON_AI_GATEWAY_BASE_URL) {
      return {
        service: "ai-gateway",
        status: "error",
        error: "AI Gateway client or NEON_AI_GATEWAY_BASE_URL not configured",
        details: {},
      };
    }

    try {
      const modelsList = await this.openaiClient.models.list();
      const models = modelsList.data || [];
      const latencyMs = Date.now() - start;

      return {
        service: "ai-gateway",
        status: "connected",
        endpoint: env.NEON_AI_GATEWAY_BASE_URL,
        latencyMs,
        details: {
          totalModels: models.length,
          sampleModels: models.slice(0, 5).map((m) => m.id),
          firstModel: models[0]?.id,
          note: "Connected to Databricks Unity AI Gateway on Neon branch",
        },
      };
    } catch (err: unknown) {
      const latencyMs = Date.now() - start;
      const errorMessage = err instanceof Error ? err.message : String(err);
      return {
        service: "ai-gateway",
        status: "error",
        endpoint: env.NEON_AI_GATEWAY_BASE_URL,
        latencyMs,
        error: errorMessage,
        details: {},
      };
    }
  }

  // ==========================================
  // 4. Neon Functions
  // ==========================================
  async checkFunctions(): Promise<NeonServiceStatus> {
    const start = Date.now();
    const branchId = env.NEON_BRANCH_ID || "br-aged-base-bepkhqvo";
    const hostSuffix = env.NEON_FUNCTION_HOST_SUFFIX || ".compute.c-9.us-east-2.aws.neon.tech";
    const functionUrl = `https://${branchId}-hello${hostSuffix}/`;

    try {
      const res = await customFetch(functionUrl, {
        method: "GET",
        headers: { Accept: "text/plain" },
      });

      const body = await res.text();
      const latencyMs = Date.now() - start;

      return {
        service: "functions",
        status: res.ok ? "connected" : "degraded",
        endpoint: functionUrl,
        latencyMs,
        details: {
          statusCode: res.status,
          responsePayload: body.trim(),
          functionName: "hello",
        },
      };
    } catch (err: unknown) {
      const latencyMs = Date.now() - start;
      const errorMessage = err instanceof Error ? err.message : String(err);
      return {
        service: "functions",
        status: "error",
        endpoint: functionUrl,
        latencyMs,
        error: errorMessage,
        details: { functionName: "hello" },
      };
    }
  }

  // ==========================================
  // 5. Neon Realtime
  // ==========================================
  async checkRealtime(): Promise<NeonServiceStatus> {
    const start = Date.now();
    if (!env.NEON_REALTIME_SECRET || !env.NEON_REALTIME_URL) {
      return {
        service: "realtime",
        status: "error",
        error: "NEON_REALTIME_SECRET or NEON_REALTIME_URL not configured",
        details: {},
      };
    }

    try {
      const rtMod = await loadRealtimeModule();
      if (!rtMod) {
        throw new Error("Failed to load @neon/realtime module");
      }

      const server = rtMod.createRealtime({
        secret: env.NEON_REALTIME_SECRET,
        db: "neondb",
      });

      // Seal a deterministic raw SQL query
      const sampleQuery = rtMod.rawSql<{ id: string; name_en: string }>(
        "SELECT id, name_en FROM city_hubs WHERE is_active = $1 LIMIT 10",
        [true]
      );

      const sealed = await server.seal({ query: sampleQuery });
      const latencyMs = Date.now() - start;

      return {
        service: "realtime",
        status: "connected",
        endpoint: env.NEON_REALTIME_URL,
        latencyMs,
        details: {
          database: "neondb",
          querySealingVerified: Boolean(sealed),
          sealedTokenType: typeof sealed,
        },
      };
    } catch (err: unknown) {
      const latencyMs = Date.now() - start;
      const errorMessage = err instanceof Error ? err.message : String(err);
      return {
        service: "realtime",
        status: "error",
        endpoint: env.NEON_REALTIME_URL,
        latencyMs,
        error: errorMessage,
        details: {},
      };
    }
  }

  // ==========================================
  // 6. Neon Auth
  // ==========================================
  async checkAuth(): Promise<NeonServiceStatus> {
    const start = Date.now();
    const jwksUrl = env.NEON_AUTH_JWKS_URL;

    if (!jwksUrl) {
      return {
        service: "auth",
        status: "error",
        error: "NEON_AUTH_JWKS_URL not configured",
        details: {},
      };
    }

    try {
      const res = await customFetch(jwksUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
      });

      const body = (await res.json()) as { keys?: Array<Record<string, unknown>> };
      const latencyMs = Date.now() - start;

      return {
        service: "auth",
        status: res.ok && Array.isArray(body?.keys) ? "connected" : "degraded",
        endpoint: env.NEON_AUTH_BASE_URL || jwksUrl,
        latencyMs,
        details: {
          jwksUrl,
          keyCount: body?.keys?.length || 0,
          keyAlgorithms: body?.keys?.map((k) => k.alg || k.kty),
          neonAuthManaged: true,
        },
      };
    } catch (err: unknown) {
      const latencyMs = Date.now() - start;
      const errorMessage = err instanceof Error ? err.message : String(err);
      return {
        service: "auth",
        status: "error",
        endpoint: jwksUrl,
        latencyMs,
        error: errorMessage,
        details: {},
      };
    }
  }

  // ==========================================
  // Test All Services
  // ==========================================
  async testAllServices(): Promise<{
    timestamp: string;
    allConnected: boolean;
    services: NeonServiceStatus[];
  }> {
    const results = await Promise.all([
      this.checkPostgres(),
      this.checkStorage(),
      this.checkAiGateway(),
      this.checkFunctions(),
      this.checkRealtime(),
      this.checkAuth(),
    ]);

    const allConnected = results.every((r) => r.status === "connected");
    return {
      timestamp: new Date().toISOString(),
      allConnected,
      services: results,
    };
  }
}

export const neonService = new NeonService();
