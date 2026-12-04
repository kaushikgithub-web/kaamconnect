# KaamConnect — Indexing, Referential Integrity & Constraints Specification

> **Document Version**: 1.0.0 (Phase 3, Batch 1A Baseline)  
> **Target Database Engine**: PostgreSQL 15+  
> **ORM Specification**: Prisma (TypeScript)  
> **Standard**: Production Indexing, Constraints & Data Integrity

---

## 1. Indexing Strategy & Performance Architecture

High-throughput marketplaces require deliberate indexing to prevent full table scans on hot queries (dispatch matching, booking tracking, customer history, and financial aggregation).

### 1.1 Index Types Deployed:
1. **Standard B-Tree Indexes**: For primary keys (UUIDv7), foreign keys, exact-match queries, and range filters (`scheduledDate`, `createdAt`).
2. **Composite Indexes**: For multi-column queries common in customer dashboards (`customerId, createdAt DESC`) and dispatch queues (`providerId, status`).
3. **Partial / Filtered Indexes**: Drastically reduce index size and write overhead by indexing only relevant subsets of rows (e.g., active unassigned bookings, online providers).
4. **Unique Indexes**: Guarantee business invariants (unique booking codes, unrepeatable reviews, gateway idempotency).

---

## 2. Exhaustive Index Catalog

### 2.1 Identity & User Profiles Domain

```sql
-- User Lookups
CREATE UNIQUE INDEX idx_user_phone ON "User" (phone);
CREATE UNIQUE INDEX idx_user_email ON "User" (email) WHERE email IS NOT NULL;
CREATE INDEX idx_user_active_role ON "User" (role, status) WHERE deletedAt IS NULL;

-- CustomerProfile Lookups
CREATE UNIQUE INDEX idx_customer_profile_user ON "CustomerProfile" (userId);

-- ProviderProfile Lookups & Dispatch Filters
CREATE UNIQUE INDEX idx_provider_profile_user ON "ProviderProfile" (userId);
CREATE INDEX idx_provider_online_dispatch ON "ProviderProfile" (id, tradeCategory, rating DESC) 
    WHERE availability = 'ONLINE' AND isSuspended = false;
CREATE INDEX idx_provider_verification ON "ProviderProfile" (verificationStatus) 
    WHERE verificationStatus = 'PENDING';

-- Provider Document Lookups
CREATE INDEX idx_provider_doc_provider ON "ProviderDocument" (providerId, documentType);

-- Saved Address Lookups
CREATE INDEX idx_address_user_default ON "Address" (userId, isDefault);
CREATE INDEX idx_address_pincode ON "Address" (pincode);

-- Saved Payment Method Lookups
CREATE INDEX idx_saved_payment_customer ON "SavedPaymentMethod" (customerId, isDefault);
```

### 2.2 Geography & Service Catalogue Domain

```sql
-- CityHub & Service Areas
CREATE UNIQUE INDEX idx_city_hub_slug ON "CityHub" (slug);
CREATE INDEX idx_service_area_city_pin ON "ServiceArea" (cityHubId, pincode) WHERE isActive = true;

-- Provider Service Area Junction
CREATE UNIQUE INDEX idx_provider_service_area_unique ON "ProviderServiceArea" (providerId, serviceAreaId);
CREATE INDEX idx_psa_area_lookup ON "ProviderServiceArea" (serviceAreaId, providerId);

-- Service Categories & Services
CREATE UNIQUE INDEX idx_category_slug ON "ServiceCategory" (slug);
CREATE INDEX idx_category_active_popular ON "ServiceCategory" (isActive, isPopular);

CREATE UNIQUE INDEX idx_service_slug ON "Service" (slug);
CREATE INDEX idx_service_category_active ON "Service" (categoryId, isActive);
CREATE INDEX idx_service_pricing_type ON "Service" (pricingType);

-- Provider Service Skill Junction
CREATE UNIQUE INDEX idx_provider_service_unique ON "ProviderService" (providerId, serviceId);
CREATE INDEX idx_provider_service_lookup ON "ProviderService" (serviceId, isActive);
```

### 2.3 Bookings & Fulfillment Domain

