-- Phase 3, Batch 2D-F: Booking Lifecycle, Completion Evidence & Completion OTP Challenge
-- Additive, non-destructive migration.

-- 1. Add COMPLETION_REQUESTED to BookingStatus enum
ALTER TYPE "BookingStatus" ADD VALUE IF NOT EXISTS 'COMPLETION_REQUESTED' AFTER 'WORK_STARTED';

-- 2. Create CompletionRequestStatus enum
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CompletionRequestStatus') THEN
        CREATE TYPE "CompletionRequestStatus" AS ENUM ('PENDING_CUSTOMER_CONFIRMATION', 'CONFIRMED', 'CANCELLED');
    END IF;
END
$$;

-- 3. Extend booking_photos with private storage and malware scan metadata
ALTER TABLE "booking_photos"
    ADD COLUMN IF NOT EXISTS "storageKey" VARCHAR(255),
    ADD COLUMN IF NOT EXISTS "fileSizeBytes" INTEGER,
    ADD COLUMN IF NOT EXISTS "mimeType" VARCHAR(50),
    ADD COLUMN IF NOT EXISTS "checksumSha256" VARCHAR(64),
    ADD COLUMN IF NOT EXISTS "ingestionStatus" "DocumentIngestionStatus" NOT NULL DEFAULT 'UPLOAD_PENDING',
    ADD COLUMN IF NOT EXISTS "scanResult" VARCHAR(100),
    ADD COLUMN IF NOT EXISTS "scannedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "isLegalHold" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "booking_photos_bookingId_ingestionStatus_deletedAt_idx"
    ON "booking_photos" ("bookingId", "ingestionStatus", "deletedAt");

-- 4. Create booking_completion_requests table
CREATE TABLE IF NOT EXISTS "booking_completion_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "bookingId" UUID NOT NULL,
    "providerId" UUID NOT NULL,
    "quotationId" UUID,
    "status" "CompletionRequestStatus" NOT NULL DEFAULT 'PENDING_CUSTOMER_CONFIRMATION',
    "summary" TEXT NOT NULL,
    "workNotes" TEXT,
    "evidencePhotoIds" JSONB NOT NULL DEFAULT '[]',
    "requestedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMPTZ(6),
    "confirmedByUserId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_completion_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "booking_completion_requests_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "booking_completion_requests_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "provider_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "booking_completion_requests_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "quotations"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "booking_completion_requests_confirmedByUserId_fkey" FOREIGN KEY ("confirmedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "booking_completion_requests_bookingId_status_idx"
    ON "booking_completion_requests" ("bookingId", "status");

CREATE INDEX IF NOT EXISTS "booking_completion_requests_providerId_requestedAt_idx"
    ON "booking_completion_requests" ("providerId", "requestedAt" DESC);

-- Prevent duplicate active completion requests per booking
CREATE UNIQUE INDEX IF NOT EXISTS "booking_completion_requests_one_pending_per_booking"
    ON "booking_completion_requests" ("bookingId")
    WHERE "status" = 'PENDING_CUSTOMER_CONFIRMATION';

-- 5. Create booking_completion_challenges table
CREATE TABLE IF NOT EXISTS "booking_completion_challenges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "bookingId" UUID NOT NULL,
    "completionRequestId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "otpHash" VARCHAR(128) NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "resendCount" INTEGER NOT NULL DEFAULT 0,
    "maxResends" INTEGER NOT NULL DEFAULT 3,
    "lastSentAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumedAt" TIMESTAMPTZ(6),
    "isInvalidated" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_completion_challenges_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "booking_completion_challenges_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "booking_completion_challenges_completionRequestId_fkey" FOREIGN KEY ("completionRequestId") REFERENCES "booking_completion_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "booking_completion_challenges_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "booking_completion_challenges_bookingId_consumedAt_isInvalidated_idx"
    ON "booking_completion_challenges" ("bookingId", "consumedAt", "isInvalidated");

CREATE INDEX IF NOT EXISTS "booking_completion_challenges_expiresAt_idx"
    ON "booking_completion_challenges" ("expiresAt");

-- Enforce at most ONE active completion OTP challenge per booking
CREATE UNIQUE INDEX IF NOT EXISTS "booking_completion_challenges_one_active_per_booking"
    ON "booking_completion_challenges" ("bookingId")
    WHERE "consumedAt" IS NULL AND "isInvalidated" = false;

-- 6. Least-privilege runtime role grants (kaamconnect_api)
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'kaamconnect_api') THEN
        GRANT SELECT, INSERT, UPDATE ON "booking_completion_requests" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "booking_completion_requests" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "booking_completion_challenges" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "booking_completion_challenges" FROM kaamconnect_api;
    END IF;
END
$$;
