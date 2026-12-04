# KaamConnect — Authorization & Access Control Matrix
### Phase 3, Batch 2A — Technical Design Specification

> **Document Version:** 1.0.0  
> **Status:** Architecture Design (Batch 2A) — Awaiting Implementation Approval  
> **Module Target:** `apps/api/src/middleware/auth.middleware.ts` & Domain Service Guards  
> **Standard:** Role-Based Access Control (RBAC) + Attribute-Based Resource Ownership (ABAC)  

---

## 1. Overview & Authorization Philosophy

KaamConnect enforces a strict two-tier authorization model:

1. **Tier 1: Role-Based Access Control (RBAC)**:
   - Validates that the authenticated caller holds the requisite role (`CUSTOMER`, `PROVIDER`, `ADMIN`, or `OPERATOR`) to invoke a specific HTTP route or endpoint.
   - Evaluated at the route middleware layer before controller execution.
2. **Tier 2: Attribute-Based Resource Ownership (ABAC / IDOR Defense)**:
   - Verifies that the authenticated caller actually owns or is specifically assigned to the target record (e.g., verifying `booking.customerId === caller.userId` or `booking.providerId === caller.providerProfileId`).
   - Evaluated at the service or data access layer, preventing Insecure Direct Object Reference (IDOR) vulnerabilities where User A changes a URL parameter to inspect or mutate User B's records.

---

## 2. Platform Roles & Privilege Hierarchy

```
       ┌────────────────────────────────────────────────────────┐
       │                 SUPER_ADMIN / ADMIN                    │
       │   (Universal access, configuration, finance, overrides)│
       └───────────────────────────┬────────────────────────────┘
                                   │
       ┌───────────────────────────┴────────────────────────────┐
       │                        OPERATOR                        │
       │  (Dispute mediation, manual provider dispatch, reviews)│
       └───────────────────────────┬────────────────────────────┘
                                   │
          ┌────────────────────────┴────────────────────────┐
          │                                                 │
          ▼                                                 ▼
┌───────────────────┐                             ┌───────────────────┐
│     CUSTOMER      │                             │     PROVIDER      │
│ (Self-owned data: │                             │ (Assigned jobs,   │
│  Bookings, Addrs, │                             │  Quotes, KYC doc, │
│  Reviews, Profile)│                             │  Earnings/Payouts)│
└───────────────────┘                             └───────────────────┘
```

### 2.1 Role Definitions
- **`CUSTOMER`**: End-user booking home and construction services. Can only read and mutate records explicitly tagged with their `userId`.
- **`PROVIDER`**: Service professional performing jobs. Can view available broadcasts within their active `ServiceArea` radius, manage their own schedule, update assigned bookings, generate itemized quotations, and view their own wallet earnings.
- **`ADMIN`**: Platform administrators with access to system telemetry, provider verification approval queues, service category rate configuration, manual refund issuance, and dispute arbitration.
- **`OPERATOR`**: Sub-administrative staff (customer support and operations coordinators). Has read-only access to customer/provider records for dispute investigation and restricted dispatch assignment capabilities; prohibited from altering financial rates or accessing system credentials.

---

## 3. Comprehensive Domain Permission Matrix

The following matrix delineates permissions for all functional capabilities across KaamConnect:

