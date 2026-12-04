-- Phase 3, Batch 2D-G (Part 1): Extend ComplaintStatus enum in its own committed transaction
-- so subsequent migrations can safely reference the new enum values in partial indexes.

ALTER TYPE "ComplaintStatus" ADD VALUE IF NOT EXISTS 'AWAITING_PROVIDER_RESPONSE';
ALTER TYPE "ComplaintStatus" ADD VALUE IF NOT EXISTS 'AWAITING_CUSTOMER_INFORMATION';
ALTER TYPE "ComplaintStatus" ADD VALUE IF NOT EXISTS 'RESOLUTION_PROPOSED';
ALTER TYPE "ComplaintStatus" ADD VALUE IF NOT EXISTS 'REOPEN_WORK_REQUESTED';
ALTER TYPE "ComplaintStatus" ADD VALUE IF NOT EXISTS 'REJECTED';
