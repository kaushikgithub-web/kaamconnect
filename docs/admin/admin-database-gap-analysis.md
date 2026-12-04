# KaamConnect — Admin Database Gap Analysis & Schema Specification
### Phase 3, Batch 2D-A — Technical Architecture & Specification

> **Document Version:** 1.2.0  
> **Status:** Architectural Design (Batch 2D-A) — Security Hardened & Frozen for Implementation Approval  
> **Target Module:** `apps/api/prisma/schema.prisma`  
> **Database:** PostgreSQL 15+ (Hosted on Neon Lakebase Postgres)  
> **ORM:** Prisma 5.x / 6.x  
> **Execution Constraint:** Architecture and gap analysis only. **NO database migrations executed in Batch 2D-A.**

---

## 1. Executive Summary & Existing Schema Inspection

An architectural review of `apps/api/prisma/schema.prisma` (lines 1–1070) reveals a robust baseline for customer and provider profiles, bookings, payments, and document storage established in Batches 1B through 2C-C.

However, the existing schema lacks dedicated entities for **enterprise administrative identity**, **multi-factor authentication (AAL2 TOTP and AAL3 WebAuthn)**, **administrative session family tracking**, **secure administrator provisioning**, **tamper-evident hash-chained audit logging**, and **Four-Eyes KYC review workflows**.

This document provides a comprehensive **gap analysis** of the current Prisma schema and outlines the exact **declarative schema additions** required to support administrative authentication and authorization in subsequent batches, while maintaining **100% backward compatibility** and **zero downtime**.

---

## 2. Reconciled Entity Status Confirmation

The proposed administrative data models are reconciled against the current Prisma schema:

| Model Name | Status in Current Schema | Architectural Purpose & Role in Batch 2D-B |
| :--- | :--- | :--- |
| **`AdminProfile`** | **Required (New)** | Houses administrative identity, employee ID, department, AES-256-GCM encrypted TOTP credentials, WebAuthn enablement, lockout tracking, and operational review velocity limits. |
| **`AdminSession`** | **Required (New)** | Tracks active administrative sessions, SHA-256 refresh token hashes, token family UUIDs for replay theft detection, IP, and device fingerprints. |
| **`AdminInvitation`** | **Required (New)** | Manages single-use, 256-bit CSPRNG invitation tokens (stored as SHA-256 hashes), 48-hour expiration, and strict email/role binding. |
| **`AdminRecoveryCode`** | **Required (New)** | Stores 10 single-use, Argon2id-hashed backup recovery codes per admin for alternative access when TOTP is lost. |
| **`AdminWebAuthnCredential`** | **Required (New)** | Houses hardware security key public keys, credential IDs, sign counters, and AAGUIDs supporting the AAL3 conditional target for `SUPER_ADMIN`. |
| **`KycReviewAction`** | **Required (New)** | Auditable ledger tracking Stage 1 reviewer endorsements, Stage 2 approver sign-offs, disagreement outcomes, rejection codes, and 72-hour endorsement expiry. |
| **`AdminActivityLog`** | **Already Present** | Currently exists with basic fields. Enhanced in this specification with `sequenceNumber`, `prevHash`, `recordHash`, `canonicalPayload`, and separate table ownership. |
| **`AuditChainHead`** | **Required (New)** | Dedicated singleton row table used for transaction-level `FOR UPDATE` locking to serialize concurrent audit appends and prevent chain forks. |

---

## 3. Proposed Declarative Schema Additions

The following models and enumerations are specified for introduction in Batch 2D-B. They do not alter or drop any existing table, column, or relation.

