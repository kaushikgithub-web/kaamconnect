# KaamConnect — Database Architecture & Design Specification

> **Document Version**: 1.0.0 (Phase 3, Batch 1A Baseline)  
> **Target Environment**: PostgreSQL 15+ with Prisma ORM  
> **Domain**: Hyperlocal On-Demand Home Services & Skilled Blue-Collar Labor Marketplace  
> **Launch Market**: Lucknow, Uttar Pradesh, India (Scalable Pan-India)  
> **Status**: Architectural Specification

---

## 1. Executive Summary & Architectural Vision

KaamConnect is an enterprise-grade hyperlocal home services marketplace connecting consumers and commercial premises with background-verified blue-collar service professionals (plumbers, electricians, masons/mistris, daily-wage construction laborers, carpenters, painters, and appliance technicians). 

The platform supports two distinct operational fulfillment paths:
1. **Standardized Fixed-Price Tasks**: Direct booking with guaranteed rate cards and rapid dispatch (e.g., tap replacement, switchboard repair, drain clearing).
2. **Inspection-First Quotation & Shift Work**: High-variance tasks requiring on-site diagnostic appraisal (e.g., house painting, tile masonry, structural renovations) or 8-hour daily-wage labor dispatch.

This document establishes the foundational data architecture for the KaamConnect backend. The data model is engineered to satisfy strict ACID transactional guarantees, immutable financial auditing, complete consumer data privacy under the Indian **Digital Personal Data Protection (DPDP) Act 2023**, and seamless horizontal scaling from the Lucknow launch hub to multiple metropolitan clusters across India.

---

## 2. From Reference Diagram to Production Normalized Schema

The conceptual reference diagram provided at project inception outlined seven basic entities: `User`, `Bookings`, `Services`, `Location`, `Reviews`, `Payment`, and `Cancellation/Refund`. 

While structurally intuitive, a real-world two-sided labor marketplace requires a substantially richer domain model to accommodate real-world business complexities.

```
Reference Conceptual Model                Production Normalized Domain Model
+--------------------+                    +------------------------------------------+
| User               | --------------->   | User, CustomerProfile, ProviderProfile,  |
|                    |                    | ProviderDocument, Address                |
+--------------------+                    +------------------------------------------+
| Location           | --------------->   | CityHub, ServiceArea, ProviderServiceArea|
+--------------------+                    +------------------------------------------+
| Services           | --------------->   | ServiceCategory, Service,                |
|                    |                    | ProviderService                          |
+--------------------+                    +------------------------------------------+
| Bookings           | --------------->   | Booking, BookingPhoto,                   |
|                    |                    | BookingStatusHistory, ProviderAssignment,|
|                    |                    | Quotation, QuotationItem                 |
+--------------------+                    +------------------------------------------+
| Payment            | --------------->   | Payment, Commission, Settlement, Coupon  |
+--------------------+                    +------------------------------------------+
| Cancellation/Refund| --------------->   | Refund, Complaint, BookingCancellation   |
+--------------------+                    +------------------------------------------+
| Reviews            | --------------->   | Review, Notification, AdminActivityLog   |
+--------------------+                    +------------------------------------------+
```

