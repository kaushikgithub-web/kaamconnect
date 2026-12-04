-- Phase 3, Batch 2D-I (Part 1): Hybrid Pricing, Quotation Integrity, Anti-Bypass & Conduct Enums
-- Split into a dedicated migration so new enum values are committed before DDL constraints or partial indexes reference them (avoids PG 55P04).

ALTER TYPE "QuotationStatus" ADD VALUE IF NOT EXISTS 'CLARIFICATION_REQUESTED';
ALTER TYPE "QuotationStatus" ADD VALUE IF NOT EXISTS 'EXPIRED';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PricingModel') THEN
        CREATE TYPE "PricingModel" AS ENUM ('FIXED_PRICE', 'INSPECTION_QUOTE');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'QuotationScope') THEN
        CREATE TYPE "QuotationScope" AS ENUM ('PRIMARY', 'ADDITIONAL_WORK');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'QuotationItemType') THEN
        CREATE TYPE "QuotationItemType" AS ENUM (
            'LABOUR',
            'MATERIAL',
            'TRANSPORT',
            'EQUIPMENT',
            'DISCOUNT',
            'TAX',
            'OTHER'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'QuotationDecisionType') THEN
        CREATE TYPE "QuotationDecisionType" AS ENUM ('APPROVED', 'REJECTED', 'CLARIFICATION_REQUESTED');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CancellationReasonCode') THEN
        CREATE TYPE "CancellationReasonCode" AS ENUM (
            'PROVIDER_ASKED_DIRECT_PAYMENT',
            'PROVIDER_ASKED_TO_CANCEL_PLATFORM_BOOKING',
            'PROVIDER_CHANGED_PRICE_AFTER_ARRIVAL',
            'PROVIDER_REQUESTED_OFF_PLATFORM_EXTRA_PAYMENT',
            'PROVIDER_UNAVAILABLE',
            'PROVIDER_NO_SHOW',
            'CUSTOMER_REJECTED_QUOTE',
            'CUSTOMER_NO_LONGER_NEEDS_SERVICE',
            'OTHER'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'IntegrityReporterRole') THEN
        CREATE TYPE "IntegrityReporterRole" AS ENUM ('CUSTOMER', 'PROVIDER', 'ADMIN');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'IntegrityReportCategory') THEN
        CREATE TYPE "IntegrityReportCategory" AS ENUM (
            'DIRECT_PAYMENT_SOLICITATION',
            'OFF_PLATFORM_BOOKING_SOLICITATION',
            'FORCED_PLATFORM_CANCELLATION',
            'UNAPPROVED_PRICE_CHANGE',
            'UNAPPROVED_EXTRA_CHARGE',
            'SUSPECTED_OFF_PLATFORM_COMPLETION',
            'FALSE_CANCELLATION',
            'OTHER'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'IntegrityReportStatus') THEN
        CREATE TYPE "IntegrityReportStatus" AS ENUM (
            'SUBMITTED',
            'LINKED_TO_CASE',
            'UNDER_REVIEW',
            'RESOLVED',
            'DISMISSED'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'IntegrityCaseStatus') THEN
        CREATE TYPE "IntegrityCaseStatus" AS ENUM (
            'OPEN',
            'UNDER_REVIEW',
            'AWAITING_PROVIDER_RESPONSE',
            'INVESTIGATING',
            'DECIDED',
            'CLOSED'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'IntegrityDecisionOutcome') THEN
        CREATE TYPE "IntegrityDecisionOutcome" AS ENUM (
            'NO_VIOLATION',
            'WARNING',
            'TRAINING_REQUIRED',
            'TEMPORARY_DISPATCH_RESTRICTION',
            'SUSPENSION_RECOMMENDATION',
            'CUSTOMER_MISUSE_NOTED'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'IntegrityAppealStatus') THEN
        CREATE TYPE "IntegrityAppealStatus" AS ENUM (
            'NONE',
            'SUBMITTED',
            'UNDER_REVIEW',
            'UPHELD',
            'REJECTED'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'IntegritySignalSeverity') THEN
        CREATE TYPE "IntegritySignalSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH');
    END IF;
END
$$;
