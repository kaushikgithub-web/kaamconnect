-- Phase 3, Batch 2D-J (Part 2): Notification Center, Preferences, Devices,
-- Versioned Templates, Durable Delivery Outbox, Attempt Log & Least-Privilege Grants.

-- -----------------------------------------------------------------
-- 1. EXTEND NOTIFICATIONS TABLE ADDITIVELY
-- -----------------------------------------------------------------
ALTER TABLE "notifications"
    ADD COLUMN IF NOT EXISTS "category" "NotificationCategory" NOT NULL DEFAULT 'SYSTEM',
    ADD COLUMN IF NOT EXISTS "eventType" VARCHAR(80) NOT NULL DEFAULT 'SYSTEM_NOTICE',
    ADD COLUMN IF NOT EXISTS "priority" "NotificationPriority" NOT NULL DEFAULT 'NORMAL',
    ADD COLUMN IF NOT EXISTS "audienceRole" "NotificationAudienceRole" NOT NULL DEFAULT 'CUSTOMER',
    ADD COLUMN IF NOT EXISTS "requiredAdminPermission" VARCHAR(60),
    ADD COLUMN IF NOT EXISTS "idempotencyKey" VARCHAR(160),
    ADD COLUMN IF NOT EXISTS "structuredData" JSONB,
    ADD COLUMN IF NOT EXISTS "deepLink" VARCHAR(255),
    ADD COLUMN IF NOT EXISTS "language" VARCHAR(10) NOT NULL DEFAULT 'en',
    ADD COLUMN IF NOT EXISTS "templateKey" VARCHAR(80),
    ADD COLUMN IF NOT EXISTS "templateVersion" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS "isMandatory" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "expiresAt" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_idempotencyKey_key') THEN
        ALTER TABLE "notifications"
            ADD CONSTRAINT "notifications_idempotencyKey_key" UNIQUE ("idempotencyKey");
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_notifications_template_version_positive') THEN
        ALTER TABLE "notifications"
            ADD CONSTRAINT "chk_notifications_template_version_positive" CHECK ("templateVersion" >= 1);
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS "notifications_user_role_read_created_idx"
    ON "notifications" ("userId", "audienceRole", "isRead", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "notifications_audience_role_created_idx"
    ON "notifications" ("audienceRole", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "notifications_expiresAt_idx"
    ON "notifications" ("expiresAt")
    WHERE "expiresAt" IS NOT NULL;

-- -----------------------------------------------------------------
-- 2. VERSIONED NOTIFICATION TEMPLATES
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "notification_templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "templateKey" VARCHAR(80) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "language" VARCHAR(10) NOT NULL DEFAULT 'en',
    "category" "NotificationCategory" NOT NULL,
    "audienceRole" "NotificationAudienceRole" NOT NULL,
    "allowedVariables" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "titleTemplate" VARCHAR(200) NOT NULL,
    "bodyTemplate" TEXT NOT NULL,
    "emailSubjectTemplate" VARCHAR(200) NOT NULL,
    "emailBodyTemplate" TEXT NOT NULL,
    "smsTemplate" VARCHAR(320) NOT NULL,
    "pushTitleTemplate" VARCHAR(100) NOT NULL,
    "pushBodyTemplate" VARCHAR(240) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notification_templates_templateKey_version_language_key"
        UNIQUE ("templateKey", "version", "language"),
    CONSTRAINT "chk_notification_templates_version_positive" CHECK ("version" >= 1)
);

-- -----------------------------------------------------------------
-- 3. NOTIFICATION PREFERENCES (USER-LEVEL CHANNEL & CATEGORY)
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "notification_preferences" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "category" "NotificationCategory" NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notification_preferences_userId_category_channel_key"
        UNIQUE ("userId", "category", "channel"),
    CONSTRAINT "notification_preferences_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "notification_preferences_userId_idx"
    ON "notification_preferences" ("userId");

-- -----------------------------------------------------------------
-- 4. MOBILE PUSH DEVICE REGISTRATIONS
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "notification_devices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "platform" "DevicePlatform" NOT NULL,
    "deviceTokenHash" VARCHAR(64) NOT NULL,
    "tokenPreview" VARCHAR(40) NOT NULL,
    "encryptedToken" TEXT,
    "tokenIv" VARCHAR(64),
    "tokenAuthTag" VARCHAR(64),
    "tokenKeyVersion" VARCHAR(50),
    "deviceInstallationId" VARCHAR(120),
    "appRoleContext" "NotificationAudienceRole",
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "revokedAt" TIMESTAMPTZ(6),
    "revocationReason" VARCHAR(100),
    "lastUsedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_devices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notification_devices_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "notification_devices_user_active_token_key"
    ON "notification_devices" ("userId", "deviceTokenHash")
    WHERE "isActive" = true;

CREATE UNIQUE INDEX IF NOT EXISTS "notification_devices_global_active_token_key"
    ON "notification_devices" ("deviceTokenHash")
    WHERE "isActive" = true;

CREATE UNIQUE INDEX IF NOT EXISTS "notification_devices_user_active_install_key"
    ON "notification_devices" ("userId", "deviceInstallationId")
    WHERE "isActive" = true AND "deviceInstallationId" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "notification_devices_userId_isActive_idx"
    ON "notification_devices" ("userId", "isActive", "lastUsedAt" DESC);

-- -----------------------------------------------------------------
-- 5. DURABLE NOTIFICATION DELIVERY OUTBOX & APPEND-ONLY ATTEMPT LOG
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "notification_deliveries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "notificationId" UUID NOT NULL,
    "recipientUserId" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "idempotencyKey" VARCHAR(200) NOT NULL,
    "status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "nextAttemptAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "maxRetryUntil" TIMESTAMPTZ(6) NOT NULL,
    "lockedAt" TIMESTAMPTZ(6),
    "leaseExpiresAt" TIMESTAMPTZ(6),
    "workerToken" UUID,
    "lastErrorCode" VARCHAR(80),
    "lastErrorMessage" VARCHAR(500),
    "lastErrorAt" TIMESTAMPTZ(6),
    "externalMessageId" VARCHAR(150),
    "deliveredAt" TIMESTAMPTZ(6),
    "deadLetteredAt" TIMESTAMPTZ(6),
    "payloadSnapshot" JSONB NOT NULL,
    "correlationId" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notification_deliveries_idempotencyKey_key" UNIQUE ("idempotencyKey"),
    CONSTRAINT "chk_notification_deliveries_attempts_bounds" CHECK ("attempts" >= 0 AND "maxAttempts" >= 1),
    CONSTRAINT "notification_deliveries_notificationId_fkey"
        FOREIGN KEY ("notificationId") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "notification_deliveries_recipientUserId_fkey"
        FOREIGN KEY ("recipientUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "notification_deliveries_claim_idx"
    ON "notification_deliveries" ("status", "nextAttemptAt");

CREATE INDEX IF NOT EXISTS "notification_deliveries_lease_idx"
    ON "notification_deliveries" ("status", "leaseExpiresAt");

CREATE INDEX IF NOT EXISTS "notification_deliveries_recipient_status_idx"
    ON "notification_deliveries" ("recipientUserId", "status", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "notification_deliveries_notificationId_idx"
    ON "notification_deliveries" ("notificationId");

CREATE TABLE IF NOT EXISTS "notification_delivery_attempts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "deliveryId" UUID NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "workerToken" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "outcome" "NotificationAttemptOutcome" NOT NULL,
    "errorCode" VARCHAR(80),
    "errorMessage" VARCHAR(500),
    "externalMessageId" VARCHAR(150),
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "attemptedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_delivery_attempts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_notification_delivery_attempts_positive" CHECK ("attemptNumber" >= 1 AND "durationMs" >= 0),
    CONSTRAINT "notification_delivery_attempts_deliveryId_fkey"
        FOREIGN KEY ("deliveryId") REFERENCES "notification_deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "notification_delivery_attempts_deliveryId_idx"
    ON "notification_delivery_attempts" ("deliveryId", "attemptNumber" ASC);

-- Enforce strict append-only immutability on notification_delivery_attempts
DROP TRIGGER IF EXISTS trg_notification_delivery_attempts_immutable ON "notification_delivery_attempts";
CREATE TRIGGER trg_notification_delivery_attempts_immutable
    BEFORE UPDATE OR DELETE ON "notification_delivery_attempts"
    FOR EACH ROW
    EXECUTE FUNCTION kaamconnect_enforce_pricing_integrity_immutability();

-- -----------------------------------------------------------------
-- 6. LEAST-PRIVILEGE RUNTIME ROLE GRANTS (kaamconnect_api)
-- -----------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'kaamconnect_api') THEN
        GRANT SELECT, INSERT, UPDATE ON "notifications" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "notifications" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "notification_templates" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "notification_templates" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "notification_preferences" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "notification_preferences" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "notification_devices" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "notification_devices" FROM kaamconnect_api;

        GRANT SELECT, INSERT, UPDATE ON "notification_deliveries" TO kaamconnect_api;
        REVOKE DELETE, TRUNCATE ON "notification_deliveries" FROM kaamconnect_api;

        GRANT SELECT, INSERT ON "notification_delivery_attempts" TO kaamconnect_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON "notification_delivery_attempts" FROM kaamconnect_api;
    END IF;
END
$$;

