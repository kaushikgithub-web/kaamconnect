import crypto from "crypto";
import serialize from "canonicalize";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";

export interface AuditActor {
  userId: string;
  role?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AuditTarget {
  entityType: string;
  entityId: string;
}

export interface AppendAdminAuditParams {
  adminUserId: string;
  actorRole?: string;
  actionType: string;
  targetEntityType: string;
  targetEntityId: string;
  description: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  diffSnapshot?: Record<string, unknown> | null;
  metadata?: Record<string, unknown>;
}

export interface AppendAdminAuditResult {
  sequenceNumber: bigint;
  prevHash: string;
  recordHash: string;
  logId: string;
  createdAt: Date;
  canonicalPayload: string;
}

/**
 * RFC 8785 JSON Canonicalization Scheme (JCS) serializer for audit payloads.
 */
export function canonicalizeAuditPayload(payload: Record<string, unknown>): string {
  const canonical = serialize(payload);
  if (!canonical) {
    throw new AppError("Failed to canonicalize audit payload", 500, "AUDIT_SERIALIZATION_ERROR");
  }
  return canonical;
}

/**
 * Compute SHA-256(prevHash + ":" + canonicalPayload) in lowercase hex.
 */
export function computeAuditRecordHash(prevHash: string, canonicalPayload: string): string {
  return crypto
    .createHash("sha256")
    .update(`${prevHash}:${canonicalPayload}`, "utf8")
    .digest("hex");
}

const MAX_AUDIT_APPEND_ATTEMPTS = 3;

function isAuditChainForkError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { code?: string; message?: string; meta?: { code?: string; message?: string } };
  const pgCode = anyErr.meta?.code;
  const msg = anyErr.meta?.message || anyErr.message || "";

  if (!msg.includes("Audit chain fork detected:")) {
    return false;
  }

  // If Prisma P2010 metadata includes PostgreSQL SQLSTATE, require P0001 (RAISE EXCEPTION)
  if (pgCode !== undefined && pgCode !== "P0001") {
    return false;
  }

  return true;
}

/**
 * Append an immutable, hash-chained audit record via `kaamconnect_append_audit_log`.
 * Must be called inside an existing Prisma transaction (`tx`) to guarantee atomicity
 * with the audited state change, or runs in its own transaction if `tx` is omitted.
 */
export async function appendAdminAuditLog(
  params: AppendAdminAuditParams,
  tx?: Prisma.TransactionClient
): Promise<AppendAdminAuditResult> {
  const attemptAppend = async (client: Prisma.TransactionClient): Promise<AppendAdminAuditResult> => {
    const headRows = await client.$queryRaw<
      Array<{ sequenceNumber: bigint; recordHash: string }>
    >`
      SELECT "sequenceNumber", "recordHash"
      FROM public."audit_chain_head"
      WHERE "id" = 1
    `;

    if (!headRows || headRows.length === 0) {
      throw new AppError(
        "Audit chain head is not initialized",
        500,
        "AUDIT_CHAIN_UNINITIALIZED"
      );
    }

    const currSeq = BigInt(headRows[0].sequenceNumber);
    const prevHash = headRows[0].recordHash;
    const nextSeq = currSeq + 1n;
    const eventId = crypto.randomUUID();
    const timestamp = new Date().toISOString();

    const ipAddress = params.ipAddress ?? null;
    const userAgent = params.userAgent ? params.userAgent.slice(0, 255) : null;

    const actorObj: Record<string, unknown> = {
      userId: params.adminUserId,
    };
    if (params.actorRole) actorObj.role = params.actorRole;
    if (ipAddress !== null) actorObj.ipAddress = ipAddress;
    if (userAgent !== null) actorObj.userAgent = userAgent;

    const relevantMetadata: Record<string, unknown> = {
      description: params.description,
      ...(params.metadata || {}),
    };

    const payloadObject: Record<string, unknown> = {
      eventId,
      sequenceNumber: Number(nextSeq),
      prevHash,
      action: params.actionType,
      actor: actorObj,
      target: {
        entityType: params.targetEntityType,
        entityId: params.targetEntityId,
      },
      timestamp,
      relevantMetadata,
    };

    const canonicalPayload = canonicalizeAuditPayload(payloadObject);
    const recordHash = computeAuditRecordHash(prevHash, canonicalPayload);
    const diffSnapshotJson = params.diffSnapshot ? JSON.stringify(params.diffSnapshot) : null;

    const resultRows = await client.$queryRaw<
      Array<{
        sequence_number: bigint;
        prev_hash: string;
        record_hash: string;
        log_id: string;
        created_at: Date;
      }>
    >`
      SELECT * FROM kaamconnect_append_audit_log(
        ${eventId}::uuid,
        ${params.adminUserId}::uuid,
        ${params.actionType}::varchar(80),
        ${params.targetEntityType}::varchar(50),
        ${params.targetEntityId}::uuid,
        ${params.description}::text,
        ${ipAddress}::varchar(45),
        ${userAgent}::varchar(255),
        ${diffSnapshotJson}::jsonb,
        ${canonicalPayload}::text,
        ${recordHash}::varchar(64),
        ${prevHash}::varchar(64)
      )
    `;

    const row = resultRows[0];
    return {
      sequenceNumber: BigInt(row.sequence_number),
      prevHash: row.prev_hash,
      recordHash: row.record_hash,
      logId: row.log_id,
      createdAt: row.created_at,
      canonicalPayload,
    };
  };

  if (tx) {
    for (let attempt = 1; attempt <= MAX_AUDIT_APPEND_ATTEMPTS; attempt++) {
      const spName = `kc_audit_sp_${attempt}`;
      await tx.$executeRawUnsafe(`SAVEPOINT ${spName}`);
      try {
        const result = await attemptAppend(tx);
        await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${spName}`);
        return result;
      } catch (err) {
        if (isAuditChainForkError(err) && attempt < MAX_AUDIT_APPEND_ATTEMPTS) {
          await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${spName}`);
          await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${spName}`);
          continue;
        }
        throw err;
      }
    }
  }

  for (let attempt = 1; attempt <= MAX_AUDIT_APPEND_ATTEMPTS; attempt++) {
    try {
      return await prisma.$transaction(async (newTx) => attemptAppend(newTx));
    } catch (err) {
      if (isAuditChainForkError(err) && attempt < MAX_AUDIT_APPEND_ATTEMPTS) {
        continue;
      }
      throw err;
    }
  }

  throw new AppError("Audit log append failed after maximum retries", 500, "AUDIT_APPEND_FAILED");
}
