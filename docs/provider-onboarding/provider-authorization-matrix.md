# KaamConnect — Provider Authorization Matrix & Access Control Specification
### Phase 3, Batch 2C-A — Granular Permissions, Role Gates & IDOR Defenses

> **Document Version:** 1.0.0  
> **Status:** Architecture Design (Batch 2C-A) — Approved for Documentation Only  
> **Target Module:** `apps/api/` (Authorization Middleware & Resource Guards)  
> **Author:** KaamConnect Core Architecture Team  

---

## 1. Actor Personas & Security Contexts

Access control across all provider-related routes in KaamConnect is evaluated against six explicit actor contexts:

1. **`ANONYMOUS` (Unauthenticated Visitor)**: Unauthenticated client visiting public search, directory, or landing pages.
2. **`CUSTOMER` (Registered Customer)**: Authenticated user holding `UserRole.CUSTOMER` with an active `CustomerProfile`.
3. **`PROVIDER_ONBOARDING` (Unverified Provider)**: Authenticated user holding `UserRole.PROVIDER` whose `ProviderProfile.verificationStatus` is `PENDING`, `UNDER_REVIEW`, or `REJECTED` (with `onboardingStep` tracking progress across `PERSONAL_DETAILS`, `SKILLS_AND_RATES`, `SERVICE_AREAS`, `DOCUMENT_KYC`, or `COMPLETED`).
4. **`PROVIDER_VERIFIED` (Active Verified Provider)**: Authenticated user holding `UserRole.PROVIDER` with `verificationStatus === "VERIFIED"` and `isSuspended === false`.
5. **`PROVIDER_SUSPENDED` (Suspended Provider)**: Authenticated provider whose account has `isSuspended === true` or `User.status === "SUSPENDED"`.
6. **`ADMIN` (Platform Operations & Verification Admin)**: Authenticated user holding `UserRole.ADMIN` or `UserRole.OPERATOR`.

---

## 2. Granular Resource Permission Matrix

