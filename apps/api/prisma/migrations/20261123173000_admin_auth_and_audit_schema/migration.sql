-- =================================================================
-- KaamConnect — Phase 3, Batch 2D-B1 Migration Script
-- Admin Authentication, Authorization & Tamper-Evident Audit Schema
-- Migration: 20261123173000_admin_auth_and_audit_schema
--
-- Requirements & PostgreSQL Version Notes:
--   - Uses built-in core pg_catalog.sha256(bytea) (available natively
--     in PostgreSQL 11+, verified on PostgreSQL 18.7 / Neon Lakebase;
--     zero external pgcrypto extension required on PG >= 11).
--   - Atomic single-transaction migration: quarantine, DDL, constraints,
--     triggers, SECURITY DEFINER stored functions, and privilege grants
--     execute together and roll back cleanly on any failure.
-- =================================================================

-- -----------------------------------------------------------------
-- 1. ENUMERATIONS
-- -----------------------------------------------------------------
CREATE TYPE "AdminRole" AS ENUM ('SUPER_ADMIN', 'ADMIN', 'KYC_REVIEWER', 'OPERATIONS_ADMIN', 'SUPPORT_ADMIN', 'FINANCE_ADMIN');
CREATE TYPE "KycActionType" AS ENUM ('QUEUE_ASSIGNED', 'DOCUMENT_VIEWED', 'PII_UNMASKED', 'ENDORSED_STEP1', 'ENDORSEMENT_REVOKED', 'APPROVED_STEP2', 'REJECTED_STEP2', 'APPROVED_STANDARD', 'REJECTED', 'ACTION_REQUIRED', 'LEGAL_HOLD_APPLIED', 'LEGAL_HOLD_REMOVED');
CREATE TYPE "InvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED');

-- -----------------------------------------------------------------
-- 2. HISTORICAL RECORD QUARANTINE (ATOMIC, IDEMPOTENT, NO FAKE HASHES)
-- -----------------------------------------------------------------
-- Pre-existing unchained rows must NEVER have fabricated cryptographic
-- hashes backfilled. They are atomically copied into the explicitly
-- unverified archive table "legacy_admin_activity_logs", verified present,
-- and removed from "admin_activity_logs" within this transaction.
-- Re-running against an existing archive preserves prior records without
-- overwriting or duplicating rows (ON CONFLICT DO NOTHING).
CREATE TABLE IF NOT EXISTS "legacy_admin_activity_logs" (
    "id" UUID NOT NULL,
    "adminUserId" UUID NOT NULL,
    "actionType" VARCHAR(80) NOT NULL,
    "targetEntityType" VARCHAR(50) NOT NULL,
    "targetEntityId" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "ipAddress" VARCHAR(45),
    "diffSnapshot" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL,
    "archivedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verificationStatus" VARCHAR(40) NOT NULL DEFAULT 'HISTORICAL_UNVERIFIED',

    CONSTRAINT "legacy_admin_activity_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_legacy_status_unverified" CHECK ("verificationStatus" = 'HISTORICAL_UNVERIFIED')
);

CREATE INDEX IF NOT EXISTS "legacy_admin_activity_logs_createdAt_idx" ON "legacy_admin_activity_logs"("createdAt" DESC);

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = current_schema() AND table_name = 'admin_activity_logs'
    ) THEN
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'admin_activity_logs' AND column_name = 'canonicalPayload'
        ) THEN
            -- Copy legacy rows idempotently (never overwrites or duplicates existing archive rows)
            INSERT INTO "legacy_admin_activity_logs" (
                "id", "adminUserId", "actionType", "targetEntityType", "targetEntityId",
                "description", "ipAddress", "diffSnapshot", "createdAt", "verificationStatus"
            )
            SELECT
                "id", "adminUserId", "actionType", "targetEntityType", "targetEntityId",
                "description", "ipAddress", "diffSnapshot", "createdAt", 'HISTORICAL_UNVERIFIED'
            FROM "admin_activity_logs"
            ON CONFLICT ("id") DO NOTHING;

            -- Delete ONLY rows confirmed archived in legacy_admin_activity_logs
            DELETE FROM "admin_activity_logs" a
            WHERE EXISTS (
                SELECT 1 FROM "legacy_admin_activity_logs" l WHERE l."id" = a."id"
            );

            IF EXISTS (SELECT 1 FROM "admin_activity_logs") THEN
                RAISE EXCEPTION 'Migration safety abort: admin_activity_logs still contains unmigrated legacy rows';
            END IF;
        END IF;
    END IF;
END $$;

-- -----------------------------------------------------------------
-- 3. AUDIT CHAIN HEAD (SINGLETON AUTHORITATIVE SEQUENCE ALLOCATOR)
-- -----------------------------------------------------------------
CREATE TABLE "audit_chain_head" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "sequenceNumber" BIGINT NOT NULL DEFAULT 0,
    "recordHash" VARCHAR(64) NOT NULL,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_chain_head_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_audit_chain_head_singleton" CHECK ("id" = 1),
    CONSTRAINT "chk_audit_chain_head_seq" CHECK ("sequenceNumber" >= 0),
    CONSTRAINT "chk_audit_chain_head_hash_hex" CHECK ("recordHash" ~ '^[0-9a-f]{64}$')
);

-- Initialize Genesis Anchor using the IDENTICAL canonical payload & SHA-256 contract:
-- recordHash = SHA-256(prevHash || ":" || canonicalPayload) in UTF-8, lowercase hex
DO $$
DECLARE
    v_genesis_prev_hash CONSTANT VARCHAR(64) := '0000000000000000000000000000000000000000000000000000000000000000';
    v_genesis_payload CONSTANT TEXT := '{"action":"SYSTEM_GENESIS","actor":{"email":"system@kaamconnect.internal","ipAddress":null,"role":"SYSTEM","userAgent":"postgres-migration","userId":"00000000-0000-0000-0000-000000000000"},"eventId":"00000000-0000-7000-8000-000000000000","prevHash":"0000000000000000000000000000000000000000000000000000000000000000","relevantMetadata":{"description":"KaamConnect Audit Hash Chain Genesis Anchor","diffSnapshot":null,"justification":"Initial system deployment genesis anchor"},"sequenceNumber":"0","target":{"entityId":"00000000-0000-0000-0000-000000000000","entityType":"SYSTEM"},"timestamp":"2026-11-23T00:00:00.000Z"}';
    v_genesis_record_hash VARCHAR(64);
BEGIN
    v_genesis_record_hash := pg_catalog.lower(
        pg_catalog.encode(
            pg_catalog.sha256(pg_catalog.convert_to(v_genesis_prev_hash || ':' || v_genesis_payload, 'UTF8')),
            'hex'
        )
    );

    INSERT INTO "audit_chain_head" ("id", "sequenceNumber", "recordHash", "updatedAt")
    VALUES (1, 0, v_genesis_record_hash, CURRENT_TIMESTAMP)
    ON CONFLICT ("id") DO NOTHING;
END $$;

