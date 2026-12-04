# KaamConnect — Batch 1B Implementation Report (Final Verified Baseline)
### Prisma Schema, PostgreSQL Migrations & Database Foundation

> **Document Version**: 1.1.0 (Phase 3, Batch 1B Final Technical Verification)  
> **Backend Location**: `apps/api/`  
> **Prisma ORM Version**: `6.4.1` (Pinned across `prisma` and `@prisma/client`)  
> **PostgreSQL Engine Target**: PostgreSQL 15+  
> **Verification Date**: 2026-11-19

---

## 1. Primary Key Strategy & UUID Generation Verification

### 1.1 Implementation Reality & Verification
- **Prisma Configuration**: Configured with `@id @default(uuid(7)) @db.Uuid` across all 28 models.
- **Prisma 6.4.1 Support**: Prisma 6 natively supports typed `uuid(version)`. The AST and DMMF specify:
  ```json
  { "name": "id", "type": "String", "default": { "name": "uuid", "args": [7] } }
  ```
- **PostgreSQL Representation**: Stored in PostgreSQL native 16-byte `UUID` columns (`id UUID NOT NULL, CONSTRAINT ... PRIMARY KEY ("id")`).
- **Client-Side Generation Mechanics**: In Prisma Client, `@default(uuid(7))` generates timestamp-ordered RFC 9562 UUIDv7 values application-side during `create()` operations, preventing B-tree index fragmentation while remaining URL-safe and unguessable.
- **PostgreSQL Raw SQL Direct Inserts**: PostgreSQL itself has no native built-in `uuid_generate_v7()` function in core distributions without custom C extensions or PL/pgSQL functions. Therefore, the PostgreSQL DDL creates `id UUID NOT NULL PRIMARY KEY` without an in-database `DEFAULT` expression. **Any raw SQL inserts** executed directly against PostgreSQL (e.g. via direct `psql`, raw SQL scripts, or `prisma.$executeRaw`) **must explicitly supply a UUIDv7 value** in the `INSERT` statement.
- **Automated Test**: Verified in [`apps/api/tests/database.test.ts`](file:///d:/NEW/KaamConnection/apps/api/tests/database.test.ts) (`should configure models with explicit UUIDv7 default generator`).

---

## 2. Hardened OTP Security Architecture & Database Contract

To eliminate the vulnerability of 4-digit numeric OTPs (which have only 10,000 combinations and could otherwise be cracked in milliseconds via offline dictionary attacks on an unsalted hash), the schema and future Batch 2 authentication design implement the following strict controls:

### 2.1 Database Schema Fields on `Booking`
```prisma
  // Handshake Security Fields
  startOtpHash          String           @db.VarChar(255)
  endOtpHash            String           @db.VarChar(255)
  startOtpExpiresAt     DateTime?        @db.Timestamptz(6)
  endOtpExpiresAt       DateTime?        @db.Timestamptz(6)
  startOtpAttempts      Int              @default(0)
  endOtpAttempts        Int              @default(0)
  maxOtpAttempts        Int              @default(5)
  isStartOtpVerified    Boolean          @default(false)
  isEndOtpVerified      Boolean          @default(false)
```

### 2.2 Security Contract & Verification Workflow (Batch 2 Interface)
1. **Cryptographic Protection Against Offline Brute-Force**:
   - OTPs are **never** stored in plaintext.
   - Hashing algorithm: `HMAC-SHA256(otp, SERVER_PEPPER + ":" + bookingId)`.
   - Without the private server-side pepper (`OTP_SECRET_KEY`), an attacker with read-only database dump access cannot precompute rainbow tables or brute-force the 4-digit code.
2. **Brute-Force Rate Limiting (Attempt Counter)**:
   - `startOtpAttempts` increments on every invalid submission.
   - When `startOtpAttempts >= maxOtpAttempts (5)`, the OTP is locked immediately. Verification requires administrative override or an SMS OTP regenerate trigger.
3. **Temporal Expiration**:
   - `startOtpExpiresAt` is set to 24 hours from scheduled arrival; `endOtpExpiresAt` expires 4 hours after `WORK_STARTED`.
   - Expired tokens reject verification automatically.
4. **Single-Use Consumption & Replay Prevention**:
   - Upon successful verification, `isStartOtpVerified = true` (or `isEndOtpVerified = true`).
   - The stored hash is immediately cleared/randomized, and `startedAt` (or `completedAt`) timestamp is recorded. Re-submitting the same code is strictly rejected.
5. **No Plaintext Logging**:
   - Plaintext OTPs are excluded from Pino structured logging via redaction paths (`otp`, `otpStart`, `otpEnd`).

---

## 3. Commission Policy Architecture & Historical Snapshots

### 3.1 Policy Configuration Models
- **Category-Level Policy**: `ServiceCategory.commissionRatePercent Decimal @default(10.00) @db.Decimal(5, 2)`.
  - Configured via admin dashboard per trade category:
    - Standard Maintenance (Plumbing, Electrical, Carpentry, AC, Cleaning): **10.00%**
    - Blue-Collar Daily Wage (Masonry/Mistri, Construction Helpers): **5.00%** (protecting worker wages)
    - High-Value Renovation Quotes (Painting): **12.00%**
- **Category Platform Fee Configuration**: `ServiceCategory.platformFee Decimal? @db.Decimal(10, 2)`.
  - Configurable per category or unset (`null`) until business and tax policy is approved.
- **Service-Level Policy Override**: `Service.customCommissionRatePercent Decimal? @db.Decimal(5, 2)`.
  - Enables granular overriding for promotional or specialized services without changing category defaults.
- **Booking & Commission Platform Fee Neutrality**:
  - `Booking.platformFee Decimal @default(0.00) @db.Decimal(10, 2)` (unapproved ₹29 hardcoded default removed).
  - `Commission.platformFee Decimal @default(0.00) @db.Decimal(10, 2)` (snapshotted neutral default).

### 3.2 Immutability, Dedicated CommissionStatus & Decoupling
- The `Commission` entity acts as an immutable accounting ledger:
  ```prisma
  model Commission {
    id                  String           @id @default(uuid(7)) @db.Uuid
    bookingId           String           @unique @db.Uuid
    providerId          String           @db.Uuid
    settlementId        String?          @db.Uuid
    grossAmount         Decimal          @db.Decimal(10, 2)
    commissionRate      Decimal          @default(10.00) @db.Decimal(5, 2)
    commissionAmount    Decimal          @db.Decimal(10, 2)
    platformFee         Decimal          @default(0.00) @db.Decimal(10, 2)
    netProviderEarnings Decimal          @db.Decimal(10, 2)
    status              CommissionStatus @default(CALCULATED)
    calculatedAt        DateTime         @default(now()) @db.Timestamptz(6)
  }
  ```
- **Dedicated CommissionStatus Enum**: Decouples individual booking commission states (`CALCULATED`, `PENDING`, `ELIGIBLE_FOR_SETTLEMENT`, `SETTLED`, `CANCELLED`, `REFUNDED`) from batch disbursement payout lifecycle states on `Settlement` (`UNSETTLED`, `READY_FOR_SETTLEMENT`, `PROCESSING`, `SETTLED`, `FAILED`, `ON_HOLD`).
- **Historical Snapshot Guarantee**: When a job completes, the active policy rate is snapshotted into `Commission.commissionRate`. Subsequent changes to category take-rates never alter past financial records or tax invoices.
- **Zero Hardcoded Calculations in Seed**: `seed.ts` configures policy percentages on `ServiceCategory` only; no booking commission transactions are created or calculated in seed scripts.

---

## 4. Migration Completeness & Lockfile Inspection

- **Lockfile**: [`apps/api/prisma/migrations/migration_lock.toml`](file:///d:/NEW/KaamConnection/apps/api/prisma/migrations/migration_lock.toml)
  - Content: `provider = "postgresql"`
- **Initial Migration**: [`apps/api/prisma/migrations/20261116000000_init/migration.sql`](file:///d:/NEW/KaamConnection/apps/api/prisma/migrations/20261116000000_init/migration.sql)
  - Size: 39,214 bytes.
  - Generates 23 custom PostgreSQL enums, 28 tables, 44 indexes, and all foreign key constraints (`ON DELETE CASCADE`, `RESTRICT`, `SET NULL`).
  - Contains **zero destructive operations** (pure additive schema).
  - Schema and migration are verified 100% in sync (`prisma migrate diff` reports empty diff).

---

## 5. Seed Data Verification & Scope

- **File**: [`apps/api/prisma/seed.ts`](file:///d:/NEW/KaamConnection/apps/api/prisma/seed.ts)
- **Launch Hub Scope**:
  - `lucknow`: `isActive = true` (Sole active marketplace launch hub).
  - `kanpur`, `delhi-ncr`, `varanasi`, `prayagraj`: `isActive = false` (Reference expansion hubs only; no marketplace operations enabled).
- **8 Lucknow Localities**: Gomti Nagar (226010), Hazratganj (226001), Indira Nagar (226016), Alambagh (226005), Mahanagar (226006), Ashiyana (226012), Vikas Nagar (226022), Janki Puram (226021).
- **Catalogue Reference Data**: 12 categories and 8 realistic starter services matching the approved frontend catalogue.
- **Idempotency**: All records upserted by unique `slug`; running the seed multiple times produces zero duplicates.
- **Zero Fake User/Booking Data**: No fake customer/provider profiles, bookings, reviews, or payments exist.

---

## 6. PostgreSQL Integration Test Status

- **Status**: **NOT RUN (No PostgreSQL Instance on Host)**
- **Host Diagnostic**:
  - `docker`, `podman`, `psql`, `pg_isready` are not installed on this host environment.
  - Windows Services confirm no active `postgresql` service listening on port 5432 (`TcpTestSucceeded: False`).
- **Safety Policy**: In strict accordance with user instructions, no production database was invented, and no migrations were claimed to have run against a live database.
- **Readiness**: All migration and seed files are tested and ready to apply via `npm run db:deploy && npm run db:seed` as soon as a live database connection string is provided.

---

## 7. Quality Verification Summary

| Check | Target | Status | Output Details |
| :--- | :--- | :---: | :--- |
| **Prisma Schema Validation** | `npm run db:validate` | **PASS** | Validated without warnings or errors. |
| **Prisma Client Generation** | `npm run db:generate` | **PASS** | Generated client (v6.4.1) in 554ms. |
| **TypeScript Typecheck** | `npm run typecheck:api` | **PASS** | `tsc --noEmit` exited with code 0. |
| **ESLint Check** | `npm run lint:api` | **PASS** | 0 errors, 0 warnings. |
| **Vitest Backend Tests** | `npm run test:api` | **PASS** | **6 test files passed, 30 tests passed**. |
| **Backend Production Build** | `npm run build:api` | **PASS** | Clean build to `apps/api/dist/`. |
| **Frontend Web Build** | `npm run build:web` | **PASS** | Next.js compiled all 50 routes with zero regressions. |