| Resource / Action | `ANONYMOUS` | `CUSTOMER` | `PROVIDER_ONBOARDING` | `PROVIDER_VERIFIED` | `PROVIDER_SUSPENDED` | `ADMIN` / `OPERATOR` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Public Provider Profile** (Display Name, Rating, Badges, Portfolio) | ✅ Read | ✅ Read | ✅ Read | ✅ Read | ❌ Hidden | ✅ Read / Audit |
| **Private Personal Info** (Father's Name, DOB) | ❌ Denied | ❌ Denied | ✅ Self Only | ✅ Self Only | ⚠️ Self View | ✅ Read / Audit |
| **Emergency Contact Phone** (Worker safety next-of-kin) | ❌ Denied | ❌ Denied | ✅ Self Edit | ✅ Self Edit | ⚠️ Self View | ⚠️ **Safety Team Only** |
| **Private Contact Phone** (Direct unmasked mobile number) | ❌ Denied | ⚠️ Masked (Active Job) | ✅ Self Only | ✅ Self Only | ⚠️ Self View | ✅ Read |
| **Bank Account & UPI Details** (Payout credentials) | ❌ Denied | ❌ Denied | ✅ Self Edit | ✅ Self (Locked Payouts) | ⚠️ Self View | ✅ Verify / Audit |
| **Onboarding Wizard** (Steps 1–5 submission & progress) | ❌ Denied | ❌ Denied | ✅ Full Edit | ⚠️ Read / Amend | ❌ Locked | ✅ Audit / Review |
| **KYC Document Upload** (Pre-signed URL request & confirmation) | ❌ Denied | ❌ Denied | ✅ Self Upload | ⚠️ Replacement Only | ❌ Locked | ❌ (Provider only) |
| **KYC Document Viewing** (Private Identity Images via Signed URL) | ❌ Denied | ❌ Denied | ✅ Self Only | ✅ Self Only | ❌ Denied | ✅ Full (Audited) |
| **KYC Document Verification** (Approve / Reject document) | ❌ Denied | ❌ Denied | ❌ Denied | ❌ Denied | ❌ Denied | ✅ Admin Only (Batch 2D) |
| **Service Selection** (Add / remove services in primary trade) | ❌ Denied | ❌ Denied | ✅ Self Edit | ⚠️ Triggers Review | ❌ Locked | ✅ Admin Override |
| **Service Area Selection** (Select localities in Lucknow hub) | ❌ Denied | ❌ Denied | ✅ Self Edit | ✅ Self Edit (Lucknow) | ❌ Locked | ✅ Admin Override |
| **Availability Toggle** (`ONLINE` / `BUSY` / `OFFLINE`) | ❌ Denied | ❌ Denied | ❌ Denied | ✅ Self Edit | ❌ Forced OFFLINE | ✅ Emergency Offline |
| **Live Booking Dispatch Offers** (Receive nearby job pings) | ❌ Denied | ❌ Denied | ❌ Denied | ✅ Central Rule Only | ❌ Denied | ❌ (System only) |
| **Assigned Booking Details** (Service address, customer contact) | ❌ Denied | ❌ Denied | ❌ Denied | ✅ Own Assigned Only | ❌ Historical Only | ✅ Full Access |
| **Customer Full Address** (House number, GPS coordinates) | ❌ Denied | ❌ Denied | ❌ Denied | ⚠️ Active Job Only | ❌ Revoked | ✅ Full Access |
| **Job Start / End OTP Verification** (Begin/complete fulfillment)| ❌ Denied | ❌ Denied | ❌ Denied | ✅ Own Assigned Only | ❌ Denied | ⚠️ Dispute Override |
| **Quotation Management** (Create draft, add materials, revise) | ❌ Denied | ❌ Denied | ❌ Denied | ✅ Own Assigned Only | ❌ Denied | ✅ Arbitrate |
| **Earnings & Daily Payouts** (View daily balances, settlements)| ❌ Denied | ❌ Denied | ❌ Denied | ✅ Self View | ⚠️ Self View (Held) | ✅ Payout Ops |
| **Customer Reviews** (View ratings and submit response) | ✅ Public View | ✅ Public View | ❌ Denied | ✅ Self (View & Reply)| ⚠️ Self View | ✅ Moderate / Delete |
| **Grievance / Appeal Submission** (Submit dispute or ticket) | ❌ Denied | ❌ (Cust Help) | ✅ Support | ✅ Support | ✅ **Appeal Only** | ✅ Resolve Ticket |

---

## 3. Privilege Escalation & Self-Approval Prevention (Finding 5 & 6)

1. **Self-Verification Prohibition**:
   - The provider API schema and routing controllers completely omit `verificationStatus` from all provider-facing update payloads.
   - A provider payload attempting to submit `{ "verificationStatus": "VERIFIED" }` or `{ "isSuspended": false }` is rejected with `VALIDATION_ERROR` or stripped via Zod `.strict()`.
   - Transition to `VERIFIED` can **only** be triggered by an administrative action under the Batch 2D RBAC module.
2. **Batch 2C/2D Boundary Enforcement**:
   - Batch 2C-B implementation must contain **no unauthenticated backdoor endpoints**, no mock admin bypasses, and no hardcoded credentials.
   - Provider onboarding endpoints advance an application only up to `UNDER_REVIEW`.
3. **Tamper-Proof Centralized Dispatch Guard**:
   - Live booking broadcasts evaluate the pure function `isProviderEligibleForDispatch(provider, booking)` centrally.
   - No query parameter, header, or client attribute sent by a provider can bypass the 7-factor check (Verified, Active, Online, Approved Service, Approved Area, Active Hub, Emergency Contact Present).

---

## 3. Insecure Direct Object Reference (IDOR) Defenses

To enforce strict multi-tenant isolation and prevent horizontal privilege escalation, every provider route enforces **declarative ownership validation**:

### 3.1 Profile & Document IDOR Guard
```typescript
// Enforced in providerProfile.middleware.ts
export async function assertProviderOwnership(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authenticatedUserId = req.user?.id;
  const targetProviderId = req.params.providerId;

  const profile = await prisma.providerProfile.findUnique({
    where: { userId: authenticatedUserId },
    select: { id: true },
  });

  if (!profile || (targetProviderId && profile.id !== targetProviderId)) {
    return sendError(res, "FORBIDDEN", "Access to requested provider profile denied.", 403);
  }

  req.provider = profile;
  next();
}
```

### 3.2 Document Access IDOR Guard
A provider may **only** request pre-signed read URLs for their own documents:
```sql
-- Database assertion prior to generating signed download URL
SELECT id, "fileUrl", "verificationStatus"
FROM provider_documents
WHERE id = :documentId AND "providerId" = :authenticatedProviderId;
```
If the query returns zero rows, the API immediately responds with HTTP 404 `DOCUMENT_NOT_FOUND` (preventing document ID enumeration) or HTTP 403 `FORBIDDEN`.

### 3.3 Booking & Customer PII IDOR Guard
Customer addresses and contact phone numbers represent critical personally identifiable information (PII) protected under India's **DPDP Act 2023**:
1. **Unassigned Jobs**: When a booking broadcast is pinged to nearby providers, the broadcast payload contains **only**:
   - Service name & category.
   - General locality (e.g. *"Indira Nagar, Lucknow"* — no house number or street).
   - Distance in kilometers.
   - Estimated payout / rate card.
   - Requested time slot.
2. **Assigned Jobs (`CONFIRMED` / `PROVIDER_ASSIGNED`)**:
   - The assigned provider can view the exact house number, street, landmark, and masked customer phone number.
   - Access is validated: `Booking.providerId === req.provider.id`.
3. **Completed or Cancelled Jobs**:
   - 24 hours post-fulfillment, exact street address and door numbers are **purged or redacted from the provider view**, preserving customer privacy against post-service harassment.

---

## 4. Privilege Escalation Defenses

1. **Role Forgery Protection**:
   - Access tokens generated from customer authentication embed `role: "CUSTOMER"`.
   - Access tokens generated from provider authentication embed `role: "PROVIDER"`.
   - Route middleware `requireRole(UserRole.PROVIDER)` blocks customer tokens from accessing `/api/v1/providers/*`.
2. **Status Tampering Protection**:
   - `verificationStatus`, `isSuspended`, `rating`, `completedJobs`, and `badge` fields are strictly **blacklisted from provider profile update schemas** (`updatePersonalSchema`, `updateSkillsSchema`, `updateLocationSchema`).
   - Any attempt by a provider to submit `{ "verificationStatus": "VERIFIED" }` in a PUT request is discarded by Zod strict object parsing (`zod.strict()`).
3. **Admin Verification Endpoint Isolation**:
   - Endpoints modifying provider status (`/api/v1/admin/providers/:id/approve`, `/reject`, `/suspend`) reside under `/api/v1/admin/*`, protected by `requireRole(UserRole.ADMIN)`. Provider JWT tokens cannot execute these operations.