```
                              Proposed Entity Relationship Diagram
 ┌──────────────────────┐
 │         User         │
 │ (id, email, status)  │
 └──────────┬───────────┘
            │ 1:1
            ▼
 ┌────────────────────────────────────────────────────────┐
 │                      AdminProfile                      │
 │ ────────────────────────────────────────────────────── │
 │  id, userId, role (AdminRole), employeeId, department  │
 │  totpSecretEncrypted, totpAuthTag, totpIv              │
 │  isTotpEnabled, isWebAuthnEnabled, lastTotpStep        │
 │  failedMfaAttempts, mfaLockoutUntil, canUnmaskPii      │
 └──────┬───────────────────────┬─────────────────────────┘
        │ 1:N                   │ 1:N
        ├───────────────────────┼─────────────────────────┐
        ▼                       ▼                         ▼
 ┌─────────────────────┐ ┌────────────────┐ ┌───────────────────────────┐
 │  AdminRecoveryCode  │ │  AdminSession  │ │ AdminWebAuthnCredential   │
 │ ─────────────────── │ │ ────────────── │ │ ───────────────────────── │
 │  codeHash, usedAt   │ │  refreshHash   │ │ credentialId, publicKey   │
 │  createdAt          │ │  familyId      │ │ counter, aaguid           │
 └─────────────────────┘ └────────────────┘ └───────────────────────────┘

 ┌────────────────────────────────────────────────────────┐
 │                    AdminInvitation                     │
 │ ────────────────────────────────────────────────────── │
 │  id, invitedByAdminId, email, assignedRole, tokenHash  │
 │  expiresAt (48h), acceptedAt, isRevoked, revokedAt     │
 └────────────────────────────────────────────────────────┘

 ┌────────────────────────────────────────────────────────┐
 │                    KycReviewAction                     │
 │ ────────────────────────────────────────────────────── │
 │  id, providerId, stage1ReviewerId, stage2ApproverId    │
 │  action (KycActionType), endorsementExpiresAt          │
 │  rejectionCode, notes, ipAddress, userAgent            │
 └────────────────────────────────────────────────────────┘

 ┌────────────────────────────────────────────────────────┐
 │               AdminActivityLog (Enhanced)              │
 │ ────────────────────────────────────────────────────── │
 │  id, sequenceNumber (BigInt), prevHash (SHA-256)       │
 │  recordHash (SHA-256), canonicalPayload (RFC 8785)     │
 │  adminUserId, actionType, targetEntityType, diffSnap   │
 └────────────────────────────────────────────────────────┘

 ┌────────────────────────────────────────────────────────┐
 │                     AuditChainHead                     │
 │ ────────────────────────────────────────────────────── │
 │  id (Int=1), sequenceNumber (BigInt), recordHash       │
 │  updatedAt (Timestamptz)                               │
 └────────────────────────────────────────────────────────┘
```

### 3.1 New Enumerations

```prisma
enum AdminRole {
  SUPER_ADMIN
  ADMIN
  KYC_REVIEWER
  OPERATIONS_ADMIN
  SUPPORT_ADMIN
  FINANCE_ADMIN
}

enum KycActionType {
  QUEUE_ASSIGNED
  DOCUMENT_VIEWED
  PII_UNMASKED
  ENDORSED_STEP1
  APPROVED_STEP2
  REJECTED_STEP2
  APPROVED_STANDARD
  REJECTED
  ACTION_REQUIRED
  LEGAL_HOLD_APPLIED
  LEGAL_HOLD_REMOVED
}

enum InvitationStatus {
  PENDING
  ACCEPTED
  REVOKED
  EXPIRED
}
```

### 3.2 Model 1: `AdminProfile`

```prisma
model AdminProfile {
  id                    String        @id @default(uuid(7)) @db.Uuid
  userId                String        @unique @db.Uuid
  role                  AdminRole     @default(SUPPORT_ADMIN)
  employeeId            String        @unique @db.VarChar(50)
  department            String        @db.VarChar(100)
  
  // AAL2: RFC 6238 Software TOTP (AES-256-GCM Encrypted at Rest)
  isTotpEnabled         Boolean       @default(false)
  totpSecretEncrypted   String?       @db.Text
  totpAuthTag           String?       @db.VarChar(64)
  totpIv                String?       @db.VarChar(64)
  twoFactorEnrolledAt   DateTime?     @db.Timestamptz(6)
  lastTotpStep          BigInt?       // Prevents TOTP replay within 30s window
  
  // AAL3 Conditional Target: WebAuthn / FIDO2 Hardware Key Support
  isWebAuthnEnabled     Boolean       @default(false)
  
  // MFA Brute-Force & Lockout Controls
  failedMfaAttempts     Int           @default(0)
  mfaLockoutUntil       DateTime?     @db.Timestamptz(6)
  
  // Operational Permissions & Rate Controls
  canUnmaskPii          Boolean       @default(false)
  maxReviewsPerHour     Int           @default(25)
  
  createdAt             DateTime      @default(now()) @db.Timestamptz(6)
  updatedAt             DateTime      @updatedAt @db.Timestamptz(6)

  // Relations
  user                  User          @relation(fields: [userId], references: [id], onDelete: Cascade)
  recoveryCodes         AdminRecoveryCode[]
  sessions              AdminSession[]
  webAuthnCredentials   AdminWebAuthnCredential[]
  sentInvitations       AdminInvitation[] @relation("AdminSentInvitations")
  kycStage1Reviews      KycReviewAction[] @relation("Stage1ReviewerActions")
  kycStage2Approvals    KycReviewAction[] @relation("Stage2ApproverActions")

  @@index([role])
  @@index([employeeId])
  @@map("admin_profiles")
}
```