| Domain & Operation | HTTP Method & Route Pattern | Public / Anonymous | CUSTOMER | PROVIDER | ADMIN / OPERATOR | Resource Ownership Guard (ABAC) |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| **AUTHENTICATION** | | | | | | |
| Register Account | `POST /api/v1/auth/register` | ✅ | ❌ | ❌ | ❌ | Public registration |
| Verify Phone OTP | `POST /api/v1/auth/verify-otp` | ✅ | ❌ | ❌ | ❌ | Challenge phone match |
| Sign In (Password / OTP) | `POST /api/v1/auth/login*` | ✅ | ❌ | ❌ | ❌ | Credential check |
| Refresh Access Token | `POST /api/v1/auth/refresh` | ✅ | ✅ | ✅ | ✅ | Valid refresh token cookie |
| Sign Out (Single Session) | `POST /api/v1/auth/logout` | ❌ | ✅ | ✅ | ✅ | Session token match |
| Sign Out All Devices | `POST /api/v1/auth/logout-all` | ❌ | ✅ | ✅ | ✅ | Caller user match |
| Request Password Reset | `POST /api/v1/auth/forgot-password` | ✅ | ❌ | ❌ | ❌ | Public rate-limited |
| Complete Password Reset | `POST /api/v1/auth/reset-password` | ✅ | ❌ | ❌ | ❌ | Verified challenge match |
| View Active Sessions | `GET /api/v1/auth/sessions` | ❌ | ✅ | ✅ | ✅ | Caller user match |
| Revoke Specific Session | `DELETE /api/v1/auth/sessions/:id` | ❌ | ✅ | ✅ | ✅ | Session owner match |
| **USER & PROFILE** | | | | | | |
| View Own Profile | `GET /api/v1/users/me` | ❌ | ✅ | ✅ | ✅ | Returns `req.user` |
| Update Customer Profile | `PATCH /api/v1/customers/profile` | ❌ | ✅ | ❌ | ✅ (Admin) | `customerId === caller.userId` |
| List Saved Addresses | `GET /api/v1/customers/addresses` | ❌ | ✅ | ❌ | ✅ (Admin) | `address.userId === caller.userId` |
| Create Saved Address | `POST /api/v1/customers/addresses` | ❌ | ✅ | ❌ | ❌ | Bound to `caller.userId` |
| Delete Saved Address | `DELETE /api/v1/customers/addresses/:id`| ❌ | ✅ | ❌ | ❌ | `address.userId === caller.userId` |
| List Payment Methods | `GET /api/v1/customers/payment-methods` | ❌ | ✅ | ❌ | ❌ | `paymentMethod.customerId === caller.userId` |
| Save Payment Token | `POST /api/v1/customers/payment-methods`| ❌ | ✅ | ❌ | ❌ | Bound to `caller.userId` |
| Delete Payment Token | `DELETE /api/v1/customers/payment-methods/:id` | ❌ | ✅ | ❌ | ❌ | `paymentMethod.customerId === caller.userId` |
| View Provider Profile | `GET /api/v1/providers/profile` | ❌ | ❌ | ✅ | ✅ | `providerId === caller.providerId` |
| Update Availability | `PATCH /api/v1/providers/availability` | ❌ | ❌ | ✅ | ✅ (Admin) | `providerId === caller.providerId` |
| Upload KYC Documents | `POST /api/v1/providers/documents` | ❌ | ❌ | ✅ | ❌ | Bound to `caller.providerId` |
| Admin Approve/Reject KYC | `PATCH /api/v1/admin/providers/:id/verify` | ❌ | ❌ | ❌ | ✅ (Admin) | Admin role required |
| **CATALOGUE & GEOGRAPHY** | | | | | | |
| List Active City Hubs | `GET /api/v1/catalogue/city-hubs` | ✅ | ✅ | ✅ | ✅ | Read-only public cache |
| List Service Localities | `GET /api/v1/catalogue/service-areas` | ✅ | ✅ | ✅ | ✅ | Read-only public cache |
| Browse Categories | `GET /api/v1/catalogue/categories` | ✅ | ✅ | ✅ | ✅ | Read-only public cache |
| Browse Services | `GET /api/v1/catalogue/services` | ✅ | ✅ | ✅ | ✅ | Read-only public cache |
| Create/Edit Category | `POST /api/v1/admin/categories` | ❌ | ❌ | ❌ | ✅ (Admin) | Admin role required |
| Configure Platform Fees | `PATCH /api/v1/admin/categories/:id/fee` | ❌ | ❌ | ❌ | ✅ (Admin) | Admin role required |
| **BOOKINGS & WORKFLOW** | | | | | | |
| Create Booking Request | `POST /api/v1/bookings` | ❌ | ✅ | ❌ | ✅ (Support)| Bound to `caller.userId` |
| List Customer Bookings | `GET /api/v1/bookings` | ❌ | ✅ | ❌ | ❌ | Filter `customerId === caller.userId` |
| View Booking Details | `GET /api/v1/bookings/:id` | ❌ | ✅ | ✅ | ✅ | **Ownership Guard** (See §4.1) |
| Cancel Booking | `POST /api/v1/bookings/:id/cancel` | ❌ | ✅ | ✅ | ✅ | **Cancellation Guard** (See §4.2) |
| List Broadcasted Jobs | `GET /api/v1/provider/broadcasts` | ❌ | ❌ | ✅ | ❌ | Filter `locality + tradeCategory` |
| Accept/Reject Broadcast | `POST /api/v1/provider/broadcasts/:id/respond`| ❌ | ❌ | ✅ | ❌ | Must be targeted provider |
| Start Job Handshake (OTP) | `POST /api/v1/bookings/:id/start` | ❌ | ❌ | ✅ | ❌ | `booking.providerId === caller.providerId` |
| Complete Job (OTP) | `POST /api/v1/bookings/:id/complete` | ❌ | ❌ | ✅ | ❌ | `booking.providerId === caller.providerId` |
| Submit On-Site Quotation | `POST /api/v1/bookings/:id/quotations` | ❌ | ❌ | ✅ | ❌ | `booking.providerId === caller.providerId` |
| Approve/Reject Quotation | `POST /api/v1/quotations/:id/respond` | ❌ | ✅ | ❌ | ❌ | `booking.customerId === caller.userId` |
| **PAYMENTS & REVIEWS** | | | | | | |
| Initiate Booking Payment | `POST /api/v1/payments/initiate` | ❌ | ✅ | ❌ | ❌ | `booking.customerId === caller.userId` |
| Verify Gateway Webhook | `POST /api/v1/payments/webhook` | ✅ (HMAC) | ❌ | ❌ | ❌ | Razorpay HMAC signature |
| Post Booking Review | `POST /api/v1/bookings/:id/reviews` | ❌ | ✅ | ❌ | ❌ | `booking.customerId === caller.userId` |
| Submit Complaint / Dispute| `POST /api/v1/complaints` | ❌ | ✅ | ✅ | ❌ | Bound to `caller.userId` |
| Resolve Complaint | `PATCH /api/v1/admin/complaints/:id` | ❌ | ❌ | ❌ | ✅ (Admin/Ops)| Admin role required |
| **FINANCIAL SETTLEMENTS**| | | | | | |
| View Provider Earnings | `GET /api/v1/provider/earnings` | ❌ | ❌ | ✅ | ❌ | `providerId === caller.providerId` |
| Generate Batch Settlement| `POST /api/v1/admin/settlements/batch`| ❌ | ❌ | ❌ | ✅ (Admin) | Admin role required |
| Trigger Payout Transfer | `POST /api/v1/admin/settlements/:id/pay`| ❌ | ❌ | ❌ | ✅ (Admin) | Admin role required |

