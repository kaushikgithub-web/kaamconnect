# Customer Authentication Deployment Guide

**Project:** KaamConnect  
**Phase:** Phase 3 — Backend Development  
**Batch:** 2B — Customer Authentication & Authorization Implementation (Final Security Verification)  
**Environment:** Development, Staging & Production (Lucknow Cluster)  
**Date:** November 2026  
**Status:** Ready for Staging Deployment  

---

## 1. Environment Variables Configuration

Production and staging deployments require the following environment variables configured in secret manager or runtime environment:

```bash
# Server Configuration
PORT=5000
NODE_ENV=production
APP_URL=https://kaamconnect.in
CORS_ORIGIN=https://kaamconnect.in

# Database Configuration (Direct PostgreSQL connection pool)
DATABASE_URL="postgresql://kaamconnect_user:<STRONG_PASSWORD>@postgres.internal:5432/kaamconnect?schema=public&sslmode=require"

# JWT Authentication Secrets (Generate: openssl rand -base64 64)
JWT_ACCESS_SECRET="<MINIMUM_64_CHAR_HIGH_ENTROPY_STRING>"
JWT_ACCESS_EXPIRES_IN="15m"

# OTP Hashing Pepper Secret (Generate: openssl rand -hex 32)
OTP_SECRET_KEY="<MINIMUM_32_BYTE_HEX_KEY>"
OTP_EXPIRY_MINUTES=10
OTP_RESEND_COOLDOWN_SECONDS=60
OTP_MAX_ATTEMPTS=5

# Refresh Token & Session Policy
REFRESH_TOKEN_EXPIRES_DAYS=7
REMEMBER_ME_EXPIRES_DAYS=30
AUTH_COOKIE_NAME="__Host-kaamconnect_rt"

# SMS Gateway Configuration
# Values: gupshup | twilio | msg91 (NEVER 'mock' in production)
SMS_PROVIDER="gupshup"
SMS_API_KEY="<DLT_REGISTERED_SMS_API_KEY>"
SMS_SENDER_ID="KMCONN"
SMS_DLT_TEMPLATE_ID="170716..."
```

---

## 2. Cookie Security Architecture (RFC 6265bis Compliance)

The refresh token cookie is configured based on the running environment:

| Attribute | Development (`NODE_ENV !== "production"`) | Production (`NODE_ENV === "production"`) | RFC 6265bis Requirement |
| :--- | :--- | :--- | :--- |
| **Cookie Name** | `kaamconnect_rt_dev` | `__Host-kaamconnect_rt` | Prefix requires Secure and Path=/ |
| **HttpOnly** | `true` | `true` | Inaccessible to JavaScript |
| **Secure** | `false` (permits local HTTP) | `true` | Transmitted over HTTPS only |
| **Path** | `/` | `/` | Must be root path |
| **SameSite** | `Lax` | `Lax` | CSRF protection for top-level nav |
| **Domain** | Omitted | Omitted | **MUST NOT** include domain attribute |

> [!WARNING]
> Setting `Domain` on an `__Host-` prefixed cookie will cause modern browsers (Chrome, Edge, Firefox, Safari) to reject the cookie outright. Never specify `domain` in `setRefreshTokenCookie`.

---

## 3. Production SMS Provider Safety Guard

KaamConnect implements an unbypassable production safety guard in `apps/api/src/services/sms/mock.provider.ts` and `apps/api/src/services/sms/index.ts`:

- If `NODE_ENV === "production"`, initializing `MockSmsProvider` or calling `sendOtp()` throws a fatal `SecurityFatal` error and halts process startup.
- Production environments **must** set `SMS_PROVIDER="gupshup"` (or another approved DLT telecommunications vendor) along with registered DLT template credentials.

---

## 4. PostgreSQL Database Migration Status & Steps

### 4.1 Local Status: LIVE & TESTED
In the local development environment, native PostgreSQL 16 is running on `localhost:5432` (`npm run db:start` via `embedded-postgres`). Both `20261116000000_init` and `20261119000000_customer_auth` have been deployed (`npm run db:deploy`), seeded with Lucknow starter entities (`npm run db:seed`), and verified with live concurrency tests.

### 4.2 Staging / Production Execution Steps
When connecting to a live PostgreSQL 15+ cluster:

```bash
# 1. Enter the backend directory
cd apps/api

# 2. Verify schema and connection string
npm run db:validate

# 3. Apply all pending migrations
npx prisma migrate deploy

# 4. Generate optimized Prisma Client artifacts
npm run db:generate
```

### 4.3 Database Verification Checklist
Verify the following entities and indexes exist in the public schema:
- `OtpPurpose` enum (`CUSTOMER_REGISTRATION`, `CUSTOMER_LOGIN`, `CUSTOMER_PASSWORD_RESET`).
- `OtpChallenge` table with indexes:
  - `@@index([phone, purpose, isVerified])`
  - `@@index([expiresAt])`
  - `@@index([phone, createdAt])` (for daily dispatch limit queries)
- `RefreshToken` table with indexes:
  - `@@index([userId, isRevoked])`
  - `@@index([familyId])`
  - `@@index([expiresAt])`
- `User` table columns:
  - `failedLoginAttempts INT DEFAULT 0`
  - `lockoutUntil TIMESTAMPTZ NULL`
  - `lastLoginAt TIMESTAMPTZ NULL`
  - `lastLoginIp VARCHAR(45) NULL`
  - `tokenVersion INT DEFAULT 1`

---

## 5. Reverse Proxy & Ingress Configuration (Nginx)

```nginx
server {
    listen 443 ssl http2;
    server_name api.kaamconnect.in;

    ssl_certificate /etc/letsencrypt/live/api.kaamconnect.in/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.kaamconnect.in/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:5000;
        proxy_http_version 1.1;

        # Mandatory for accurate IP tracking, audit logging, and rate limiting
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header Host $host;

        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_cache_bypass $http_upgrade;
    }
}
```

---

## 6. Periodic Maintenance & Cleanup Cron

Configure a daily cron job (e.g. at 03:00 IST) to purge expired OTP challenges and revoked refresh tokens:

```sql
-- Purge expired OTP challenges older than 24 hours
DELETE FROM "OtpChallenge"
WHERE "expiresAt" < NOW() - INTERVAL '24 hours';

-- Purge revoked refresh tokens older than 30 days
DELETE FROM "RefreshToken"
WHERE "isRevoked" = true AND "expiresAt" < NOW() - INTERVAL '30 days';
```
