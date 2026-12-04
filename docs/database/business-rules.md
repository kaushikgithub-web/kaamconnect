# KaamConnect — Business Rules & Operational Workflows Specification

> **Document Version**: 1.0.0 (Phase 3, Batch 1A Baseline)  
> **Target Market**: Indian Hyperlocal Blue-Collar Services & On-Demand Labor Marketplace  
> **Launch Hub**: Lucknow, Uttar Pradesh  
> **Standard**: Technical Business Logic & Database Invariants

---

## 1. Actor Roles & Permissions Matrix (RBAC)

The database enforces role separation across four distinct system actors:

```
+---------------------------------------------------------------------------------+
|                                USER ROLES IN DB                                 |
|                                                                                 |
|  1. CUSTOMER : Creates bookings, selects addresses, approves quotes, shares    |
|               start/completion OTPs, makes payments, submits reviews/disputes.  |
|  2. PROVIDER : Receives leads, accepts/declines within 180s timer, inputs OTPs, |
|               submits estimates, receives wallet earnings & UPI payouts.        |
|  3. ADMIN    : Full operational governance: manual dispatch overrides, KYC     |
|               approvals, dispute adjudications, commission rates, refunds.      |
|  4. OPERATOR : Regional hub coordinator: views dispatch queues, reassigns      |
|               stalled jobs, assists customers via telephone.                    |
+---------------------------------------------------------------------------------+
```

### Role Capabilities & Database Constraints:
- A `User` with `role = 'CUSTOMER'` can only insert into `Booking`, `Address`, `SavedPaymentMethod`, `Review`, and `Complaint`. They can never modify `Commission` or `Settlement`.
- A `User` with `role = 'PROVIDER'` can only update bookings where `Booking.providerId == ProviderProfile.id`. They can enter Start/End OTPs and create `Quotation` and `QuotationItem` rows.
- A `User` with `role = 'ADMIN'` or `'OPERATOR'` can update any booking, reassign providers via `ProviderAssignment`, and trigger refund or dispute workflows. Every administrative mutation automatically inserts a record into `AdminActivityLog`.

---

## 2. Complete 20-Stage Booking Lifecycle & State Machine

The master booking status follows the strictly defined 20-stage state machine agreed in Phase 0. Every transition is audited in `BookingStatusHistory`.

```mermaid
stateDiagram-v2
    [*] --> REQUESTED: Customer creates booking
    
    REQUESTED --> UNDER_REVIEW: High value / Bulk labor order
    REQUESTED --> QUOTATION_PENDING: Inspection-first service (e.g. Painting)
    REQUESTED --> PROVIDER_ASSIGNMENT_PENDING: Standard fixed-price task
    
    UNDER_REVIEW --> PROVIDER_ASSIGNMENT_PENDING: Admin approves scope
    UNDER_REVIEW --> CANCELLED: Admin/Customer cancels
    
    QUOTATION_PENDING --> QUOTATION_SUBMITTED: Inspector uploads quotation
    QUOTATION_SUBMITTED --> QUOTATION_APPROVED: Customer approves quote
    QUOTATION_SUBMITTED --> QUOTATION_PENDING: Customer requests revision
    QUOTATION_SUBMITTED --> CANCELLED: Customer rejects quote
    
    QUOTATION_APPROVED --> PROVIDER_ASSIGNMENT_PENDING: Ready for fulfillment dispatch
    
    PROVIDER_ASSIGNMENT_PENDING --> PROVIDER_ASSIGNED: Lead offered to candidate
    PROVIDER_ASSIGNED --> PROVIDER_ACCEPTED: Provider clicks Accept within 180s
    PROVIDER_ASSIGNED --> PROVIDER_REJECTED: Provider declines or 180s expires
    PROVIDER_REJECTED --> PROVIDER_ASSIGNMENT_PENDING: Cascades to next candidate
    
    PROVIDER_ACCEPTED --> ON_THE_WAY: Provider departs toward location
    ON_THE_WAY --> WORK_STARTED: Customer Start OTP verified
    
    WORK_STARTED --> WORK_COMPLETED: Customer Completion OTP verified
    WORK_COMPLETED --> CUSTOMER_CONFIRMED: Customer signs off on workmanship
    
    CUSTOMER_CONFIRMED --> PAYMENT_PENDING: Cash on Delivery / Post-pay
    CUSTOMER_CONFIRMED --> PAID: Prepaid Online / Immediate UPI
    PAYMENT_PENDING --> PAID: Payment captured & confirmed
    
    PAID --> SETTLEMENT_PENDING: Commission ledger processed
    SETTLEMENT_PENDING --> SETTLED: Payout disbursed to pro bank/UPI
    
    PAID --> DISPUTED: Customer logs grievance within 7-day warranty
    CUSTOMER_CONFIRMED --> DISPUTED: Grievance before payment resolved
    DISPUTED --> WORK_COMPLETED: Free warranty re-work completed
    DISPUTED --> REFUNDED: Admin adjudicates full/partial refund
    
    REQUESTED --> CANCELLED: Cancelled before dispatch
    PROVIDER_ASSIGNMENT_PENDING --> CANCELLED: Cancelled before pro accepted
    PROVIDER_ACCEPTED --> CANCELLED: Cancelled with ₹49 fee if en route
    CANCELLED --> [*]
    REFUNDED --> [*]
    SETTLED --> [*]
```

