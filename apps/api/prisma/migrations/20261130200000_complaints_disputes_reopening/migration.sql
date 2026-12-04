-- Phase 3, Batch 2D-G (Part 2): Customer Complaints, Disputes, Resolution History & Booking Reopening
-- Additive, non-destructive migration.

-- 1. Create ComplaintVisibility & ComplaintResolutionType enums
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ComplaintVisibility') THEN
        CREATE TYPE "ComplaintVisibility" AS ENUM ('PUBLIC_CASE', 'CUSTOMER_ONLY', 'PROVIDER_ONLY', 'ADMIN_ONLY');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ComplaintResolutionType') THEN
        CREATE TYPE "ComplaintResolutionType" AS ENUM (
            'EXPLANATION_PROVIDED',
            'PROVIDER_EXPLANATION_ACCEPTED',
            'ADDITIONAL_WORK_REQUESTED',
            'ADDITIONAL_INSPECTION_REQUIRED',
            'COMPLAINT_REJECTED',
            'RESOLVED_AFTER_RESPONSE',
            'CLOSED_AFTER_INVESTIGATION'
        );
    END IF;
END
$$;

-- 3. Extend complaints table additively
ALTER TABLE "complaints"
    ADD COLUMN IF NOT EXISTS "providerId" UUID,
    ADD COLUMN IF NOT EXISTS "closedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "reopenedBookingAt" TIMESTAMPTZ(6);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'complaints_providerId_fkey'
    ) THEN
        ALTER TABLE "complaints"
            ADD CONSTRAINT "complaints_providerId_fkey"
            FOREIGN KEY ("providerId") REFERENCES "provider_profiles"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS "complaints_providerId_status_idx"
    ON "complaints" ("providerId", "status");

-- Prevent duplicate active complaints for the same booking
CREATE UNIQUE INDEX IF NOT EXISTS "complaints_one_active_per_booking"
    ON "complaints" ("bookingId")
    WHERE "status" NOT IN ('RESOLVED', 'REJECTED', 'CLOSED');

-- 4. Create complaint_activities table
CREATE TABLE IF NOT EXISTS "complaint_activities" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "complaintId" UUID NOT NULL,
    "actorUserId" UUID NOT NULL,
    "actorType" VARCHAR(20) NOT NULL,
    "actionType" VARCHAR(60) NOT NULL,
    "visibility" "ComplaintVisibility" NOT NULL DEFAULT 'PUBLIC_CASE',
    "message" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "complaint_activities_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "complaint_activities_complaintId_fkey" FOREIGN KEY ("complaintId") REFERENCES "complaints"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "complaint_activities_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "complaint_activities_complaintId_createdAt_idx"
    ON "complaint_activities" ("complaintId", "createdAt" ASC);

CREATE INDEX IF NOT EXISTS "complaint_activities_complaintId_visibility_idx"
    ON "complaint_activities" ("complaintId", "visibility");

-- 5. Create complaint_evidence table
CREATE TABLE IF NOT EXISTS "complaint_evidence" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "complaintId" UUID NOT NULL,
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

    CONSTRAINT "complaint_evidence_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "complaint_evidence_complaintId_fkey" FOREIGN KEY ("complaintId") REFERENCES "complaints"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "complaint_evidence_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "complaint_evidence_complaintId_ingestionStatus_deletedAt_idx"
    ON "complaint_evidence" ("complaintId", "ingestionStatus", "deletedAt");

-- 6. Create complaint_resolutions table
CREATE TABLE IF NOT EXISTS "complaint_resolutions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "complaintId" UUID NOT NULL,
    "resolutionType" "ComplaintResolutionType" NOT NULL,
    "decisionSummary" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "decidedByAdminId" UUID NOT NULL,
    "previousStatus" "ComplaintStatus" NOT NULL,
    "newStatus" "ComplaintStatus" NOT NULL,
    "evidenceIds" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "complaint_resolutions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "complaint_resolutions_complaintId_fkey" FOREIGN KEY ("complaintId") REFERENCES "complaints"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "complaint_resolutions_decidedByAdminId_fkey" FOREIGN KEY ("decidedByAdminId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "complaint_resolutions_complaintId_createdAt_idx"
    ON "complaint_resolutions" ("complaintId", "createdAt" DESC);

-- 7. Least-privilege runtime role grants (kaamconnect_api)
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'kaamconnect_api') THEN
        GRANT SELECT, INSERT, UPDATE ON "complaints" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "complaints" FROM kaamconnect_api;

        GRANT SELECT, INSERT ON "complaint_activities" TO kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON "complaint_activities" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "complaint_evidence" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "complaint_evidence" FROM kaamconnect_api;

        GRANT SELECT, INSERT ON "complaint_resolutions" TO kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON "complaint_resolutions" FROM kaamconnect_api;
    END IF;
END
$$;
