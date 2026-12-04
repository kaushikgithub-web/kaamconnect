-- Phase 3, Batch 2D-J (Part 1): Notification Infrastructure Enums
-- Split into its own migration so PostgreSQL enum values commit before index/table usage.

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'NotificationCategory') THEN
        CREATE TYPE "NotificationCategory" AS ENUM (
            'BOOKING',
            'QUOTATION',
            'PAYMENT',
            'REFUND',
            'COMPLAINT',
            'INTEGRITY',
            'KYC',
            'SETTLEMENT',
            'OPERATIONS',
            'SECURITY',
            'SYSTEM'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'NotificationPriority') THEN
        CREATE TYPE "NotificationPriority" AS ENUM (
            'LOW',
            'NORMAL',
            'HIGH',
            'CRITICAL'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'NotificationAudienceRole') THEN
        CREATE TYPE "NotificationAudienceRole" AS ENUM (
            'CUSTOMER',
            'PROVIDER',
            'ADMIN'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'NotificationDeliveryStatus') THEN
        CREATE TYPE "NotificationDeliveryStatus" AS ENUM (
            'PENDING',
            'PROCESSING',
            'RETRY_SCHEDULED',
            'DELIVERED',
            'FAILED',
            'DEAD_LETTERED'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'NotificationAttemptOutcome') THEN
        CREATE TYPE "NotificationAttemptOutcome" AS ENUM (
            'DELIVERED',
            'RETRY_SCHEDULED',
            'FAILED',
            'DEAD_LETTERED',
            'STALE_LEASE_IGNORED'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DevicePlatform') THEN
        CREATE TYPE "DevicePlatform" AS ENUM (
            'ANDROID',
            'IOS',
            'WEB'
        );
    END IF;
END
$$;

