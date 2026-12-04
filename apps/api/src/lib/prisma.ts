import { PrismaClient } from "@prisma/client";
import { logger } from "../config/logger";
import { env } from "../config/env";

declare global {
  // eslint-disable-next-line no-var
  var prismaGlobal: PrismaClient | undefined;
}

function createPrismaClient(): PrismaClient {
  const client = new PrismaClient({
    log:
      env.LOG_LEVEL === "debug" || env.LOG_LEVEL === "trace"
        ? [
            { emit: "event", level: "query" },
            { emit: "event", level: "error" },
            { emit: "event", level: "info" },
            { emit: "event", level: "warn" },
          ]
        : [{ emit: "event", level: "error" }],
  });

  // Attach structured logger to Prisma events
  client.$on("error", (e) => {
    logger.error({ err: e.message, target: e.target }, "[Prisma] Database error");
  });

  if (env.LOG_LEVEL === "debug" || env.LOG_LEVEL === "trace") {
    client.$on("query", (e) => {
      logger.debug(
        { query: e.query, durationMs: e.duration },
        "[Prisma] Database query executed"
      );
    });
  }

  return client;
}

export const prisma = globalThis.prismaGlobal ?? createPrismaClient();

if (env.NODE_ENV !== "production") {
  globalThis.prismaGlobal = prisma;
}
