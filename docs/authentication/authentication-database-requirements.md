# KaamConnect — Authentication Database Requirements & Schema Gap Analysis
### Phase 3, Batch 2A — Technical Design Specification

> **Document Version:** 1.0.0  
> **Status:** Architecture Design (Batch 2A) — Awaiting Implementation Approval  
> **Target Schema:** `apps/api/prisma/schema.prisma`  
> **Implementation Phase:** **Batch 2B (Strict Rule: No schema modifications permitted in Batch 2A)**  

---

## 1. Audit of Existing Identity Models in Batch 1B Schema

A comprehensive audit of the approved baseline [`apps/api/prisma/schema.prisma`](file:///d:/NEW/KaamConnection/apps/api/prisma/schema.prisma) demonstrates strong foundational identity support, but reveals specific gaps necessary for production session rotation, brute-force lockout, and OTP lifecycle governance:

### 1.1 Existing Model Capabilities (What is Already Supported):
```prisma
model User {
  id              String      @id @default(uuid(7)) @db.Uuid
  phone           String      @unique @db.VarChar(15)
  email           String?     @unique @db.VarChar(255)
  passwordHash    String?     @db.VarChar(255)
  role            UserRole    @default(CUSTOMER)
  isPhoneVerified Boolean     @default(false)
  isEmailVerified Boolean     @default(false)
  status          UserStatus  @default(ACTIVE)
  createdAt       DateTime    @default(now()) @db.Timestamptz(6)
  updatedAt       DateTime    @updatedAt @db.Timestamptz(6)
  deletedAt       DateTime?   @db.Timestamptz(6)
  ...
}
```

| Authentication Requirement | Current Support in Schema | Assessment |
| :--- | :---: | :--- |
| **Password Storage** | `passwordHash String? @db.VarChar(255)` | ✅ **Supported**: Stores 97-character Argon2id MCF string without truncation. Nullable for future OAuth or OTP-only users. |
| **Mobile Phone Primary Key/Identity** | `phone String @unique @db.VarChar(15)` | ✅ **Supported**: Unique, indexed, supports E.164 phone formats. |
| **Phone Verification Flag** | `isPhoneVerified Boolean @default(false)` | ✅ **Supported**: Clean boolean flag for registration completion. |
| **Email Verification Flag** | `isEmailVerified Boolean @default(false)` | ✅ **Supported**: Clean boolean flag for invoice/receipt dispatch. |
| **Account Lifecycle Status** | `status UserStatus @default(ACTIVE)` | ✅ **Supported**: Enum has `ACTIVE`, `INACTIVE`, `SUSPENDED`, `PENDING_VERIFICATION`. |
| **Soft Deletion (DPDP Act 2023)** | `deletedAt DateTime? @db.Timestamptz(6)` | ✅ **Supported**: Indexed timestamp for audit preservation & account erasure. |

---

## 2. Identified Database Gaps for Production Authentication

To support the approved architecture specified in [`authentication-architecture.md`](file:///d:/NEW/KaamConnection/docs/authentication/authentication-architecture.md), the following database components are missing from the current schema:

### Gap 1: Stateful Refresh Token & Session Management
- **Deficiency**: There is currently no database table to persist active sessions, refresh tokens, device user-agents, IP addresses, or token families.
- **Security Impact**: Without persistent refresh token records, refresh tokens cannot be securely rotated, token theft cannot be detected via Token Family Rotation (RTR), and users cannot perform single-session or global device logouts.
- **Required Solution**: Create a dedicated `RefreshToken` entity.

### Gap 2: Generic OTP Challenge Lifecycle Governance
- **Deficiency**: While the schema features specialized booking doorstep OTP fields (`Booking.startOtpHash` and `Booking.endOtpHash`), there is no generic challenge table for user registration, SMS login, password reset, or phone number migration.
- **Security Impact**: Storing temporary OTPs in memory (or caching without database guarantees) risks state loss during server restarts and prevents durable cooldown enforcement and attempt audits.
- **Required Solution**: Create a dedicated `OtpChallenge` entity.

### Gap 3: Brute-Force Lockout & Token Versioning on `User`
- **Deficiency**: The `User` model lacks tracking columns for failed password attempts (`failedLoginAttempts`), temporal lockout timestamps (`lockoutUntil`), last login tracking (`lastLoginAt`), and instant global session invalidation counters (`tokenVersion`).
- **Security Impact**: Lockout would have to rely solely on in-memory counters (which clear on process restart or fail across clustered server nodes). Global logout would require scanning all session tables rather than a constant-time integer comparison (`jwt.tokenVersion === user.tokenVersion`).
- **Required Solution**: Add non-breaking additive fields to the `User` model.

---

## 3. Proposed Schema Additions (Target for Batch 2B)

> [!IMPORTANT]
> The schema additions below are **design specifications only**. Per the strict rules of Batch 2A, **no edits to `apps/api/prisma/schema.prisma` will be made until explicit approval is granted for Batch 2B**.

### 3.1 New Enum: `OtpPurpose`
```prisma
enum OtpPurpose {
  REGISTRATION
  LOGIN
  PASSWORD_RESET
  PHONE_CHANGE
}
```

### 3.2 Additive Fields on `User`
```prisma
model User {
  // Existing fields ...
  
  // Security & Lockout Tracking (Batch 2B)
  failedLoginAttempts Int       @default(0)
  lockoutUntil        DateTime? @db.Timestamptz(6)
  lastLoginAt         DateTime? @db.Timestamptz(6)
  lastLoginIp         String?   @db.VarChar(50)
  tokenVersion        Int       @default(1)

  // New Relations (Batch 2B)
  refreshTokens       RefreshToken[]
  otpChallenges       OtpChallenge[]

  // Existing relations ...
}
```

### 3.3 New Model: `RefreshToken`
```prisma
model RefreshToken {
  id          String    @id @default(uuid(7)) @db.Uuid
  userId      String    @db.Uuid
  tokenHash   String    @unique @db.VarChar(64) // SHA-256 hash of opaque token
  familyId    String    @db.Uuid                // Token family for rotation & theft detection
  isRevoked   Boolean   @default(false)
  deviceInfo  String?   @db.VarChar(255)        // Parsed User-Agent (OS, Browser)
  ipAddress   String?   @db.VarChar(50)
  expiresAt   DateTime  @db.Timestamptz(6)
  createdAt   DateTime  @default(now()) @db.Timestamptz(6)
  updatedAt   DateTime  @updatedAt @db.Timestamptz(6)

  // Relations
  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId, isRevoked])
  @@index([familyId])
  @@index([expiresAt])
  @@map("refresh_tokens")
}
```

### 3.4 New Model: `OtpChallenge`
```prisma
model OtpChallenge {
  id                String     @id @default(uuid(7)) @db.Uuid
  userId            String?    @db.Uuid                // Nullable for new registrations before User exists
  phone             String     @db.VarChar(15)
  purpose           OtpPurpose
  otpHash           String     @db.VarChar(255)        // HMAC-SHA256 with server pepper
  attempts          Int        @default(0)
  maxAttempts       Int        @default(5)
  resendCount       Int        @default(0)
  maxResends        Int        @default(3)
  resendAvailableAt DateTime   @db.Timestamptz(6)       // 60-second cooldown
  expiresAt         DateTime   @db.Timestamptz(6)       // 10-minute validity
  isVerified        Boolean    @default(false)
  ipAddress         String?    @db.VarChar(50)
  createdAt         DateTime   @default(now()) @db.Timestamptz(6)
  updatedAt         DateTime   @updatedAt @db.Timestamptz(6)

  // Relations
  user User? @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([phone, purpose, isVerified])
  @@index([expiresAt])
  @@map("otp_challenges")
}
```

---

## 4. Migration Impact & Backward Compatibility Analysis

1. **Purely Additive Schema Mutation**:
   - All proposed fields on `User` include default values (`failedLoginAttempts: 0`, `tokenVersion: 1`, `lockoutUntil: null`, `lastLoginAt: null`).
   - `RefreshToken` and `OtpChallenge` are new independent tables that reference `User` with `onDelete: Cascade`.
   - **Zero impact** on existing models: None of the 28 existing Batch 1B models (`Booking`, `Service`, `Category`, `Payment`, `Commission`, etc.) require structural modification or column renaming.
2. **Seed Compatibility**:
   - The existing seed script ([`apps/api/prisma/seed.ts`](file:///d:/NEW/KaamConnection/apps/api/prisma/seed.ts)) creates sample users (`customer@kaamconnect.com`, `provider@kaamconnect.com`, `admin@kaamconnect.com`). Adding default values ensures existing seed execution remains 100% idempotent and unbroken.
3. **Index Efficiency**:
   - Indexes on `[phone, purpose, isVerified]` and `[userId, isRevoked]` ensure sub-millisecond lookup times during authentication token exchange and OTP verification.
   - Index on `expiresAt` enables automated nightly background cleanup of expired tokens without full table scans.
4. **PostgreSQL Native Constraints**:
   - `tokenHash` on `refresh_tokens` enforces a strict `UNIQUE` constraint, preventing duplicate session tokens.
   - Primary keys use `@default(uuid(7))` conforming to the platform's RFC 9562 timestamp-ordered UUID standard.