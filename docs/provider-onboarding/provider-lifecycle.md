# KaamConnect — Provider Account Lifecycle Specification
### Phase 3, Batch 2C-B — Lifecycle State Machine, Invariants & Transition Rules

> **Document Version:** 2.1.0  
> **Status:** Batch 2C-B Implemented & Verified with 7-Factor Dispatch Predicate  
> **Target Module:** `apps/api/` (Provider State Machine & Centralized Dispatch Engine)  
> **Author:** KaamConnect Core Architecture Team  

---

## 1. Executive Overview

The Provider Account Lifecycle governs the complete operational trajectory of home service professionals on KaamConnect in Lucknow, Uttar Pradesh. From initial mobile registration through identity verification, document audit, live marketplace dispatch, periodic reverification, and potential suspension or deactivation, the state machine enforces **strict platform safety invariants**.

The paramount invariant of the platform is:  
> **Under no circumstances may an unverified, rejected, suspended, or deactivated provider receive, inspect, or accept live customer bookings.**

---

## 2. Duality of Lifecycle: Wizard Progress vs. Administrative Verification

The provider lifecycle strictly decouples **User Wizard Progress** (`onboardingStep`) from **Administrative Review State** (`verificationStatus`), backed by account-level access state (`User.status`).

```
┌────────────────────────────────────────────────────────────────────────┐
│                   PROVIDER ACCOUNT DUAL LIFECYCLE                      │
├─────────────────────────────────────┬──────────────────────────────────┤
│        WIZARD PROGRESS              │   ADMINISTRATIVE VERIFICATION    │
│       (`onboardingStep`)            │      (`verificationStatus`)      │
├─────────────────────────────────────┼──────────────────────────────────┤
│ 1. PERSONAL_DETAILS                 │                                  │
│ 2. SKILLS_AND_RATES                 │  PENDING (Initial Registration & │
│ 3. SERVICE_AREAS                    │           Incomplete Onboarding) │
│ 4. DOCUMENT_KYC                     │                                  │
├─────────────────────────────────────┼──────────────────────────────────┤
│ 5. COMPLETED (Submitted Packet)     │  UNDER_REVIEW (Submitted to Ops) │
├─────────────────────────────────────┼──────────────────────────────────┤
│ [Wizard Finished & Immutable]       │  VERIFIED (Admin Approval Only)  │
│                                     │  REJECTED (Admin Flagged Defect) │
│                                     │  SUSPENDED (Safety/Fraud Flag)   │
└─────────────────────────────────────┴──────────────────────────────────┘
```

### 2.1 Onboarding Wizard Progress (`OnboardingStep` Enum)
Tracks the technician's progression through data entry forms during initial onboarding:
- **`PERSONAL_DETAILS`**: Step 1 — Basic profile info, full name, father's name, DOB, gender, emergency contact.
- **`SKILLS_AND_RATES`**: Step 2 — Trade category, experience years, hourly/daily labor rates, tool possession, specific service mapping.
- **`SERVICE_AREAS`**: Step 3 — Operating Lucknow CityHub, serviceable municipal wards/areas, max commute radius (km).
- **`DOCUMENT_KYC`**: Step 4 — Government photo ID (Aadhaar/Voter ID/DL), PAN card, profile selfie, certificate uploads.
- **`COMPLETED`**: Step 5 — Partner declaration accepted, application packet submitted to Lucknow Ops.

### 2.2 Administrative Review State (`VerificationStatus` Enum)
Governs marketplace access, partner badges, and live booking dispatch eligibility:
- **`PENDING`**: Account registered, phone verified, but onboarding is incomplete or not yet submitted for review.
- **`UNDER_REVIEW`**: Onboarding packet submitted in full (`onboardingStep: COMPLETED`); pending background check and manual document inspection by Lucknow Operations.
- **`VERIFIED`**: Mandatory government identity and PAN verified by human operations officer; trade skills vetted. Active partner.
- **`REJECTED`**: Application or specific documents rejected due to illegibility, tampering, or mismatch. Provider must re-upload and resubmit.