### 3.3 Model 2: `AdminWebAuthnCredential` (AAL3 Hardware Key Target)

```prisma
model AdminWebAuthnCredential {
  id             String       @id @default(uuid(7)) @db.Uuid
  adminProfileId String       @db.Uuid
  credentialId   String       @unique @db.VarChar(255) // Base64URL credential ID
  publicKey      Bytes        // COSE public key bytes
  counter        BigInt       @default(0)              // Replay prevention counter
  transports     String?      @db.VarChar(100)         // usb, nfc, ble, internal
  aaguid         String?      @db.VarChar(36)          // Authenticator model GUID
  nickname       String?      @db.VarChar(100)         // e.g. "Primary YubiKey 5C"
  createdAt      DateTime     @default(now()) @db.Timestamptz(6)
  lastUsedAt     DateTime?    @db.Timestamptz(6)

  // Relations
  adminProfile   AdminProfile @relation(fields: [adminProfileId], references: [id], onDelete: Cascade)

  @@index([adminProfileId])
  @@map("admin_webauthn_credentials")
}
```

### 3.4 Model 3: `AdminRecoveryCode`

```prisma
model AdminRecoveryCode {
  id             String       @id @default(uuid(7)) @db.Uuid
  adminProfileId String       @db.Uuid
  codeHash       String       @db.VarChar(255) // Argon2id hash of 12-char recovery code
  usedAt         DateTime?    @db.Timestamptz(6)
  createdAt      DateTime     @default(now()) @db.Timestamptz(6)

  // Relations
  adminProfile   AdminProfile @relation(fields: [adminProfileId], references: [id], onDelete: Cascade)

  @@index([adminProfileId, usedAt])
  @@map("admin_recovery_codes")
}
```

### 3.5 Model 4: `AdminSession`

```prisma
model AdminSession {
  id               String       @id @default(uuid(7)) @db.Uuid
  adminProfileId   String       @db.Uuid
  refreshTokenHash String       @unique @db.VarChar(128) // SHA-256 hash of opaque token
  familyId         String       @db.Uuid                 // Token family for replay revocation
  ipAddress        String?      @db.VarChar(45)
  userAgent        String?      @db.VarChar(255)
  deviceFingerprint String?     @db.VarChar(128)
  expiresAt        DateTime     @db.Timestamptz(6)
  isRevoked        Boolean      @default(false)
  revokedAt        DateTime?    @db.Timestamptz(6)
  revocationReason String?      @db.VarChar(100)
  lastActivityAt   DateTime     @default(now()) @db.Timestamptz(6)
  createdAt        DateTime     @default(now()) @db.Timestamptz(6)

  // Relations
  adminProfile     AdminProfile @relation(fields: [adminProfileId], references: [id], onDelete: Cascade)

  @@index([adminProfileId, isRevoked, expiresAt])
  @@index([familyId])
  @@map("admin_sessions")
}
```

### 3.6 Model 5: `AdminInvitation`

```prisma
model AdminInvitation {
  id                String           @id @default(uuid(7)) @db.Uuid
  invitedByAdminId  String           @db.Uuid
  email             String           @db.VarChar(255)
  assignedRole      AdminRole
  department        String           @db.VarChar(100)
  invitationTokenHash String         @unique @db.VarChar(128) // SHA-256 hash of 256-bit token
  status            InvitationStatus @default(PENDING)
  expiresAt         DateTime         @db.Timestamptz(6)        // Configurable, max 48 hours
  acceptedAt        DateTime?        @db.Timestamptz(6)
  isRevoked         Boolean          @default(false)
  revokedAt         DateTime?        @db.Timestamptz(6)
  createdAt         DateTime         @default(now()) @db.Timestamptz(6)

  // Relations
  invitedBy         AdminProfile     @relation("AdminSentInvitations", fields: [invitedByAdminId], references: [id], onDelete: Restrict)

  @@index([email, status])
  @@index([invitationTokenHash])
  @@map("admin_invitations")
}
```