### Critical Marketplace Entities Missing from the Conceptual Diagram:
1. **User Role Specialization**: A customer and a service technician have vastly different schemas. Providers require trade categories, Aadhaar verification numbers, ITI certificates, daily/hourly rates, operational radiuses, payout bank details, and availability toggles. Normalizing these into `CustomerProfile` and `ProviderProfile` linked to a core `User` model prevents sparse, nullable tables and guarantees role-based access control (RBAC).
2. **Geographical Granularity (`CityHub` & `ServiceArea`)**: A flat `Location` entity cannot represent provider coverage zones, differential city pricing, or hyperlocal PIN code assignment in cities like Lucknow (e.g., Gomti Nagar 226010 vs Alambagh 226005).
3. **Provider Assignment & Audit Trail (`ProviderAssignment`)**: Dispatch is not a single foreign key; it is an iterative lifecycle where leads are offered, accepted, rejected, timed out, or reassigned by an admin operator.
4. **Inspection-First Quotations (`Quotation` & `QuotationItem`)**: High-value jobs require an on-site estimate detailing labor, materials, and miscellaneous costs with customer approval/rejection workflows before work begins.
5. **Double Handshake OTP Security**: Prevention of "ghost jobs" and technician arrival disputes via encrypted or masked 4-digit `otpStart` and `otpEnd` verification tokens.
6. **Financial Integrity & Multi-Party Settlements**: A single payment row cannot capture platform convenience fees, provider commission deductions (e.g., 10%), cash-on-delivery reconciliations, and batch UPI payouts via `Commission` and `Settlement`.
7. **Dispute & Grievance Governance (`Complaint` & `AdminActivityLog`)**: Regulatory compliance and operational trust demand formal complaint tracking and tamper-proof administrative action logging.

---

## 3. Core Database Principles & Technology Selection

### 3.1 Relational Engine: PostgreSQL 15+
- **ACID Transaction Guarantees**: Essential for booking state transitions, wallet balance updates, concurrent assignment locking, and financial disbursements.
- **Robust JSONB Capabilities**: Used for structured, immutable audit payloads (e.g., `addressSnapshot`, `metadata`, `pricingSnapshot`) while keeping operational fields strictly typed and indexed.
- **Rich Indexing Ecosystem**: Native support for B-Tree, Partial Indexes (e.g., active unassigned bookings), Multi-column composite indexes, and PostGIS/geometric indexing for distance-based dispatch.
- **Strict Constraint Enforcement**: Native `CHECK`, `FOREIGN KEY ... ON DELETE`, and `UNIQUE` constraints to guarantee data integrity at the database layer regardless of application-level bugs.

### 3.2 ORM: Prisma (TypeScript)
- Type-safe query generation matching the existing Next.js frontend TypeScript interfaces.
- Predictable declarative migrations (`prisma migrate`).
- Strong modeling abstractions for Relations, Enums, and Decimal fields.

---

## 4. Primary Key Strategy: UUIDv7

All primary keys across all tables utilize **UUIDv7** (Universally Unique Identifier Version 7, RFC 9562).

### Evaluation & Rationale:

| Strategy | Pros | Cons | Decision |
| :--- | :--- | :--- | :--- |
| **Auto-Increment Integer (`SERIAL` / `BIGINT`)** | Compact (4/8 bytes), fast indexing | Exposes business metrics (total bookings count) in public URLs; vulnerability to enumeration attacks; cannot be generated client-side | **Rejected** |
| **Random UUIDv4** | Unguessable, decentralized generation | High B-tree index fragmentation; poor write performance at scale due to random page splits | **Rejected** |
| **CUID2** | Secure, unguessable, monotonic-friendly | Non-standard database representation; stored as variable-length string (24+ bytes) rather than native 16-byte UUID | **Rejected** |
| **UUIDv7** | **Time-ordered, 16-byte native UUID, prevents B-tree fragmentation, URL-safe, decentralized generation, unguessable** | Requires UUIDv7 generator function in application runtime or PostgreSQL extension | **Adopted as Canonical Standard** |

