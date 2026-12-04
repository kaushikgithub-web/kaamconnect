# KaamConnect — Admin Provider KYC Review Workflow
### Phase 3, Batch 2D-A — Technical Architecture & Specification

> **Document Version:** 1.2.0  
> **Status:** Architectural Design (Batch 2D-A) — Security Hardened & Frozen for Implementation Approval  
> **Target Module:** `apps/api/` (Provider KYC & Administrative Review Engine)  
> **Target Region:** Lucknow Hyperlocal Operational Hubs (Uttar Pradesh)  
> **Compliance Standards:** Designed in alignment with OWASP ASVS v4.0 Level 3, India DPDP Act 2023, Consumer Protection (E-Commerce) Rules 2020, and CERT-In directions.

---

## 1. Executive Summary & Purpose

In KaamConnect's Lucknow hyperlocal marketplace, customer safety and service quality depend directly upon the integrity of provider identity and qualification verification.

This document defines the **end-to-end operational and technical workflow** governing the administrative review of service provider Know Your Customer (KYC) documentation. It mandates:
1. Strict access boundaries ensuring reviewers inspect **only verified clean documents**.
2. Standardized rejection taxonomy preventing arbitrary reviewer decisions.
3. Explicit **Service-Level Risk Classification** and **Four-Eyes Principle (Dual Authorization)** for high-liability services, without encumbering standard-risk services.
4. Tamper-proofing mechanisms protecting review integrity against concurrent provider edits.
5. Strict adherence to existing Batch 2C-B dispatch prerequisites.
6. Protection of legal holds against provider-initiated deletion requests.
7. A permanent, tamper-evident audit trail for every review action.

---

## 2. Provider KYC Lifecycle State Machine

A service provider's account and document dossier progress through a deterministic finite-state machine (FSM):

```
                   Provider Submits Documents
 ┌──────────────┐     (Dossier Complete)      ┌───────────────────┐
 │    DRAFT     │ ──────────────────────────> │   UNDER_REVIEW    │
 └──────────────┘                             └─────────┬─────────┘
        ▲                                               │
        │                                               │ Reviewer Inspects
        │ Provider Re-uploads                           │ Clean Binaries
        │ Corrected Documents                           ▼
 ┌──────┴───────────────┐                     ┌───────────────────┐
 │   ACTION_REQUIRED    │ <────────────────── │  Standard Trade?  │
 │ (Additional Info Req)│   Rejection / Query └─────────┬─────────┘
 └──────────────────────┘                               │
        ▲                                               ├─────────────────────────────┐
        │ Stage 2 Disagreement                          ▼ (Yes - Standard Risk)       ▼ (No - High Liability)
        │                                     ┌───────────────────┐         ┌─────────────────────────┐
        │                                     │ Single Approval   │         │ Stage 1 Endorsement     │
        │                                     │ (KYC_REVIEWER)    │         │ (KYC_REVIEWER / ADMIN)  │
        │                                     └─────────┬─────────┘         └────────────┬────────────┘
        │                                               │                                │
        │                                               │                                ▼
        │                                               │                   ┌─────────────────────────┐
        │                                               │                   │ PENDING_STAGE2_APPROVAL │
        │                                               │                   │ (72-Hour Expiry Window) │
        │                                               │                   └────────────┬────────────┘
        │                                               │                                │
        │                                               │                                │ Stage 2 Sign-Off
        │                                               │                                │ (OPERATIONS_ADMIN)
        │                                               ▼                                ▼
        │                                     ┌───────────────────────────────────────────────────────┐
        │                                     │                       VERIFIED                        │
        │                                     │   (Eligible ONLY for Approved Active Services)        │
        │                                     └──────────────────────────┬────────────────────────────┘
        │                                                                │
        │ Fraud Detected / Judicial Bar                                  │ Safety Dispute / Violation
        ▼                                                                ▼
 ┌──────────────────────┐                                     ┌───────────────────────┐
 │       REJECTED       │                                     │       SUSPENDED       │
 │ (Permanently Banned) │                                     │    (Under Dispute)    │
 └──────────────────────┘                                     └───────────────────────┘
```

### 2.1 State Definitions & Transition Matrix