### 3.7 Model 6: `KycReviewAction` (Four-Eyes Audit Ledger)

```prisma
model KycReviewAction {
  id                   String        @id @default(uuid(7)) @db.Uuid
  providerId           String        @db.Uuid
  stage1ReviewerId     String        @db.Uuid
  stage2ApproverId     String?       @db.Uuid
  action               KycActionType
  documentId           String?       @db.Uuid
  rejectionCode        String?       @db.VarChar(50)
  reviewerNotes        String?       @db.Text
  endorsementExpiresAt DateTime?     @db.Timestamptz(6) // 72-hour window for Stage 2
  ipAddress            String?       @db.VarChar(45)
  userAgent            String?       @db.VarChar(255)
  diffSnapshot         Json?
  createdAt            DateTime      @default(now()) @db.Timestamptz(6)

  // Relations
  provider             ProviderProfile @relation(fields: [providerId], references: [id], onDelete: Restrict)
  stage1Reviewer       AdminProfile    @relation("Stage1ReviewerActions", fields: [stage1ReviewerId], references: [id], onDelete: Restrict)
  stage2Approver       AdminProfile?   @relation("Stage2ApproverActions", fields: [stage2ApproverId], references: [id], onDelete: Restrict)
  document             ProviderDocument? @relation(fields: [documentId], references: [id], onDelete: SetNull)

  @@index([providerId, createdAt(sort: Desc)])
  @@index([stage1ReviewerId, createdAt(sort: Desc)])
  @@index([action, rejectionCode])
  @@map("kyc_review_actions")
}
```

### 3.8 Model 7: `AdminActivityLog` (Tamper-Evident Hash-Chained Spec)

```prisma
model AdminActivityLog {
  id               String   @id @default(uuid(7)) @db.Uuid
  sequenceNumber   BigInt   @default(autoincrement())        // Monotonic sequence
  prevHash         String   @db.VarChar(64)                  // SHA-256 of previous record
  recordHash       String   @db.VarChar(64)                  // SHA-256(prevHash + canonicalPayload)
  canonicalPayload String   @db.Text                         // RFC 8785 Canonical JSON
  adminUserId      String   @db.Uuid
  actionType       String   @db.VarChar(80)
  targetEntityType String   @db.VarChar(50)
  targetEntityId   String   @db.Uuid
  description      String   @db.Text
  ipAddress        String?  @db.VarChar(45)
  userAgent        String?  @db.VarChar(255)
  diffSnapshot     Json?
  createdAt        DateTime @default(now()) @db.Timestamptz(6)

  // Relations
  adminUser        User     @relation("AdminUserLogs", fields: [adminUserId], references: [id], onDelete: Restrict)

  @@index([sequenceNumber])
  @@index([recordHash])
  @@index([targetEntityType, targetEntityId])
  @@index([adminUserId, createdAt(sort: Desc)])
  @@map("admin_activity_logs")
}
```

### 3.9 Model 8: `AuditChainHead` (Concurrency Lock Table)

```prisma
model AuditChainHead {
  id             Int      @id @default(1)
  sequenceNumber BigInt   @default(0)
  recordHash     String   @db.VarChar(64)
  updatedAt      DateTime @default(now()) @updatedAt @db.Timestamptz(6)

  @@map("audit_chain_head")
}
```

---

## 4. Database Engine Permissions & Ownership Separation

To prevent compromised application roles from subverting audit records:
1. **Ownership Separation**: `admin_activity_logs`, `kyc_review_actions`, and `audit_chain_head` are owned exclusively by `kaamconnect_owner`.
2. **Runtime Application Role (`kaamconnect_api`)**:
   ```sql
   GRANT SELECT, INSERT ON admin_activity_logs TO kaamconnect_api;
   GRANT SELECT, INSERT ON kyc_review_actions TO kaamconnect_api;
   GRANT SELECT, UPDATE ON audit_chain_head TO kaamconnect_api;
   REVOKE UPDATE, DELETE, TRUNCATE ON admin_activity_logs FROM kaamconnect_api;
   REVOKE UPDATE, DELETE, TRUNCATE ON kyc_review_actions FROM kaamconnect_api;
   ```

---

## 5. Architectural Invariant Confirmation

- **No migrations executed**: The database schema in production and staging remains in the approved Batch 2C-C state.
- **Readiness for Batch 2D-B**: All models, indexes, relations, and data types are fully specified and validated against PostgreSQL 15+ and Prisma standards.