> [!IMPORTANT]
> ### Critical Invariant: Onboarding Completion is NOT Verification
> **Completing onboarding (`onboardingStep: COMPLETED`) does NOT mean KYC verification is complete.**  
> Finishing the self-service onboarding wizard merely locks the submission and puts the profile into `UNDER_REVIEW`. The provider remains strictly unverified, cannot toggle availability to `ONLINE`, and is completely disqualified from the centralized dispatch engine until an authorized administrator verifies the submission in Batch 2D.

### 2.3 Account Status (`User.status`) & Soft-Deactivation (`deactivatedAt`)
Platform-level identity states applied across all personas:
- **`UserStatus.PENDING_VERIFICATION`**: User record created, awaiting mobile OTP verification.
- **`UserStatus.ACTIVE`**: Normal operational status. Account authenticated and authorized to perform permitted actions.
- **`UserStatus.SUSPENDED`**: Platform-wide disciplinary lock. All customer and provider write actions blocked.
- **`UserStatus.INACTIVE`**: Account terminated or deactivated. Login completely prohibited.
- **`ProviderProfile.deactivatedAt`**: Timestamp recording when a provider profile was soft-deleted. Retained indefinitely for legal audit; hard-deletion is blocked by relational foreign keys (`onDelete: Restrict`).
- **`ProviderProfile.isSuspended`**: Immediate provider-level suspension flag forcing availability `OFFLINE`.

---

## 3. State Transition Matrix & Rules

```mermaid
stateDiagram-v2
    [*] --> PENDING_REG : Mobile OTP Verification
    
    state "onboardingStep: PERSONAL_DETAILS\nverificationStatus: PENDING" as Step1
    state "onboardingStep: SKILLS_AND_RATES\nverificationStatus: PENDING" as Step2
    state "onboardingStep: SERVICE_AREAS\nverificationStatus: PENDING" as Step3
    state "onboardingStep: DOCUMENT_KYC\nverificationStatus: PENDING" as Step4
    state "onboardingStep: COMPLETED\nverificationStatus: UNDER_REVIEW" as StepSubmitted
    state "onboardingStep: COMPLETED\nverificationStatus: VERIFIED" as StepVerified
    state "onboardingStep: COMPLETED\nverificationStatus: REJECTED" as StepRejected

    PENDING_REG --> Step1 : OTP Verified (User.status: ACTIVE)
    Step1 --> Step2 : Personal Details Saved
    Step2 --> Step3 : Skills & Rates Saved
    Step3 --> Step4 : Service Areas Saved
    Step4 --> StepSubmitted : Documents Uploaded & Submit Endpoint Called
    
    StepSubmitted --> StepVerified : Admin Approves Documents (Batch 2D Only)
    StepSubmitted --> StepRejected : Admin Flags Defect (Batch 2D Only)
    
    StepRejected --> StepSubmitted : Provider Corrects Defective Docs & Resubmits
    
    StepVerified --> StepSubmitted : Sensitive Profile/Bank Edit (Triggers Reverification)
    StepVerified --> StepVerified : isSuspended=true (Disciplinary Lock)
    StepVerified --> [*] : Deactivation (User.status: INACTIVE, deactivatedAt: now())
```

### 3.1 Transition Table & Enforcement Rules

