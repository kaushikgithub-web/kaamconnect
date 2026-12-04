-- Phase 3, Batch 2D-I Reliability Review (Part 2):
-- 1. Append-only QuotationDecision audit/history table with idempotency & unique accepted constraints
-- 2. Database-level immutability triggers for quotations, quotation_items, and quotation_decisions
-- 3. Least-privilege runtime role grants for kaamconnect_api

-- -----------------------------------------------------------------
-- 1. CREATE APPEND-ONLY QUOTATION_DECISIONS TABLE
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "quotation_decisions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "quotationId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "quotationVersion" INTEGER NOT NULL,
    "quotationScope" "QuotationScope" NOT NULL,
    "decisionType" "QuotationDecisionType" NOT NULL,
    "actorUserId" UUID,
    "actorRole" VARCHAR(20) NOT NULL,
    "approvedAmountPaise" INTEGER,
    "currency" "Currency",
    "reasonOrNote" TEXT,
    "idempotencyKey" VARCHAR(100),
    "decidedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quotation_decisions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_quotation_decisions_version_positive" CHECK ("quotationVersion" >= 1),
    CONSTRAINT "chk_quotation_decisions_approved_amount_non_negative" CHECK (
        "approvedAmountPaise" IS NULL OR "approvedAmountPaise" >= 0
    ),
    CONSTRAINT "quotation_decisions_quotationId_fkey"
        FOREIGN KEY ("quotationId") REFERENCES "quotations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "quotation_decisions_bookingId_fkey"
        FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "quotation_decisions_actorUserId_fkey"
        FOREIGN KEY ("actorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- Enforce unique idempotency key per quotation when supplied
CREATE UNIQUE INDEX IF NOT EXISTS "quotation_decisions_quotation_idempotency_key"
    ON "quotation_decisions" ("quotationId", "idempotencyKey")
    WHERE "idempotencyKey" IS NOT NULL;

-- Enforce at most ONE ACCEPTED/APPROVED decision per quotation version at DB level
CREATE UNIQUE INDEX IF NOT EXISTS "quotation_decisions_one_accepted_per_quotation"
    ON "quotation_decisions" ("quotationId")
    WHERE "decisionType" IN ('ACCEPTED', 'APPROVED');

-- Enforce at most ONE accepted PRIMARY quotation decision per booking at DB level
CREATE UNIQUE INDEX IF NOT EXISTS "quotation_decisions_one_accepted_primary_per_booking"
    ON "quotation_decisions" ("bookingId")
    WHERE "quotationScope" = 'PRIMARY' AND "decisionType" IN ('ACCEPTED', 'APPROVED');

CREATE INDEX IF NOT EXISTS "quotation_decisions_bookingId_decidedAt_idx"
    ON "quotation_decisions" ("bookingId", "decidedAt" ASC);
CREATE INDEX IF NOT EXISTS "quotation_decisions_quotationId_decidedAt_idx"
    ON "quotation_decisions" ("quotationId", "decidedAt" ASC);

-- -----------------------------------------------------------------
-- 2. QUOTATION COMMERCIAL IMMUTABILITY & LIFECYCLE TRIGGER
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION kaamconnect_enforce_quotation_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'quotations records are strictly non-deletable';
    END IF;

    -- Commercial content, pricing, scope, currency, and version identity are strictly immutable
    IF (
        NEW."id" IS DISTINCT FROM OLD."id" OR
        NEW."quotationNumber" IS DISTINCT FROM OLD."quotationNumber" OR
        NEW."bookingId" IS DISTINCT FROM OLD."bookingId" OR
        NEW."inspectorProviderId" IS DISTINCT FROM OLD."inspectorProviderId" OR
        NEW."createdByUserId" IS DISTINCT FROM OLD."createdByUserId" OR
        NEW."quotationScope" IS DISTINCT FROM OLD."quotationScope" OR
        NEW."parentQuotationId" IS DISTINCT FROM OLD."parentQuotationId" OR
        NEW."revisionNumber" IS DISTINCT FROM OLD."revisionNumber" OR
        NEW."revisionReason" IS DISTINCT FROM OLD."revisionReason" OR
        NEW."currency" IS DISTINCT FROM OLD."currency" OR
        NEW."laborCharges" IS DISTINCT FROM OLD."laborCharges" OR
        NEW."materialCharges" IS DISTINCT FROM OLD."materialCharges" OR
        NEW."otherCharges" IS DISTINCT FROM OLD."otherCharges" OR
        NEW."subtotalPaise" IS DISTINCT FROM OLD."subtotalPaise" OR
        NEW."taxTotalPaise" IS DISTINCT FROM OLD."taxTotalPaise" OR
        NEW."discountTotalPaise" IS DISTINCT FROM OLD."discountTotalPaise" OR
        NEW."transportChargesPaise" IS DISTINCT FROM OLD."transportChargesPaise" OR
        NEW."totalAmount" IS DISTINCT FROM OLD."totalAmount" OR
        NEW."totalAmountPaise" IS DISTINCT FROM OLD."totalAmountPaise" OR
        NEW."validityHours" IS DISTINCT FROM OLD."validityHours" OR
        NEW."expiresAt" IS DISTINCT FROM OLD."expiresAt" OR
        NEW."notes" IS DISTINCT FROM OLD."notes" OR
        NEW."warrantyTerms" IS DISTINCT FROM OLD."warrantyTerms" OR
        NEW."submittedAt" IS DISTINCT FROM OLD."submittedAt" OR
        NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    ) THEN
        RAISE EXCEPTION 'Submitted quotation % commercial fields are immutable', OLD."id";
    END IF;

    -- Monotonic lifecycle enforcement
    IF OLD."status" = 'SUPERSEDED' THEN
        RAISE EXCEPTION 'Superseded quotation % cannot be altered', OLD."id";
    END IF;

    IF OLD."status" = 'APPROVED' THEN
        IF (
            NEW."status" IS DISTINCT FROM OLD."status" OR
            NEW."customerDecision" IS DISTINCT FROM OLD."customerDecision" OR
            NEW."decidedByUserId" IS DISTINCT FROM OLD."decidedByUserId" OR
            NEW."decisionAt" IS DISTINCT FROM OLD."decisionAt" OR
            NEW."approvedTotalPaise" IS DISTINCT FROM OLD."approvedTotalPaise" OR
            NEW."approvedAt" IS DISTINCT FROM OLD."approvedAt" OR
            NEW."rejectionReason" IS DISTINCT FROM OLD."rejectionReason" OR
            NEW."clarificationNote" IS DISTINCT FROM OLD."clarificationNote" OR
            NEW."clarificationRequestedAt" IS DISTINCT FROM OLD."clarificationRequestedAt"
        ) THEN
            RAISE EXCEPTION 'Approved quotation % cannot alter status or approval decision fields', OLD."id";
        END IF;

        IF NEW."workStartedAt" IS DISTINCT FROM OLD."workStartedAt" THEN
            IF OLD."quotationScope" <> 'ADDITIONAL_WORK' OR OLD."workStartedAt" IS NOT NULL OR NEW."workStartedAt" IS NULL THEN
                RAISE EXCEPTION 'Invalid workStartedAt mutation on approved quotation %', OLD."id";
            END IF;
        END IF;

        IF NEW."workCompletedAt" IS DISTINCT FROM OLD."workCompletedAt" THEN
            IF OLD."quotationScope" <> 'ADDITIONAL_WORK' OR OLD."workCompletedAt" IS NOT NULL OR NEW."workCompletedAt" IS NULL OR NEW."workStartedAt" IS NULL THEN
                RAISE EXCEPTION 'Invalid workCompletedAt mutation on approved quotation %', OLD."id";
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    IF OLD."status" IN ('REJECTED', 'EXPIRED') THEN
        IF NEW."status" IS DISTINCT FROM OLD."status" AND NEW."status" <> 'SUPERSEDED' THEN
            RAISE EXCEPTION 'Quotation % in terminal status % can only transition to SUPERSEDED', OLD."id", OLD."status";
        END IF;
        -- Never erase an earlier rejection/decision snapshot when superseding
        IF (
            NEW."customerDecision" IS DISTINCT FROM OLD."customerDecision" OR
            NEW."decidedByUserId" IS DISTINCT FROM OLD."decidedByUserId" OR
            NEW."decisionAt" IS DISTINCT FROM OLD."decisionAt" OR
            NEW."approvedTotalPaise" IS DISTINCT FROM OLD."approvedTotalPaise" OR
            NEW."approvedAt" IS DISTINCT FROM OLD."approvedAt" OR
            NEW."rejectionReason" IS DISTINCT FROM OLD."rejectionReason"
        ) THEN
            RAISE EXCEPTION 'Earlier decision history on quotation % cannot be erased', OLD."id";
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_quotations_immutable ON "quotations";
CREATE TRIGGER trg_quotations_immutable
    BEFORE UPDATE OR DELETE ON "quotations"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_quotation_immutability();

DROP TRIGGER IF EXISTS trg_quotation_items_immutable ON "quotation_items";
CREATE TRIGGER trg_quotation_items_immutable
    BEFORE UPDATE OR DELETE ON "quotation_items"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_pricing_integrity_immutability();

DROP TRIGGER IF EXISTS trg_quotation_decisions_immutable ON "quotation_decisions";
CREATE TRIGGER trg_quotation_decisions_immutable
    BEFORE UPDATE OR DELETE ON "quotation_decisions"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_pricing_integrity_immutability();

REVOKE ALL ON FUNCTION kaamconnect_enforce_quotation_immutability() FROM PUBLIC;

-- -----------------------------------------------------------------
-- 3. LEAST-PRIVILEGE RUNTIME ROLE GRANTS (kaamconnect_api)
-- -----------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'kaamconnect_owner') THEN
        ALTER FUNCTION kaamconnect_enforce_quotation_immutability() OWNER TO kaamconnect_owner;
    END IF;

    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'kaamconnect_api') THEN
        GRANT SELECT, INSERT, UPDATE ON "quotations" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "quotations" FROM kaamconnect_api;

        GRANT SELECT, INSERT ON "quotation_items" TO kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON "quotation_items" FROM kaamconnect_api;

        GRANT SELECT, INSERT ON "quotation_decisions" TO kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON "quotation_decisions" FROM kaamconnect_api;
    END IF;
END
$$;
