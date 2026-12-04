-- Phase 3, Batch 2D-J Targeted Reliability Review (Part 2)
-- Adds uncertain delivery outcome tracking and strict attempts <= maxAttempts invariant.

ALTER TABLE "notification_deliveries"
    ADD COLUMN IF NOT EXISTS "uncertainOutcome" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "notification_delivery_attempts"
    ADD COLUMN IF NOT EXISTS "uncertainOutcome" BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_notification_deliveries_attempts_lte_max'
    ) THEN
        ALTER TABLE "notification_deliveries"
            ADD CONSTRAINT "chk_notification_deliveries_attempts_lte_max"
            CHECK ("attempts" <= "maxAttempts");
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS "notification_deliveries_status_uncertain_idx"
    ON "notification_deliveries" ("status", "uncertainOutcome");