```sql
-- Booking Human Reference & Lookup
CREATE UNIQUE INDEX idx_booking_reference ON "Booking" (bookingReference);

-- Customer Dashboard Query: "My Bookings" with Tab Filtering & Sort
CREATE INDEX idx_booking_customer_timeline ON "Booking" (customerId, createdAt DESC);
CREATE INDEX idx_booking_customer_status ON "Booking" (customerId, status, createdAt DESC);

-- Provider Dashboard Query: "Assigned Jobs"
CREATE INDEX idx_booking_provider_status ON "Booking" (providerId, status, scheduledDate);

-- Unassigned Dispatch Queue (Partial Index for High-Performance Dispatchers)
CREATE INDEX idx_booking_unassigned_dispatch ON "Booking" (cityHubId, serviceAreaId, scheduledDate) 
    WHERE status IN ('REQUESTED', 'PROVIDER_ASSIGNMENT_PENDING');

-- Emergency Bookings SLA Monitor
CREATE INDEX idx_booking_emergency_active ON "Booking" (cityHubId, createdAt ASC) 
    WHERE isEmergency = true AND status IN ('REQUESTED', 'PROVIDER_ASSIGNMENT_PENDING');

-- Date Range & Reconciliation Query
CREATE INDEX idx_booking_scheduled_date ON "Booking" (scheduledDate, scheduledTimeSlot);

-- Booking Photo Attachments
CREATE INDEX idx_booking_photo_booking ON "BookingPhoto" (bookingId, stage);

-- Booking Status History (Chronological Audit Trail)
CREATE INDEX idx_status_history_booking ON "BookingStatusHistory" (bookingId, createdAt ASC);

-- Provider Assignment History & Timeout Worker
CREATE INDEX idx_assignment_booking_status ON "ProviderAssignment" (bookingId, status);
CREATE INDEX idx_assignment_timeout_worker ON "ProviderAssignment" (status, offeredAt) 
    WHERE status = 'ASSIGNED';

-- Quotations
CREATE UNIQUE INDEX idx_quotation_number ON "Quotation" (quotationNumber);
CREATE INDEX idx_quotation_booking ON "Quotation" (bookingId, revisionNumber DESC);
CREATE INDEX idx_quotation_item_parent ON "QuotationItem" (quotationId);

-- Booking Cancellation
CREATE UNIQUE INDEX idx_cancellation_booking ON "BookingCancellation" (bookingId);
```

### 2.4 Payments & Financial Ledger Domain

```sql
-- Payments
CREATE UNIQUE INDEX idx_payment_reference ON "Payment" (paymentReference);
CREATE UNIQUE INDEX idx_payment_gateway_txn ON "Payment" (gatewayTransactionId) 
    WHERE gatewayTransactionId IS NOT NULL;
CREATE UNIQUE INDEX idx_payment_idempotency ON "Payment" (idempotencyKey);
CREATE INDEX idx_payment_booking ON "Payment" (bookingId, status);
CREATE INDEX idx_payment_customer ON "Payment" (customerId, createdAt DESC);

-- Refunds
CREATE UNIQUE INDEX idx_refund_reference ON "Refund" (refundReference);
CREATE UNIQUE INDEX idx_refund_gateway_id ON "Refund" (gatewayRefundId) 
    WHERE gatewayRefundId IS NOT NULL;
CREATE UNIQUE INDEX idx_refund_idempotency ON "Refund" (idempotencyKey);
CREATE INDEX idx_refund_payment ON "Refund" (paymentId);
CREATE INDEX idx_refund_booking ON "Refund" (bookingId);

-- Commissions & Ledger
CREATE UNIQUE INDEX idx_commission_booking ON "Commission" (bookingId);
CREATE INDEX idx_commission_provider_status ON "Commission" (providerId, status);
CREATE INDEX idx_commission_settlement ON "Commission" (settlementId) 
    WHERE settlementId IS NOT NULL;

-- Settlements (Batch Payouts)
CREATE UNIQUE INDEX idx_settlement_reference ON "Settlement" (settlementReference);
CREATE UNIQUE INDEX idx_settlement_payout_txn ON "Settlement" (payoutTransactionId) 
    WHERE payoutTransactionId IS NOT NULL;
CREATE INDEX idx_settlement_provider_date ON "Settlement" (providerId, createdAt DESC);

-- Coupons
CREATE UNIQUE INDEX idx_coupon_code ON "Coupon" (code);
CREATE INDEX idx_coupon_active_validity ON "Coupon" (isActive, validFrom, validUntil);
```

