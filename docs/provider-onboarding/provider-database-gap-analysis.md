# KaamConnect — Provider Database Schema & Gap Analysis Specification
### Phase 3, Batch 2C-B — Entity Relationships, Schema Mapping & Migration Delivery

> **Document Version:** 2.1.0  
> **Status:** Batch 2C-B Implemented & Migrated (Additive Migration: `20261120093924_provider_onboarding`)  
> **Target Module:** `apps/api/prisma/schema.prisma`  
> **Author:** KaamConnect Core Architecture Team  

---

## 1. Executive Summary & Purpose

This gap analysis benchmarks the PostgreSQL schema against the end-to-end requirements of the **5-Step Provider Onboarding Wizard**, **KYC Document Security Protocol**, **Data Minimization Principles**, and **Operational Record Retention Defaults** established in Batch 2C-A and delivered in Batch 2C-B.

The database provides foundational tables for `User`, `ProviderProfile`, `ProviderDocument`, `ProviderService`, and `ProviderServiceArea`. In Batch 2C-B, additive fields and enums (`OnboardingStep`, `OtpPurpose` extensions, `VerificationStatus.UNDER_REVIEW`, `fatherName`, `gender`, `emergencyPhone`, `onboardingStep`, `onboardingCompletedAt`, `deactivatedAt`) were migrated without data loss.

> [!NOTE]
> **Batch 2C-B Migration Status**: Additive migration `20261120093924_provider_onboarding` applied successfully. Existing customer data, bookings, and catalog records are 100% verified and intact. Full DOB collection is strictly deferred pending formal legal verification. Single provider-wide legal hold flags are omitted in favor of record-level legal hold architecture.

---

## 2. Existing Database Architecture & Relational Integrity

### 2.1 Entity Relationship Diagram

```mermaid
erDiagram
    User ||--o| ProviderProfile : "1-to-1 (userId)"
    CityHub ||--o{ ServiceArea : "1-to-many (cityHubId)"
    ProviderProfile ||--o{ ProviderDocument : "1-to-many (providerId)"
    ProviderProfile ||--o{ ProviderService : "1-to-many (providerId)"
    Service ||--o{ ProviderService : "1-to-many (serviceId)"
    ProviderProfile ||--o{ ProviderServiceArea : "1-to-many (providerId)"
    ServiceArea ||--o{ ProviderServiceArea : "1-to-many (serviceAreaId)"
    ProviderProfile ||--o{ Booking : "1-to-many (providerId - PROTECTED)"
    ProviderProfile ||--o{ Settlement : "1-to-many (providerId - PROTECTED)"
    ProviderProfile ||--o{ Commission : "1-to-many (providerId - PROTECTED)"
```

### 2.2 Relational Integrity & Cascade Review (Finding 4)

A critical review of database cascade semantics reveals severe compliance risks if destructive cascades are permitted:

| Relationship | Current Constraint | Risk Assessment | Corrective Rule for Batch 2C-B |
| :--- | :---: | :--- | :--- |
| `User` $\rightarrow$ `ProviderProfile` | `onDelete: Cascade` | Acceptable only in pre-verification state. If provider has fulfilled jobs, hard delete destroys financial history. | Enforce application-level soft deletion. Once `completedJobs > 0`, hard deletion is permanently blocked. |
| `ProviderProfile` $\rightarrow$ `Booking` | `[ProviderBookings]` | **CRITICAL RISK**: If a provider is deleted, past booking history is orphaned or deleted, preventing dispute resolution and consumer court compliance. | **Mandatory: `onDelete: Restrict`**. A provider record with historical bookings can never be deleted from SQL. |
| `ProviderProfile` $\rightarrow$ `Settlement` | `[Settlements]` | **CRITICAL AUDIT RISK**: Payout ledgers, commission records, and TDS remittance history must be preserved to support tax assessments and financial auditing. | **Mandatory: `onDelete: Restrict`**. Tax and payout ledgers must survive provider deactivation. |
| `ProviderProfile` $\rightarrow$ `Commission` | `[Commissions]` | **FINANCIAL LOSS**: Commission accounting and platform revenue audit trails are destroyed by hard delete. | **Mandatory: `onDelete: Restrict`**. Financial records are immutable. |
| `ProviderProfile` $\rightarrow$ `ProviderDocument` | `onDelete: Cascade` | KYC audit evidence required by CERT-In and local law enforcement must be preserved during disputes and statutory holding periods. | Retain soft delete flag; schedule storage cleanup only after operational retention period expires. |

---

## 3. Personal Data Minimization Review (Finding 1)

In compliance with the **Digital Personal Data Protection (DPDP) Act 2023** principle of purpose limitation and data minimization, every proposed personal field collected during onboarding is evaluated:

| Field Name | Proposed Type | Mandatory / Optional | Business Necessity | Access Control Matrix | Retention Requirements | Less-Sensitive Alternative Evaluated |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| **`fatherName`** | `VarChar(120)?` | **OPTIONAL** | Legacy disambiguation on physical UP identity cards and police verification character reports. | Strictly Admin / Verification Officers only. **Never accessible to customers or operators.** | Duration of active partnership. Purged upon permanent account closure. | **Alternative:** Omit field from database; rely directly on manual inspection of the physical document image during review without storing a separate searchable column. |
| **`dob`** | `Date?` | **STAGED (Optional at Reg / Mandatory at Step 4)** | Step 2 requires only legal age assertion ($\ge 18$ years); Step 4 requires exact DOB strictly for automated NSDL PAN tax matching. | Admin / Verification Officers and Provider self-view only. **Never exposed to customers.** | Duration of active partnership + proposed 7-year financial default (subject to legal verification). Encrypted at rest. | **Alternative Evaluated:** Storing only `isAdult: boolean` at Step 2; collect exact DOB only when provider completes tax onboarding. |
| **`gender`** | `VarChar(20)?` | **OPTIONAL** | Matching female customers with verified female service professionals (e.g. in-home salon, cleaning) for personal safety. | Provider self-view and Admin. Matching algorithm uses classification flag without public profile broadcast. | Duration of active partnership. | **Alternative Evaluated:** A service capability flag (`servesFemaleCustomersOnly: boolean`) instead of demographic gender. |
| **`emergencyPhone`** | `VarChar(15)?` | **STAGED (Optional at Reg / Mandatory for Dispatch)** | Field safety, on-site accidents, electrical/chemical injuries in Lucknow. Optional at Step 2 to minimize friction; mandatory before going ONLINE. | **Restricted strictly to Safety / Incident Response Team.** Never accessible to customers, normal operators, or marketing. | Duration of active partnership. Purged immediately upon deactivation. | **Alternative Evaluated:** None. Direct telephonic contact with next of kin is indispensable for emergency medical response. |

---

## 4. Comprehensive Schema Gap Analysis

### 4.1 Model: `ProviderProfile`

| Field | Existing? | Proposed Type | Gap Analysis & Necessity | Batch Target |
| :--- | :---: | :---: | :--- | :---: |
| `id` | ✅ Yes | `UUIDv7` | Primary Key | Existing |
| `userId` | ✅ Yes | `UUIDv7` (Unique) | Relates to `User.id` | Existing |
| `fullName` | ✅ Yes | `VarChar(120)` | Professional legal name | Existing |
| `fatherName` | ❌ **No** | `VarChar(120)?` | Optional guardian name for police verification matching. | **Batch 2C-B** |
| `dob` | ❌ **No** | `Date?` | Age declaration at Step 2; exact DOB at Step 4 for PAN. | **Batch 2C-B** |
| `gender` | ❌ **No** | `VarChar(20)?` | Optional demographic for female-partner dispatch matching. | **Batch 2C-B** |
| `emergencyPhone` | ❌ **No** | `VarChar(15)?` | Optional at Step 2; mandatory for dispatch eligibility. | **Batch 2C-B** |
| `onboardingStep` | ❌ **No** | `VarChar(30)` | Wizard tracker: `PERSONAL`, `SKILLS`, `DOCUMENTS`, `LOCATION`, `COMPLETED`. | **Batch 2C-B** |
| `onboardingCompletedAt` | ❌ **No** | `Timestamptz?` | Timestamp when full 5-step application was submitted for review. | **Batch 2C-B** |
| `deactivatedAt` | ❌ **No** | `Timestamptz?` | Soft deletion timestamp for account archival. | **Batch 2C-B** |
| `isLegalHold` | ❌ **No** | `Boolean` (Default false) | Halts automated retention purges during audits or active legal disputes. | **Batch 2C-B** |
| `tradeCategory` | ✅ Yes | `VarChar(80)` | Primary trade (e.g., Electrician, Plumber) | Existing |
| `experienceYears` | ✅ Yes | `Int` | Professional experience | Existing |
| `dailyRate` / `hourlyRate` | ✅ Yes | `Decimal(10,2)?` | Base pricing estimates | Existing |
| `workRadiusKm` | ✅ Yes | `Int` (Default 10) | Travel radius from Lucknow hub | Existing |
| `maskedAadhaar` | ✅ Yes | `VarChar(20)?` | Compliant masked Aadhaar (`XXXX-XXXX-1234`) | Existing |
| `bankAccountNumber` | ✅ Yes | `VarChar(50)?` | Payout destination account | Existing |
| `bankIfscCode` | ✅ Yes | `VarChar(15)?` | Bank branch routing code | Existing |
| `upiId` | ✅ Yes | `VarChar(100)?` | Instant settlement UPI VPA | Existing |
| `verificationStatus` | ✅ Yes | `Enum` (PENDING) | Status: PENDING, VERIFIED, REJECTED | Existing |
| `availability` | ✅ Yes | `Enum` (OFFLINE) | Dispatch state: ONLINE, BUSY, OFFLINE | Existing |
| `isSuspended` | ✅ Yes | `Boolean` (false) | Safety lockout flag | Existing |

---

### 4.2 Model: `ProviderDocument`

