-- Phase 3, Batch 2D-J Targeted Reliability Review (Part 1)
-- Split enum value addition so PostgreSQL commits enum value before table/query usage.

ALTER TYPE "NotificationAttemptOutcome" ADD VALUE IF NOT EXISTS 'DELIVERY_UNCERTAIN';