| Current State | Target State | Triggering Actor | Required Preconditions | Postconditions & Side Effects |
| :--- | :--- | :--- | :--- | :--- |
| **`DRAFT`** | `UNDER_REVIEW` | Provider | Profile completed; all required trade documents uploaded; all files transitioned from quarantine to `CLEAN` storage. | Provider dossier is **locked** against modification. Provider queued in administrative KYC dashboard. |
| **`UNDER_REVIEW`** | `ACTION_REQUIRED` | `KYC_REVIEWER` | Reviewer identifies deficient, unreadable, or expired document. | Standardized rejection code and mandatory remediation note logged. Target document status set to `REJECTED`. Provider unlocked for target document re-upload only. |
| **`UNDER_REVIEW`** | `VERIFIED` | `KYC_REVIEWER` / `ADMIN` | **Standard Risk Service Only**: Required documents `CLEAN` and verified; background check passed. | Provider profile updated to `isVerified: true`; specific approved standard service marked active in `ProviderService`; SMS notification dispatched. |
| **`UNDER_REVIEW`** | `PENDING_STAGE2_APPROVAL` | `KYC_REVIEWER` / `ADMIN` | **High-Liability Service**: Documents verified clean; Stage 1 checklist endorsed. | Dossier enters Stage 2 queue with 72-hour TTL. Target high-liability service remains **blocked from dispatch** pending Stage 2 sign-off. |
| **`PENDING_STAGE2_APPROVAL`** | `VERIFIED` | `OPERATIONS_ADMIN` / `SUPER_ADMIN` | **High-Liability Service**: Secondary independent review of licenses, credentials, and safety records. | Invariant enforced: `approverId !== reviewerId`. Provider marked `isVerified: true`; high-liability service activated in `ProviderService`. |
| **`PENDING_STAGE2_APPROVAL`** | `ACTION_REQUIRED` | `OPERATIONS_ADMIN` / `SUPER_ADMIN` | Stage 2 approver identifies remediable deficiencies. | Endorsement revoked; detailed feedback returned to provider; unlocked for targeted re-upload. |
| **`PENDING_STAGE2_APPROVAL`** | `UNDER_REVIEW` | System (Cron) | 72 hours elapsed without Stage 2 sign-off. | Endorsement auto-expires; provider returned to general review queue; alert logged. |
| **`UNDER_REVIEW`** | `REJECTED` | `KYC_REVIEWER` / `SUPER_ADMIN` | Forged documents detected, serious criminal record, or fraudulent identity. | Provider account permanently barred (`UserStatus.SUSPENDED`); legal hold applied to all files; notification dispatched. |
| **`VERIFIED`** | `SUSPENDED` | `ADMIN` / `OPERATIONS_ADMIN` | Severe customer safety complaint, license expiration, or regulatory audit. | Provider immediately removed from dispatch queue; ongoing bookings reassigned; provider portal restricted to dispute resolution. |

### 2.2 Tamper-Proofing During Active Review
- The moment a provider moves into `UNDER_REVIEW` or `PENDING_STAGE2_APPROVAL`, the API enforces an **immutable snapshot**: the provider cannot edit, replace, or delete existing documents.
- Any provider attempt to upload or mutate documents during active review returns `409 Conflict` (`"Provider profile is currently under review. Document modifications are locked."`).

---

## 3. Document Inspection Protocols & Safety Guardrails

Reviewers inspect document binaries stored in private S3-compatible object storage configured under Batch 2C-C.

### 3.1 Strict "Clean-Only" Access Invariant
Reviewers must **never** be exposed to unverified, un-scanned, or malicious files:
1. Administrative document view endpoints query `ProviderDocument` by `id` and evaluate:
   ```typescript
   if (document.ingestionStatus !== 'CLEAN' || document.deletedAt !== null) {
     throw new ForbiddenException(
       'Document binary is not available for inspection. Ingestion status must be CLEAN.'
     );
   }
   ```
2. Any document with status `QUARANTINED`, `SCANNING`, `REJECTED`, `EXPIRED`, or `MALWARE_DETECTED` strictly returns `403 Forbidden` to administrative clients.
3. Administrative personnel cannot bypass quarantine storage or initiate direct reads from the `quarantine/` prefix.