### 2.5 Governance & Support Domain

```sql
-- Reviews
CREATE UNIQUE INDEX idx_review_booking ON "Review" (bookingId);
CREATE INDEX idx_review_provider ON "Review" (providerId, rating DESC) WHERE isPublic = true;
CREATE INDEX idx_review_service ON "Review" (serviceId, rating DESC) WHERE isPublic = true;

-- Complaints (Grievance Tickets)
CREATE UNIQUE INDEX idx_complaint_ticket ON "Complaint" (ticketId);
CREATE INDEX idx_complaint_booking ON "Complaint" (bookingId);
CREATE INDEX idx_complaint_customer ON "Complaint" (customerId, status);
CREATE INDEX idx_complaint_admin_active ON "Complaint" (assignedAdminId, status) 
    WHERE status IN ('SUBMITTED', 'UNDER_REVIEW', 'INVESTIGATING');

-- Notifications
CREATE INDEX idx_notification_user_unread ON "Notification" (userId, isRead, sentAt DESC);

-- Admin Audit Log
CREATE INDEX idx_admin_log_target ON "AdminActivityLog" (targetEntityType, targetEntityId);
CREATE INDEX idx_admin_log_admin_time ON "AdminActivityLog" (adminUserId, createdAt DESC);
```

---

## 3. Referential Integrity & Foreign Key Actions

KaamConnect enforces strict referential integrity rules to prevent orphan records while safeguarding financial and legal compliance:

### 3.1 Referential Action Rules Table

| Foreign Key | Source Table | Target Table | Action On Delete | Action On Update | Architectural Rationale |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `userId` | `CustomerProfile` | `User` | **CASCADE** | **CASCADE** | Profile is intrinsically owned by the user account. |
| `userId` | `ProviderProfile` | `User` | **CASCADE** | **CASCADE** | Profile is intrinsically owned by the user account. |
| `providerId` | `ProviderDocument` | `ProviderProfile`| **CASCADE** | **CASCADE** | Document uploads are strictly bound to the provider profile. |
| `userId` | `Address` | `User` | **CASCADE** | **CASCADE** | Customer address book removed on account deletion. |
| `customerId` | `SavedPaymentMethod`| `User` | **CASCADE** | **CASCADE** | Tokens removed when user deleted. |
| `customerId` | `Booking` | `User` | **RESTRICT** | **CASCADE** | **CRITICAL**: An existing customer account with booking history cannot be hard deleted. Financial & GST records must be retained. |
| `providerId` | `Booking` | `ProviderProfile`| **RESTRICT** | **CASCADE** | **CRITICAL**: A technician with historical jobs cannot be hard deleted. |
| `serviceId` | `Booking` | `Service` | **RESTRICT** | **CASCADE** | Deprecating a service cannot break past work order history. |
| `cityHubId` | `Booking` | `CityHub` | **RESTRICT** | **CASCADE** | City reference immutable. |
| `serviceAreaId` | `Booking` | `ServiceArea` | **SET NULL** | **CASCADE** | Boundary changes do not invalidate past orders. |
| `bookingId` | `BookingPhoto` | `Booking` | **CASCADE** | **CASCADE** | Work photos belong to the booking. |
| `bookingId` | `BookingStatusHistory`| `Booking`| **CASCADE** | **CASCADE** | Status ledger belongs to booking. |
| `bookingId` | `ProviderAssignment` | `Booking` | **CASCADE** | **CASCADE** | Assignment broadcast history belongs to booking. |
| `bookingId` | `Quotation` | `Booking` | **RESTRICT** | **CASCADE** | Quotations are legal documents; cannot be casually cascaded. |
| `quotationId` | `QuotationItem` | `Quotation` | **CASCADE** | **CASCADE** | Line items belong to parent quote. |
| `bookingId` | `BookingCancellation`| `Booking` | **RESTRICT** | **CASCADE** | Cancellation record must be preserved for audit. |
| `bookingId` | `Payment` | `Booking` | **RESTRICT** | **CASCADE** | **CRITICAL**: Financial transactions must never be deleted. |
| `paymentId` | `Refund` | `Payment` | **RESTRICT** | **CASCADE** | Refunds cannot exist without parent payment. |
| `bookingId` | `Commission` | `Booking` | **RESTRICT** | **CASCADE** | Platform revenue ledger must be preserved. |
| `settlementId` | `Commission` | `Settlement` | **SET NULL** | **CASCADE** | If a draft settlement is cancelled, commissions revert to unsettled. |
| `providerId` | `Settlement` | `ProviderProfile`| **RESTRICT** | **CASCADE** | Payout records immutable. |
| `bookingId` | `Review` | `Booking` | **RESTRICT** | **CASCADE** | Verified reviews cannot be deleted if booking exists. |
| `bookingId` | `Complaint` | `Booking` | **RESTRICT** | **CASCADE** | Grievance tickets immutable. |

