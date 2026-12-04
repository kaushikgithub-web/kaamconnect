-- =================================================================
-- KaamConnect — Phase 3, Batch 2D-B2 Additive Migration
-- Admin Identity Additions, Nullable User.phone & Pending MFA Storage
-- Migration: 20261125150000_admin_auth_identity_additions
--
-- Requirements:
--   - Additive only; leaves Batch 2D-B1 and all 6 prior migrations untouched.
--   - Makes users.phone nullable for email-based admin identities while
--     guaranteeing non-empty identity contact (phone IS NOT NULL OR email IS NOT NULL).
--   - Adds fullName, optional unique employeeId (when non-null), and pending
--     TOTP replacement / challenge JTI state on admin_profiles.
--   - Adds fullName and optional employeeId to admin_invitations with partial
--     unique index across PENDING invitations and post-creation immutability guard.
-- =================================================================

-- 1. Make users.phone nullable while requiring either phone or email
ALTER TABLE "users"
    ALTER COLUMN "phone" DROP NOT NULL;

ALTER TABLE "users"
    ADD CONSTRAINT "chk_users_contact_present" CHECK ("phone" IS NOT NULL OR "email" IS NOT NULL);

-- 2. Extend admin_profiles for fullName, optional employeeId, and safe pending TOTP rotation
ALTER TABLE "admin_profiles"
    ADD COLUMN "fullName" VARCHAR(120) NOT NULL DEFAULT 'Administrator',
    ALTER COLUMN "employeeId" DROP NOT NULL,
    ADD COLUMN "pendingTotpSecretEncrypted" TEXT,
    ADD COLUMN "pendingTotpAuthTag" VARCHAR(64),
    ADD COLUMN "pendingTotpIv" VARCHAR(64),
    ADD COLUMN "pendingTotpKeyVersion" VARCHAR(50),
    ADD COLUMN "pendingTotpExpiresAt" TIMESTAMPTZ(6),
    ADD COLUMN "pendingMfaChallengeJti" UUID;

ALTER TABLE "admin_profiles"
    ALTER COLUMN "fullName" DROP DEFAULT;

-- 3. Extend admin_invitations for fullName and optional employeeId
ALTER TABLE "admin_invitations"
    ADD COLUMN "fullName" VARCHAR(120) NOT NULL DEFAULT 'Invited Administrator',
    ADD COLUMN "employeeId" VARCHAR(50);

ALTER TABLE "admin_invitations"
    ALTER COLUMN "fullName" DROP DEFAULT;

-- Uniqueness on employeeId when provided across active PENDING invitations (allows revoking & resending)
CREATE UNIQUE INDEX "admin_invitations_pending_employeeId_key"
    ON "admin_invitations"("employeeId")
    WHERE "status" = 'PENDING' AND "employeeId" IS NOT NULL;

-- 4. Additive immutability guard for new admin_invitations identity columns
CREATE OR REPLACE FUNCTION kaamconnect_enforce_invitation_identity_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW."fullName" IS DISTINCT FROM OLD."fullName" THEN
        RAISE EXCEPTION 'Invitation fullName is immutable';
    END IF;

    IF NEW."employeeId" IS DISTINCT FROM OLD."employeeId" THEN
        RAISE EXCEPTION 'Invitation employeeId is immutable';
    END IF;

    IF NEW."department" IS DISTINCT FROM OLD."department" THEN
        RAISE EXCEPTION 'Invitation department is immutable';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_admin_invitations_identity_immutability ON "admin_invitations";
CREATE TRIGGER trg_admin_invitations_identity_immutability
    BEFORE UPDATE ON "admin_invitations"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_invitation_identity_immutability();

-- 5. Least-privilege function security matching Batch 2D-B1 role model
DO $$
BEGIN
    REVOKE ALL ON FUNCTION kaamconnect_enforce_invitation_identity_immutability() FROM PUBLIC;

    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'kaamconnect_owner') THEN
        ALTER FUNCTION kaamconnect_enforce_invitation_identity_immutability() OWNER TO kaamconnect_owner;
    END IF;
END $$;
