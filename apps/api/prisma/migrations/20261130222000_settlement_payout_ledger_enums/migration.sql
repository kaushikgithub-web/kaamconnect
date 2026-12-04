-- Phase 3, Batch 2D-H Final Reliability Review:
-- Add dedicated final payout ledger account & event type for clearing reserved settlements when paid.
ALTER TYPE "LedgerAccountType" ADD VALUE IF NOT EXISTS 'SETTLEMENT_PAYOUT';
ALTER TYPE "LedgerEventType" ADD VALUE IF NOT EXISTS 'SETTLEMENT_PAID';