### Complete State Transition Table & Invariants

| From Status | To Status | Trigger / Action | Permitted Actor | Pre-Conditions | Database Side Effects & Invariants |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `[*] ` | `REQUESTED` | Customer completes booking checkout | `CUSTOMER` | Service is active; PIN code inside active `ServiceArea`. | Generates `bookingReference`, freezes address and pricing snapshots, generates `startOtpHash` and `endOtpHash`. |
| `REQUESTED` | `UNDER_REVIEW` | System flags high-value or bulk order | `SYSTEM` | `totalAmount >= 5000` or `pricingType == 'DAILY_WAGE'`. | Sets `status = UNDER_REVIEW`. Dispatches notification to admin operations queue. |
| `REQUESTED` | `QUOTATION_PENDING` | Service requires diagnostic inspection | `SYSTEM` | `pricingTypeSnapshot == 'QUOTE'`. | Sets `status = QUOTATION_PENDING`, `quotationStatus = PENDING`. |
| `REQUESTED` | `PROVIDER_ASSIGNMENT_PENDING` | Standard fixed order ready for dispatch | `SYSTEM` | `pricingTypeSnapshot == 'FIXED'`. | Sets `assignmentStatus = BROADCASTING`. Initiates provider matching query. |
| `UNDER_REVIEW` | `PROVIDER_ASSIGNMENT_PENDING` | Admin verifies customer requirements | `ADMIN`, `OPERATOR` | Phone verification completed with customer. | Updates `status = PROVIDER_ASSIGNMENT_PENDING`. Logs admin user ID in history. |
| `QUOTATION_PENDING`| `QUOTATION_SUBMITTED` | Inspector visits site and submits estimate | `PROVIDER` | Active `Quotation` record created with itemized `QuotationItem` lines. | Inserts `Quotation`, updates `quotationStatus = SUBMITTED`. |
| `QUOTATION_SUBMITTED`| `QUOTATION_APPROVED` | Customer accepts quotation online | `CUSTOMER` | Quotation within `validityHours` window. | Updates `baseAmount` & `totalAmount` on `Booking` from `Quotation.totalAmount`. Sets `quotationStatus = APPROVED`. |
| `QUOTATION_SUBMITTED`| `CANCELLED` | Customer rejects project estimate | `CUSTOMER` | Customer clicks "Reject Quote". | Inserts `BookingCancellation` with reason `'QUOTE_REJECTED'`. Closes booking. |
| `PROVIDER_ASSIGNMENT_PENDING`| `PROVIDER_ASSIGNED` | Dispatch engine or admin offers lead to pro | `SYSTEM`, `ADMIN` | Provider is verified, online, and skilled in service. | Creates `ProviderAssignment` row with `offeredAt = NOW()`, `responseTimeoutSeconds = 180`. |
| `PROVIDER_ASSIGNED` | `PROVIDER_ACCEPTED` | Provider accepts lead within 180 seconds | `PROVIDER` | `NOW() - offeredAt <= responseTimeoutSeconds`. | Updates `ProviderAssignment.status = ACCEPTED`, sets `Booking.providerId`, sets `assignmentStatus = ACCEPTED`. Unlocks customer phone & navigation. |
| `PROVIDER_ASSIGNED` | `PROVIDER_REJECTED` | Provider declines lead or timer expires | `PROVIDER`, `SYSTEM` | Provider taps "Decline" or timeout worker fires. | Sets `ProviderAssignment.status = REJECTED` or `EXPIRED`. Triggers cascade to next candidate or alerts admin console. |
| `PROVIDER_REJECTED` | `PROVIDER_ASSIGNMENT_PENDING` | Cascade logic triggers next candidate | `SYSTEM` | Unassigned booking pool. | Resets `Booking.providerId = NULL`, sets `assignmentStatus = BROADCASTING`. |
| `PROVIDER_ACCEPTED` | `ON_THE_WAY` | Provider taps "En Route" button | `PROVIDER` | Provider en route to doorstep. | Sets `status = ON_THE_WAY`, notifies customer with technician details & live ETA. |
| `ON_THE_WAY` | `WORK_STARTED` | Provider enters 4-digit **Start OTP** | `PROVIDER` | Customer discloses `otpStart` upon arrival. | Hashes input OTP and matches against `Booking.startOtpHash`. Sets `startedAt = NOW()`, `status = WORK_STARTED`. |
| `WORK_STARTED` | `WORK_COMPLETED` | Provider finishes work & enters **Completion OTP** | `PROVIDER` | Customer inspects finished work and discloses `otpEnd`. | Hashes input OTP and matches against `Booking.endOtpHash`. Sets `completedAt = NOW()`, `status = WORK_COMPLETED`. |
| `WORK_COMPLETED` | `CUSTOMER_CONFIRMED` | Customer verifies satisfactory completion | `CUSTOMER`, `SYSTEM` | Auto-confirms after 2 hours if no grievance. | Enables customer review submission. |
| `CUSTOMER_CONFIRMED`| `PAYMENT_PENDING` | Order billed as Cash on Delivery | `SYSTEM` | `paymentMethod == 'CASH_ON_DELIVERY'`. | Sets `paymentStatus = CASH_ON_DELIVERY`. Generates digital cash collection receipt. |
| `CUSTOMER_CONFIRMED`| `PAID` | Online payment captured via Razorpay | `CUSTOMER`, `SYSTEM` | Captured `Payment` row exists where `status = PAID`. | Updates `paymentStatus = PAID`. Calculates immutable platform commission in `Commission`. |
| `PAYMENT_PENDING` | `PAID` | Customer pays cash to pro or pays online link | `PROVIDER`, `CUSTOMER` | Provider confirms cash receipt OR customer pays UPI link. | Updates `paymentStatus = PAID`. Inserts cash settlement debit in commission ledger. |
| `PAID` | `SETTLEMENT_PENDING` | Completed job queued for wallet payout | `SYSTEM` | Commission calculated; 24-hour grievance holding period. | Sets `settlementStatus = READY_FOR_SETTLEMENT`. |
| `SETTLEMENT_PENDING`| `SETTLED` | Payout batch processed to provider UPI/Bank | `ADMIN`, `SYSTEM` | Bank UTR / Razorpay Payout transaction confirmed. | Creates `Settlement` row, links `Commission.settlementId`, sets `settlementStatus = SETTLED`. |
| `PAID` | `DISPUTED` | Customer raises issue within 7 days | `CUSTOMER` | `NOW() - completedAt <= 7 days`. | Inserts `Complaint` ticket, sets `status = DISPUTED`. Freezes pending settlement payouts. |
| `DISPUTED` | `WORK_COMPLETED` | Free warranty re-work verified | `ADMIN`, `CUSTOMER` | Defect rectified by provider. | Re-activates completion handshake, closes `Complaint` ticket. |
| `DISPUTED` | `REFUNDED` | Operator authorizes refund to customer | `ADMIN` | Dispute unresolved or property damage confirmed. | Inserts `Refund` row with gateway reference, updates `status = REFUNDED`, `paymentStatus = REFUNDED`. |
| `Any Pre-Transit` | `CANCELLED` | Cancelled prior to provider travel | `CUSTOMER`, `ADMIN` | `status IN ('REQUESTED', 'ASSIGNED', 'ACCEPTED')`. | 100% refund of any prepaid amount; zero cancellation penalty. |
| `ON_THE_WAY` | `CANCELLED` | Customer cancels while technician is in transit | `CUSTOMER` | Cancellation occurs > 10 mins after `ON_THE_WAY`. | Assesses ₹49 cancellation fee to compensate technician travel; refunds remainder. |