---

## 4. Resource Ownership Rules (IDOR Protection)

To guarantee that knowledge of another user's UUID cannot leak data or grant unauthorized access, the application enforces the following contextual ownership guards:

### 4.1 Booking Access Guard (`GET /api/v1/bookings/:id`)
When any user attempts to view a booking record:
1. If caller role is `ADMIN` or `OPERATOR`: Access is permitted unconditionally (and read telemetry is recorded).
2. If caller role is `CUSTOMER`:
   ```typescript
   if (booking.customerId !== req.user.id) {
     throw new AppError("Forbidden: You do not own this booking", 403, "FORBIDDEN");
   }
   ```
3. If caller role is `PROVIDER`:
   ```typescript
   if (booking.providerId !== req.user.providerProfileId) {
     throw new AppError("Forbidden: You are not the assigned provider for this booking", 403, "FORBIDDEN");
   }
   ```
4. If neither condition is met: HTTP 403 Forbidden is returned.

### 4.2 Booking Cancellation Guard (`POST /api/v1/bookings/:id/cancel`)
1. **Customer Cancellation**:
   - Permitted if `booking.customerId === req.user.id`.
   - Permitted only while status is `REQUESTED`, `ASSIGNED`, or `ACCEPTED`.
   - Prohibited once status reaches `ON_THE_WAY` or `WORK_STARTED` (requires customer care operator intervention to prevent technician abandonment).
