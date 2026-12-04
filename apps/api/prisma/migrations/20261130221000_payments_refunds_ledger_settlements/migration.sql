-- Phase 3, Batch 2D-H (Part 2): Payments, Gateway Events, Refunds, Commission Ledger,
-- Provider Settlements, Financial Adjustments, Immutability Triggers & Least-Privilege Grants.
-- Additive, non-destructive migration.

-- -----------------------------------------------------------------
-- 1. EXTEND BOOKINGS WITH CURRENCY & IMMUTABLE SNAPSHOT FIELDS
-- -----------------------------------------------------------------
ALTER TABLE "bookings"
    ADD COLUMN IF NOT EXISTS "currency" "Currency" NOT NULL DEFAULT 'INR',
    ADD COLUMN IF NOT EXISTS "totalAmountPaise" INTEGER,
    ADD COLUMN IF NOT EXISTS "commissionRateBpsSnapshot" INTEGER;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_bookings_commission_rate_bps_range'
    ) THEN
        ALTER TABLE "bookings"
            ADD CONSTRAINT "chk_bookings_commission_rate_bps_range"
            CHECK ("commissionRateBpsSnapshot" IS NULL OR ("commissionRateBpsSnapshot" >= 0 AND "commissionRateBpsSnapshot" <= 10000));
    END IF;
END
$$;

-- -----------------------------------------------------------------
-- 2. EXTEND PAYMENTS WITH PAISE TRACKING, SNAPSHOT & LIFECYCLE FIELDS
-- -----------------------------------------------------------------
ALTER TABLE "payments"
    ADD COLUMN IF NOT EXISTS "quotationId" UUID,
    ADD COLUMN IF NOT EXISTS "amountPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "capturedAmountPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "refundedAmountPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "requestHash" VARCHAR(64),
    ADD COLUMN IF NOT EXISTS "financialSnapshot" JSONB,
    ADD COLUMN IF NOT EXISTS "authorizedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "capturedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "failedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "failureCode" VARCHAR(80),
    ADD COLUMN IF NOT EXISTS "failureReason" VARCHAR(500),
    ADD COLUMN IF NOT EXISTS "attemptCount" INTEGER NOT NULL DEFAULT 1;

-- Backfill paise for any pre-existing rows cleanly without floating point
UPDATE "payments"
SET "amountPaise" = ROUND("amount" * 100)::INTEGER,
    "capturedAmountPaise" = CASE WHEN "status" IN ('PAID', 'CAPTURED') THEN ROUND("amount" * 100)::INTEGER ELSE 0 END
