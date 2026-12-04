-- Phase 3, Batch 2D-I (Part 2): Hybrid Pricing Snapshots, Quotations Revisioning,
-- Cancellation Intelligence, Marketplace Integrity Reporting, Risk Events, Investigations,
-- Provider Code of Conduct, Immutability Triggers & Least-Privilege Runtime Grants.

-- -----------------------------------------------------------------
-- 1. EXTEND SERVICES & PROVIDER_PROFILES
-- -----------------------------------------------------------------
ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS "inspectionFeeRefundable" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "inspectionFeePolicy" VARCHAR(500),
    ADD COLUMN IF NOT EXISTS "taxRateBps" INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_services_version_positive') THEN
        ALTER TABLE "services"
            ADD CONSTRAINT "chk_services_version_positive" CHECK ("version" >= 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_services_tax_rate_bps_range') THEN
        ALTER TABLE "services"
            ADD CONSTRAINT "chk_services_tax_rate_bps_range" CHECK ("taxRateBps" >= 0 AND "taxRateBps" <= 10000);
    END IF;
END
$$;

ALTER TABLE "provider_profiles"
    ADD COLUMN IF NOT EXISTS "integrityRestrictedUntil" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "integrityRestrictionReason" VARCHAR(500);

-- -----------------------------------------------------------------
-- 2. EXTEND BOOKINGS & CREATE IMMUTABLE BOOKING PRICING SNAPSHOTS
-- -----------------------------------------------------------------
ALTER TABLE "bookings"
    ADD COLUMN IF NOT EXISTS "pricingModelSnapshot" "PricingModel",
    ADD COLUMN IF NOT EXISTS "arrivalRecordedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "inspectionRecordedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "inspectionNotes" TEXT;

CREATE TABLE IF NOT EXISTS "booking_pricing_snapshots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "bookingId" UUID NOT NULL,
    "pricingModel" "PricingModel" NOT NULL,
    "cataloguePricingType" "PricingType" NOT NULL,
    "serviceId" UUID NOT NULL,
    "serviceVersion" INTEGER NOT NULL,
    "serviceSlugSnapshot" VARCHAR(100) NOT NULL,
    "serviceNameEnSnapshot" VARCHAR(150) NOT NULL,
    "serviceNameHiSnapshot" VARCHAR(200),
    "baseAmountPaise" INTEGER NOT NULL,
    "currency" "Currency" NOT NULL DEFAULT 'INR',
    "inspectionFeePaise" INTEGER NOT NULL DEFAULT 0,
    "inspectionFeeRefundable" BOOLEAN NOT NULL DEFAULT true,
    "inspectionFeePolicy" VARCHAR(500),
    "cancellationPolicySummary" TEXT NOT NULL,
    "inclusionsSnapshot" JSONB NOT NULL DEFAULT '[]',
    "exclusionsSnapshot" JSONB NOT NULL DEFAULT '[]',
    "platformFeePaise" INTEGER NOT NULL DEFAULT 0,
    "taxRateBpsSnapshot" INTEGER NOT NULL DEFAULT 0,
    "taxAmountPaise" INTEGER NOT NULL DEFAULT 0,
    "commissionRateBpsSnapshot" INTEGER NOT NULL,
    "customerVisibleTerms" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_pricing_snapshots_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "booking_pricing_snapshots_bookingId_key" UNIQUE ("bookingId"),
    CONSTRAINT "chk_pricing_snapshot_amounts_non_negative" CHECK (
        "baseAmountPaise" >= 0 AND
        "inspectionFeePaise" >= 0 AND
        "platformFeePaise" >= 0 AND
        "taxAmountPaise" >= 0 AND
        "taxRateBpsSnapshot" >= 0 AND "taxRateBpsSnapshot" <= 10000 AND
        "commissionRateBpsSnapshot" >= 0 AND "commissionRateBpsSnapshot" <= 10000
    ),
    CONSTRAINT "booking_pricing_snapshots_bookingId_fkey"
        FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "booking_pricing_snapshots_serviceId_fkey"
        FOREIGN KEY ("serviceId") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "booking_pricing_snapshots_serviceId_version_idx"
    ON "booking_pricing_snapshots" ("serviceId", "serviceVersion");

-- -----------------------------------------------------------------
-- 3. EXTEND QUOTATIONS & QUOTATION ITEMS (VERSIONED + ADDITIONAL WORK)
-- -----------------------------------------------------------------
ALTER TABLE "quotations"
    ADD COLUMN IF NOT EXISTS "createdByUserId" UUID,
    ADD COLUMN IF NOT EXISTS "quotationScope" "QuotationScope" NOT NULL DEFAULT 'PRIMARY',
    ADD COLUMN IF NOT EXISTS "parentQuotationId" UUID,
    ADD COLUMN IF NOT EXISTS "revisionReason" VARCHAR(500),
    ADD COLUMN IF NOT EXISTS "currency" "Currency" NOT NULL DEFAULT 'INR',
    ADD COLUMN IF NOT EXISTS "subtotalPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "taxTotalPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "discountTotalPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "transportChargesPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "totalAmountPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "expiresAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "customerDecision" "QuotationDecisionType",
    ADD COLUMN IF NOT EXISTS "decidedByUserId" UUID,
    ADD COLUMN IF NOT EXISTS "approvedTotalPaise" INTEGER,
    ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "clarificationNote" TEXT,
    ADD COLUMN IF NOT EXISTS "clarificationRequestedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "warrantyTerms" VARCHAR(500),
    ADD COLUMN IF NOT EXISTS "workStartedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "workCompletedAt" TIMESTAMPTZ(6);

UPDATE "quotations"
SET "totalAmountPaise" = ROUND("totalAmount" * 100)::INTEGER,
    "subtotalPaise" = ROUND(("laborCharges" + "materialCharges" + "otherCharges") * 100)::INTEGER
WHERE "totalAmountPaise" = 0 AND "totalAmount" > 0;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quotations_createdByUserId_fkey') THEN
        ALTER TABLE "quotations"
            ADD CONSTRAINT "quotations_createdByUserId_fkey"
            FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quotations_decidedByUserId_fkey') THEN
        ALTER TABLE "quotations"
            ADD CONSTRAINT "quotations_decidedByUserId_fkey"
            FOREIGN KEY ("decidedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quotations_parentQuotationId_fkey') THEN
        ALTER TABLE "quotations"
            ADD CONSTRAINT "quotations_parentQuotationId_fkey"
            FOREIGN KEY ("parentQuotationId") REFERENCES "quotations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quotations_bookingId_quotationScope_revisionNumber_key') THEN
        ALTER TABLE "quotations"
            ADD CONSTRAINT "quotations_bookingId_quotationScope_revisionNumber_key"
            UNIQUE ("bookingId", "quotationScope", "revisionNumber");
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_quotations_revision_positive') THEN
        ALTER TABLE "quotations"
            ADD CONSTRAINT "chk_quotations_revision_positive" CHECK ("revisionNumber" >= 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_quotations_paise_bounds') THEN
        ALTER TABLE "quotations"
            ADD CONSTRAINT "chk_quotations_paise_bounds" CHECK (
                "subtotalPaise" >= 0 AND
                "taxTotalPaise" >= 0 AND
                "discountTotalPaise" >= 0 AND
                "transportChargesPaise" >= 0 AND
                "totalAmountPaise" >= 0 AND
                ("approvedTotalPaise" IS NULL OR "approvedTotalPaise" = "totalAmountPaise")
            );
    END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS "quotations_one_active_pending_per_booking_scope"
    ON "quotations" ("bookingId", "quotationScope")
    WHERE "status" IN ('PENDING_APPROVAL', 'CLARIFICATION_REQUESTED');

CREATE UNIQUE INDEX IF NOT EXISTS "quotations_one_approved_primary_per_booking"
    ON "quotations" ("bookingId")
    WHERE "quotationScope" = 'PRIMARY' AND "status" = 'APPROVED';

CREATE INDEX IF NOT EXISTS "quotations_bookingId_quotationScope_status_idx"
    ON "quotations" ("bookingId", "quotationScope", "status");

ALTER TABLE "quotation_items"
    ADD COLUMN IF NOT EXISTS "lineItemType" "QuotationItemType" NOT NULL DEFAULT 'LABOUR',
    ADD COLUMN IF NOT EXISTS "unitPricePaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "taxAmountPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "discountAmountPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "lineTotalPaise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "warrantyTerms" VARCHAR(500);

UPDATE "quotation_items"
SET "unitPricePaise" = ROUND("unitPrice" * 100)::INTEGER,
    "lineTotalPaise" = ROUND("totalPrice" * 100)::INTEGER
WHERE "lineTotalPaise" = 0 AND "totalPrice" > 0;

-- -----------------------------------------------------------------
-- 4. EXTEND BOOKING CANCELLATIONS (CANCELLATION INTELLIGENCE)
-- -----------------------------------------------------------------
ALTER TABLE "booking_cancellations"
    ADD COLUMN IF NOT EXISTS "reasonCode" "CancellationReasonCode",
    ADD COLUMN IF NOT EXISTS "explanation" TEXT,
    ADD COLUMN IF NOT EXISTS "bookingStatusAtCancellation" "BookingStatus",
    ADD COLUMN IF NOT EXISTS "assignmentStatusAtCancellation" "AssignmentStatus",
    ADD COLUMN IF NOT EXISTS "providerIdAtCancellation" UUID,
    ADD COLUMN IF NOT EXISTS "providerAccepted" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "arrivalOrInspectionRecorded" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "quotationSubmitted" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "quotationStatusSnapshot" "QuotationStatus",
    ADD COLUMN IF NOT EXISTS "workStarted" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "pricingSnapshotId" UUID,
    ADD COLUMN IF NOT EXISTS "latestQuotationId" UUID,
    ADD COLUMN IF NOT EXISTS "inspectionFeePolicyDisclosed" BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_cancellations_pricingSnapshotId_fkey') THEN
        ALTER TABLE "booking_cancellations"
            ADD CONSTRAINT "booking_cancellations_pricingSnapshotId_fkey"
            FOREIGN KEY ("pricingSnapshotId") REFERENCES "booking_pricing_snapshots"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_cancellations_latestQuotationId_fkey') THEN
        ALTER TABLE "booking_cancellations"
            ADD CONSTRAINT "booking_cancellations_latestQuotationId_fkey"
            FOREIGN KEY ("latestQuotationId") REFERENCES "quotations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS "booking_cancellations_provider_reason_idx"
    ON "booking_cancellations" ("providerIdAtCancellation", "reasonCode", "cancelledAt" DESC);

-- -----------------------------------------------------------------
-- 5. MARKETPLACE INTEGRITY REPORTS, EVIDENCE, CASES & RISK EVENTS
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "integrity_cases" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "caseNumber" VARCHAR(30) NOT NULL,
    "providerId" UUID NOT NULL,
    "bookingId" UUID,
    "primaryReportId" UUID,
    "status" "IntegrityCaseStatus" NOT NULL DEFAULT 'OPEN',
    "assignedAdminId" UUID,
    "evidenceReviewNotes" TEXT,
    "providerResponse" TEXT,
    "providerRespondedAt" TIMESTAMPTZ(6),
    "customerClarification" TEXT,
    "decisionOutcome" "IntegrityDecisionOutcome",
    "decisionReason" TEXT,
    "decidedByAdminId" UUID,
    "decidedAt" TIMESTAMPTZ(6),
    "restrictionUntil" TIMESTAMPTZ(6),
    "appealStatus" "IntegrityAppealStatus" NOT NULL DEFAULT 'NONE',
    "appealReason" TEXT,
    "appealSubmittedAt" TIMESTAMPTZ(6),
    "appealDecisionReason" TEXT,
    "appealDecidedByAdminId" UUID,
    "appealDecidedAt" TIMESTAMPTZ(6),
    "closedByAdminId" UUID,
    "closedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integrity_cases_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "integrity_cases_caseNumber_key" UNIQUE ("caseNumber"),
    CONSTRAINT "integrity_cases_primaryReportId_key" UNIQUE ("primaryReportId"),
    CONSTRAINT "integrity_cases_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "provider_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "integrity_cases_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "integrity_cases_assignedAdminId_fkey" FOREIGN KEY ("assignedAdminId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "integrity_cases_decidedByAdminId_fkey" FOREIGN KEY ("decidedByAdminId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "integrity_cases_appealDecidedByAdminId_fkey" FOREIGN KEY ("appealDecidedByAdminId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "integrity_cases_closedByAdminId_fkey" FOREIGN KEY ("closedByAdminId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- Enforce at most ONE active investigation case per provider at a time
CREATE UNIQUE INDEX IF NOT EXISTS "integrity_cases_one_active_per_provider"
    ON "integrity_cases" ("providerId")
    WHERE "status" NOT IN ('DECIDED', 'CLOSED');

CREATE INDEX IF NOT EXISTS "integrity_cases_providerId_status_idx"
    ON "integrity_cases" ("providerId", "status");
CREATE INDEX IF NOT EXISTS "integrity_cases_assignedAdminId_status_idx"
    ON "integrity_cases" ("assignedAdminId", "status");

CREATE TABLE IF NOT EXISTS "integrity_reports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reportReference" VARCHAR(30) NOT NULL,
    "bookingId" UUID NOT NULL,
    "reporterUserId" UUID NOT NULL,
    "reporterRole" "IntegrityReporterRole" NOT NULL,
    "customerId" UUID NOT NULL,
    "providerId" UUID,
    "category" "IntegrityReportCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "status" "IntegrityReportStatus" NOT NULL DEFAULT 'SUBMITTED',
    "caseId" UUID,
    "idempotencyKey" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integrity_reports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "integrity_reports_reportReference_key" UNIQUE ("reportReference"),
    CONSTRAINT "integrity_reports_idempotencyKey_key" UNIQUE ("idempotencyKey"),
    CONSTRAINT "integrity_reports_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "integrity_reports_reporterUserId_fkey" FOREIGN KEY ("reporterUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "integrity_reports_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "integrity_reports_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "provider_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "integrity_reports_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "integrity_cases"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'integrity_cases_primaryReportId_fkey') THEN
        ALTER TABLE "integrity_cases"
            ADD CONSTRAINT "integrity_cases_primaryReportId_fkey"
            FOREIGN KEY ("primaryReportId") REFERENCES "integrity_reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END
$$;

-- Prevent duplicate active report submissions by same reporter for the same booking & category
CREATE UNIQUE INDEX IF NOT EXISTS "integrity_reports_one_active_per_reporter_booking_cat"
    ON "integrity_reports" ("bookingId", "reporterUserId", "category")
    WHERE "status" NOT IN ('RESOLVED', 'DISMISSED');

CREATE INDEX IF NOT EXISTS "integrity_reports_bookingId_createdAt_idx"
    ON "integrity_reports" ("bookingId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "integrity_reports_providerId_status_idx"
    ON "integrity_reports" ("providerId", "status");
CREATE INDEX IF NOT EXISTS "integrity_reports_reporterUserId_createdAt_idx"
    ON "integrity_reports" ("reporterUserId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "integrity_reports_caseId_idx"
    ON "integrity_reports" ("caseId");

CREATE TABLE IF NOT EXISTS "integrity_report_evidence" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reportId" UUID NOT NULL,
    "uploadedByUserId" UUID NOT NULL,
    "uploaderRole" VARCHAR(20) NOT NULL,
    "storageKey" VARCHAR(255) NOT NULL,
    "fileSizeBytes" INTEGER NOT NULL,
    "mimeType" VARCHAR(50) NOT NULL,
    "checksumSha256" VARCHAR(64),
    "ingestionStatus" "DocumentIngestionStatus" NOT NULL DEFAULT 'UPLOAD_PENDING',
    "scanResult" VARCHAR(100),
    "scannedAt" TIMESTAMPTZ(6),
    "deletedAt" TIMESTAMPTZ(6),
    "isLegalHold" BOOLEAN NOT NULL DEFAULT false,
    "caption" VARCHAR(255),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integrity_report_evidence_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "integrity_report_evidence_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "integrity_reports"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "integrity_report_evidence_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "integrity_report_evidence_reportId_ingestionStatus_deletedAt_idx"
    ON "integrity_report_evidence" ("reportId", "ingestionStatus", "deletedAt");

CREATE TABLE IF NOT EXISTS "integrity_case_activities" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "caseId" UUID NOT NULL,
    "actorUserId" UUID NOT NULL,
    "actorRole" VARCHAR(20) NOT NULL,
    "actionType" VARCHAR(60) NOT NULL,
    "visibility" VARCHAR(30) NOT NULL DEFAULT 'ADMIN_ONLY',
    "message" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integrity_case_activities_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "integrity_case_activities_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "integrity_cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "integrity_case_activities_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "integrity_case_activities_caseId_createdAt_idx"
    ON "integrity_case_activities" ("caseId", "createdAt" ASC);
CREATE INDEX IF NOT EXISTS "integrity_case_activities_caseId_visibility_idx"
    ON "integrity_case_activities" ("caseId", "visibility");

CREATE TABLE IF NOT EXISTS "marketplace_integrity_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "eventType" VARCHAR(60) NOT NULL,
    "signalCode" VARCHAR(80) NOT NULL,
    "severity" "IntegritySignalSeverity" NOT NULL DEFAULT 'LOW',
    "bookingId" UUID,
    "providerId" UUID,
    "customerId" UUID,
    "cancellationId" UUID,
    "reportId" UUID,
    "quotationId" UUID,
    "ruleSummary" TEXT NOT NULL,
    "explanation" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketplace_integrity_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "marketplace_integrity_events_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "marketplace_integrity_events_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "provider_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "marketplace_integrity_events_cancellationId_fkey" FOREIGN KEY ("cancellationId") REFERENCES "booking_cancellations"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "marketplace_integrity_events_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "integrity_reports"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "marketplace_integrity_events_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "quotations"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "marketplace_integrity_events_providerId_createdAt_idx"
    ON "marketplace_integrity_events" ("providerId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "marketplace_integrity_events_bookingId_createdAt_idx"
    ON "marketplace_integrity_events" ("bookingId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "marketplace_integrity_events_signalCode_createdAt_idx"
    ON "marketplace_integrity_events" ("signalCode", "createdAt" DESC);

-- -----------------------------------------------------------------
-- 6. PROVIDER CODE OF CONDUCT (VERSIONED & IMMUTABLE ACKNOWLEDGEMENTS)
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "conduct_policy_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "versionNumber" INTEGER NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "contentMarkdown" TEXT NOT NULL,
    "policyHash" VARCHAR(64) NOT NULL,
    "requiresReacceptance" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedByAdminId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conduct_policy_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "conduct_policy_versions_versionNumber_key" UNIQUE ("versionNumber"),
    CONSTRAINT "chk_conduct_policy_version_positive" CHECK ("versionNumber" >= 1),
    CONSTRAINT "conduct_policy_versions_publishedByAdminId_fkey" FOREIGN KEY ("publishedByAdminId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "conduct_policy_versions_one_active"
    ON "conduct_policy_versions" ("isActive")
    WHERE "isActive" = true;

CREATE INDEX IF NOT EXISTS "conduct_policy_versions_active_published_idx"
    ON "conduct_policy_versions" ("isActive", "publishedAt" DESC);

CREATE TABLE IF NOT EXISTS "provider_conduct_acknowledgements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "policyVersionId" UUID NOT NULL,
    "policyVersionNumber" INTEGER NOT NULL,
    "policyHashSnapshot" VARCHAR(64) NOT NULL,
    "providerId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "acceptedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ipAddress" VARCHAR(45),
    "userAgent" VARCHAR(255),

    CONSTRAINT "provider_conduct_acknowledgements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "provider_conduct_acknowledgements_policyVersionId_providerId_key" UNIQUE ("policyVersionId", "providerId"),
    CONSTRAINT "provider_conduct_acknowledgements_policyVersionId_fkey" FOREIGN KEY ("policyVersionId") REFERENCES "conduct_policy_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "provider_conduct_acknowledgements_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "provider_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "provider_conduct_acknowledgements_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "provider_conduct_acknowledgements_provider_accepted_idx"
    ON "provider_conduct_acknowledgements" ("providerId", "acceptedAt" DESC);

-- -----------------------------------------------------------------
-- 7. APPEND-ONLY / IMMUTABILITY TRIGGERS
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION kaamconnect_enforce_pricing_integrity_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION '% is strictly immutable; UPDATE and DELETE are forbidden', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_booking_pricing_snapshots_immutable ON "booking_pricing_snapshots";
CREATE TRIGGER trg_booking_pricing_snapshots_immutable
    BEFORE UPDATE OR DELETE ON "booking_pricing_snapshots"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_pricing_integrity_immutability();

DROP TRIGGER IF EXISTS trg_integrity_case_activities_immutable ON "integrity_case_activities";
CREATE TRIGGER trg_integrity_case_activities_immutable
    BEFORE UPDATE OR DELETE ON "integrity_case_activities"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_pricing_integrity_immutability();

DROP TRIGGER IF EXISTS trg_marketplace_integrity_events_immutable ON "marketplace_integrity_events";
CREATE TRIGGER trg_marketplace_integrity_events_immutable
    BEFORE UPDATE OR DELETE ON "marketplace_integrity_events"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_pricing_integrity_immutability();

DROP TRIGGER IF EXISTS trg_provider_conduct_ack_immutable ON "provider_conduct_acknowledgements";
CREATE TRIGGER trg_provider_conduct_ack_immutable
    BEFORE UPDATE OR DELETE ON "provider_conduct_acknowledgements"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_pricing_integrity_immutability();

REVOKE ALL ON FUNCTION kaamconnect_enforce_pricing_integrity_immutability() FROM PUBLIC;

-- -----------------------------------------------------------------
-- 8. LEAST-PRIVILEGE RUNTIME ROLE GRANTS (kaamconnect_api)
-- -----------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'kaamconnect_owner') THEN
        ALTER FUNCTION kaamconnect_enforce_pricing_integrity_immutability() OWNER TO kaamconnect_owner;
    END IF;

    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'kaamconnect_api') THEN
        GRANT SELECT, INSERT ON "booking_pricing_snapshots" TO kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON "booking_pricing_snapshots" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "integrity_reports" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "integrity_reports" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "integrity_report_evidence" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "integrity_report_evidence" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "integrity_cases" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "integrity_cases" FROM kaamconnect_api;

        GRANT SELECT, INSERT ON "integrity_case_activities" TO kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON "integrity_case_activities" FROM kaamconnect_api;

        GRANT SELECT, INSERT ON "marketplace_integrity_events" TO kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON "marketplace_integrity_events" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "conduct_policy_versions" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "conduct_policy_versions" FROM kaamconnect_api;

        GRANT SELECT, INSERT ON "provider_conduct_acknowledgements" TO kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON "provider_conduct_acknowledgements" FROM kaamconnect_api;
    END IF;
END
$$;