---

## 3. Service Catalogue & Pricing Mechanics

KaamConnect models three distinct labor and pricing archetypes:

### 3.1 Fixed-Price Standard Repairs (`PricingType = 'FIXED'`)
- **Use Cases**: Tap leak fixing, switchboard installation, toilet flusher repair, drain cleaning.
- **Workflow**:
  - Customer views transparent rate card (e.g. ₹199 for tap repair).
  - Billable amount known upfront.
  - Spare parts and hardware materials (e.g. brass tap, ceramic valve) are excluded from labor and billed at verified MRP during final invoicing.
  - Total: `baseAmount (₹199) + materialCharges (₹0) + platformFee (₹29) = ₹228`.

### 3.2 Inspection-First Diagnostic Estimates (`PricingType = 'QUOTE'`)
- **Use Cases**: Full home repainting, bathroom tile replacement, structural masonry, water seepage waterproofing.
- **Workflow**:
  - Customer pays a nominal inspection visit fee (e.g. ₹99) or free diagnostic visit.
  - An inspector/technician visits premises, measures area (sq ft), identifies materials, and generates a `Quotation` with itemized `QuotationItem` lines:
    - *Line 1: Labor charges for 400 sq ft wall plastering @ ₹15/sq ft = ₹6,000*
    - *Line 2: 10 bags Birla White Putty @ ₹450/bag = ₹4,500*
    - *Line 3: Debris removal and site cleanup = ₹500*
    - *Gross Quoted Total = ₹11,000*
  - The customer receives an SMS/WhatsApp link to review the estimate in their dashboard.
  - If approved, the quote becomes the binding order value (`Booking.baseAmount = 11000.00`). If rejected, the booking terminates with zero obligation.