| Source State | Target State | Triggering Actor | Pre-Conditions & Invariants | Post-Conditions & Actions |
| :--- | :--- | :--- | :--- | :--- |
| `[None]` | **`PENDING`** (`onboardingStep: PERSONAL_DETAILS`) | **Provider** | Valid 10-digit Indian phone; OTP verified; User created with `status: ACTIVE`. | `ProviderProfile` created with `verificationStatus: PENDING`, `onboardingStep: PERSONAL_DETAILS`. |
| `PENDING` (`PERSONAL_DETAILS`) | **`PENDING`** (`SKILLS_AND_RATES`) | **Provider** | Authenticated session; full name, DOB ($\ge 18$), optional father name, emergency phone saved. | `onboardingStep` advances to `SKILLS_AND_RATES`. `verificationStatus` remains `PENDING`. |
| `PENDING` (`SKILLS_AND_RATES`) | **`PENDING`** (`SERVICE_AREAS`) | **Provider** | Primary trade selected; at least 1 service mapped with rate $> 0$. | `onboardingStep` advances to `SERVICE_AREAS`. `verificationStatus` remains `PENDING`. |
| `PENDING` (`SERVICE_AREAS`) | **`PENDING`** (`DOCUMENT_KYC`) | **Provider** | Active CityHub selected (Lucknow); at least 1 service locality mapped; work radius set. | `onboardingStep` advances to `DOCUMENT_KYC`. `verificationStatus` remains `PENDING`. |
| `PENDING` (`DOCUMENT_KYC`) | **`UNDER_REVIEW`** (`onboardingStep: COMPLETED`) | **Provider** | Mandatory documents uploaded and in `CLEAN` state (Government ID, PAN, Selfie). Declaration accepted. | `onboardingStep: COMPLETED`, `onboardingCompletedAt: now()`, `verificationStatus: UNDER_REVIEW`. Profile locked for provider edits. |
| **`UNDER_REVIEW`** | **`VERIFIED`** | **Admin / Ops (Batch 2D)** | **Strictly Admin-Only**: Human verification of ID, PAN, and skill credentials in Admin Portal. | `verificationStatus: VERIFIED`. `ProviderService.isActive: true`. Provider may now toggle availability `ONLINE`. |
| **`UNDER_REVIEW`** | **`REJECTED`** | **Admin / Ops (Batch 2D)** | **Strictly Admin-Only**: Specific rejection code provided (e.g. `DOC_BLURRY`, `NAME_MISMATCH`, `INVALID_PAN`). | `verificationStatus: REJECTED`. Rejection reason recorded. SMS alert sent instructing provider to correct items. |
| **`REJECTED`** | **`UNDER_REVIEW`** | **Provider** | Corrected documents uploaded and confirmed clean. Application resubmitted. | `verificationStatus: UNDER_REVIEW`. Application re-enters admin queue with `RESUBMISSION` priority. |
| **`VERIFIED`** | **`SUSPENDED`** | **Admin / System** | Triggered by safety complaint, rating $< 3.5$, unexcused cancellations, or fraud alert. | `ProviderProfile.isSuspended: true`. Real-time availability forced to `OFFLINE`. Active assignment offers revoked. |
| **`SUSPENDED`** | **`VERIFIED`** | **Admin / Ops** | Grievance resolved; retraining completed; or explanation accepted by ops. | `ProviderProfile.isSuspended: false`. Provider restored to `VERIFIED`; permitted to toggle `ONLINE` again. |
| **`VERIFIED`** | **`UNDER_REVIEW`** | **Provider / System** | Critical profile edit: legal name change, bank account change, or primary ID replacement. | Sensitive fields held; payouts paused; dispatch blocked until admin re-approves changes. |
| Any State | **`DEACTIVATED`** | **Provider / Admin** | Voluntary partner exit OR severe fraud / criminal violation / platform ban. | `User.status: INACTIVE`, `deactivatedAt: now()`, `isSuspended: true`, `availability: OFFLINE`. Tokens revoked. Historical data protected via `onDelete: Restrict`. |

---

## 4. Special Operational Policies

### 4.1 Document Rejection & Resubmission Protocol
- **Non-Fatal Rejection**: Rejection does **not** terminate the account. Blue-collar workers often face camera focus issues or upload cards with glare.
- **Granular Rejection**: The admin flags only the specific defective document (e.g., `Aadhaar Back` rejected with code `GLARE_UNREADABLE`, while `Aadhaar Front` and `PAN` remain accepted).
- **Targeted Correction**: Upon logging in, the provider sees an alert highlighting exactly which document needs replacement, without requiring re-entry of personal details or skills.
- **Max Resubmission Limit**: A provider is permitted up to 3 resubmission cycles. A fourth failure flags the account for mandatory in-person verification at the Lucknow Gomti Nagar Partner Hub.