### UUIDv7 Generation Mechanics (Prisma Client vs. PostgreSQL Raw SQL):
- **Prisma Client Generation**: Models define primary keys as `@id @default(uuid(7)) @db.Uuid`. In Prisma 6.4.1, UUIDv7 generation occurs in the application runtime (Prisma Client layer) upon executing `create()` operations. Each generated UUID conforms to RFC 9562 with millisecond-precision Unix epoch timestamp prefixing, guaranteeing chronological sorting and zero B-tree index fragmentation.
- **PostgreSQL DDL Representation**: In PostgreSQL DDL, the column is defined as `id UUID NOT NULL PRIMARY KEY` without an in-database default expression (since standard PostgreSQL distributions do not ship with a native built-in `uuid_generate_v7()` function without custom C extensions or PL/pgSQL).
- **PostgreSQL Raw SQL Requirements**: Any raw SQL `INSERT` statements executed outside Prisma Client (e.g., via direct `psql`, raw SQL database migrations, ETL scripts, or `prisma.$executeRaw`) **must explicitly provide** a valid UUID value in the `INSERT` statement. They will not automatically receive a database-generated default unless a custom database trigger or extension function is explicitly attached.

### Human-Readable Business Codes:
In addition to UUIDv7 primary keys for relational joins, public customer-facing records maintain indexed, human-readable reference codes:
- **Booking**: `bookingReference` (e.g., `KC-202611-89214`)
- **Quotation**: `quotationNumber` (e.g., `QT-89214-01`)
- **Complaint**: `ticketId` (e.g., `TCK-2026-0042`)
- **Settlement**: `settlementReference` (e.g., `SET-202611-0018`)

---

## 5. Booking Lifecycle & State Machine Architecture

### 5.1 The 20-Stage Lifecycle Analysis
Phase 0 and Frontend Batches established a 20-stage booking lifecycle:
1. `REQUESTED`
2. `UNDER_REVIEW`
3. `PROVIDER_ASSIGNMENT_PENDING`
4. `PROVIDER_ASSIGNED`
5. `PROVIDER_ACCEPTED`
6. `PROVIDER_REJECTED`
7. `QUOTATION_PENDING`
8. `QUOTATION_SUBMITTED`
9. `QUOTATION_APPROVED`
10. `ON_THE_WAY`
11. `WORK_STARTED`
12. `WORK_COMPLETED`
13. `CUSTOMER_CONFIRMED`
14. `PAYMENT_PENDING`
15. `PAID`
16. `SETTLEMENT_PENDING`
17. `SETTLED`
18. `CANCELLED`
19. `DISPUTED`
20. `REFUNDED`

### 5.2 Architectural Decision: Unified Master Status vs Orthogonal Sub-States
A major architectural dilemma in two-sided marketplaces is whether to force all operational dimensions into a single monolithic `BookingStatus` enum or separate them into orthogonal states.

**Decision: Dual-Layer State Architecture (Hybrid Model)**

```
+---------------------------------------------------------------------------------+
|                                 BOOKING TABLE                                   |
|                                                                                 |
|  1. Master Lifecycle State (Linear Customer Journey & UI Timeline):             |
|     `status`: BookingStatus (REQUESTED -> ON_THE_WAY -> WORK_COMPLETED -> etc.)  |
|                                                                                 |
|  2. Orthogonal Domain Sub-States (Independent Business Operations):             |
|     * `assignmentStatus`: UNASSIGNED | BROADCASTING | ASSIGNED | ACCEPTED       |
|     * `quotationStatus`:  NOT_APPLICABLE | PENDING | SUBMITTED | APPROVED        |
|     * `paymentStatus`:    UNPAID | PENDING | PAID | REFUNDED | CASH_ON_DELIVERY |
|     * `settlementStatus`: UNSETTLED | READY | PROCESSING | SETTLED              |
+---------------------------------------------------------------------------------+
```

#### Why This Hybrid Model is Required:
1. **Frontend Compatibility & Customer UX**: The customer requires a single, chronological timeline indicator on the tracking screen (e.g., *“Technician On The Way”* or *“Work Started”*). A master `BookingStatus` preserves this without complex multi-table client joins.
2. **Preventing State Invalidation Deadlocks**: If a customer files a complaint 2 days after paying for a job, what is the single status? In a monolithic enum, setting `status = DISPUTED` erases the fact that the customer already `PAID` and work was `COMPLETED`. With orthogonal sub-states:
   - `status = DISPUTED`
   - `paymentStatus = PAID`
   - `settlementStatus = ON_HOLD`