---

## 4. Check Constraints & Domain Integrity

PostgreSQL `CHECK` constraints prevent corrupted or nonsensical domain data at the database engine level:

```sql
-- 1. Rating Bounds (1.0 to 5.0 stars)
ALTER TABLE "Review" 
    ADD CONSTRAINT chk_review_rating 
    CHECK (rating >= 1 AND rating <= 5);

ALTER TABLE "ProviderProfile" 
    ADD CONSTRAINT chk_provider_rating 
    CHECK (rating >= 0.00 AND rating <= 5.00);

-- 2. Non-negative Counts
ALTER TABLE "ProviderProfile" 
    ADD CONSTRAINT chk_provider_counts 
    CHECK (reviewsCount >= 0 AND experienceYears >= 0 AND completedJobs >= 0);

-- 3. Non-negative Financial Amounts
ALTER TABLE "Booking" 
    ADD CONSTRAINT chk_booking_amounts 
    CHECK (baseAmount >= 0 AND materialCharges >= 0 AND platformFee >= 0 AND totalAmount >= 0);

ALTER TABLE "Payment" 
    ADD CONSTRAINT chk_payment_amount 
    CHECK (amount > 0);

ALTER TABLE "Refund" 
    ADD CONSTRAINT chk_refund_amount 
    CHECK (amount > 0);

ALTER TABLE "Commission" 
    ADD CONSTRAINT chk_commission_values 
    CHECK (grossAmount >= 0 AND commissionRate >= 0 AND commissionRate <= 100 AND platformFee >= 0);

-- 4. Indian PIN Code Format Validation (Exactly 6 Digits, First Digit 1-9)
ALTER TABLE "Address" 
    ADD CONSTRAINT chk_address_pincode 
    CHECK (pincode ~ '^[1-9][0-9]{5}$');

ALTER TABLE "ServiceArea" 
    ADD CONSTRAINT chk_service_area_pincode 
    CHECK (pincode ~ '^[1-9][0-9]{5}$');

-- 5. Indian Mobile Phone Validation (E.164 Format Starting with +91)
ALTER TABLE "User" 
    ADD CONSTRAINT chk_user_phone 
    CHECK (phone ~ '^\+91[6-9][0-9]{9}$');

-- 6. Coupon Logic
ALTER TABLE "Coupon" 
    ADD CONSTRAINT chk_coupon_dates 
    CHECK (validUntil >= validFrom);

ALTER TABLE "Coupon" 
    ADD CONSTRAINT chk_coupon_uses 
    CHECK (currentUsesCount >= 0 AND maxUsesPerUser >= 1);
```

---

## 5. Soft Deletion & Data Retention Architecture

### 5.1 The `deletedAt` Soft Deletion Pattern
To comply with the **Digital Personal Data Protection (DPDP) Act 2023**, users have the right to request erasure of their personal accounts.

1. **User Table**:
   - `deletedAt: TIMESTAMPTZ` tracks when erasure was requested.
   - Application queries default to `WHERE deletedAt IS NULL`.
2. **PII Anonymization (Scrubbing)**:
   - Upon confirmed account termination, personal identifiers in `CustomerProfile` are scrubbed:
     - `fullName = 'Deactivated User'`
     - `avatarUrl = NULL`
     - `recipientName = 'Anonymized'` in `Address`
     - Phone and email are hashed or replaced with an anonymous placeholder (`anon_user_891274@kaamconnect.in`).
3. **Transaction Immutability**:
   - Foreign key `ON DELETE RESTRICT` guarantees that legal financial records (`Booking`, `Payment`, `Commission`, `Settlement`) are **never deleted**.
   - These records remain linked to the anonymized user ID to satisfy the statutory 7-year retention period mandated under the Indian GST and Income Tax Acts.