2. **Provider Cancellation**:
   - Permitted if `booking.providerId === req.user.providerProfileId`.
   - Recorded as provider rejection or withdrawal, triggering automatic dispatch re-broadcast.
3. **Admin Cancellation**:
   - Permitted at any stage with mandatory audit reason logged in `AdminActivityLog`.

### 4.3 Saved Payment Methods & Addresses Guard
- Customer payment tokens (`SavedPaymentMethod`) and doorstep addresses (`Address`) can **only be queried or deleted by the creating customer**.
- Even `ADMIN` and `OPERATOR` roles are blocked from querying a customer's stored payment method tokens to uphold RBI tokenization security principles.

---

## 5. Audit Logging Architecture for Privileged Operations

Under the Digital Personal Data Protection (DPDP) Act 2023 and Indian financial audit standards, all administrative mutations must produce an immutable audit log.

### 5.1 The `AdminActivityLog` Contract
Whenever an `ADMIN` or `OPERATOR` invokes a mutation route:
```prisma
model AdminActivityLog {
  id              String   @id @default(uuid(7)) @db.Uuid
  adminUserId     String   @db.Uuid
  action          String   @db.VarChar(100) // e.g. "PROVIDER_KYC_APPROVED", "REFUND_OVERRIDE"
  targetEntity    String   @db.VarChar(80)  // e.g. "ProviderProfile", "Payment"
  targetId        String   @db.Uuid
  beforeSnapshot  Json?
  afterSnapshot   Json?
  ipAddress       String?  @db.VarChar(50)
  userAgent       String?  @db.VarChar(255)
  reason          String?  @db.Text
  createdAt       DateTime @default(now()) @db.Timestamptz(6)
}
```

### 5.2 Mandatory Audited Actions
The following operations **strictly require** automated audit logging:
1. `PROVIDER_KYC_APPROVED` / `PROVIDER_KYC_REJECTED` (Provider onboarding verification).
2. `USER_ACCOUNT_SUSPENDED` / `USER_ACCOUNT_REINSTATED` (Freezing user access).
3. `MANUAL_REFUND_ISSUED` (Issuing refund outside standard automated rules).
4. `COMMISSION_RATE_OVERRIDE` (Modifying category or service take-rates).
5. `SETTLEMENT_PAYOUT_RELEASED` (Disbursing batch funds to technician bank accounts).
6. `COMPLAINT_DISPUTE_ARBITRATED` (Closing customer grievance with financial adjustment).

---

## 6. Implementation Architecture in Express Middleware

The authorization system will be realized in `apps/api/src/middleware/` via two composable higher-order functions:

```typescript
// 1. RBAC Guard: Restricts route to specific user roles
export const requireRole = (...allowedRoles: UserRole[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return sendError(res, "UNAUTHORIZED", "Authentication required", 401);
    }
    if (!allowedRoles.includes(req.user.role)) {
      return sendError(res, "FORBIDDEN", "Insufficient permissions for this operation", 403);
    }
    next();
  };
};

// 2. Verified Provider Guard: Requires approved KYC
export const requireVerifiedProvider = (req: Request, res: Response, next: NextFunction) => {
  if (req.user?.role !== "PROVIDER" || req.user.providerVerificationStatus !== "VERIFIED") {
    return sendError(res, "FORBIDDEN", "Account verification required to access provider jobs", 403);
  }
  next();
};
```