### 3.3 Daily-Wage Construction Labor (`PricingType = 'DAILY_WAGE'`)
- **Use Cases**: Unskilled helpers, beldars, master mistris (masons) booked for construction shifts.
- **Workflow**:
  - Billed in standard **8-hour shift cycles** (e.g. ₹600/day for helper, ₹950/day for master mistri).
  - Overtime hours are tracked and added at the hourly rate (`customHourlyRate`).
  - Strict statutory compliance: platform ensures zero illegal wage deductions.

---

## 4. Provider Assignment & Matching Engine

### 4.1 Dispatch Modes
The schema supports two dispatch paradigms:
1. **Manual Admin Dispatch (`assignmentMethod = 'MANUAL_ADMIN'`)**:
   - Initial operations in Lucknow utilize human operator dispatch.
   - Operations staff view unassigned jobs in an Admin Dispatch Queue and assign a verified provider based on locality knowledge.
2. **Automated Algorithmic Broadcast (`assignmentMethod = 'AUTO_BROADCAST'`)**:
   - Automated candidate ranking based on:
     $$\text{Score} = (\text{Rating} \times 0.40) + \left(\frac{1}{\text{Distance (km)}} \times 0.35\right) + (\text{AcceptanceRate} \times 0.25)$$
   - The system offers the lead to the highest-scoring candidate with a 180-second countdown.
   - If declined or timed out, the system automatically cascades to Candidate #2 and logs the rejection in `ProviderAssignment`.

### 4.2 Multiple Service Localities
- A provider in Lucknow often operates across adjacent colonies (e.g. Gomti Nagar, Indira Nagar, Mahanagar).
- The `ProviderServiceArea` junction table maps one provider to multiple `ServiceArea` records.
- Matching queries filter by:
  ```sql
  WHERE psa.serviceAreaId = booking.serviceAreaId 
    AND p.availability = 'ONLINE' 
    AND p.isSuspended = false;
  ```

---

## 5. Security Handshake: Two-Token Verification (Start & Completion OTP)

To eliminate contractor fraud, attendance disputes, and premature billing:

```
Customer Smartphone                                          Provider Terminal
       |                                                             |
       | 1. Booking Confirmed                                        |
       |    Displays Start OTP: [ 4 8 2 1 ]                          |
       |                                                             |
       |                       2. Technician arrives at doorstep     |
       |                          Asks for Start OTP                 |
       | 3. Customer verbally shares Start OTP --------------------> |
       |                                                             | 4. Inputs "4821"
       |                                                             |    Backend verifies hash
       |                                                             |    Timer starts: WORK_STARTED
       |                                                             |
       |                       5. Execution finished                 |
       |                          Customer inspects workmanship      |
       |                                                             |
       | 6. Displays Completion OTP: [ 9 1 3 4 ]                     |
       | 7. Customer verbally shares Completion OTP ---------------> |
       |                                                             | 8. Inputs "9134"
       |                                                             |    Backend verifies hash
       |                                                             |    Work marked: WORK_COMPLETED
```

### Technical Implementation:
- `Booking.startOtpHash` and `Booking.endOtpHash` store cryptographic salted hashes.
- OTPs are 4-digit pseudorandom numbers generated at checkout.
- Brute-force protection: 5 incorrect OTP attempts locks verification for 15 minutes and notifies admin.

---

## 6. Financial Ledger, Commission & Settlements

### 6.1 Commission Structure
- **Configurable Take-Rate**: `ServiceCategory.commissionRatePercent` defines the category take-rate:
  - Standard Home Maintenance (Plumbing, Electrical, AC): **10.00%**
  - Daily-Wage Labor: **5.00%** (protecting worker wages)
  - Painting & Renovation Contracts: **12.00%**
- **Platform Convenience Fee**: Flat **₹29.00** applied to all consumer bookings to cover insurance, payment gateway charges, and customer support.

### 6.2 The Double-Entry Commission Flow
When a booking enters status `PAID`:
1. The system inserts an immutable row into `Commission`:
   - `grossAmount` = ₹299.00
   - `commissionRate` = 10.00%
   - `commissionAmount` = ₹29.90
   - `platformFee` = ₹29.00
   - `netProviderEarnings` = ₹269.10
2. **Provider In-App Wallet Credit**: The provider's virtual ledger increments by `netProviderEarnings`.
3. **Cash-on-Delivery (COD) Reconciliation**:
   - If the customer paid ₹328.00 in cash to the provider, the technician has collected the platform's ₹58.90 revenue.
   - The system records a cash collection balance on `ProviderProfile`. The ₹58.90 is automatically deducted from future online earnings or settled via UPI.

### 6.3 Batch Settlements (`Settlement`)
- Payouts are executed daily via automated UPI transfer (Razorpay Payouts).
- Multiple earned commissions are aggregated into one `Settlement` record with a unique `settlementReference` and banking UTR.

---

## 7. Cancellation, Dispute Resolution & 7-Day Warranty

### 7.1 Cancellation Policy
- **Free Cancellation**:
  - Cancelled before provider assignment: **100% refund, ₹0 fee**.
  - Cancelled while provider is accepted but before departure: **100% refund, ₹0 fee**.
- **Late Cancellation Fee**:
  - Cancelled $> 10$ minutes after provider transitioned to `ON_THE_WAY`: Customer charged **₹49.00 cancellation fee** (credited to provider to cover fuel/transit cost). Remainder refunded.
- **Provider-Initiated Cancellation**:
  - Provider marked with an acceptance penalty flag; system immediately re-queues booking for another provider without customer friction.

### 7.2 Grievance & 7-Day Free Warranty
- All completed bookings include a complimentary **7-day quality warranty**.
- If a repaired tap leaks within 7 days, the customer creates a `Complaint` ticket (`category = 'WORK_QUALITY'`).
- The admin operations console can dispatch a free warranty re-work order linked to the original booking ID.

---

## 8. Customer Reviews & Reputation Engine

- Reviews can only be created if:
  1. `Booking.customerId == User.id`
  2. `Booking.status IN ('WORK_COMPLETED', 'CUSTOMER_CONFIRMED', 'PAID', 'SETTLED')`
  3. No prior review exists for this `bookingId` (1:1 constraint).
- **Rolling Provider Rating Calculation**:
  $$\text{New Rating} = \frac{(\text{Current Rating} \times \text{Reviews Count}) + \text{New Review Rating}}{\text{Reviews Count} + 1}$$
- Ratings and reviews count are updated atomically within the database transaction.