### 3.2 Ephemeral Viewing Authorization
1. Administrative clients **never receive direct S3 object keys or permanent URLs**.
2. Document viewing requires calling `POST /api/v1/admin/kyc/providers/:id/documents/:docId/view-url`.
3. The API validates the caller's role, logs the inspection event to `AdminActivityLog`, and generates a short-lived presigned GET URL with:
   - **Maximum TTL**: $\le 300\text{s}$ (5 minutes).
   - **Response Content-Disposition**: `inline; filename="kyc_document.pdf"`.
   - **Response Content-Type**: Bound strictly to the verified MIME type stored in the database (`application/pdf`, `image/jpeg`, `image/png`).

### 3.3 Aadhaar Document Upload Invariant
Per the Batch 2C-C security determination:
- **Aadhaar document uploads remain strictly disabled** (`AADHAAR_UPLOAD_DISABLED = true`).
- Reviewers will not receive or process Aadhaar files. The administrative interface displays an explicit notice confirming zero Aadhaar document retention.

---

## 4. Structured Rejection Taxonomy

Reviewers must select a standard **Rejection Reason Code** accompanied by a **mandatory free-text explanation** ($\ge 20$ characters):

| Reason Code | Category | Description | Provider Action Allowed |
| :--- | :--- | :--- | :--- |
| **`DOC_EXPIRED`** | Validity | The validity date on the license/certification has lapsed. | Upload current, renewed document. |
| **`DOC_UNREADABLE`** | Quality | Image is blurry, low resolution, cropped, or text is illegible. | Re-upload high-resolution, uncropped photo. |
| **`NAME_MISMATCH`** | Identity | Name on government ID does not match legal name on profile. | Update legal name or submit supporting affidavit. |
| **`INVALID_DOC_TYPE`** | Classification| Submitted document does not match requested category. | Upload correct document category. |
| **`SUSPECTED_TAMPERING`** | Fraud | Document exhibits signs of digital alteration or spliced dates. | Account suspended; escalate to `SUPER_ADMIN`. |
| **`TRADE_CERT_INSUFFICIENT`**| Competency| Certification does not meet required regulatory grade for service. | Submit certified trade license or alter service request. |
| **`ADDRESS_OUT_OF_BOUNDS`** | Geography | Document indicates primary operation outside authorized Lucknow service zones. | Submit valid Lucknow proof of address. |
| **`DUPLICATE_IDENTITY`** | Duplicate | Identity details match an already existing active or suspended provider account. | Escalate to Operations for identity investigation. |

---

## 5. Definitive Four-Eyes Approval Rules & Service-Level Risk Matrix

To balance agility with customer safety, KaamConnect enforces **service-level risk classification** rather than broad categories:

### 5.1 Service-Level Risk Matrix

| Trade Category | Service Catalog Item | Risk Level | Safety Liability | Approval Pathway | Dispatch Eligibility |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Plumbing** | Faucet, Tap & Shower Repair | Standard | Minor water leak liability. | **Single Approval** (`KYC_REVIEWER`) | Active upon Stage 1 approval. |
| **Plumbing** | Drain & Sink Unblocking | Standard | Non-pressurized drainage. | **Single Approval** (`KYC_REVIEWER`) | Active upon Stage 1 approval. |
| **Plumbing** | Pressurized Main Line Works | **High** | Burst pipe, flooding hazard. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 | **Blocked** until Stage 2 sign-off. |
| **Plumbing** | Commercial Booster Pump Install | **High** | High-pressure hydraulic electrical. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 | **Blocked** until Stage 2 sign-off. |
| **Electrical** | Light Fixture & Fan Fitting | Standard | Isolated residential branch circuit. | **Single Approval** (`KYC_REVIEWER`) | Active upon Stage 1 approval. |
| **Electrical** | Switchboard & Socket Replacement | Standard | Low-voltage branch circuit. | **Single Approval** (`KYC_REVIEWER`) | Active upon Stage 1 approval. |
| **Electrical** | Main Distribution Board (DB) | **High** | Arc flash, electrocution, fire. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 | **Blocked** until Stage 2 sign-off. |
| **Electrical** | Solar Inverter & Grid Tie-In | **High** | Grid interconnection hazards. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 | **Blocked** until Stage 2 sign-off. |
| **Appliances** | Refrigerator / Washing Machine | Standard | Mechanical/electronic servicing. | **Single Approval** (`KYC_REVIEWER`) | Active upon Stage 1 approval. |
| **Appliances** | LPG Gas Stove & Pipe Maintenance | **High** | Combustible gas leak, explosion. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 | **Blocked** until Stage 2 sign-off. |
| **Carpentry** | Door Lock / Handle Repair | Standard | Basic non-structural assembly. | **Single Approval** (`KYC_REVIEWER`) | Active upon Stage 1 approval. |
| **Carpentry** | Structural Roof Truss & Framing | **High** | Fall-from-height, structural collapse. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 | **Blocked** until Stage 2 sign-off. |
| **Masonry** | Wall Plastering & Floor Tiling | Standard | Aesthetic non-structural work. | **Single Approval** (`KYC_REVIEWER`) | Active upon Stage 1 approval. |
| **Masonry** | Load-Bearing Wall Alteration | **High** | Structural collapse, fatal hazard. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 | **Blocked** until Stage 2 sign-off. |

