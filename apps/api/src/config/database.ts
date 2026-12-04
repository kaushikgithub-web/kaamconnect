import { prisma } from "../lib/prisma";
import { logger } from "./logger";
import { env } from "./env";

/**
 * Sanitizes a PostgreSQL connection URI by masking credentials.
 */
export function sanitizeDatabaseUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.password) {
      parsed.password = "****";
    }
    return parsed.toString();
  } catch {
    return url.replace(/(:\/\/)([^:]+):([^@]+)@/, "$1$2:****@");
  }
}

export interface DatabaseHealthResult {
  connected: boolean;
  latencyMs: number;
  error?: string;
}

/**
 * Explicitly connects to the PostgreSQL database with timing and structured logging.
 * Returns true if successfully connected, false otherwise.
 */
export async function connectDatabase(): Promise<boolean> {
  const sanitizedUrl = sanitizeDatabaseUrl(env.DATABASE_URL);
  const start = Date.now();

  try {
    logger.info({ dbUrl: sanitizedUrl }, "[Database] Connecting to PostgreSQL...");
    await prisma.$connect();
    const durationMs = Date.now() - start;
    logger.info({ latencyMs: durationMs }, "[Database] PostgreSQL connected successfully");
    return true;
  } catch (error) {
    const durationMs = Date.now() - start;
    const errorMessage = error instanceof Error ? error.message : "Unknown database connection error";
    // Sanitize any accidental credential leak in the error message
    const sanitizedError = sanitizeDatabaseUrl(errorMessage);

    logger.error(
      { err: sanitizedError, latencyMs: durationMs, dbUrl: sanitizedUrl },
      "[Database] Failed to connect to PostgreSQL"
    );
    return false;
  }
}

/**
 * Gracefully disconnects Prisma client from PostgreSQL.
 */
export async function disconnectDatabase(): Promise<void> {
  try {
    logger.info("[Database] Disconnecting from PostgreSQL...");
    await prisma.$disconnect();
    logger.info("[Database] PostgreSQL disconnected cleanly");
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown disconnection error";
    logger.error({ err: sanitizeDatabaseUrl(errorMessage) }, "[Database] Error during PostgreSQL disconnection");
  }
}

/**
 * Non-throwing health check query for operational diagnostics.
 */
export async function checkDatabaseHealth(): Promise<DatabaseHealthResult> {
  const start = Date.now();
  try {
    // Run minimal ping query
    await prisma.$queryRaw`SELECT 1`;
    return {
      connected: true,
      latencyMs: Date.now() - start,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Database ping failed";
    return {
      connected: false,
      latencyMs: Date.now() - start,
      error: sanitizeDatabaseUrl(errorMessage),
    };
  }
}
