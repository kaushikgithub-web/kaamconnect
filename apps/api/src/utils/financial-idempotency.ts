import crypto from "crypto";
import serialize from "canonicalize";
import { Prisma } from "@prisma/client";
import { AppError } from "../types";

export function canonicalRequestHash(payload: unknown): string {
  const canonical = serialize(payload ?? null);
  if (canonical === undefined) {
    throw new AppError("Unable to canonicalize request payload.", 400, "INVALID_REQUEST_PAYLOAD");
  }
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
}

export interface IdempotentExecutionResult<T> {
  replayed: boolean;
  statusCode: number;
  body: T;
}

/**
 * Executes a financial mutation idempotently inside the caller's PostgreSQL transaction.
 * Serializes concurrent calls sharing (scope, actorUserId, idempotencyKey) using a transaction
 * advisory lock so concurrent duplicates never race or double-create records.
 * Reusing an idempotencyKey with a differing requestHash rejects with HTTP 409.
 */
export async function executeFinancialIdempotentOperation<T>(
  tx: Prisma.TransactionClient,
  params: {
    scope: string;
    actorUserId: string;
    idempotencyKey: string;
    requestPayloadForHash: unknown;
    resourceType: string;
    successStatusCode: number;
    run: () => Promise<{ resourceId: string; body: T }>;
  }
): Promise<IdempotentExecutionResult<T>> {
  const lockKey = `${params.scope}:${params.actorUserId}:${params.idempotencyKey}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

  const reqHash = canonicalRequestHash(params.requestPayloadForHash);

  const existing = await tx.financialIdempotencyRecord.findUnique({
    where: {
      scope_actorUserId_idempotencyKey: {
        scope: params.scope,
        actorUserId: params.actorUserId,
        idempotencyKey: params.idempotencyKey,
      },
    },
  });

  if (existing) {
    if (existing.requestHash !== reqHash) {
      throw new AppError(
        "Idempotency key has already been used with a different request payload.",
        409,
        "IDEMPOTENCY_KEY_CONFLICT"
      );
    }

    return {
      replayed: true,
      statusCode: existing.responseStatusCode,
      body: existing.responseBody as T,
    };
  }

  const outcome = await params.run();

  await tx.financialIdempotencyRecord.create({
    data: {
      scope: params.scope,
      actorUserId: params.actorUserId,
      idempotencyKey: params.idempotencyKey,
      requestHash: reqHash,
      resourceType: params.resourceType,
      resourceId: outcome.resourceId,
      responseStatusCode: params.successStatusCode,
      responseBody: outcome.body as unknown as Prisma.InputJsonValue,
    },
  });

  return {
    replayed: false,
    statusCode: params.successStatusCode,
    body: outcome.body,
  };
}
