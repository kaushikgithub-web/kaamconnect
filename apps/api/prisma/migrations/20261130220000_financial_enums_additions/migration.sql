-- Phase 3, Batch 2D-H (Part 1): Financial Enum Additions & New Enum Types
-- Split into a dedicated migration so new enum values are committed before
-- DDL constraints or partial unique indexes reference them (avoids PG 55P04).

ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'CREATED';
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'AUTHORIZED';
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'CAPTURED';
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'PARTIALLY_REFUNDED';

ALTER TYPE "RefundStatus" ADD VALUE IF NOT EXISTS 'REQUESTED';
ALTER TYPE "RefundStatus" ADD VALUE IF NOT EXISTS 'APPROVED';
ALTER TYPE "RefundStatus" ADD VALUE IF NOT EXISTS 'REJECTED';
ALTER TYPE "RefundStatus" ADD VALUE IF NOT EXISTS 'PROCESSING';
ALTER TYPE "RefundStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

ALTER TYPE "SettlementStatus" ADD VALUE IF NOT EXISTS 'REQUESTED';
ALTER TYPE "SettlementStatus" ADD VALUE IF NOT EXISTS 'APPROVED';
ALTER TYPE "SettlementStatus" ADD VALUE IF NOT EXISTS 'REJECTED';
ALTER TYPE "SettlementStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'LedgerAccountType') THEN
        CREATE TYPE "LedgerAccountType" AS ENUM (
            'GATEWAY_CLEARING',
            'PLATFORM_COMMISSION',
            'PLATFORM_FEE',
            'TAX_PAYABLE',
            'PROVIDER_PENDING',
            'PROVIDER_PAYABLE',
            'PROVIDER_DISPUTE_HOLD',
            'SETTLEMENT_CLEARING',
            'FINANCIAL_ADJUSTMENT'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'LedgerEntryDirection') THEN
        CREATE TYPE "LedgerEntryDirection" AS ENUM ('DEBIT', 'CREDIT');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'LedgerEventType') THEN
        CREATE TYPE "LedgerEventType" AS ENUM (
            'PAYMENT_CAPTURE',
            'PROVIDER_ASSIGNED_ESCROW',
            'EARNINGS_ELIGIBLE',
            'DISPUTE_HOLD_PLACED',
            'DISPUTE_HOLD_RELEASED',
            'REFUND_REVERSAL',
            'SETTLEMENT_RESERVED',
            'SETTLEMENT_RELEASED',
            'FINANCIAL_ADJUSTMENT'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'WebhookProcessingStatus') THEN
        CREATE TYPE "WebhookProcessingStatus" AS ENUM (
            'RECEIVED',
            'PROCESSED',
            'IGNORED_OUT_OF_ORDER',
            'DUPLICATE',
            'FAILED'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'RefundType') THEN
        CREATE TYPE "RefundType" AS ENUM (
            'CANCELLATION',
            'COMPLAINT',
            'FULL',
            'PARTIAL',
            'ADMIN_GOODWILL'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FinancialAdjustmentDirection') THEN
        CREATE TYPE "FinancialAdjustmentDirection" AS ENUM (
            'CREDIT_PROVIDER',
            'DEBIT_PROVIDER',
            'CREDIT_PLATFORM',
            'DEBIT_PLATFORM'
        );
    END IF;
END
$$;
