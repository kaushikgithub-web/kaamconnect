-- Phase 3, Batch 2D-I Reliability Review (Part 1): Extend QuotationDecisionType enum
-- Split from table/partial-index creation to satisfy PostgreSQL 55P04 enum commit rules.

ALTER TYPE "QuotationDecisionType" ADD VALUE IF NOT EXISTS 'ACCEPTED';
ALTER TYPE "QuotationDecisionType" ADD VALUE IF NOT EXISTS 'EXPIRED';
ALTER TYPE "QuotationDecisionType" ADD VALUE IF NOT EXISTS 'SUPERSEDED';
