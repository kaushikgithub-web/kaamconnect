import crypto from "crypto";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "../src/lib/prisma";
import {
  appendAdminAuditLog,
  canonicalizeAuditPayload,
  computeAuditRecordHash,
} from "../src/services/admin-audit.service";

describe("Admin Audit RFC 8785 (JCS) Canonicalization & Hash Chain", () => {
  it("should produce identical canonical JSON regardless of object key insertion order", () => {
    const payloadA = {
      timestamp: "2026-11-25T12:00:00.000Z",
      action: "ADMIN_LOGIN_SUCCESS",
      sequenceNumber: 1,
      actor: {
        userId: "11111111-1111-7111-8111-111111111111",
        role: "SUPER_ADMIN",
        ipAddress: "127.0.0.1",
      },
      target: {
        entityId: "22222222-2222-7222-8222-222222222222",
        entityType: "ADMIN_SESSION",
      },
      prevHash: "0".repeat(64),
      eventId: "33333333-3333-7333-8333-333333333333",
    };

    const payloadB = {
      eventId: "33333333-3333-7333-8333-333333333333",
      prevHash: "0".repeat(64),
      target: {
        entityType: "ADMIN_SESSION",
        entityId: "22222222-2222-7222-8222-222222222222",
      },
      actor: {
        ipAddress: "127.0.0.1",
        role: "SUPER_ADMIN",
        userId: "11111111-1111-7111-8111-111111111111",
      },
      sequenceNumber: 1,
      action: "ADMIN_LOGIN_SUCCESS",
      timestamp: "2026-11-25T12:00:00.000Z",
    };

    const canonicalA = canonicalizeAuditPayload(payloadA);
    const canonicalB = canonicalizeAuditPayload(payloadB);

    expect(canonicalA).toBe(canonicalB);
    expect(canonicalA).not.toContain("\n");
    // Top-level keys sorted lexicographically: action, actor, eventId, prevHash, sequenceNumber, target, timestamp
    expect(canonicalA.startsWith('{"action":"ADMIN_LOGIN_SUCCESS","actor":{')).toBe(true);
  });

  it("should compute lowercase 64-char hex SHA-256 of prevHash + ':' + canonicalPayload", () => {
    const prevHash = "a".repeat(64);
    const canonicalPayload = canonicalizeAuditPayload({
      eventId: "33333333-3333-7333-8333-333333333333",
      sequenceNumber: 2,
      prevHash,
    });

    const hash = computeAuditRecordHash(prevHash, canonicalPayload);
    const expected = crypto
      .createHash("sha256")
      .update(`${prevHash}:${canonicalPayload}`, "utf8")
      .digest("hex");

    expect(hash).toBe(expected);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("should produce different hashes if any single character of payload or prevHash changes", () => {
    const prevHash = "b".repeat(64);
    const c1 = canonicalizeAuditPayload({ sequenceNumber: 1, action: "A" });
    const c2 = canonicalizeAuditPayload({ sequenceNumber: 1, action: "B" });

    expect(computeAuditRecordHash(prevHash, c1)).not.toBe(
      computeAuditRecordHash(prevHash, c2)
    );
    expect(computeAuditRecordHash(prevHash, c1)).not.toBe(
      computeAuditRecordHash("c".repeat(64), c1)
    );
  });

  it("should satisfy RFC 8785 (JCS) edge cases for numbers, Unicode, escaping, and nested arrays/objects", () => {
    // RFC 8785 Section 3.2.2 / Appendix B vectors:
    // - Key sorting at all nested depths, preserving array element order
    // - -0 serialized as 0, 1.50 serialized as 1.5
    // - Minimal escaping for quotes/backslashes/control chars, raw UTF-8 for Unicode
    const vector = {
      z: [
        { b: 2, a: 1 },
        { d: -0, c: 1.5 },
      ],
      unicode: "नमस्ते € café",
      escaped: 'quote"slash\\newline\n',
      numbers: [1e2, 0.0, -0],
    };

    const canonical = canonicalizeAuditPayload(vector);
    expect(canonical).toBe(
      '{"escaped":"quote\\"slash\\\\newline\\n","numbers":[100,0,0],"unicode":"नमस्ते € café","z":[{"a":1,"b":2},{"c":1.5,"d":0}]}'
    );
  });

  describe("appendAdminAuditLog Bounded Retry & Error Classification", () => {
    beforeEach(() => {
      vi.restoreAllMocks();
    });

    it("does not retry non-fork permission errors (42501)", async () => {
      let calls = 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => fn(prisma));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      vi.spyOn(prisma, "$queryRaw").mockImplementation(async (strings: any) => {
        const sql = Array.isArray(strings) ? strings.join(" ") : String(strings);
        if (sql.includes("audit_chain_head")) {
          return [{ sequenceNumber: 0n, recordHash: "0".repeat(64) }];
        }
        calls++;
        throw Object.assign(new Error("ERROR: permission denied for table audit_chain_head"), {
          code: "P2010",
          meta: { code: "42501", message: "permission denied for table audit_chain_head" },
        });
      });

      await expect(
        appendAdminAuditLog({
          adminUserId: "11111111-1111-7111-8111-111111111111",
          actionType: "TEST",
          targetEntityType: "ADMIN_PROFILE",
          targetEntityId: "22222222-2222-7222-8222-222222222222",
          description: "Permission error test",
        })
      ).rejects.toThrow(/permission denied/);

      expect(calls).toBe(1);
    });

    it("does not retry unrelated database errors", async () => {
      let calls = 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => fn(prisma));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      vi.spyOn(prisma, "$queryRaw").mockImplementation(async (strings: any) => {
        const sql = Array.isArray(strings) ? strings.join(" ") : String(strings);
        if (sql.includes("audit_chain_head")) {
          return [{ sequenceNumber: 0n, recordHash: "0".repeat(64) }];
        }
        calls++;
        throw new Error("Connection terminated unexpectedly");
      });

      await expect(
        appendAdminAuditLog({
          adminUserId: "11111111-1111-7111-8111-111111111111",
          actionType: "TEST",
          targetEntityType: "ADMIN_PROFILE",
          targetEntityId: "22222222-2222-7222-8222-222222222222",
          description: "Unrelated error test",
        })
      ).rejects.toThrow(/Connection terminated/);

      expect(calls).toBe(1);
    });

    it("retries fork errors up to 3 attempts and propagates error on exhaustion", async () => {
      let calls = 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => fn(prisma));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      vi.spyOn(prisma, "$queryRaw").mockImplementation(async (strings: any) => {
        const sql = Array.isArray(strings) ? strings.join(" ") : String(strings);
        if (sql.includes("audit_chain_head")) {
          return [{ sequenceNumber: 0n, recordHash: "0".repeat(64) }];
        }
        calls++;
        throw Object.assign(
          new Error("Audit chain fork detected: expected prevHash abc does not match locked chain head def"),
          {
            code: "P2010",
            meta: {
              code: "P0001",
              message: "Audit chain fork detected: expected prevHash abc does not match locked chain head def",
            },
          }
        );
      });

      await expect(
        appendAdminAuditLog({
          adminUserId: "11111111-1111-7111-8111-111111111111",
          actionType: "TEST",
          targetEntityType: "ADMIN_PROFILE",
          targetEntityId: "22222222-2222-7222-8222-222222222222",
          description: "Retry exhaustion test",
        })
      ).rejects.toThrow(/Audit chain fork detected/);

      expect(calls).toBe(3);
    });
  });
});