### 4.2 Suspended Provider Login & Rights Policy
- **Login Permitted**: A suspended provider **can** log in to the provider portal. Blocking login completely causes confusion and operational friction.
- **Restricted View**: Upon authentication, the dashboard is restricted to:
  1. Notice of suspension with clear policy reference and case ID.
  2. Grievance / appeal submission form.
  3. Historical earnings and completed past settlements (for tax and legal records).
- **Zero Marketplace Activity**:
  - `availability` is locked to `OFFLINE`.
  - Booking feed endpoint returns HTTP 403 `ACCOUNT_SUSPENDED`.
  - Job start/end OTP verification endpoints reject attempts.
  - Active assignment offers are immediately rescinded and re-broadcast to other verified partners.

### 4.3 Reverification Protocol for Critical Profile Modifications
To defend against account hijacking, proxy working (subcontracting an unverified technician), or unauthorized bank redirect fraud, critical modifications trigger **Step-Up Verification / Reverification**:

| Modified Attribute | Platform Risk | Impact on State | Required Reverification |
| :--- | :--- | :--- | :--- |
| **Bank Account / IFSC / UPI ID** | Financial redirection / theft of earnings. | Remains `VERIFIED`, but **payouts are locked for 72 hours**. | SMS OTP verification + Penny-drop bank name match with verified PAN. |
| **Profile Photograph (Selfie)** | Impersonation / proxy technician visiting homes. | State reverts to **`UNDER_REVIEW`**. | Admin visual comparison against government photo ID before live dispatch resumes. |
| **Primary Mobile Number** | Account takeover. | State reverts to **`UNDER_REVIEW`**. | Dual OTP verification on both old and new numbers + Admin review. |
| **New Service Category Addition** | Unqualified technician performing hazardous work. | State remains `VERIFIED` for existing trades; new trade marked `PENDING_APPROVAL`. | Skill vetting or trade certificate review for the new category. |
| **Service Area Expansion** | Logistical overload / delayed response. | State remains `VERIFIED`. | Auto-approved if within Lucknow hub; requires ops approval if expanding across river zones. |

### 4.4 Deactivation, Legal Holds & Proposed Operational Retention Defaults
- **Soft Deletion Only**: Deactivation sets `User.status = INACTIVE`, `ProviderProfile.isSuspended = true`, `availability = OFFLINE`, and records `deactivatedAt = now()`. Hard deletion from SQL is prohibited.
- **Proposed Operational Retention Defaults (Subject to Legal Counsel Review)**:
  - Financial & settlement ledgers: Proposed default of **7 years** (2,555 days) to support tax assessments and audits.
  - Booking & consumer dispute records: Proposed default of **3 years** (1,095 days) under the Indian Limitation Act 1963.
  - KYC identity document binaries: Proposed default of **180 days** post-deactivation to handle chargebacks and police verifications.
- **Independent Legal Hold (`isLegalHold`) vs. Operational Suspension (`isSuspended`)**:
  - `isSuspended` is an operational state indicating temporary disciplinary action, low customer ratings, or pending administrative review. It forces availability `OFFLINE` and prevents accepting bookings, but does **not** restrict a provider's right to soft-delete unverified draft documents.
  - `isLegalHold` is an explicit regulatory and compliance flag configured on `ProviderProfile.isLegalHold` and `ProviderDocument.isLegalHold`. When `true`, all document deletions and automated retention purges are **strictly frozen** (`HTTP 403 LEGAL_HOLD_ACTIVE`).
  - Active bookings or in-progress engagements also block document deletions (`HTTP 400 ACTIVE_ENGAGEMENT_EXISTS`), preventing providers from removing credentials while actively fulfilling services.
- **Dual Sign-Off Gate for Production Deletion**:
  - Irreversible deletion or PII anonymization requires formal dual sign-off from Corporate Legal Counsel and the Data Protection Officer / Admin Lead.

---

## 5. Centralized Dispatch Eligibility Engine (Finding 6)

Live marketplace dispatch must be governed by a **centralized, pure, reusable eligibility engine**. Provider-side client requests cannot bypass this rule.

### 5.1 Seven-Factor Conjunction Rule

A provider $P$ is eligible to receive a booking offer or accept a dispatch ping for booking $B$ **if and only if all seven conditions evaluate to `true`**:

$$\text{Eligible}(P, B) \iff \big(C_1 \land C_2 \land C_3 \land C_4 \land C_5 \land C_6 \land C_7\big)$$

Where:
1. **$C_1$ — Verification Status:** `P.verificationStatus === "VERIFIED"`
2. **$C_2$ — Account Active & Not Suspended:** `P.isSuspended === false` AND `P.user.status === "ACTIVE"`
3. **$C_3$ — Real-Time Availability:** `P.availability === "ONLINE"`
4. **$C_4$ — Approved Service Match:** There exists an active service record where `ProviderService.providerId === P.id` AND `ProviderService.serviceId === B.serviceId` AND `ProviderService.isActive === true`
5. **$C_5$ — Approved Service Area Match:** There exists an approved area record where `ProviderServiceArea.providerId === P.id` AND `ProviderServiceArea.serviceAreaId === B.serviceAreaId`
6. **$C_6$ — Active Regional CityHub:** `B.serviceArea.cityHub.isActive === true` (Lucknow Hub is currently operational and not under emergency weather/curfew shutdown)
7. **$C_7$ — Mandatory Field Safety Contact:** `P.emergencyPhone !== null && P.emergencyPhone.length >= 10` (Emergency contact is optional at initial registration to reduce drop-off, but strictly required before dispatch eligibility)

### 5.2 Canonical TypeScript Specification

```typescript
export interface DispatchEligibilityContext {
  providerId: string;
  verificationStatus: VerificationStatus;
  isSuspended: boolean;
  userStatus: UserStatus;
  availability: ProviderAvailability;
  emergencyPhone: string | null;
  approvedServiceIds: string[];
  approvedServiceAreaIds: string[];
}

export interface BookingRequirement {
  serviceId: string;
  serviceAreaId: string;
  isCityHubActive: boolean;
}

/**
 * Centralized, pure eligibility predicate.
 * Enforced on all booking broadcast queries and assignment accept endpoints.
 */
export function isProviderEligibleForDispatch(
  provider: DispatchEligibilityContext,
  booking: BookingRequirement
): boolean {
  // 1. Verification status must be VERIFIED
  if (provider.verificationStatus !== VerificationStatus.VERIFIED) return false;

  // 2. Account must not be suspended and User must be ACTIVE
  if (provider.isSuspended || provider.userStatus !== UserStatus.ACTIVE) return false;

  // 3. Real-time availability must be ONLINE
  if (provider.availability !== ProviderAvailability.ONLINE) return false;

  // 4. Requested service must be in provider's approved active services
  if (!provider.approvedServiceIds.includes(booking.serviceId)) return false;

  // 5. Requested service area must be mapped in provider's active localities
  if (!provider.approvedServiceAreaIds.includes(booking.serviceAreaId)) return false;

  // 6. Regional CityHub must be active
  if (!booking.isCityHubActive) return false;

  // 7. Mandatory emergency contact for physical field safety
  if (!provider.emergencyPhone || provider.emergencyPhone.trim().length < 10) return false;

  return true;
}
```

### 5.3 Database-Level Enforcement (SQL / Prisma Generator)

When the dispatch worker queries for eligible candidate partners in Lucknow, it executes an atomic query embedding all seven constraints:

```sql
SELECT p.id, p."userId", p."workRadiusKm"
FROM provider_profiles p
JOIN users u ON u.id = p."userId"
JOIN provider_services ps ON ps."providerId" = p.id
JOIN provider_service_areas psa ON psa."providerId" = p.id
JOIN service_areas sa ON sa.id = psa."serviceAreaId"
JOIN city_hubs ch ON ch.id = sa."cityHubId"
WHERE p."verificationStatus" = 'VERIFIED'
  AND p."isSuspended" = FALSE
  AND u.status = 'ACTIVE'
  AND p.availability = 'ONLINE'
  AND p."emergencyPhone" IS NOT NULL
  AND ps."serviceId" = :targetServiceId
  AND ps."isActive" = TRUE
  AND psa."serviceAreaId" = :targetServiceAreaId
  AND ch."isActive" = TRUE
LIMIT 10;
```
