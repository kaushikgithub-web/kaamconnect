-- =================================================================
-- KaamConnect — Phase 3, Batch 2D-D Additive Migration
-- Admin Invitation Transactional Outbox (Durable Encrypted Delivery & Safe Resend)
-- Migration: 20261130140000_admin_invitation_outbox
-- =================================================================

CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'PROCESSING', 'DELIVERED', 'FAILED');

-- 1. Extend admin_invitations for staged replacement activation
ALTER TABLE "admin_invitations"
    ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "replacesInvitationId" UUID;

-- Only one pending replacement can exist per replaced invitation
CREATE UNIQUE INDEX "admin_invitations_pending_replacement_key"
    ON "admin_invitations"("replacesInvitationId")
    WHERE "replacesInvitationId" IS NOT NULL AND "status" = 'PENDING';

-- Scope pending employeeId uniqueness to active PENDING invitations so staged replacements do not collide
DROP INDEX IF EXISTS "admin_invitations_pending_employeeId_key";
CREATE UNIQUE INDEX "admin_invitations_pending_employeeId_key"
    ON "admin_invitations"("employeeId")
    WHERE "status" = 'PENDING' AND "isActive" = true AND "employeeId" IS NOT NULL;

-- 2. Durable outbox table with AES-256-GCM encrypted token envelope (scrubbed on terminal state)
CREATE TABLE "admin_invitation_outbox" (
    "id" UUID NOT NULL,
    "invitationId" UUID NOT NULL,
    "recipientEmail" VARCHAR(255) NOT NULL,
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "encryptedToken" TEXT,
    "tokenIv" VARCHAR(64),
    "tokenAuthTag" VARCHAR(64),
    "tokenKeyVersion" VARCHAR(50),
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "lastError" TEXT,
    "nextRetryAt" TIMESTAMPTZ(6),
    "lockedAt" TIMESTAMPTZ(6),
    "leaseExpiresAt" TIMESTAMPTZ(6),
    "deliveredAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "admin_invitation_outbox_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "admin_invitation_outbox_invitationId_key" UNIQUE ("invitationId"),
    CONSTRAINT "admin_invitation_outbox_idempotencyKey_key" UNIQUE ("idempotencyKey"),
    CONSTRAINT "admin_invitation_outbox_invitationId_fkey"
        FOREIGN KEY ("invitationId") REFERENCES "admin_invitations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "admin_invitation_outbox_status_nextRetryAt_idx"
    ON "admin_invitation_outbox"("status", "nextRetryAt");

CREATE INDEX "admin_invitation_outbox_status_leaseExpiresAt_idx"
    ON "admin_invitation_outbox"("status", "leaseExpiresAt");

-- 3. Update kaamconnect_accept_admin_invitation to enforce isActive = true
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
           inv."status"::text AS inv_status, inv."isRevoked", inv."isActive", inv."expiresAt"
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

    IF NOT v_inv."isActive" THEN
        RAISE EXCEPTION 'Invitation is not yet active (pending delivery)';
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
       AND inv."isActive" = true
       AND inv."isRevoked" = false
       AND inv."expiresAt" > v_now;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Concurrent invitation acceptance conflict';
    END IF;

    RETURN QUERY SELECT v_inv."id", v_inv."email", v_inv."assignedRole", v_inv."department", v_inv."invitedByAdminId", v_now;
END;
$$;

-- 4. Least-privilege permissions & ownership
DO $$
BEGIN
    REVOKE ALL ON "admin_invitation_outbox" FROM PUBLIC;
    REVOKE ALL ON FUNCTION kaamconnect_accept_admin_invitation(VARCHAR) FROM PUBLIC;

    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'kaamconnect_owner') THEN
        ALTER TABLE "admin_invitation_outbox" OWNER TO kaamconnect_owner;
        ALTER FUNCTION kaamconnect_accept_admin_invitation(VARCHAR) OWNER TO kaamconnect_owner;
    END IF;

    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'kaamconnect_api') THEN
        GRANT SELECT, INSERT, UPDATE ON "admin_invitation_outbox" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "admin_invitation_outbox" FROM kaamconnect_api;
        GRANT EXECUTE ON FUNCTION kaamconnect_accept_admin_invitation(VARCHAR) TO kaamconnect_api;
    END IF;
END $$;