-- -----------------------------------------------------------------
-- 4. ENHANCE ADMIN ACTIVITY LOGS (TAMPER-EVIDENT HASH CHAIN)
-- -----------------------------------------------------------------
-- No independent autoincrement, no zero-hash defaults, no nullable chain fields.
ALTER TABLE "admin_activity_logs"
    ADD COLUMN "sequenceNumber" BIGINT NOT NULL,
    ADD COLUMN "prevHash" VARCHAR(64) NOT NULL,
    ADD COLUMN "recordHash" VARCHAR(64) NOT NULL,
    ADD COLUMN "canonicalPayload" TEXT NOT NULL,
    ADD COLUMN "userAgent" VARCHAR(255),
    ADD CONSTRAINT "chk_audit_seq_positive" CHECK ("sequenceNumber" >= 1),
    ADD CONSTRAINT "chk_audit_prev_hash_hex" CHECK ("prevHash" ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT "chk_audit_record_hash_hex" CHECK ("recordHash" ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT "chk_audit_payload_nonempty" CHECK (length(trim("canonicalPayload")) > 0);

CREATE UNIQUE INDEX "admin_activity_logs_sequenceNumber_key" ON "admin_activity_logs"("sequenceNumber");
CREATE UNIQUE INDEX "admin_activity_logs_recordHash_key" ON "admin_activity_logs"("recordHash");
CREATE INDEX "admin_activity_logs_sequenceNumber_idx" ON "admin_activity_logs"("sequenceNumber");
CREATE INDEX "admin_activity_logs_recordHash_idx" ON "admin_activity_logs"("recordHash");

-- -----------------------------------------------------------------
-- 5. ADMIN PROFILES
-- -----------------------------------------------------------------
CREATE TABLE "admin_profiles" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "AdminRole" NOT NULL DEFAULT 'SUPPORT_ADMIN',
    "employeeId" VARCHAR(50) NOT NULL,
    "department" VARCHAR(100) NOT NULL,
    "isTotpEnabled" BOOLEAN NOT NULL DEFAULT false,
    "totpSecretEncrypted" TEXT,
    "totpAuthTag" VARCHAR(64),
    "totpIv" VARCHAR(64),
    "totpKeyVersion" VARCHAR(50),
    "twoFactorEnrolledAt" TIMESTAMPTZ(6),
    "lastTotpStep" BIGINT,
    "isWebAuthnEnabled" BOOLEAN NOT NULL DEFAULT false,
    "failedMfaAttempts" INTEGER NOT NULL DEFAULT 0,
    "mfaLockoutUntil" TIMESTAMPTZ(6),
    "canUnmaskPii" BOOLEAN NOT NULL DEFAULT false,
    "maxReviewsPerHour" INTEGER NOT NULL DEFAULT 25,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "admin_profiles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "admin_profiles_userId_key" ON "admin_profiles"("userId");
CREATE UNIQUE INDEX "admin_profiles_employeeId_key" ON "admin_profiles"("employeeId");
CREATE INDEX "admin_profiles_role_idx" ON "admin_profiles"("role");
CREATE INDEX "admin_profiles_employeeId_idx" ON "admin_profiles"("employeeId");

-- -----------------------------------------------------------------
-- 6. ADMIN WEBAUTHN CREDENTIALS (AAL3 TARGET)
-- -----------------------------------------------------------------
CREATE TABLE "admin_webauthn_credentials" (
    "id" UUID NOT NULL,
    "adminProfileId" UUID NOT NULL,
    "credentialId" VARCHAR(255) NOT NULL,
    "publicKey" BYTEA NOT NULL,
    "counter" BIGINT NOT NULL DEFAULT 0,
    "transports" VARCHAR(100),
    "aaguid" VARCHAR(36),
    "nickname" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ(6),

    CONSTRAINT "admin_webauthn_credentials_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "admin_webauthn_credentials_credentialId_key" ON "admin_webauthn_credentials"("credentialId");
CREATE INDEX "admin_webauthn_credentials_adminProfileId_idx" ON "admin_webauthn_credentials"("adminProfileId");

-- -----------------------------------------------------------------
-- 7. ADMIN RECOVERY CODES (ARGON2ID HASHES)
-- -----------------------------------------------------------------
CREATE TABLE "admin_recovery_codes" (
    "id" UUID NOT NULL,
    "adminProfileId" UUID NOT NULL,
    "codeHash" VARCHAR(255) NOT NULL,
    "usedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_recovery_codes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_recovery_used_timing" CHECK ("usedAt" IS NULL OR "usedAt" >= "createdAt")
);

CREATE UNIQUE INDEX "admin_recovery_codes_adminProfileId_codeHash_key" ON "admin_recovery_codes"("adminProfileId", "codeHash");
CREATE INDEX "admin_recovery_codes_adminProfileId_usedAt_idx" ON "admin_recovery_codes"("adminProfileId", "usedAt");

-- -----------------------------------------------------------------
-- 8. ADMIN SESSIONS (ACTIVE SESSION TRACKING & FAMILY ROTATION)
-- -----------------------------------------------------------------
CREATE TABLE "admin_sessions" (
    "id" UUID NOT NULL,
    "adminProfileId" UUID NOT NULL,
    "refreshTokenHash" VARCHAR(128) NOT NULL,
    "familyId" UUID NOT NULL,
    "ipAddress" VARCHAR(45),
    "userAgent" VARCHAR(255),
    "deviceFingerprint" VARCHAR(128),
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "isRevoked" BOOLEAN NOT NULL DEFAULT false,
    "revokedAt" TIMESTAMPTZ(6),
    "revocationReason" VARCHAR(100),
    "lastActivityAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "admin_sessions_refreshTokenHash_key" ON "admin_sessions"("refreshTokenHash");
CREATE INDEX "admin_sessions_adminProfileId_isRevoked_expiresAt_idx" ON "admin_sessions"("adminProfileId", "isRevoked", "expiresAt");
CREATE INDEX "admin_sessions_familyId_idx" ON "admin_sessions"("familyId");

-- -----------------------------------------------------------------
-- 9. ADMIN INVITATIONS
-- -----------------------------------------------------------------
-- Note: Resending an invitation strictly revokes the prior row and inserts
-- a brand new row with a fresh 256-bit invitationTokenHash and 48-hour expiry.
CREATE TABLE "admin_invitations" (
    "id" UUID NOT NULL,
    "invitedByAdminId" UUID NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "assignedRole" "AdminRole" NOT NULL,
    "department" VARCHAR(100) NOT NULL,
    "invitationTokenHash" VARCHAR(128) NOT NULL,
    "status" "InvitationStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "acceptedAt" TIMESTAMPTZ(6),
    "isRevoked" BOOLEAN NOT NULL DEFAULT false,
    "revokedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_invitations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_invitation_pending_state" CHECK (
        "status" <> 'PENDING' OR (
            "acceptedAt" IS NULL AND
            "isRevoked" = false
        )
    ),
    CONSTRAINT "chk_invitation_accepted_state" CHECK (
        "status" <> 'ACCEPTED' OR (
            "acceptedAt" IS NOT NULL AND
            "isRevoked" = false AND
            "acceptedAt" <= "expiresAt"
        )
    ),
    CONSTRAINT "chk_invitation_revoked_state" CHECK (
        "status" <> 'REVOKED' OR (
            "revokedAt" IS NOT NULL AND
            "isRevoked" = true
        )
    )
);

CREATE UNIQUE INDEX "admin_invitations_invitationTokenHash_key" ON "admin_invitations"("invitationTokenHash");
CREATE INDEX "admin_invitations_email_status_idx" ON "admin_invitations"("email", "status");
CREATE INDEX "admin_invitations_invitationTokenHash_idx" ON "admin_invitations"("invitationTokenHash");

-- -----------------------------------------------------------------
-- 10. KYC REVIEW ACTIONS (IMMUTABLE DUAL-AUTHORIZATION LEDGER)
-- -----------------------------------------------------------------
CREATE TABLE "kyc_review_actions" (
    "id" UUID NOT NULL,
    "providerId" UUID NOT NULL,
    "stage1ReviewerId" UUID NOT NULL,
    "stage2ApproverId" UUID,
    "stage1ActionId" UUID,
    "action" "KycActionType" NOT NULL,
    "documentId" UUID,
    "serviceId" UUID,
    "rejectionCode" VARCHAR(50),
    "reviewerNotes" TEXT,
    "endorsementExpiresAt" TIMESTAMPTZ(6),
    "ipAddress" VARCHAR(45),
    "userAgent" VARCHAR(255),
    "diffSnapshot" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kyc_review_actions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_kyc_distinct_stages" CHECK (
        "stage2ApproverId" IS NULL OR "stage1ReviewerId" <> "stage2ApproverId"
    ),
    CONSTRAINT "chk_kyc_stage2_approver_and_action" CHECK (
        "action" NOT IN ('APPROVED_STEP2', 'REJECTED_STEP2') OR (
            "stage2ApproverId" IS NOT NULL AND "stage1ActionId" IS NOT NULL
        )
    ),
    CONSTRAINT "chk_kyc_step1_fields" CHECK (
        "action" <> 'ENDORSED_STEP1' OR (
            "stage2ApproverId" IS NULL AND
            "stage1ActionId" IS NULL AND
            "endorsementExpiresAt" IS NOT NULL AND
            "endorsementExpiresAt" > "createdAt"
        )
    ),
    CONSTRAINT "chk_kyc_endorsement_revoked_ref" CHECK (
        "action" <> 'ENDORSEMENT_REVOKED' OR (
            "stage1ActionId" IS NOT NULL AND
            "stage2ApproverId" IS NULL
        )
    )
);

CREATE INDEX "kyc_review_actions_providerId_createdAt_idx" ON "kyc_review_actions"("providerId", "createdAt" DESC);
CREATE INDEX "kyc_review_actions_stage1ReviewerId_createdAt_idx" ON "kyc_review_actions"("stage1ReviewerId", "createdAt" DESC);
CREATE INDEX "kyc_review_actions_stage2ApproverId_createdAt_idx" ON "kyc_review_actions"("stage2ApproverId", "createdAt" DESC);
CREATE INDEX "kyc_review_actions_stage1ActionId_idx" ON "kyc_review_actions"("stage1ActionId");
CREATE INDEX "kyc_review_actions_action_rejectionCode_idx" ON "kyc_review_actions"("action", "rejectionCode");

-- Prevent duplicate Stage 2 decisions on the same Stage 1 endorsement
CREATE UNIQUE INDEX "kyc_review_actions_single_stage2_per_stage1" ON "kyc_review_actions"("stage1ActionId")
WHERE "stage1ActionId" IS NOT NULL AND "action" IN ('APPROVED_STEP2', 'REJECTED_STEP2');

-- -----------------------------------------------------------------
-- 11. FOREIGN KEY CONSTRAINTS
-- -----------------------------------------------------------------
ALTER TABLE "admin_profiles" ADD CONSTRAINT "admin_profiles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "admin_webauthn_credentials" ADD CONSTRAINT "admin_webauthn_credentials_adminProfileId_fkey" FOREIGN KEY ("adminProfileId") REFERENCES "admin_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "admin_recovery_codes" ADD CONSTRAINT "admin_recovery_codes_adminProfileId_fkey" FOREIGN KEY ("adminProfileId") REFERENCES "admin_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "admin_sessions" ADD CONSTRAINT "admin_sessions_adminProfileId_fkey" FOREIGN KEY ("adminProfileId") REFERENCES "admin_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "admin_invitations" ADD CONSTRAINT "admin_invitations_invitedByAdminId_fkey" FOREIGN KEY ("invitedByAdminId") REFERENCES "admin_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kyc_review_actions" ADD CONSTRAINT "kyc_review_actions_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "provider_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kyc_review_actions" ADD CONSTRAINT "kyc_review_actions_stage1ReviewerId_fkey" FOREIGN KEY ("stage1ReviewerId") REFERENCES "admin_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kyc_review_actions" ADD CONSTRAINT "kyc_review_actions_stage2ApproverId_fkey" FOREIGN KEY ("stage2ApproverId") REFERENCES "admin_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kyc_review_actions" ADD CONSTRAINT "kyc_review_actions_stage1ActionId_fkey" FOREIGN KEY ("stage1ActionId") REFERENCES "kyc_review_actions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kyc_review_actions" ADD CONSTRAINT "kyc_review_actions_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "provider_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "kyc_review_actions" ADD CONSTRAINT "kyc_review_actions_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "services"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- -----------------------------------------------------------------
-- 12. HARDENED DATABASE TRIGGERS (ALL SCHEMA-QUALIFIED, SECURITY DEFINER)
-- -----------------------------------------------------------------

-- Trigger 1: Legacy Audit Log Quarantine Immutability Guard
CREATE OR REPLACE FUNCTION kaamconnect_enforce_legacy_audit_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'legacy_admin_activity_logs is immutable archival history; UPDATE and DELETE are forbidden';
END;
$$;

DROP TRIGGER IF EXISTS trg_legacy_audit_log_immutable ON "legacy_admin_activity_logs";
CREATE TRIGGER trg_legacy_audit_log_immutable
    BEFORE UPDATE OR DELETE ON "legacy_admin_activity_logs"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_legacy_audit_immutability();

-- Trigger 2: Admin Activity Log Append-Only Immutability Guard
CREATE OR REPLACE FUNCTION kaamconnect_enforce_audit_log_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'admin_activity_logs is strictly append-only and immutable; UPDATE and DELETE are forbidden';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_log_immutable ON "admin_activity_logs";
CREATE TRIGGER trg_audit_log_immutable
    BEFORE UPDATE OR DELETE ON "admin_activity_logs"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_audit_log_immutability();

-- Trigger 3: Defense-in-Depth Hash Verification on Any Insert to admin_activity_logs
CREATE OR REPLACE FUNCTION kaamconnect_enforce_audit_log_hash_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_recomputed VARCHAR(64);
BEGIN
    v_recomputed := pg_catalog.lower(
        pg_catalog.encode(
            pg_catalog.sha256(pg_catalog.convert_to(NEW."prevHash" || ':' || NEW."canonicalPayload", 'UTF8')),
            'hex'
        )
    );

    IF NEW."recordHash" IS DISTINCT FROM v_recomputed THEN
        RAISE EXCEPTION 'Audit integrity violation: recordHash (%) does not equal SHA-256(prevHash:canonicalPayload) (%)',
            NEW."recordHash", v_recomputed;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_log_hash_insert ON "admin_activity_logs";
CREATE TRIGGER trg_audit_log_hash_insert
    BEFORE INSERT ON "admin_activity_logs"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_audit_log_hash_insert();

-- Trigger 4: KYC Review History Append-Only Immutability Guard
CREATE OR REPLACE FUNCTION kaamconnect_enforce_kyc_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'kyc_review_actions is strictly append-only and immutable; UPDATE and DELETE are forbidden';
END;
$$;

DROP TRIGGER IF EXISTS trg_kyc_review_immutable ON "kyc_review_actions";
CREATE TRIGGER trg_kyc_review_immutable
    BEFORE UPDATE OR DELETE ON "kyc_review_actions"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_kyc_immutability();

-- Trigger 5: KYC Review Cross-Table Identity Guard (No Self-Review)
CREATE OR REPLACE FUNCTION kaamconnect_enforce_kyc_no_self_review()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_provider_user_id UUID;
    v_stage1_user_id UUID;
    v_stage2_user_id UUID;
    v_actual_s1_reviewer_id UUID;
    v_actual_s1_user_id UUID;
BEGIN
    SELECT "userId" INTO v_provider_user_id
      FROM public."provider_profiles"
     WHERE "id" = NEW."providerId";

    SELECT "userId" INTO v_stage1_user_id
      FROM public."admin_profiles"
     WHERE "id" = NEW."stage1ReviewerId";

    IF v_provider_user_id IS NOT NULL AND v_stage1_user_id IS NOT NULL AND v_provider_user_id = v_stage1_user_id THEN
        RAISE EXCEPTION 'KYC reviewer cannot review their own provider profile (Stage 1 self-review prohibited)';
    END IF;

    IF NEW."stage2ApproverId" IS NOT NULL THEN
        SELECT "userId" INTO v_stage2_user_id
          FROM public."admin_profiles"
         WHERE "id" = NEW."stage2ApproverId";

        IF v_provider_user_id IS NOT NULL AND v_stage2_user_id IS NOT NULL AND v_provider_user_id = v_stage2_user_id THEN
            RAISE EXCEPTION 'KYC approver cannot approve their own provider profile (Stage 2 self-review prohibited)';
        END IF;
    END IF;

    IF NEW."stage1ActionId" IS NOT NULL THEN
        SELECT k."stage1ReviewerId", ap."userId"
          INTO v_actual_s1_reviewer_id, v_actual_s1_user_id
          FROM public."kyc_review_actions" k
          JOIN public."admin_profiles" ap ON ap."id" = k."stage1ReviewerId"
         WHERE k."id" = NEW."stage1ActionId";

        IF v_provider_user_id IS NOT NULL AND v_actual_s1_user_id IS NOT NULL AND v_provider_user_id = v_actual_s1_user_id THEN
            RAISE EXCEPTION 'Referenced Stage 1 endorsement reviewer matches target provider identity';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_kyc_review_no_self_review ON "kyc_review_actions";
CREATE TRIGGER trg_kyc_review_no_self_review
    BEFORE INSERT OR UPDATE ON "kyc_review_actions"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_kyc_no_self_review();

-- Trigger 6: KYC Stage 2 Endorsement Integrity, Anti-Spoofing & Expiry/Revocation Guard
CREATE OR REPLACE FUNCTION kaamconnect_enforce_kyc_endorsement_validity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_s1 RECORD;
BEGIN
    IF NEW."action" IN ('APPROVED_STEP2', 'REJECTED_STEP2') THEN
        IF NEW."stage1ActionId" IS NULL THEN
            RAISE EXCEPTION 'Stage 2 review action requires a valid stage1ActionId';
        END IF;

        -- Lock Stage 1 record to prevent concurrent conflicting Stage 2 / revocation mutations
        SELECT "id", "action"::text AS s1_action, "providerId", "stage1ReviewerId",
               "endorsementExpiresAt", "createdAt"
          INTO v_s1
          FROM public."kyc_review_actions"
         WHERE "id" = NEW."stage1ActionId"
           FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Referenced Stage 1 review action % does not exist', NEW."stage1ActionId";
        END IF;

        IF v_s1.s1_action <> 'ENDORSED_STEP1' THEN
            RAISE EXCEPTION 'Referenced Stage 1 action % must be of type ENDORSED_STEP1 (found %)',
                NEW."stage1ActionId", v_s1.s1_action;
        END IF;

        IF v_s1."providerId" <> NEW."providerId" THEN
            RAISE EXCEPTION 'Referenced Stage 1 endorsement provider mismatch (expected %, found %)',
                NEW."providerId", v_s1."providerId";
        END IF;

        -- Anti-Spoofing: prevent bypass via copied/falsified stage1ReviewerId
        IF NEW."stage1ReviewerId" IS DISTINCT FROM v_s1."stage1ReviewerId" THEN
            RAISE EXCEPTION 'KYC anti-spoofing violation: stage1ReviewerId (%) does not match actual Stage 1 endorsement reviewer (%)',
                NEW."stage1ReviewerId", v_s1."stage1ReviewerId";
        END IF;

        IF NEW."stage2ApproverId" IS NULL OR NEW."stage2ApproverId" = v_s1."stage1ReviewerId" THEN
            RAISE EXCEPTION 'KYC dual-authorization violation: Stage 2 approver (%) cannot equal actual Stage 1 reviewer (%)',
                NEW."stage2ApproverId", v_s1."stage1ReviewerId";
        END IF;

        IF v_s1."endorsementExpiresAt" IS NULL OR v_s1."endorsementExpiresAt" <= pg_catalog.clock_timestamp() THEN
            RAISE EXCEPTION 'Referenced Stage 1 endorsement expired at % and cannot be approved', v_s1."endorsementExpiresAt";
        END IF;

        IF EXISTS (
            SELECT 1 FROM public."kyc_review_actions" k
             WHERE (k."stage1ActionId" = NEW."stage1ActionId" AND k."action" IN ('ENDORSEMENT_REVOKED', 'APPROVED_STEP2', 'REJECTED_STEP2', 'ACTION_REQUIRED', 'REJECTED'))
                OR (k."providerId" = NEW."providerId" AND k."createdAt" > v_s1."createdAt" AND k."action" IN ('ENDORSEMENT_REVOKED', 'ACTION_REQUIRED', 'REJECTED', 'LEGAL_HOLD_APPLIED'))
        ) THEN
            RAISE EXCEPTION 'Referenced Stage 1 endorsement % has been revoked, superseded, or already decided', NEW."stage1ActionId";
        END IF;
    ELSIF NEW."action" = 'ENDORSEMENT_REVOKED' THEN
        IF NEW."stage1ActionId" IS NULL THEN
            RAISE EXCEPTION 'ENDORSEMENT_REVOKED requires a valid stage1ActionId';
        END IF;

        SELECT "id", "action"::text AS s1_action, "providerId"
          INTO v_s1
          FROM public."kyc_review_actions"
         WHERE "id" = NEW."stage1ActionId"
           FOR UPDATE;

        IF NOT FOUND OR v_s1.s1_action <> 'ENDORSED_STEP1' OR v_s1."providerId" <> NEW."providerId" THEN
            RAISE EXCEPTION 'ENDORSEMENT_REVOKED must reference a valid ENDORSED_STEP1 row for the same provider';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_kyc_review_endorsement_validity ON "kyc_review_actions";
CREATE TRIGGER trg_kyc_review_endorsement_validity
    BEFORE INSERT OR UPDATE ON "kyc_review_actions"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_kyc_endorsement_validity();

-- Trigger 7: Admin Invitation Lifecycle, Immutability & Acceptance-Time Expiry Guard
CREATE OR REPLACE FUNCTION kaamconnect_enforce_invitation_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    -- 1. Core attribution & target columns are strictly immutable
    IF NEW."email" <> OLD."email" THEN
        RAISE EXCEPTION 'Invitation email address is immutable';
    END IF;

    IF NEW."assignedRole" <> OLD."assignedRole" THEN
        RAISE EXCEPTION 'Invitation assignedRole is immutable';
    END IF;

    IF NEW."invitedByAdminId" <> OLD."invitedByAdminId" THEN
        RAISE EXCEPTION 'Invitation invitedByAdminId is immutable';
    END IF;

    IF NEW."invitationTokenHash" <> OLD."invitationTokenHash" THEN
        RAISE EXCEPTION 'Invitation token hash is immutable';
    END IF;

    IF NEW."createdAt" <> OLD."createdAt" THEN
        RAISE EXCEPTION 'Invitation createdAt timestamp is immutable';
    END IF;

    IF NEW."expiresAt" <> OLD."expiresAt" THEN
        RAISE EXCEPTION 'Invitation expiresAt cannot be extended post-creation; revoke and issue a new invitation instead';
    END IF;

    -- 2. Single-use & terminal state enforcement
    IF OLD."status" <> 'PENDING' THEN
        RAISE EXCEPTION 'Invitation is in terminal state % and cannot be transitioned', OLD."status";
    END IF;

    -- 3. Acceptance-time wall-clock verification
    IF NEW."status" = 'ACCEPTED' THEN
        IF OLD."isRevoked" OR NEW."isRevoked" THEN
            RAISE EXCEPTION 'Revoked invitation cannot be accepted';
        END IF;

        IF OLD."expiresAt" <= pg_catalog.clock_timestamp() THEN
            RAISE EXCEPTION 'Invitation expired at % and cannot be accepted', OLD."expiresAt";
        END IF;

        IF NEW."acceptedAt" IS NOT NULL AND (
            NEW."acceptedAt" < pg_catalog.clock_timestamp() - INTERVAL '5 seconds' OR
            NEW."acceptedAt" > pg_catalog.clock_timestamp() + INTERVAL '5 seconds'
        ) THEN
            RAISE EXCEPTION 'Untrusted or historical acceptedAt timestamp rejected';
        END IF;

        NEW."acceptedAt" := pg_catalog.clock_timestamp();
    ELSIF NEW."status" = 'REVOKED' THEN
        NEW."isRevoked" := true;
        IF NEW."revokedAt" IS NULL THEN
            NEW."revokedAt" := pg_catalog.clock_timestamp();
        ELSIF NEW."revokedAt" < pg_catalog.clock_timestamp() - INTERVAL '5 seconds' OR
              NEW."revokedAt" > pg_catalog.clock_timestamp() + INTERVAL '5 seconds' THEN
            RAISE EXCEPTION 'Untrusted revokedAt timestamp rejected';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_admin_invitations_immutable ON "admin_invitations";
DROP TRIGGER IF EXISTS trg_admin_invitations_lifecycle ON "admin_invitations";
CREATE TRIGGER trg_admin_invitations_lifecycle
    BEFORE UPDATE ON "admin_invitations"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_invitation_lifecycle();

-- -----------------------------------------------------------------
-- 13. CONTROLLED SECURITY DEFINER WRITE ENTRYPOINTS
-- -----------------------------------------------------------------

-- Entrypoint A: Cryptographically Verified Audit Log Append & Chain Head Advancement
CREATE OR REPLACE FUNCTION kaamconnect_append_audit_log(
    p_log_id UUID,
    p_admin_user_id UUID,
    p_action_type VARCHAR(80),
    p_target_entity_type VARCHAR(50),
    p_target_entity_id UUID,
    p_description TEXT,
    p_ip_address VARCHAR(45),
    p_user_agent VARCHAR(255),
    p_diff_snapshot JSONB,
    p_canonical_payload TEXT,
    p_record_hash VARCHAR(64),
    p_expected_prev_hash VARCHAR(64)
) RETURNS TABLE (
    sequence_number BIGINT,
    prev_hash VARCHAR(64),
    record_hash VARCHAR(64),
    log_id UUID,
    created_at TIMESTAMPTZ(6)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_curr_seq BIGINT;
    v_curr_hash VARCHAR(64);
    v_new_seq BIGINT;
    v_computed_hash VARCHAR(64);
    v_payload_json JSONB;
    v_payload_seq BIGINT;
    v_payload_actor_id UUID;
    v_payload_target_id UUID;
    v_payload_event_id UUID;
    v_payload_ts TIMESTAMPTZ(6);
    v_now TIMESTAMPTZ(6) := pg_catalog.clock_timestamp();
BEGIN
    -- 1. Reject missing or malformed parameters (no nullable bypass on p_expected_prev_hash)
    IF p_log_id IS NULL THEN
        RAISE EXCEPTION 'Audit error: p_log_id is required';
    END IF;

    IF p_expected_prev_hash IS NULL OR p_expected_prev_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Audit error: p_expected_prev_hash is required and must be a valid 64-character lowercase hex string';
    END IF;

    IF p_record_hash IS NULL OR p_record_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Audit error: p_record_hash must be a valid 64-character lowercase hex string';
    END IF;

    IF p_canonical_payload IS NULL OR length(trim(p_canonical_payload)) = 0 THEN
        RAISE EXCEPTION 'Audit error: p_canonical_payload cannot be null or empty';
    END IF;

    IF p_admin_user_id IS NULL OR p_action_type IS NULL OR length(trim(p_action_type)) = 0
       OR p_target_entity_type IS NULL OR length(trim(p_target_entity_type)) = 0
       OR p_target_entity_id IS NULL OR p_description IS NULL OR length(trim(p_description)) = 0 THEN
        RAISE EXCEPTION 'Audit error: adminUserId, actionType, targetEntityType, targetEntityId, and description are required';
    END IF;

    -- Parse JSON structurally without altering p_canonical_payload exact UTF-8 serialization
    BEGIN
        v_payload_json := p_canonical_payload::jsonb;
    EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'Audit error: p_canonical_payload is not valid JSON';
    END;

    IF jsonb_typeof(v_payload_json) <> 'object' THEN
        RAISE EXCEPTION 'Audit error: p_canonical_payload must be a JSON object';
    END IF;

    -- 2. Acquire exclusive row lock on singleton chain head (serializes all writers)
    SELECT "sequenceNumber", "recordHash"
      INTO v_curr_seq, v_curr_hash
      FROM public."audit_chain_head"
     WHERE "id" = 1
       FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Audit integrity error: Audit chain head not initialized';
    END IF;

    -- 3. Strict chain continuity verification
    IF p_expected_prev_hash <> v_curr_hash THEN
        RAISE EXCEPTION 'Audit chain fork detected: expected prevHash % does not match locked chain head %',
            p_expected_prev_hash, v_curr_hash;
    END IF;

    v_new_seq := v_curr_seq + 1;

    -- 4. Verify payload fields match actual inserted record and chain coordinates
    IF (v_payload_json ->> 'prevHash') IS DISTINCT FROM v_curr_hash THEN
        RAISE EXCEPTION 'Audit payload inconsistency: payload prevHash (%) does not match locked chain head (%)',
            COALESCE(v_payload_json ->> 'prevHash', '<NULL>'), v_curr_hash;
    END IF;

    IF (v_payload_json ->> 'sequenceNumber') IS NULL THEN
        RAISE EXCEPTION 'Audit payload inconsistency: sequenceNumber is required in payload';
    END IF;
    BEGIN
        v_payload_seq := (v_payload_json ->> 'sequenceNumber')::BIGINT;
    EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Audit payload inconsistency: invalid sequenceNumber in payload';
    END;
    IF v_payload_seq <> v_new_seq THEN
        RAISE EXCEPTION 'Audit payload inconsistency: payload sequenceNumber (%) does not match next sequence (%)',
            v_payload_seq, v_new_seq;
    END IF;

    IF (v_payload_json ->> 'eventId') IS NULL THEN
        RAISE EXCEPTION 'Audit payload inconsistency: eventId is required in payload';
    END IF;
    BEGIN
        v_payload_event_id := (v_payload_json ->> 'eventId')::UUID;
    EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Audit payload inconsistency: payload eventId must be a valid UUID matching p_log_id';
    END;
    IF v_payload_event_id <> p_log_id THEN
        RAISE EXCEPTION 'Audit payload inconsistency: payload eventId (%) does not match p_log_id (%)',
            v_payload_event_id, p_log_id;
    END IF;

    IF (v_payload_json ->> 'action') IS DISTINCT FROM p_action_type THEN
        RAISE EXCEPTION 'Audit payload inconsistency: payload action (%) does not match p_action_type (%)',
            COALESCE(v_payload_json ->> 'action', '<NULL>'), p_action_type;
    END IF;

    IF jsonb_typeof(v_payload_json -> 'actor') <> 'object' OR (v_payload_json -> 'actor' ->> 'userId') IS NULL THEN
        RAISE EXCEPTION 'Audit payload inconsistency: actor.userId is required in payload';
    END IF;
    BEGIN
        v_payload_actor_id := (v_payload_json -> 'actor' ->> 'userId')::UUID;
    EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Audit payload inconsistency: actor.userId must be a valid UUID';
    END;
    IF v_payload_actor_id <> p_admin_user_id THEN
        RAISE EXCEPTION 'Audit payload inconsistency: actor.userId (%) does not match p_admin_user_id (%)',
            v_payload_actor_id, p_admin_user_id;
    END IF;
    IF (v_payload_json -> 'actor') ? 'ipAddress'
       AND (v_payload_json -> 'actor' ->> 'ipAddress') IS DISTINCT FROM p_ip_address THEN
        RAISE EXCEPTION 'Audit payload inconsistency: actor.ipAddress disagrees with p_ip_address';
    END IF;
    IF (v_payload_json -> 'actor') ? 'userAgent'
       AND (v_payload_json -> 'actor' ->> 'userAgent') IS DISTINCT FROM p_user_agent THEN
        RAISE EXCEPTION 'Audit payload inconsistency: actor.userAgent disagrees with p_user_agent';
    END IF;

    IF jsonb_typeof(v_payload_json -> 'target') <> 'object'
       OR (v_payload_json -> 'target' ->> 'entityType') IS DISTINCT FROM p_target_entity_type
       OR (v_payload_json -> 'target' ->> 'entityId') IS NULL THEN
        RAISE EXCEPTION 'Audit payload inconsistency: target.entityType and target.entityId must match record target';
    END IF;
    BEGIN
        v_payload_target_id := (v_payload_json -> 'target' ->> 'entityId')::UUID;
    EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Audit payload inconsistency: target.entityId must be a valid UUID';
    END;
    IF v_payload_target_id <> p_target_entity_id THEN
        RAISE EXCEPTION 'Audit payload inconsistency: target.entityId (%) does not match p_target_entity_id (%)',
            v_payload_target_id, p_target_entity_id;
    END IF;

    IF (v_payload_json ->> 'timestamp') IS NULL OR length(trim(v_payload_json ->> 'timestamp')) = 0 THEN
        RAISE EXCEPTION 'Audit payload inconsistency: timestamp is required in payload';
    END IF;
    BEGIN
        v_payload_ts := (v_payload_json ->> 'timestamp')::TIMESTAMPTZ(6);
    EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Audit payload inconsistency: payload timestamp must be a valid ISO-8601 timestamp';
    END;

    IF jsonb_typeof(v_payload_json -> 'relevantMetadata') = 'object'
       AND (v_payload_json -> 'relevantMetadata') ? 'description'
       AND (v_payload_json -> 'relevantMetadata' ->> 'description') IS DISTINCT FROM p_description THEN
        RAISE EXCEPTION 'Audit payload inconsistency: relevantMetadata.description disagrees with p_description';
    END IF;

    -- 5. Independently recompute SHA-256(prevHash || ":" || canonicalPayload) in UTF-8
    v_computed_hash := pg_catalog.lower(
        pg_catalog.encode(
            pg_catalog.sha256(pg_catalog.convert_to(v_curr_hash || ':' || p_canonical_payload, 'UTF8')),
            'hex'
        )
    );

    IF v_computed_hash <> p_record_hash THEN
        RAISE EXCEPTION 'Audit cryptographic hash mismatch: supplied p_record_hash (%) does not match PostgreSQL SHA-256 calculation (%)',
            p_record_hash, v_computed_hash;
    END IF;

    -- 6. Atomic append & head advancement
    INSERT INTO public."admin_activity_logs" (
        "id",
        "sequenceNumber",
        "prevHash",
        "recordHash",
        "canonicalPayload",
        "adminUserId",
        "actionType",
        "targetEntityType",
        "targetEntityId",
        "description",
        "ipAddress",
        "userAgent",
        "diffSnapshot",
        "createdAt"
    ) VALUES (
        p_log_id,
        v_new_seq,
        v_curr_hash,
        p_record_hash,
        p_canonical_payload,
        p_admin_user_id,
        p_action_type,
        p_target_entity_type,
        p_target_entity_id,
        p_description,
        p_ip_address,
        p_user_agent,
        p_diff_snapshot,
        v_now
    );

    UPDATE public."audit_chain_head"
       SET "sequenceNumber" = v_new_seq,
           "recordHash" = p_record_hash,
           "updatedAt" = v_now
     WHERE "id" = 1;

    RETURN QUERY SELECT v_new_seq, v_curr_hash, p_record_hash, p_log_id, v_now;
END;
$$;

-- Entrypoint B: Controlled KYC Review Action Append Function
CREATE OR REPLACE FUNCTION kaamconnect_append_kyc_review_action(
    p_action_id UUID,
    p_provider_id UUID,
    p_actor_admin_profile_id UUID,
    p_action public."KycActionType",
    p_stage1_action_id UUID DEFAULT NULL,
    p_supplied_stage1_reviewer_id UUID DEFAULT NULL,
    p_document_id UUID DEFAULT NULL,
    p_service_id UUID DEFAULT NULL,
    p_rejection_code VARCHAR(50) DEFAULT NULL,
    p_reviewer_notes TEXT DEFAULT NULL,
    p_endorsement_expires_at TIMESTAMPTZ(6) DEFAULT NULL,
    p_ip_address VARCHAR(45) DEFAULT NULL,
    p_user_agent VARCHAR(255) DEFAULT NULL,
    p_diff_snapshot JSONB DEFAULT NULL
) RETURNS TABLE (
    action_id UUID,
    provider_id UUID,
    stage1_reviewer_id UUID,
    stage2_approver_id UUID,
    stage1_action_id UUID,
    action public."KycActionType",
    endorsement_expires_at TIMESTAMPTZ(6),
    created_at TIMESTAMPTZ(6)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_actor RECORD;
    v_provider RECORD;
    v_doc RECORD;
    v_s1 RECORD;
    v_stage1_reviewer_id UUID;
    v_stage2_approver_id UUID := NULL;
    v_expires_at TIMESTAMPTZ(6) := NULL;
    v_now TIMESTAMPTZ(6) := pg_catalog.clock_timestamp();
    v_new_id UUID := COALESCE(p_action_id, pg_catalog.gen_random_uuid());
BEGIN
    IF p_provider_id IS NULL OR p_actor_admin_profile_id IS NULL OR p_action IS NULL THEN
        RAISE EXCEPTION 'KYC error: provider_id, actor_admin_profile_id, and action are required';
    END IF;

    -- 1. Validate active admin actor & RBAC matrix eligibility
    SELECT ap."id", ap."userId", ap."role"::text AS role_name, ap."canUnmaskPii",
           u."status"::text AS user_status, u."deletedAt"
      INTO v_actor
      FROM public."admin_profiles" ap
      JOIN public."users" u ON u."id" = ap."userId"
     WHERE ap."id" = p_actor_admin_profile_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'KYC authorization error: Admin profile % not found', p_actor_admin_profile_id;
    END IF;

    IF v_actor.user_status <> 'ACTIVE' OR v_actor."deletedAt" IS NOT NULL THEN
        RAISE EXCEPTION 'KYC authorization error: Admin account is inactive or deleted';
    END IF;

    IF p_action = 'ENDORSED_STEP1' AND v_actor.role_name NOT IN ('SUPER_ADMIN', 'ADMIN', 'KYC_REVIEWER') THEN
        RAISE EXCEPTION 'KYC authorization error: Role % cannot perform Stage 1 endorsement', v_actor.role_name;
    ELSIF p_action IN ('APPROVED_STEP2', 'REJECTED_STEP2') AND v_actor.role_name NOT IN ('SUPER_ADMIN', 'OPERATIONS_ADMIN') THEN
        RAISE EXCEPTION 'KYC authorization error: Role % cannot perform Stage 2 decision', v_actor.role_name;
    ELSIF p_action IN ('APPROVED_STANDARD', 'REJECTED', 'ACTION_REQUIRED', 'QUEUE_ASSIGNED', 'DOCUMENT_VIEWED', 'ENDORSEMENT_REVOKED')
          AND v_actor.role_name NOT IN ('SUPER_ADMIN', 'ADMIN', 'KYC_REVIEWER', 'OPERATIONS_ADMIN') THEN
        RAISE EXCEPTION 'KYC authorization error: Role % is not authorized for KYC review action %', v_actor.role_name, p_action;
    ELSIF p_action IN ('LEGAL_HOLD_APPLIED', 'LEGAL_HOLD_REMOVED')
          AND v_actor.role_name NOT IN ('SUPER_ADMIN', 'ADMIN') THEN
        RAISE EXCEPTION 'KYC authorization error: Only SUPER_ADMIN or ADMIN may alter legal holds';
    ELSIF p_action = 'PII_UNMASKED' THEN
        IF v_actor.role_name NOT IN ('SUPER_ADMIN', 'ADMIN', 'KYC_REVIEWER', 'FINANCE_ADMIN') THEN
            RAISE EXCEPTION 'KYC authorization error: Role % cannot unmask KYC PII', v_actor.role_name;
        END IF;
        IF v_actor.role_name = 'KYC_REVIEWER' AND NOT v_actor."canUnmaskPii" THEN
            RAISE EXCEPTION 'KYC authorization error: KYC_REVIEWER lacks canUnmaskPii permission';
        END IF;
        IF p_reviewer_notes IS NULL OR length(trim(p_reviewer_notes)) < 15 THEN
            RAISE EXCEPTION 'KYC validation error: PII unmasking requires a rationale of at least 15 characters';
        END IF;
    END IF;

    -- 2. Lock provider row and block self-review
    SELECT "id", "userId"
      INTO v_provider
      FROM public."provider_profiles"
     WHERE "id" = p_provider_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'KYC error: Provider profile % not found', p_provider_id;
    END IF;

    IF v_provider."userId" = v_actor."userId" THEN
        RAISE EXCEPTION 'KYC self-review prohibited: Admin user % cannot perform action on own provider profile %',
            v_actor."userId", p_provider_id;
    END IF;

    -- 3. Validate Document reference & CLEAN-only view invariant
    IF p_document_id IS NOT NULL THEN
        SELECT "id", "providerId", "ingestionStatus"::text AS ingestion_status, "deletedAt"
          INTO v_doc
          FROM public."provider_documents"
         WHERE "id" = p_document_id;

        IF NOT FOUND OR v_doc."providerId" <> p_provider_id THEN
            RAISE EXCEPTION 'KYC error: Document % does not belong to provider %', p_document_id, p_provider_id;
        END IF;

        IF p_action = 'DOCUMENT_VIEWED' AND (v_doc.ingestion_status <> 'CLEAN' OR v_doc."deletedAt" IS NOT NULL) THEN
            RAISE EXCEPTION 'KYC clean-only invariant violation: Document % has status % and cannot be inspected',
                p_document_id, v_doc.ingestion_status;
        END IF;
    ELSIF p_action = 'DOCUMENT_VIEWED' THEN
        RAISE EXCEPTION 'KYC validation error: DOCUMENT_VIEWED requires document_id';
    END IF;

    -- 4. Validate Service reference if provided
    IF p_service_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public."services" WHERE "id" = p_service_id) THEN
            RAISE EXCEPTION 'KYC error: Service % does not exist', p_service_id;
        END IF;
    END IF;

    -- 5. Structured Rejection & Remediation validation
    IF p_action IN ('ACTION_REQUIRED', 'REJECTED', 'REJECTED_STEP2') THEN
        IF p_rejection_code IS NULL OR length(trim(p_rejection_code)) = 0 THEN
            RAISE EXCEPTION 'KYC validation error: % requires a structured rejection_code', p_action;
        END IF;
        IF p_reviewer_notes IS NULL OR length(trim(p_reviewer_notes)) < 20 THEN
            RAISE EXCEPTION 'KYC validation error: % requires reviewer_notes of at least 20 characters', p_action;
        END IF;
    END IF;

    -- 6. Decision lifecycle validation & anti-spoofing
    IF p_action IN ('APPROVED_STEP2', 'REJECTED_STEP2') THEN
        IF p_stage1_action_id IS NULL THEN
            RAISE EXCEPTION 'KYC validation error: Stage 2 action % requires stage1_action_id', p_action;
        END IF;

        SELECT kra."id", kra."providerId", kra."stage1ReviewerId", kra."action"::text AS s1_action,
               kra."endorsementExpiresAt", kra."createdAt"
          INTO v_s1
          FROM public."kyc_review_actions" kra
         WHERE kra."id" = p_stage1_action_id
           FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'KYC error: Referenced Stage 1 endorsement % does not exist', p_stage1_action_id;
        END IF;

        IF v_s1.s1_action <> 'ENDORSED_STEP1' THEN
            RAISE EXCEPTION 'KYC error: Referenced action % must be ENDORSED_STEP1 (found %)', p_stage1_action_id, v_s1.s1_action;
        END IF;

        IF v_s1."providerId" <> p_provider_id THEN
            RAISE EXCEPTION 'KYC error: Referenced endorsement % belongs to provider %, not %',
                p_stage1_action_id, v_s1."providerId", p_provider_id;
        END IF;

        IF p_supplied_stage1_reviewer_id IS NOT NULL AND p_supplied_stage1_reviewer_id <> v_s1."stage1ReviewerId" THEN
            RAISE EXCEPTION 'KYC anti-spoofing violation: Supplied stage1_reviewer_id (%) does not match actual Stage 1 endorsement reviewer (%)',
                p_supplied_stage1_reviewer_id, v_s1."stage1ReviewerId";
        END IF;

        v_stage1_reviewer_id := v_s1."stage1ReviewerId";
        v_stage2_approver_id := p_actor_admin_profile_id;

        IF v_stage2_approver_id = v_stage1_reviewer_id THEN
            RAISE EXCEPTION 'KYC dual-authorization violation: Stage 2 approver (%) cannot equal actual Stage 1 reviewer (%)',
                v_stage2_approver_id, v_stage1_reviewer_id;
        END IF;

        IF v_s1."endorsementExpiresAt" IS NULL OR v_s1."endorsementExpiresAt" <= v_now THEN
            RAISE EXCEPTION 'KYC endorsement expired: Stage 1 endorsement % expired at %',
                p_stage1_action_id, v_s1."endorsementExpiresAt";
        END IF;

        IF EXISTS (
            SELECT 1 FROM public."kyc_review_actions" k
             WHERE (k."stage1ActionId" = p_stage1_action_id AND k."action" IN ('ENDORSEMENT_REVOKED', 'APPROVED_STEP2', 'REJECTED_STEP2', 'ACTION_REQUIRED', 'REJECTED'))
                OR (k."providerId" = p_provider_id AND k."createdAt" > v_s1."createdAt" AND k."action" IN ('ENDORSEMENT_REVOKED', 'ACTION_REQUIRED', 'REJECTED', 'LEGAL_HOLD_APPLIED'))
        ) THEN
            RAISE EXCEPTION 'KYC endorsement % has been revoked, superseded, or already decided', p_stage1_action_id;
        END IF;

    ELSIF p_action = 'ENDORSED_STEP1' THEN
        IF p_stage1_action_id IS NOT NULL THEN
            RAISE EXCEPTION 'KYC error: ENDORSED_STEP1 must not specify stage1_action_id';
        END IF;
        IF p_supplied_stage1_reviewer_id IS NOT NULL AND p_supplied_stage1_reviewer_id <> p_actor_admin_profile_id THEN
            RAISE EXCEPTION 'KYC error: stage1_reviewer_id must match acting reviewer';
        END IF;

        v_stage1_reviewer_id := p_actor_admin_profile_id;
        v_expires_at := COALESCE(p_endorsement_expires_at, v_now + INTERVAL '72 hours');
        IF v_expires_at <= v_now OR v_expires_at > v_now + INTERVAL '72 hours 5 minutes' THEN
            RAISE EXCEPTION 'KYC error: endorsementExpiresAt must be between now and 72 hours from now';
        END IF;

    ELSIF p_action = 'ENDORSEMENT_REVOKED' THEN
        IF p_stage1_action_id IS NULL THEN
            RAISE EXCEPTION 'KYC error: ENDORSEMENT_REVOKED requires stage1_action_id';
        END IF;
        SELECT kra."id", kra."providerId", kra."stage1ReviewerId", kra."action"::text AS s1_action
          INTO v_s1
          FROM public."kyc_review_actions" kra
         WHERE kra."id" = p_stage1_action_id
           FOR UPDATE;
        IF NOT FOUND OR v_s1.s1_action <> 'ENDORSED_STEP1' OR v_s1."providerId" <> p_provider_id THEN
            RAISE EXCEPTION 'KYC error: Invalid ENDORSED_STEP1 reference for revocation';
        END IF;
        v_stage1_reviewer_id := p_actor_admin_profile_id;
    ELSE
        IF p_stage1_action_id IS NOT NULL THEN
            RAISE EXCEPTION 'KYC error: Action % must not specify stage1_action_id', p_action;
        END IF;
        v_stage1_reviewer_id := p_actor_admin_profile_id;
    END IF;

    -- 7. Insert immutable record
    INSERT INTO public."kyc_review_actions" (
        "id",
        "providerId",
        "stage1ReviewerId",
        "stage2ApproverId",
        "stage1ActionId",
        "action",
        "documentId",
        "serviceId",
        "rejectionCode",
        "reviewerNotes",
        "endorsementExpiresAt",
        "ipAddress",
        "userAgent",
        "diffSnapshot",
        "createdAt"
    ) VALUES (
        v_new_id,
        p_provider_id,
        v_stage1_reviewer_id,
        v_stage2_approver_id,
        p_stage1_action_id,
        p_action,
        p_document_id,
        p_service_id,
        p_rejection_code,
        p_reviewer_notes,
        v_expires_at,
        p_ip_address,
        p_user_agent,
        p_diff_snapshot,
        v_now
    );

    RETURN QUERY SELECT v_new_id, p_provider_id, v_stage1_reviewer_id, v_stage2_approver_id, p_stage1_action_id, p_action, v_expires_at, v_now;
END;
$$;

-- Entrypoint C: Atomic Single-Use Admin Invitation Acceptance (Database Wall-Clock Enforced)
CREATE OR REPLACE FUNCTION kaamconnect_accept_admin_invitation(
    p_invitation_token_hash VARCHAR(128)
) RETURNS TABLE (
    invitation_id UUID,
    email VARCHAR(255),
    assigned_role public."AdminRole",
    department VARCHAR(100),
    invited_by_admin_id UUID,
    accepted_at TIMESTAMPTZ(6)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_inv RECORD;
    v_now TIMESTAMPTZ(6) := pg_catalog.clock_timestamp();
BEGIN
    IF p_invitation_token_hash IS NULL OR length(trim(p_invitation_token_hash)) = 0 THEN
        RAISE EXCEPTION 'Invitation token hash is required';
    END IF;

    SELECT inv."id", inv."email", inv."assignedRole", inv."department", inv."invitedByAdminId",
           inv."status"::text AS inv_status, inv."isRevoked", inv."expiresAt"
      INTO v_inv
      FROM public."admin_invitations" inv
     WHERE inv."invitationTokenHash" = p_invitation_token_hash
       FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid invitation token';
    END IF;

    IF v_inv.inv_status = 'ACCEPTED' THEN
        RAISE EXCEPTION 'Invitation has already been accepted (single-use violation)';
    END IF;

    IF v_inv."isRevoked" OR v_inv.inv_status = 'REVOKED' THEN
        RAISE EXCEPTION 'Invitation has been revoked';
    END IF;

    IF v_inv.inv_status <> 'PENDING' THEN
        RAISE EXCEPTION 'Invitation status % cannot be accepted', v_inv.inv_status;
    END IF;

    IF v_inv."expiresAt" <= v_now THEN
        RAISE EXCEPTION 'Invitation expired at % and cannot be accepted', v_inv."expiresAt";
    END IF;

    UPDATE public."admin_invitations" inv
       SET "status" = 'ACCEPTED',
           "acceptedAt" = v_now
     WHERE inv."id" = v_inv."id"
       AND inv."status" = 'PENDING'
       AND inv."isRevoked" = false
       AND inv."expiresAt" > v_now;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Concurrent invitation acceptance conflict';
    END IF;

    RETURN QUERY SELECT v_inv."id", v_inv."email", v_inv."assignedRole", v_inv."department", v_inv."invitedByAdminId", v_now;
END;
$$;

-- -----------------------------------------------------------------
-- 14. OWNERSHIP SEPARATION, SCHEMA HARDENING & LEAST-PRIVILEGE GRANTS
-- -----------------------------------------------------------------
DO $$
BEGIN
    -- Prevent untrusted roles from creating objects in public schema
    BEGIN
        EXECUTE 'REVOKE CREATE ON SCHEMA ' || quote_ident(current_schema()) || ' FROM PUBLIC';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'Schema CREATE revoke on % requires higher ownership privilege; verify schema ACL manually.', current_schema();
    END;

    -- Revoke PUBLIC execution privileges on ALL functions and trigger functions
    REVOKE ALL ON FUNCTION kaamconnect_append_audit_log(UUID, UUID, VARCHAR, VARCHAR, UUID, TEXT, VARCHAR, VARCHAR, JSONB, TEXT, VARCHAR, VARCHAR) FROM PUBLIC;
    REVOKE ALL ON FUNCTION kaamconnect_append_kyc_review_action(UUID, UUID, UUID, "KycActionType", UUID, UUID, UUID, UUID, VARCHAR, TEXT, TIMESTAMPTZ, VARCHAR, VARCHAR, JSONB) FROM PUBLIC;
    REVOKE ALL ON FUNCTION kaamconnect_accept_admin_invitation(VARCHAR) FROM PUBLIC;
    REVOKE ALL ON FUNCTION kaamconnect_enforce_legacy_audit_immutability() FROM PUBLIC;
    REVOKE ALL ON FUNCTION kaamconnect_enforce_audit_log_immutability() FROM PUBLIC;
    REVOKE ALL ON FUNCTION kaamconnect_enforce_audit_log_hash_insert() FROM PUBLIC;
    REVOKE ALL ON FUNCTION kaamconnect_enforce_kyc_immutability() FROM PUBLIC;
    REVOKE ALL ON FUNCTION kaamconnect_enforce_kyc_no_self_review() FROM PUBLIC;
    REVOKE ALL ON FUNCTION kaamconnect_enforce_kyc_endorsement_validity() FROM PUBLIC;
    REVOKE ALL ON FUNCTION kaamconnect_enforce_invitation_lifecycle() FROM PUBLIC;

    -- Revoke default PUBLIC privileges on all sensitive tables
    REVOKE ALL ON "audit_chain_head" FROM PUBLIC;
    REVOKE ALL ON "legacy_admin_activity_logs" FROM PUBLIC;
    REVOKE ALL ON "admin_activity_logs" FROM PUBLIC;
    REVOKE ALL ON "admin_profiles" FROM PUBLIC;
    REVOKE ALL ON "admin_webauthn_credentials" FROM PUBLIC;
    REVOKE ALL ON "admin_recovery_codes" FROM PUBLIC;
    REVOKE ALL ON "admin_sessions" FROM PUBLIC;
    REVOKE ALL ON "admin_invitations" FROM PUBLIC;
    REVOKE ALL ON "kyc_review_actions" FROM PUBLIC;

    -- Ownership separation: assign dedicated kaamconnect_owner role if provisioned
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'kaamconnect_owner') THEN
        ALTER TABLE "admin_activity_logs" OWNER TO kaamconnect_owner;
        ALTER TABLE "legacy_admin_activity_logs" OWNER TO kaamconnect_owner;
        ALTER TABLE "audit_chain_head" OWNER TO kaamconnect_owner;
        ALTER TABLE "admin_profiles" OWNER TO kaamconnect_owner;
        ALTER TABLE "admin_webauthn_credentials" OWNER TO kaamconnect_owner;
        ALTER TABLE "admin_recovery_codes" OWNER TO kaamconnect_owner;
        ALTER TABLE "admin_sessions" OWNER TO kaamconnect_owner;
        ALTER TABLE "admin_invitations" OWNER TO kaamconnect_owner;
        ALTER TABLE "kyc_review_actions" OWNER TO kaamconnect_owner;

        ALTER FUNCTION kaamconnect_append_audit_log(UUID, UUID, VARCHAR, VARCHAR, UUID, TEXT, VARCHAR, VARCHAR, JSONB, TEXT, VARCHAR, VARCHAR) OWNER TO kaamconnect_owner;
        ALTER FUNCTION kaamconnect_append_kyc_review_action(UUID, UUID, UUID, "KycActionType", UUID, UUID, UUID, UUID, VARCHAR, TEXT, TIMESTAMPTZ, VARCHAR, VARCHAR, JSONB) OWNER TO kaamconnect_owner;
        ALTER FUNCTION kaamconnect_accept_admin_invitation(VARCHAR) OWNER TO kaamconnect_owner;
        ALTER FUNCTION kaamconnect_enforce_legacy_audit_immutability() OWNER TO kaamconnect_owner;
        ALTER FUNCTION kaamconnect_enforce_audit_log_immutability() OWNER TO kaamconnect_owner;
        ALTER FUNCTION kaamconnect_enforce_audit_log_hash_insert() OWNER TO kaamconnect_owner;
        ALTER FUNCTION kaamconnect_enforce_kyc_immutability() OWNER TO kaamconnect_owner;
        ALTER FUNCTION kaamconnect_enforce_kyc_no_self_review() OWNER TO kaamconnect_owner;
        ALTER FUNCTION kaamconnect_enforce_kyc_endorsement_validity() OWNER TO kaamconnect_owner;
        ALTER FUNCTION kaamconnect_enforce_invitation_lifecycle() OWNER TO kaamconnect_owner;
    END IF;

    -- Configure Runtime Application Role (kaamconnect_api)
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'kaamconnect_api') THEN
        BEGIN
            EXECUTE 'REVOKE CREATE ON SCHEMA ' || quote_ident(current_schema()) || ' FROM kaamconnect_api';
        EXCEPTION WHEN insufficient_privilege THEN
            NULL;
        END;

        -- 1. audit_chain_head: SELECT only
        GRANT SELECT ON "audit_chain_head" TO kaamconnect_api;
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "audit_chain_head" FROM kaamconnect_api;

        -- 2. admin_activity_logs: SELECT only (appends strictly via kaamconnect_append_audit_log)
        GRANT SELECT ON "admin_activity_logs" TO kaamconnect_api;
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "admin_activity_logs" FROM kaamconnect_api;

        -- 3. legacy_admin_activity_logs: SELECT only
        GRANT SELECT ON "legacy_admin_activity_logs" TO kaamconnect_api;
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "legacy_admin_activity_logs" FROM kaamconnect_api;

        -- 4. kyc_review_actions: SELECT only (appends strictly via kaamconnect_append_kyc_review_action)
        GRANT SELECT ON "kyc_review_actions" TO kaamconnect_api;
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "kyc_review_actions" FROM kaamconnect_api;

        -- 5. General admin operational tables (least privilege; never TRUNCATE)
        GRANT SELECT, INSERT, UPDATE, DELETE ON "admin_sessions" TO kaamconnect_api;
        REVOKE TRUNCATE ON "admin_sessions" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "admin_profiles" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "admin_profiles" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "admin_invitations" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "admin_invitations" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "admin_recovery_codes" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "admin_recovery_codes" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE, DELETE ON "admin_webauthn_credentials" TO kaamconnect_api;
        REVOKE TRUNCATE ON "admin_webauthn_credentials" FROM kaamconnect_api;

        -- 6. Execute ONLY on controlled SECURITY DEFINER entrypoints
        GRANT EXECUTE ON FUNCTION kaamconnect_append_audit_log(UUID, UUID, VARCHAR, VARCHAR, UUID, TEXT, VARCHAR, VARCHAR, JSONB, TEXT, VARCHAR, VARCHAR) TO kaamconnect_api;
        GRANT EXECUTE ON FUNCTION kaamconnect_append_kyc_review_action(UUID, UUID, UUID, "KycActionType", UUID, UUID, UUID, UUID, VARCHAR, TEXT, TIMESTAMPTZ, VARCHAR, VARCHAR, JSONB) TO kaamconnect_api;
        GRANT EXECUTE ON FUNCTION kaamconnect_accept_admin_invitation(VARCHAR) TO kaamconnect_api;
    END IF;
END $$;