3. **Cash-on-Delivery (COD) vs Online Prepaid Discrepancy**: With an online prepayment, the booking is `PAID` before work starts. With Cash on Delivery, payment is collected after `WORK_COMPLETED`. A monolithic state machine breaks down because the order of operations varies by payment method. Independent `paymentStatus` cleanly accommodates both flows.

---

## 6. Snapshot Mechanisms & Immutability Patterns

A core flaw of naive database designs is relational mutability: when a customer updates their home address or a service increases its price, past completed orders inadvertently reflect the new data. KaamConnect enforces strict immutable snapshots at the database layer.

### 6.1 Address Snapshotting
- Customers save addresses in the `Address` table (e.g., `Home`, `Work`).
- When a booking is created, the application copies the full address details into immutable columns in the `Booking` table:
  - `addressHouseNo` (e.g., "Flat 402, Royal Palms")
  - `addressStreet` (e.g., "A-Block, Main Road")
  - `addressArea` (e.g., "Gomti Nagar")
  - `addressLandmark` (e.g., "Near Patrakarpuram Crossing")
  - `addressCity` (e.g., "Lucknow")
  - `addressState` (e.g., "Uttar Pradesh")
  - `addressPincode` (e.g., "226010")
  - `addressLatitude` & `addressLongitude`
- **Integrity Guarantee**: Even if the customer deletes or edits their saved address in their profile, the legal record, navigation coordinates, and tax invoice for historical bookings remain completely untouched.

### 6.2 Service & Pricing Snapshotting
- Services in the catalogue evolve over time (e.g., "Tap Leak Repair" increases from ₹199 to ₹249).
- The `Booking` table records immutable pricing snapshots at the moment of reservation:
  - `serviceNameSnapshotEn` & `serviceNameSnapshotHi`
  - `pricingTypeSnapshot` (`FIXED` | `QUOTE` | `DAILY_WAGE`)
  - `unitSnapshot` (e.g., "per tap", "8-hr shift")
  - `baseAmount` (e.g., 199.00)
  - `materialCharges` (e.g., 0.00 or actuals)
  - `platformFee` (configurable per category or default 0.00 until approved)
  - `discountAmount` (e.g., 50.00 via coupon)
  - `taxAmount` (e.g., 18% GST where applicable)
  - `totalAmount` = `baseAmount + materialCharges + platformFee - discountAmount + taxAmount`
- Once created, past bookings never query current catalogue tables for financial calculations.

### 6.3 Quotation Revision Control
- For inspection-first services, the `Quotation` table maintains an integer `revisionNumber` (1, 2, 3...).
- When an estimate is revised on-site, a new quotation record is generated or marked with status `SUPERSEDED`, preserving the full negotiation trail between customer and provider.
- Individual itemized lines (`QuotationItem`) capture exact descriptions, quantities, unit prices, and material vs labor splits.

---

## 7. Financial Ledger, Precision & Commission Engine

### 7.1 Decimal Precision (Zero Floating-Point Tolerance)
All monetary values across all tables are defined using PostgreSQL `NUMERIC(10, 2)` (mapped to Prisma `Decimal(10, 2)`).
- **Format**: Up to 8 integer digits and exactly 2 decimal digits (`₹99,999,999.99`).
- **Rule**: No floating-point types (`FLOAT`, `DOUBLE PRECISION`, or IEEE-754 numbers) are permitted in financial columns to eliminate rounding errors in tax, discount, or commission ledgers.

### 7.2 Commission Calculation Model & Configurable Platform Fees
KaamConnect operates a transparent commission and platform fee architecture:

$$\text{Gross Total} = \text{Base Amount} + \text{Material Charges} + \text{Platform Fee} - \text{Discount}$$

$$\text{Platform Commission} = \text{Base Amount} \times \left(\frac{\text{Commission Rate}}{100}\right)$$