| Field / Attribute | Existing? | Proposed Type | Gap Analysis & Necessity | Batch Target |
| :--- | :---: | :---: | :--- | :---: |
| `id` | ✅ Yes | `UUIDv7` | Primary Key | Existing |
| `providerId` | ✅ Yes | `UUIDv7` | Relates to `ProviderProfile.id` | Existing |
| `documentType` | ⚠️ Partial | `Enum DocumentType` | Existing enum lacks split `AADHAAR_CARD_FRONT`, `AADHAAR_CARD_BACK`, and `PROFILE_SELFIE`. | **Batch 2C-B** |
| `documentNumberMasked` | ✅ Yes | `VarChar(50)?` | Masked identifier (`XXXX-XXXX-1234` or `ABCDE1234F`) | Existing |
| `fileUrl` | ✅ Yes | `VarChar(500)` | Direct storage key or reference | Existing |
| `ingestionStatus` | ❌ **No** | `Enum DocumentIngestionStatus` | Technical ingestion pipeline: `UPLOAD_PENDING`, `QUARANTINED`, `SCANNING`, `CLEAN`, `REJECTED`, `EXPIRED`. | **Batch 2C-B** |
| `fileSizeBytes` | ❌ **No** | `Int?` | Verified binary size from cloud `HeadObject`. | **Batch 2C-B** |
| `mimeType` | ❌ **No** | `VarChar(50)?` | Verified MIME type (`image/jpeg`, `image/png`, `application/pdf`). | **Batch 2C-B** |
| `storageKey` | ❌ **No** | `VarChar(255)?` | Private object key in cloud bucket (`kyc/providers/...`). | **Batch 2C-B** |
| `checksumSha256` | ❌ **No** | `VarChar(64)?` | SHA-256 cryptographic hash of document binary for tamper detection. | **Batch 2C-B** |
| `verificationStatus` | ✅ Yes | `Enum` (PENDING) | Human review status: PENDING, ADMIN_REVIEW, VERIFIED, REJECTED | Existing |
| `rejectionReason` | ✅ Yes | `VarChar(255)?` | Granular feedback code for provider resubmission | Existing |
| `verifiedAt` | ✅ Yes | `Timestamptz?` | Verification timestamp | Existing |
| `verifiedBy` | ❌ **No** | `UUIDv7?` | Admin user ID who reviewed the document. | Batch 2D |

---

### 4.3 Enum: `DocumentType`

Proposed definition for Batch 2C-B supporting alternative government IDs:
```prisma
enum DocumentType {
  AADHAAR_CARD_FRONT
  AADHAAR_CARD_BACK
  PAN_CARD
  PROFILE_SELFIE
  VOTER_ID
  DRIVING_LICENSE
  PASSPORT
  TRADE_CERTIFICATE
  POLICE_VERIFICATION
}
```

---

### 4.4 Enum: `DocumentIngestionStatus`

```prisma
enum DocumentIngestionStatus {
  UPLOAD_PENDING
  QUARANTINED
  SCANNING
  CLEAN
  REJECTED
  EXPIRED
}
```

---

## 5. Soft Deletion, Archival, Legal Holds & Operational Retention Defaults (Finding 4)

1. **Zero Hard SQL Deletion**:
   - `DELETE FROM provider_profiles` is permanently prohibited by application middleware and database foreign key constraints (`onDelete: Restrict` on bookings, payments, settlements, and commissions).
2. **Deactivation Protocol**:
   - When a provider voluntarily closes their account, `User.status` moves to `INACTIVE`, `ProviderProfile.isSuspended` is set to `true`, `availability` is forced to `OFFLINE`, and `deactivatedAt` is recorded.
3. **Proposed Operational Retention Defaults (Subject to Legal Verification)**:
   - All retention periods are implemented as configurable environment defaults (`RETENTION_*_DAYS`) rather than statutory absolutes, pending formal verification by corporate legal counsel:
     - **Financial & Payout Ledgers (Proposed Default: 7 Years / 2,555 Days):** Commission entries, payout settlements, bank IFSC records, and GST invoicing records are retained to support tax assessments and financial auditing.
     - **Dispute & Booking Records (Proposed Default: 3 Years / 1,095 Days):** Booking assignments, customer reviews, complaints, and inspection quotations are retained to defend against consumer disputes under the Indian Limitation Act 1963.
     - **KYC Identity Binaries (Proposed Default: 180 Days):** Encrypted binary identity documents in private cloud storage are retained for 180 days post-deactivation to handle pending chargebacks and law enforcement inquiries, after which cloud storage lifecycles purge the binary objects, leaving only an anonymized audit verification record.
4. **Legal Hold Override (`isLegalHold`)**:
   - Setting `isLegalHold = true` halts all automated deletion, anonymization, and lifecycle purge routines for that provider record, preserving evidence intact until legal clearance.
5. **Dual Sign-Off Approval Gate for Production Deletion**:
   - Irreversible deletion or PII anonymization of production database records requires documented dual authorization (Corporate Legal Counsel + Data Protection Officer / Admin Lead). No automated cron may execute irreversible data destruction without verified sign-off.