WHERE "amountPaise" = 0 AND "amount" > 0;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_quotationId_fkey') THEN
        ALTER TABLE "payments"
            ADD CONSTRAINT "payments_quotationId_fkey"
            FOREIGN KEY ("quotationId") REFERENCES "quotations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_payments_amount_paise_positive') THEN
        ALTER TABLE "payments"
            ADD CONSTRAINT "chk_payments_amount_paise_positive"
            CHECK ("amountPaise" > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_payments_captured_bounds') THEN
        ALTER TABLE "payments"
            ADD CONSTRAINT "chk_payments_captured_bounds"
            CHECK ("capturedAmountPaise" >= 0 AND "capturedAmountPaise" <= "amountPaise");
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_payments_refunded_bounds') THEN
        ALTER TABLE "payments"
            ADD CONSTRAINT "chk_payments_refunded_bounds"
            CHECK ("refundedAmountPaise" >= 0 AND "refundedAmountPaise" <= "capturedAmountPaise");
    END IF;
END
$$;

-- Prevent duplicate simultaneous pre-capture payments for the same booking
CREATE UNIQUE INDEX IF NOT EXISTS "payments_one_active_pending_per_booking"
    ON "payments" ("bookingId")
    WHERE "status" IN ('CREATED', 'PENDING', 'AUTHORIZED');

CREATE INDEX IF NOT EXISTS "payments_gatewayOrderId_idx"
    ON "payments" ("gatewayOrderId");

-- -----------------------------------------------------------------
-- 3. PAYMENT TRANSACTIONS (IMMUTABLE APPEND-ONLY GATEWAY ATTEMPT LOG)
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "payment_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "paymentId" UUID NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "transactionType" VARCHAR(40) NOT NULL,
    "status" "PaymentStatus" NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "currency" "Currency" NOT NULL DEFAULT 'INR',
    "gatewayProvider" VARCHAR(50) NOT NULL,
    "gatewayOrderId" VARCHAR(100),
    "gatewayTransactionId" VARCHAR(100),
    "errorCode" VARCHAR(80),
    "errorMessage" VARCHAR(500),
    "sanitizedPayload" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_payment_tx_amount_positive" CHECK ("amountPaise" > 0),
    CONSTRAINT "payment_transactions_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "payment_transactions_paymentId_createdAt_idx"
    ON "payment_transactions" ("paymentId", "createdAt" ASC);
CREATE INDEX IF NOT EXISTS "payment_transactions_gatewayOrderId_idx"
    ON "payment_transactions" ("gatewayOrderId");

-- -----------------------------------------------------------------
-- 4. EXTEND REFUNDS WITH APPROVAL/EXECUTION SEPARATION & PAISE
-- -----------------------------------------------------------------
ALTER TABLE "refunds"
    ADD COLUMN IF NOT EXISTS "currency" "Currency" NOT NULL DEFAULT 'INR',
    ADD COLUMN IF NOT EXISTS "amountPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "refundType" "RefundType" NOT NULL DEFAULT 'PARTIAL',
    ADD COLUMN IF NOT EXISTS "complaintId" UUID,
    ADD COLUMN IF NOT EXISTS "cancellationId" UUID,
    ADD COLUMN IF NOT EXISTS "requestedByUserId" UUID,
    ADD COLUMN IF NOT EXISTS "requestedByRole" VARCHAR(30),
    ADD COLUMN IF NOT EXISTS "approvedByAdminId" UUID,
    ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "rejectedByAdminId" UUID,
    ADD COLUMN IF NOT EXISTS "rejectedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "rejectionReason" VARCHAR(500),
    ADD COLUMN IF NOT EXISTS "executedByAdminId" UUID,
    ADD COLUMN IF NOT EXISTS "failedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "failureReason" VARCHAR(500),
    ADD COLUMN IF NOT EXISTS "retryCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "gatewayResponse" JSONB;

UPDATE "refunds"
SET "amountPaise" = ROUND("amount" * 100)::INTEGER
WHERE "amountPaise" = 0 AND "amount" > 0;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_refunds_amount_paise_positive') THEN
        ALTER TABLE "refunds"
            ADD CONSTRAINT "chk_refunds_amount_paise_positive"
            CHECK ("amountPaise" > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refunds_complaintId_fkey') THEN
        ALTER TABLE "refunds"
            ADD CONSTRAINT "refunds_complaintId_fkey"
            FOREIGN KEY ("complaintId") REFERENCES "complaints"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refunds_cancellationId_fkey') THEN
        ALTER TABLE "refunds"
            ADD CONSTRAINT "refunds_cancellationId_fkey"
            FOREIGN KEY ("cancellationId") REFERENCES "booking_cancellations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refunds_requestedByUserId_fkey') THEN
        ALTER TABLE "refunds"
            ADD CONSTRAINT "refunds_requestedByUserId_fkey"
            FOREIGN KEY ("requestedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refunds_approvedByAdminId_fkey') THEN
        ALTER TABLE "refunds"
            ADD CONSTRAINT "refunds_approvedByAdminId_fkey"
            FOREIGN KEY ("approvedByAdminId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refunds_rejectedByAdminId_fkey') THEN
        ALTER TABLE "refunds"
            ADD CONSTRAINT "refunds_rejectedByAdminId_fkey"
            FOREIGN KEY ("rejectedByAdminId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refunds_executedByAdminId_fkey') THEN
        ALTER TABLE "refunds"
            ADD CONSTRAINT "refunds_executedByAdminId_fkey"
            FOREIGN KEY ("executedByAdminId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS "refunds_status_createdAt_idx" ON "refunds" ("status", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "refunds_complaintId_idx" ON "refunds" ("complaintId");

-- -----------------------------------------------------------------
-- 5. PAYMENT GATEWAY EVENTS (WEBHOOK IDEMPOTENCY & AUDIT)
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "payment_gateway_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "gatewayProvider" VARCHAR(50) NOT NULL,
    "eventId" VARCHAR(120) NOT NULL,
    "eventType" VARCHAR(80) NOT NULL,
    "paymentId" UUID,
    "refundId" UUID,
    "gatewayOrderId" VARCHAR(100),
    "gatewayTransactionId" VARCHAR(100),
    "amountPaise" INTEGER,
    "currency" "Currency",
    "signatureVerified" BOOLEAN NOT NULL DEFAULT false,
    "processingStatus" "WebhookProcessingStatus" NOT NULL DEFAULT 'RECEIVED',
    "payloadHash" VARCHAR(64) NOT NULL,
    "sanitizedPayload" JSONB NOT NULL,
    "errorMessage" VARCHAR(500),
    "processedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_gateway_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_gateway_events_gatewayProvider_eventId_key" UNIQUE ("gatewayProvider", "eventId"),
    CONSTRAINT "payment_gateway_events_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "payment_gateway_events_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "refunds"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "payment_gateway_events_paymentId_createdAt_idx"
    ON "payment_gateway_events" ("paymentId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "payment_gateway_events_processingStatus_createdAt_idx"
    ON "payment_gateway_events" ("processingStatus", "createdAt" DESC);

-- -----------------------------------------------------------------
-- 6. FINANCIAL IDEMPOTENCY RECORDS (EXACT REQUEST HASH VERIFICATION)
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "financial_idempotency_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "scope" VARCHAR(60) NOT NULL,
    "actorUserId" UUID NOT NULL,
    "idempotencyKey" VARCHAR(100) NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "resourceType" VARCHAR(50) NOT NULL,
    "resourceId" UUID NOT NULL,
    "responseStatusCode" INTEGER NOT NULL,
    "responseBody" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_idempotency_records_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "financial_idempotency_scope_actor_key_unique" UNIQUE ("scope", "actorUserId", "idempotencyKey")
);

CREATE INDEX IF NOT EXISTS "financial_idempotency_resource_idx"
    ON "financial_idempotency_records" ("resourceType", "resourceId");

-- -----------------------------------------------------------------
-- 7. EXTEND COMMISSIONS WITH PAISE SNAPSHOT & ACCOUNTING INVARIANT
-- -----------------------------------------------------------------
ALTER TABLE "commissions"
    ADD COLUMN IF NOT EXISTS "paymentId" UUID,
    ADD COLUMN IF NOT EXISTS "quotationId" UUID,
    ADD COLUMN IF NOT EXISTS "currency" "Currency" NOT NULL DEFAULT 'INR',
    ADD COLUMN IF NOT EXISTS "grossAmountPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "commissionRateBps" INTEGER NOT NULL DEFAULT 1000,
    ADD COLUMN IF NOT EXISTS "commissionAmountPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "platformFeePaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "taxAmountPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "discountAmountPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "netProviderEarningsPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "roundingPolicy" VARCHAR(30) NOT NULL DEFAULT 'HALF_EVEN',
    ADD COLUMN IF NOT EXISTS "eligibleAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "eligibilityHoldReason" VARCHAR(255);

UPDATE "commissions"
SET "grossAmountPaise" = ROUND("grossAmount" * 100)::INTEGER,
    "commissionRateBps" = ROUND("commissionRate" * 100)::INTEGER,
    "commissionAmountPaise" = ROUND("commissionAmount" * 100)::INTEGER,
    "platformFeePaise" = ROUND("platformFee" * 100)::INTEGER,
    "netProviderEarningsPaise" = ROUND("netProviderEarnings" * 100)::INTEGER
WHERE "grossAmountPaise" = 0 AND "grossAmount" > 0;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'commissions_paymentId_fkey') THEN
        ALTER TABLE "commissions"
            ADD CONSTRAINT "commissions_paymentId_fkey"
            FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'commissions_quotationId_fkey') THEN
        ALTER TABLE "commissions"
            ADD CONSTRAINT "commissions_quotationId_fkey"
            FOREIGN KEY ("quotationId") REFERENCES "quotations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_commissions_non_negative') THEN
        ALTER TABLE "commissions"
            ADD CONSTRAINT "chk_commissions_non_negative"
            CHECK (
                "grossAmountPaise" >= 0 AND
                "commissionRateBps" >= 0 AND "commissionRateBps" <= 10000 AND
                "commissionAmountPaise" >= 0 AND
                "platformFeePaise" >= 0 AND
                "taxAmountPaise" >= 0 AND
                "discountAmountPaise" >= 0 AND
                "netProviderEarningsPaise" >= 0
            );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_commissions_conservation') THEN
        ALTER TABLE "commissions"
            ADD CONSTRAINT "chk_commissions_conservation"
            CHECK (
                ("commissionAmountPaise" + "netProviderEarningsPaise" + "platformFeePaise" + "taxAmountPaise") = "grossAmountPaise"
            );
    END IF;
END
$$;

-- -----------------------------------------------------------------
-- 8. EXTEND SETTLEMENTS WITH REQUEST/APPROVAL/PAID/FAILURE METADATA
-- -----------------------------------------------------------------
ALTER TABLE "settlements"
    ADD COLUMN IF NOT EXISTS "currency" "Currency" NOT NULL DEFAULT 'INR',
    ADD COLUMN IF NOT EXISTS "amountPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "idempotencyKey" VARCHAR(100),
    ADD COLUMN IF NOT EXISTS "requestedByUserId" UUID,
    ADD COLUMN IF NOT EXISTS "approvedByAdminId" UUID,
    ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "rejectedByAdminId" UUID,
    ADD COLUMN IF NOT EXISTS "rejectedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "rejectionReason" VARCHAR(500),
    ADD COLUMN IF NOT EXISTS "processedByAdminId" UUID,
    ADD COLUMN IF NOT EXISTS "failedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "failureReason" VARCHAR(500),
    ADD COLUMN IF NOT EXISTS "retryCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "metadata" JSONB;

UPDATE "settlements"
SET "amountPaise" = ROUND("totalAmount" * 100)::INTEGER
WHERE "amountPaise" = 0 AND "totalAmount" > 0;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_settlements_amount_paise_positive') THEN
        ALTER TABLE "settlements"
            ADD CONSTRAINT "chk_settlements_amount_paise_positive"
            CHECK ("amountPaise" > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settlements_idempotencyKey_key') THEN
        ALTER TABLE "settlements"
            ADD CONSTRAINT "settlements_idempotencyKey_key" UNIQUE ("idempotencyKey");
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settlements_requestedByUserId_fkey') THEN
        ALTER TABLE "settlements"
            ADD CONSTRAINT "settlements_requestedByUserId_fkey"
            FOREIGN KEY ("requestedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settlements_approvedByAdminId_fkey') THEN
        ALTER TABLE "settlements"
            ADD CONSTRAINT "settlements_approvedByAdminId_fkey"
            FOREIGN KEY ("approvedByAdminId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settlements_rejectedByAdminId_fkey') THEN
        ALTER TABLE "settlements"
            ADD CONSTRAINT "settlements_rejectedByAdminId_fkey"
            FOREIGN KEY ("rejectedByAdminId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settlements_processedByAdminId_fkey') THEN
        ALTER TABLE "settlements"
            ADD CONSTRAINT "settlements_processedByAdminId_fkey"
            FOREIGN KEY ("processedByAdminId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS "settlements_status_createdAt_idx" ON "settlements" ("status", "createdAt" DESC);

-- -----------------------------------------------------------------
-- 9. FINANCIAL ADJUSTMENTS (IMMUTABLE COMPENSATING ADJUSTMENTS)
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "financial_adjustments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "adjustmentReference" VARCHAR(30) NOT NULL,
    "direction" "FinancialAdjustmentDirection" NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "currency" "Currency" NOT NULL DEFAULT 'INR',
    "providerId" UUID,
    "bookingId" UUID,
    "paymentId" UUID,
    "settlementId" UUID,
    "reason" TEXT NOT NULL,
    "idempotencyKey" VARCHAR(100) NOT NULL,
    "createdByAdminId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_adjustments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "financial_adjustments_adjustmentReference_key" UNIQUE ("adjustmentReference"),
    CONSTRAINT "financial_adjustments_idempotencyKey_key" UNIQUE ("idempotencyKey"),
    CONSTRAINT "chk_financial_adjustments_amount_positive" CHECK ("amountPaise" > 0),
    CONSTRAINT "financial_adjustments_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "provider_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "financial_adjustments_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "financial_adjustments_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "financial_adjustments_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "financial_adjustments_createdByAdminId_fkey" FOREIGN KEY ("createdByAdminId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "financial_adjustments_providerId_createdAt_idx"
    ON "financial_adjustments" ("providerId", "createdAt" DESC);

-- -----------------------------------------------------------------
-- 10. FINANCIAL LEDGER ENTRIES (IMMUTABLE DOUBLE-ENTRY LEDGER)
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "financial_ledger_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "journalBatchId" UUID NOT NULL,
    "eventType" "LedgerEventType" NOT NULL,
    "accountType" "LedgerAccountType" NOT NULL,
    "direction" "LedgerEntryDirection" NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "currency" "Currency" NOT NULL DEFAULT 'INR',
    "providerId" UUID,
    "bookingId" UUID,
    "paymentId" UUID,
    "refundId" UUID,
    "settlementId" UUID,
    "adjustmentId" UUID,
    "idempotencyKey" VARCHAR(150) NOT NULL,
    "postedByUserId" UUID,
    "description" VARCHAR(255) NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_ledger_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "financial_ledger_entries_idempotencyKey_key" UNIQUE ("idempotencyKey"),
    CONSTRAINT "chk_ledger_amount_positive" CHECK ("amountPaise" > 0),
    CONSTRAINT "financial_ledger_entries_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "provider_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "financial_ledger_entries_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "financial_ledger_entries_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "financial_ledger_entries_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "financial_ledger_entries_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "financial_ledger_entries_adjustmentId_fkey" FOREIGN KEY ("adjustmentId") REFERENCES "financial_adjustments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "financial_ledger_entries_postedByUserId_fkey" FOREIGN KEY ("postedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "financial_ledger_journalBatchId_idx"
    ON "financial_ledger_entries" ("journalBatchId");
CREATE INDEX IF NOT EXISTS "financial_ledger_provider_account_created_idx"
    ON "financial_ledger_entries" ("providerId", "accountType", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "financial_ledger_booking_created_idx"
    ON "financial_ledger_entries" ("bookingId", "createdAt" ASC);
CREATE INDEX IF NOT EXISTS "financial_ledger_paymentId_idx"
    ON "financial_ledger_entries" ("paymentId");
CREATE INDEX IF NOT EXISTS "financial_ledger_settlementId_idx"
    ON "financial_ledger_entries" ("settlementId");

-- -----------------------------------------------------------------
-- 11. IMMUTABILITY & DOUBLE-ENTRY BALANCE TRIGGERS
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION kaamconnect_enforce_financial_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION '% is strictly append-only and immutable; UPDATE and DELETE are forbidden', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_financial_ledger_immutable ON "financial_ledger_entries";
CREATE TRIGGER trg_financial_ledger_immutable
    BEFORE UPDATE OR DELETE ON "financial_ledger_entries"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_financial_immutability();

DROP TRIGGER IF EXISTS trg_financial_adjustments_immutable ON "financial_adjustments";
CREATE TRIGGER trg_financial_adjustments_immutable
    BEFORE UPDATE OR DELETE ON "financial_adjustments"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_financial_immutability();

DROP TRIGGER IF EXISTS trg_payment_transactions_immutable ON "payment_transactions";
CREATE TRIGGER trg_payment_transactions_immutable
    BEFORE UPDATE OR DELETE ON "payment_transactions"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_financial_immutability();

DROP TRIGGER IF EXISTS trg_financial_idempotency_immutable ON "financial_idempotency_records";
CREATE TRIGGER trg_financial_idempotency_immutable
    BEFORE UPDATE OR DELETE ON "financial_idempotency_records"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_financial_immutability();

-- Deferred constraint trigger guaranteeing SUM(DEBIT) = SUM(CREDIT) per journalBatchId at COMMIT
CREATE OR REPLACE FUNCTION kaamconnect_verify_ledger_journal_balanced()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_imbalance BIGINT;
BEGIN
    SELECT COALESCE(SUM(
        CASE WHEN "direction" = 'DEBIT' THEN "amountPaise"::BIGINT
             ELSE -("amountPaise"::BIGINT)
        END
    ), 0)
    INTO v_imbalance
    FROM public."financial_ledger_entries"
    WHERE "journalBatchId" = NEW."journalBatchId";

    IF v_imbalance <> 0 THEN
        RAISE EXCEPTION 'Unbalanced ledger journal batch %: net debit-credit imbalance = % paise',
            NEW."journalBatchId", v_imbalance;
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_ledger_journal_balanced ON "financial_ledger_entries";
CREATE CONSTRAINT TRIGGER trg_ledger_journal_balanced
    AFTER INSERT ON "financial_ledger_entries"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_verify_ledger_journal_balanced();

-- -----------------------------------------------------------------
-- 12. LEAST-PRIVILEGE RUNTIME ROLE GRANTS (kaamconnect_api)
-- -----------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'kaamconnect_api') THEN
        GRANT SELECT, INSERT, UPDATE ON "payments" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "payments" FROM kaamconnect_api;

        GRANT SELECT, INSERT ON "payment_transactions" TO kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON "payment_transactions" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "payment_gateway_events" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "payment_gateway_events" FROM kaamconnect_api;

        GRANT SELECT, INSERT ON "financial_idempotency_records" TO kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON "financial_idempotency_records" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "refunds" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "refunds" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "commissions" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "commissions" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "settlements" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "settlements" FROM kaamconnect_api;

        GRANT SELECT, INSERT ON "financial_adjustments" TO kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON "financial_adjustments" FROM kaamconnect_api;

        GRANT SELECT, INSERT ON "financial_ledger_entries" TO kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON "financial_ledger_entries" FROM kaamconnect_api;
    END IF;
END
$$;