### 5.2 Preservation of Existing Batch 2C-B Dispatch Invariants
Approval of a service does **not** bypass existing platform safety checks. To become dispatch-eligible, a provider must satisfy **all** of the following conditions established in Batch 2C-B:
1. Provider verification status must be `VERIFIED` (`isVerified === true`).
2. Account status must be `ACTIVE` (`status === ACTIVE`, `isSuspended === false`).
3. Emergency contact phone must be present and verified.
4. Active service mapping: The requested booking's specific service ID must exist in `ProviderService` with `isActive === true`. Standard-risk approval enables dispatch **only** for approved standard services; high-risk services remain blocked until Stage 2 sign-off.
5. Active service area mapping: The requested booking's CityHub and ward must exist in `ProviderServiceArea` with `isActive === true`.
6. CityHub status must be active in Lucknow operations.
7. Availability must be toggled to `ONLINE`.

### 5.3 Anti-Collusion & Anti-Dual-Participation Invariants
1. **Self-Approval Prohibited**: An administrator cannot approve their own registration, family member, or associated account (`approverId !== targetUserId`).
2. **Dual-Stage Participation Prohibited**:
   - The same human being **cannot** perform both Stage 1 and Stage 2 approvals on a given dossier (`approverId !== reviewerId`).
   - If User A executes Stage 1 endorsement, User A is strictly prevented from approving Stage 2, even if User A holds `SUPER_ADMIN` permissions.

### 5.4 Endorsement Expiry, Rejection & Escalation
1. **72-Hour Expiry Window**: A Stage 1 endorsement expires after 72 hours if Stage 2 is not completed. The provider automatically reverts to `UNDER_REVIEW` in the general pool.
2. **Stage 2 Disagreement**: If the Stage 2 approver rejects the endorsement, the dossier is returned with structured feedback to `ACTION_REQUIRED` (if remediation is needed) or `REJECTED` (if disqualified).
3. **Escalation**: Dossiers pending Stage 2 for > 48 hours trigger an automated alert to the Operations Lead queue.

---

## 6. Tamper-Proofing & Legal Hold Protections

1. **Independent Legal Hold Invariant**: Under Batch 2C-C, legal holds operate independently of account status. If `ProviderProfile.isLegalHold === true`, all document deletions are **hard-blocked**.
2. **Right to Erasure Subordination**: Even if a provider requests account deletion under the DPDP Act 2023, files under legal hold are preserved for regulatory/judicial inquiry.
3. **Removal Restrictions**: Releasing a legal hold requires authorization by a `SUPER_ADMIN` with documented court or dispute reference.

---

## 7. Tamper-Evident KYC Audit Trail

Every KYC review step produces an immutable audit record in `KycReviewAction` and `AdminActivityLog`:
- **Serialized Lock**: Each review action obtains a sequence lock on `audit_chain_head` to ensure unbroken ordered hash chaining.
- **Canonical Payload (RFC 8785)**: Captures actor, sequence number, `prevHash`, `recordHash`, target provider ID, document ID, trade category, service item ID, and reviewer notes.
- **Database Engine Permissions**: `kaamconnect_api` has `INSERT` and `SELECT` only. `UPDATE`, `DELETE`, and `TRUNCATE` are revoked.
- **External Replication**: Replicated to AWS S3 Object Lock in Compliance Mode with a 7-year retention period.