$$\text{Provider Net Payable} = \text{Base Amount} + \text{Material Charges} - \text{Platform Commission}$$

- Standard maintenance tasks (Plumbing/Electrical): **10% commission** on labor.
- Construction daily-wage labor: **5% commission** (to maximize worker take-home earnings).
- High-value painting/renovations: **12% commission**.
- **Platform Fee Decoupling**: Platform fees are kept fully configurable via `ServiceCategory.platformFee Decimal?` and initialized to neutral `0.00` on `Booking.platformFee` and `Commission.platformFee`. No unapproved hardcoded platform fee is enforced until formal business and tax policy approval.

### 7.3 The Commission Ledger & Dedicated Lifecycle
Every completed booking generates an immutable row in the `Commission` table:
- `bookingId` (Unique 1:1 join)
- `grossAmount`
- `commissionRate` (e.g., 10.00)
- `commissionAmount` (e.g., 19.90)
- `platformFee` (snapshotted, default 0.00)
- `netProviderEarnings` (e.g., 179.10)
- `status`: Dedicated `CommissionStatus` enum (`CALCULATED`, `PENDING`, `ELIGIBLE_FOR_SETTLEMENT`, `SETTLED`, `CANCELLED`, `REFUNDED`), decoupled from batch payout `SettlementStatus` (`UNSETTLED`, `READY_FOR_SETTLEMENT`, `PROCESSING`, `SETTLED`, `FAILED`, `ON_HOLD`).

### 7.4 Idempotency & Payment Safety
- All payment transactions recorded in the `Payment` and `Refund` tables require an `idempotencyKey` (UUID) with a strict database-enforced `UNIQUE` constraint.
- External payment gateway IDs (`gatewayTransactionId`, `gatewayOrderId`) are indexed uniquely to guarantee that network timeouts or webhook retries can never produce duplicate financial debits or double wallet credits.

---

## 8. Security, PII & Regulatory Compliance (DPDP Act 2023)

### 8.1 Forbidden Storage Items (Zero-Tolerance Policy)
To comply with Reserve Bank of India (RBI) tokenization guidelines and PCI-DSS rules:
- **Card Security**: Plaintext Credit/Debit card numbers (PAN), CVV/CVC codes, and PINs are **strictly forbidden** from database storage. The `SavedPaymentMethod` entity stores only the payment token, card network (Visa, Mastercard, RuPay), cardholder display name, and masked last 4 digits (`last4`).
- **UPI PINs**: Never stored or handled by backend servers.
- **Passwords**: Stored exclusively as salted, cryptographic hashes (Argon2id or bcrypt) in `User.passwordHash`. Never stored in plaintext.

### 8.2 Provider KYC & Identity Protection
Under Indian law, blue-collar workers' government identities must be guarded:
- Aadhaar numbers stored in `ProviderProfile` are masked (storing only last 4 digits `XXXX-XXXX-1234` or an encrypted vault token).
- Document image URLs in `ProviderDocument` point to private, access-controlled Cloud Storage buckets (signed URLs with 15-minute expiration) rather than public CDN assets.

### 8.3 Handshake OTP Security
- `otpStart` and `otpEnd` are 4-digit numeric verification codes generated randomly upon booking confirmation.
- They are visible exclusively to the authenticated customer on their tracking screen.
- The provider inputs the OTP upon physical arrival; the backend validates equality before transitioning to `WORK_STARTED` or `WORK_COMPLETED`.
- Once verified, OTPs are cleared or hashed to prevent replay attacks.

---

## 9. Hyperlocal Scalability & Multi-City Expansion

The database architecture is designed from day one to support geographic expansion beyond Lucknow:

```mermaid
graph TD
    State["State (e.g. Uttar Pradesh)"] --> CityHub["CityHub (e.g. Lucknow, Kanpur, Prayagraj)"]
    CityHub --> ServiceArea["ServiceArea / Locality (e.g. Gomti Nagar, Hazratganj)"]
    ServiceArea --> PinCode["Pincode (e.g. 226010, 226001)"]
    ServiceArea --> ProviderServiceArea["Provider Coverage Junction"]
    ProviderServiceArea --> Provider["ProviderProfile"]
```

- **`CityHub`**: Models operational metropolitan zones with independent status toggles (`isActive`), localized Hindi names, and launch timestamps.
- **`ServiceArea`**: Represents distinct delivery micro-zones within a city (e.g., Gomti Nagar, Indira Nagar, Alambagh, Hazratganj) mapped to 6-digit postal PIN codes.
- **`ProviderServiceArea`**: A Many-to-Many junction table allowing service technicians to register multiple operating zones or dynamic distance radiuses (e.g., 5 km, 10 km).
- **Partitioning Readiness**: The `Booking` table includes `cityHubId` as a foreign key and index, allowing PostgreSQL declarative table partitioning by city as transaction volume reaches millions.

---

## 10. Data Retention, Archival & Soft Deletion Policy

### 10.1 Soft Deletion Strategy
- **Customer & Provider Accounts (`User`)**: Implement `deletedAt: TIMESTAMP WITH TIME ZONE`. When a user requests account deletion under the DPDP Act:
  - `isDeleted = true`, `deletedAt = NOW()`.
  - PII in `CustomerProfile` (name, email, phone) is scrubbed or anonymized (`Deleted User #1234`).
  - Active login tokens are revoked.
- **Historical Bookings & Payments**: **Never soft-deleted or removed**. Indian tax laws (GST Act) and financial regulations mandate a minimum **7-year retention** period for transaction ledgers, invoices, and payment records. Foreign keys from `Booking` to `User` use `ON DELETE RESTRICT` to prevent accidental deletion of historical records.
- **Catalogue Items (`Service`, `ServiceCategory`)**: Implement `isActive: BOOLEAN` rather than hard deletion. Deprecated services remain in the database to satisfy historical foreign key integrity on past bookings.

---

## 11. Architectural Decisions Summary Table

| Architectural Decision | Chosen Implementation | Alternative Considered | Primary Rationale |
| :--- | :--- | :--- | :--- |
| **Primary Key** | UUIDv7 (16-byte time-sorted UUID) | Auto-increment `BIGSERIAL`, UUIDv4 | URL security, prevents enumeration attacks, prevents B-tree fragmentation, client-side generation capability |
| **Monetary Types** | `NUMERIC(10, 2)` (Prisma `Decimal`) | `FLOAT`, `DOUBLE`, Integer paisa | Absolute precision for INR; zero floating-point drift; aligns with accounting standards |
| **Booking State** | Hybrid: Master `BookingStatus` + 4 Orthogonal Sub-States | Monolithic 20-status Enum only | Clean timeline UX for customers while allowing independent payment, assignment, and settlement tracking |
| **Address Mutation** | Explicit snapshot columns on `Booking` table | Foreign key to `Address` alone | Editing or deleting a profile address never alters past booking legal and navigation history |
| **Catalogue Evolution** | Service & pricing snapshot columns on `Booking` | Direct FK joins to `Service` price | Catalogue price increases or changes never retroactively change historical completed invoices |
| **Payment Security** | Gateway tokenization + `last4` + masked VPA | Storing raw card PAN or CVV | Total compliance with RBI guidelines & PCI-DSS; eliminates breach liability |
| **Auditability** | Dedicated `BookingStatusHistory` & `AdminActivityLog` | Relying on `updatedAt` timestamps | Complete immutable audit trail with actor IDs, state diffs, timestamps, and reason notes |
| **Multi-City Scaling** | `CityHub` $\rightarrow$ `ServiceArea` hierarchy | Unstructured city string | Enables per-city service toggles, localized pricing, locality-level dispatch, and DB partitioning |
