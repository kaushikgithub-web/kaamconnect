# KaamConnect — Data Dictionary Specification

> **Document Version**: 1.0.0 (Phase 3, Batch 1A Baseline)  
> **Target Database Engine**: PostgreSQL 15+  
> **ORM Specification**: Prisma (TypeScript)  
> **Monetary Standard**: `NUMERIC(10, 2)` (Strict Decimal, Zero Floats)  
> **Temporal Standard**: `TIMESTAMPTZ` (UTC ISO-8601 with Timezone)

---

## 1. Global Enumerations (PostgreSQL Custom Types)

| Enum Name | Allowed Values | Description |
| :--- | :--- | :--- |
| `UserRole` | `CUSTOMER`, `PROVIDER`, `ADMIN`, `OPERATOR` | System access role controlling privileges. |
| `UserStatus` | `ACTIVE`, `INACTIVE`, `SUSPENDED`, `PENDING_VERIFICATION` | Account lifecycle state. |
| `VerificationStatus` | `PENDING`, `VERIFIED`, `REJECTED` | Document and KYC approval state. |
| `ProviderAvailability` | `ONLINE`, `BUSY`, `OFFLINE` | Real-time duty switch of the provider. |
| `DocumentType` | `AADHAAR_CARD`, `PAN_CARD`, `DRIVING_LICENSE`, `VOTER_ID`, `TRADE_CERTIFICATE`, `POLICE_VERIFICATION` | Permitted provider KYC upload types. |
| `AddressLabel` | `HOME`, `WORK`, `OTHER` | Customer address classification. |
| `PricingType` | `FIXED`, `QUOTE`, `DAILY_WAGE` | Service billing model. |
| `BookingStatus` | `REQUESTED`, `UNDER_REVIEW`, `PROVIDER_ASSIGNMENT_PENDING`, `PROVIDER_ASSIGNED`, `PROVIDER_ACCEPTED`, `PROVIDER_REJECTED`, `QUOTATION_PENDING`, `QUOTATION_SUBMITTED`, `QUOTATION_APPROVED`, `ON_THE_WAY`, `WORK_STARTED`, `WORK_COMPLETED`, `CUSTOMER_CONFIRMED`, `PAYMENT_PENDING`, `PAID`, `SETTLEMENT_PENDING`, `SETTLED`, `CANCELLED`, `DISPUTED`, `REFUNDED` | Canonical 20-stage booking lifecycle master enum. |
| `PaymentStatus` | `PENDING`, `PAID`, `FAILED`, `REFUNDED`, `CASH_ON_DELIVERY` | Orthogonal payment collection state. |
| `AssignmentStatus` | `UNASSIGNED`, `BROADCASTING`, `ASSIGNED`, `ACCEPTED`, `REJECTED`, `EXPIRED`, `CANCELLED` | Orthogonal provider assignment state. |
| `QuotationStatus` | `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `SUPERSEDED` | Inspection-first estimate status. |
| `SettlementStatus` | `UNSETTLED`, `READY_FOR_SETTLEMENT`, `PROCESSING`, `SETTLED`, `FAILED`, `ON_HOLD` | Provider earnings disbursement state. |
| `PaymentMethod` | `UPI`, `CARD`, `NET_BANKING`, `WALLET`, `CASH_ON_DELIVERY` | Instrument used to pay for service. |
| `CardNetwork` | `VISA`, `MASTERCARD`, `RUPAY`, `OTHER` | Credit/Debit card payment network. |
| `RefundStatus` | `NOT_APPLICABLE`, `PENDING`, `PROCESSED`, `FAILED` | State of customer refund transaction. |
| `CancellationActor` | `CUSTOMER`, `PROVIDER`, `ADMIN`, `SYSTEM` | Entity triggering booking cancellation. |
| `PhotoStage` | `BEFORE_SERVICE`, `IN_PROGRESS`, `AFTER_SERVICE`, `DEFECT_REPORT` | Booking photo classification. |
| `ComplaintCategory` | `PROVIDER_NOT_ARRIVED`, `WORK_QUALITY`, `PRICING_DISPUTE`, `BEHAVIOUR`, `BOOKING_ISSUE`, `DAMAGE_OR_LOSS`, `OTHER` | Grievance categorization. |
| `ComplaintSeverity` | `LOW`, `MEDIUM`, `HIGH`, `CRITICAL` | Ticket triage priority. |
| `ComplaintStatus` | `SUBMITTED`, `UNDER_REVIEW`, `INVESTIGATING`, `RESOLVED`, `CLOSED` | Grievance ticket lifecycle. |
| `NotificationChannel` | `IN_APP`, `SMS`, `WHATSAPP`, `PUSH`, `EMAIL` | Messaging transport mechanism. |
| `DiscountType` | `PERCENTAGE`, `FLAT_AMOUNT` | Coupon calculation logic. |
| `Currency` | `INR` | ISO currency code (fixed to Indian Rupee). |

---

## 2. Model Specifications

### 2.1 Identity & User Profiles Domain

#### 2.1.1 `User`
*Core authentication identity table for all platform actors.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Canonical unique identifier. |
| `phone` | `VARCHAR(15)` | `String` | No | None | Unique | Indian mobile number in E.164 (+91XXXXXXXXXX). |
| `email` | `VARCHAR(255)` | `String?` | Yes | None | Unique | Normalized email address. |
| `passwordHash` | `VARCHAR(255)` | `String?` | Yes | None | — | Salted Argon2id/bcrypt hash (null for OTP-only users). |
| `role` | `UserRole` | `UserRole` | No | `CUSTOMER` | — | Access role (`CUSTOMER`, `PROVIDER`, `ADMIN`, `OPERATOR`). |
| `isPhoneVerified` | `BOOLEAN` | `Boolean` | No | `false` | — | True if phone OTP verified. |
| `isEmailVerified` | `BOOLEAN` | `Boolean` | No | `false` | — | True if email confirmation link clicked. |
| `status` | `UserStatus` | `UserStatus` | No | `ACTIVE` | — | Account status. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |
| `deletedAt` | `TIMESTAMPTZ` | `DateTime?` | Yes | None | — | Soft deletion timestamp under DPDP Act. |

#### 2.1.2 `CustomerProfile`
*Extended profile for consumer accounts.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Profile primary key. |
| `userId` | `UUID` | `String` | No | None | FK, Unique | 1:1 join to `User.id` (`ON DELETE CASCADE`). |
| `fullName` | `VARCHAR(120)` | `String` | No | None | — | Customer full display name. |
| `preferredLanguage` | `VARCHAR(5)` | `String` | No | `'hi'` | — | Language code (`'hi'` for Hindi, `'en'` for English). |
| `avatarUrl` | `VARCHAR(500)` | `String?` | Yes | None | — | Profile picture URL. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.1.3 `ProviderProfile`
*Extended professional profile for skilled tradesmen and laborers.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Profile primary key. |
| `userId` | `UUID` | `String` | No | None | FK, Unique | 1:1 join to `User.id` (`ON DELETE CASCADE`). |
| `fullName` | `VARCHAR(120)` | `String` | No | None | — | Provider legal name as per government ID. |
| `tradeCategory` | `VARCHAR(80)` | `String` | No | None | — | Primary trade in English (e.g. "Plumber", "Mason"). |
| `tradeCategoryHi` | `VARCHAR(120)` | `String` | No | None | — | Primary trade in Hindi (e.g. "प्लंबर", "राजमिस्त्री"). |
| `avatarUrl` | `VARCHAR(500)` | `String?` | Yes | None | — | Professional profile photo URL. |
| `rating` | `NUMERIC(3, 2)` | `Decimal` | No | `5.00` | CHECK (0-5) | Rolling weighted customer rating. |
| `reviewsCount` | `INTEGER` | `Int` | No | `0` | CHECK (>=0) | Number of verified customer reviews received. |
| `experienceYears` | `INTEGER` | `Int` | No | `1` | CHECK (>=0) | Years of professional experience in trade. |
| `completedJobs` | `INTEGER` | `Int` | No | `0` | CHECK (>=0) | Total count of completed work orders. |
| `verificationStatus` | `VerificationStatus` | `VerificationStatus` | No | `PENDING` | — | Background and KYC verification status. |
| `availability` | `ProviderAvailability` | `ProviderAvailability` | No | `OFFLINE` | — | Live duty switch (`ONLINE`, `BUSY`, `OFFLINE`). |
| `dailyRate` | `NUMERIC(10, 2)` | `Decimal?` | Yes | None | — | Base rate for 8-hour shift work (INR). |
| `hourlyRate` | `NUMERIC(10, 2)` | `Decimal?` | Yes | None | — | Base hourly rate for overtime/short work (INR). |
| `workRadiusKm` | `INTEGER` | `Int` | No | `10` | — | Maximum dispatch service radius from base (km). |
| `maskedAadhaar` | `VARCHAR(20)` | `String?` | Yes | None | — | Masked Aadhaar number (e.g. `XXXX-XXXX-8921`). |
| `upiId` | `VARCHAR(100)` | `String?` | Yes | None | — | Provider VPA for instant payout settlements. |
| `bankAccountNumber` | `VARCHAR(50)` | `String?` | Yes | None | — | Masked/encrypted bank account for NEFT/IMPS. |
| `bankIfscCode` | `VARCHAR(15)` | `String?` | Yes | None | — | 11-character Indian Financial System Code. |
| `isSuspended` | `BOOLEAN` | `Boolean` | No | `false` | — | Flag preventing dispatch allocation. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.1.4 `ProviderDocument`
*Government identification and trade credential uploads for KYC.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Document primary key. |
| `providerId` | `UUID` | `String` | No | None | FK | Join to `ProviderProfile.id` (`ON DELETE CASCADE`). |
| `documentType` | `DocumentType` | `DocumentType` | No | None | — | Type of document uploaded. |
| `documentNumberMasked` | `VARCHAR(50)` | `String?` | Yes | None | — | Masked reference number for audit. |
| `fileUrl` | `VARCHAR(500)` | `String` | No | None | — | Secure private storage object path. |
| `verificationStatus` | `VerificationStatus` | `VerificationStatus` | No | `PENDING` | — | Verification decision for this document. |
| `rejectionReason` | `VARCHAR(255)` | `String?` | Yes | None | — | Operational remark if rejected by admin. |
| `verifiedAt` | `TIMESTAMPTZ` | `DateTime?` | Yes | None | — | Timestamp of admin sign-off. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.1.5 `Address`
*Saved customer doorstep locations.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Address primary key. |
| `userId` | `UUID` | `String` | No | None | FK | Join to `User.id` (`ON DELETE CASCADE`). |
| `serviceAreaId` | `UUID` | `String?` | Yes | None | FK | Join to `ServiceArea.id` (`ON DELETE SET NULL`). |
| `label` | `AddressLabel` | `AddressLabel` | No | `HOME` | — | Friendly label (`HOME`, `WORK`, `OTHER`). |
| `recipientName` | `VARCHAR(120)` | `String` | No | None | — | Name of person receiving service at location. |
| `recipientPhone` | `VARCHAR(15)` | `String` | No | None | — | Contact phone for delivery/technician coordination. |
| `houseNo` | `VARCHAR(100)` | `String` | No | None | — | Flat, house, apartment, or shop number. |
| `street` | `VARCHAR(200)` | `String` | No | None | — | Street, lane, road, or block name. |
| `area` | `VARCHAR(100)` | `String` | No | None | — | Locality or neighborhood (e.g. "Gomti Nagar"). |
| `landmark` | `VARCHAR(150)` | `String?` | Yes | None | — | Prominent navigation landmark. |
| `city` | `VARCHAR(80)` | `String` | No | `'Lucknow'` | — | City name. |
| `state` | `VARCHAR(80)` | `String` | No | `'Uttar Pradesh'` | — | State name. |
| `pincode` | `VARCHAR(6)` | `String` | No | None | CHECK (6 digits)| 6-digit Indian Postal Code. |
| `latitude` | `NUMERIC(9, 6)` | `Decimal?` | Yes | None | — | GPS latitude for map pins. |
| `longitude` | `NUMERIC(9, 6)` | `Decimal?` | Yes | None | — | GPS longitude for map pins. |
| `isDefault` | `BOOLEAN` | `Boolean` | No | `false` | — | Default address indicator. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.1.6 `SavedPaymentMethod`
*Tokenized customer payment instruments (zero PCI-DSS risk).*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Primary key. |
| `customerId` | `UUID` | `String` | No | None | FK | Join to `User.id` (`ON DELETE CASCADE`). |
| `methodType` | `PaymentMethod` | `PaymentMethod` | No | None | — | `CARD` or `UPI`. |
| `cardNetwork` | `CardNetwork` | `CardNetwork?`| Yes | None | — | `VISA`, `MASTERCARD`, `RUPAY`. |
| `cardholderName`| `VARCHAR(120)` | `String?` | Yes | None | — | Masked name on card. |
| `maskedNumber` | `VARCHAR(10)` | `String?` | Yes | None | — | Last 4 digits (e.g. `"4821"`). |
| `expiryMonth` | `VARCHAR(2)` | `String?` | Yes | None | — | Expiration month MM. |
| `expiryYear` | `VARCHAR(4)` | `String?` | Yes | None | — | Expiration year YYYY. |
| `upiVpaMasked` | `VARCHAR(100)` | `String?` | Yes | None | — | Masked VPA (e.g. `dr.****@oksbi`). |
| `gatewayToken` | `VARCHAR(255)` | `String` | No | None | — | Payment gateway customer/card token reference. |
| `isDefault` | `BOOLEAN` | `Boolean` | No | `false` | — | Default payment option. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

---

### 2.2 Geography & Service Catalogue Domain

#### 2.2.1 `CityHub`
*Metropolitan market hubs operated by KaamConnect.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | City hub primary key. |
| `slug` | `VARCHAR(50)` | `String` | No | None | Unique | URL slug (e.g. `'lucknow'`, `'kanpur'`). |
| `nameEn` | `VARCHAR(80)` | `String` | No | None | — | English name (e.g. "Lucknow"). |
| `nameHi` | `VARCHAR(100)` | `String` | No | None | — | Hindi name (e.g. "लखनऊ"). |
| `state` | `VARCHAR(80)` | `String` | No | `'Uttar Pradesh'`| — | Indian State name. |
| `isActive` | `BOOLEAN` | `Boolean` | No | `true` | — | Operational status flag. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.2.2 `ServiceArea`
*Hyperlocal delivery localities within a city hub.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Area primary key. |
| `cityHubId` | `UUID` | `String` | No | None | FK | Join to `CityHub.id` (`ON DELETE RESTRICT`). |
| `localityNameEn`| `VARCHAR(100)` | `String` | No | None | — | Locality name (e.g. "Gomti Nagar"). |
| `localityNameHi`| `VARCHAR(150)` | `String` | No | None | — | Locality in Hindi (e.g. "गोमती नगर"). |
| `pincode` | `VARCHAR(6)` | `String` | No | None | — | 6-digit postal PIN code (e.g. "226010"). |
| `centerLatitude`| `NUMERIC(9, 6)`| `Decimal?`| Yes | None | — | Approximate geographic center latitude. |
| `centerLongitude`|`NUMERIC(9, 6)`| `Decimal?`| Yes | None | — | Approximate geographic center longitude. |
| `isActive` | `BOOLEAN` | `Boolean` | No | `true` | — | Dispatch availability flag. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.2.3 `ProviderServiceArea`
*Junction table linking providers to their active service localities.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Junction primary key. |
| `providerId` | `UUID` | `String` | No | None | FK | Join to `ProviderProfile.id` (`ON DELETE CASCADE`). |
| `serviceAreaId` | `UUID` | `String` | No | None | FK | Join to `ServiceArea.id` (`ON DELETE CASCADE`). |
| `isPrimary` | `BOOLEAN` | `Boolean` | No | `false` | — | Provider's primary home locality. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Assignment timestamp. |

#### 2.2.4 `ServiceCategory`
*High-level trade categories in the catalogue.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Category primary key. |
| `slug` | `VARCHAR(60)` | `String` | No | None | Unique | SEO URL slug (e.g. `'plumbing'`, `'electrician'`). |
| `nameEn` | `VARCHAR(100)` | `String` | No | None | — | English title (e.g. "Plumbing"). |
| `nameHi` | `VARCHAR(150)` | `String` | No | None | — | Hindi title (e.g. "प्लंबिंग (नल व पाइप)"). |
| `iconName` | `VARCHAR(50)` | `String` | No | None | — | Lucide icon identifier (e.g. `'Wrench'`). |
| `descriptionEn`| `TEXT` | `String` | No | None | — | English trade overview. |
| `descriptionHi`| `TEXT` | `String` | No | None | — | Hindi trade overview. |
| `startingPrice` | `NUMERIC(10, 2)`| `Decimal` | No | `199.00`| — | Indicative starting rate (INR). |
| `pricingType` | `PricingType` | `PricingType` | No | `FIXED` | — | Primary billing model. |
| `unit` | `VARCHAR(50)` | `String` | No | `'inspection / fix'`| — | Rate unit string. |
| `imageUrl` | `VARCHAR(500)` | `String` | No | None | — | Category banner photograph URL. |
| `isPopular` | `BOOLEAN` | `Boolean` | No | `false` | — | Displayed in homepage popular grid. |
| `activeCount` | `INTEGER` | `Int` | No | `0` | — | Cache of active registered providers. |
| `commissionRatePercent` | `NUMERIC(5, 2)`| `Decimal` | No | `10.00`| CHECK (0-100)| Default platform take-rate (%). |
| `isActive` | `BOOLEAN` | `Boolean` | No | `true` | — | Category active toggle. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.2.5 `Service`
*Individual bookable service item within a category.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Service primary key. |
| `categoryId` | `UUID` | `String` | No | None | FK | Join to `ServiceCategory.id` (`ON DELETE RESTRICT`). |
| `slug` | `VARCHAR(100)` | `String` | No | None | Unique | URL slug (e.g. `'tap-repair-leakage'`). |
| `nameEn` | `VARCHAR(150)` | `String` | No | None | — | English service name. |
| `nameHi` | `VARCHAR(200)` | `String` | No | None | — | Hindi service name. |
| `descriptionEn`| `TEXT` | `String` | No | None | — | English scope description. |
| `descriptionHi`| `TEXT` | `String?` | Yes | None | — | Hindi scope description. |
| `price` | `NUMERIC(10, 2)`| `Decimal` | No | None | — | Standard fixed price (INR). |
| `pricingType` | `PricingType` | `PricingType` | No | `FIXED` | — | Billing model (`FIXED`, `QUOTE`, `DAILY_WAGE`). |
| `unit` | `VARCHAR(50)` | `String` | No | `'per job'` | — | Pricing unit (e.g. "per tap", "8-hr shift"). |
| `estimatedDuration` | `VARCHAR(50)` | `String` | No | `'45 mins'`| — | Estimated completion time window. |
| `isPopular` | `BOOLEAN` | `Boolean` | No | `false` | — | Featured badge flag. |
| `inspectionPrice` | `NUMERIC(10, 2)`| `Decimal?`| Yes | None | — | Diagnostic fee for QUOTE services (INR). |
| `includedItems`| `JSONB` | `Json` | No | `'[]'` | — | String array of what is included. |
| `excludedItems`| `JSONB` | `Json?` | Yes | `'[]'` | — | String array of exclusions/parts not included. |
| `additionalChargesInfoEn` | `TEXT` | `String?` | Yes | None | — | Notes on spare parts / material charges. |
| `additionalChargesInfoHi` | `TEXT` | `String?` | Yes | None | — | Hindi notes on spare parts. |
| `isActive` | `BOOLEAN` | `Boolean` | No | `true` | — | Service active toggle. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.2.6 `ProviderService`
*Provider trade skill qualification and custom rate overrides.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Junction primary key. |
| `providerId` | `UUID` | `String` | No | None | FK | Join to `ProviderProfile.id` (`ON DELETE CASCADE`). |
| `serviceId` | `UUID` | `String` | No | None | FK | Join to `Service.id` (`ON DELETE RESTRICT`). |
| `isCustomRate` | `BOOLEAN` | `Boolean` | No | `false` | — | True if provider charges non-standard rate. |
| `customDailyRate` | `NUMERIC(10, 2)` | `Decimal?` | Yes | None | — | Custom daily wage override. |
| `customHourlyRate`| `NUMERIC(10, 2)` | `Decimal?` | Yes | None | — | Custom hourly rate override. |
| `isActive` | `BOOLEAN` | `Boolean` | No | `true` | — | Skill active status. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |

---

### 2.3 Bookings & Fulfillment Domain

#### 2.3.1 `Booking`
*Core work order tracking dispatch, fulfillment, financial snapshots, and OTPs.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Canonical work order identifier. |
| `bookingReference` | `VARCHAR(30)` | `String` | No | None | Unique | Public human-readable code (e.g. `'KC-202611-89214'`). |
| `customerId` | `UUID` | `String` | No | None | FK | Join to `User.id` (`ON DELETE RESTRICT`). |
| `serviceId` | `UUID` | `String` | No | None | FK | Join to `Service.id` (`ON DELETE RESTRICT`). |
| `providerId` | `UUID` | `String?` | Yes | None | FK | Join to `ProviderProfile.id` (`ON DELETE RESTRICT`). |
| `cityHubId` | `UUID` | `String` | No | None | FK | Join to `CityHub.id` (`ON DELETE RESTRICT`). |
| `serviceAreaId` | `UUID` | `String?` | Yes | None | FK | Join to `ServiceArea.id` (`ON DELETE SET NULL`). |
| `couponId` | `UUID` | `String?` | Yes | None | FK | Join to `Coupon.id` (`ON DELETE SET NULL`). |
| `status` | `BookingStatus` | `BookingStatus` | No | `REQUESTED`| — | Primary master lifecycle status (20-state FSM). |
| `paymentStatus` | `PaymentStatus` | `PaymentStatus` | No | `PENDING` | — | Orthogonal payment collection state. |
| `assignmentStatus` | `AssignmentStatus` | `AssignmentStatus`| No | `UNASSIGNED`| — | Orthogonal dispatch matching state. |
| `quotationStatus` | `QuotationStatus` | `QuotationStatus` | No | `PENDING_APPROVAL`| — | Inspection quote state (`APPROVED`, `REJECTED`, etc.). |
| `settlementStatus` | `SettlementStatus` | `SettlementStatus`| No | `UNSETTLED`| — | Provider wallet disbursement state. |
| `serviceNameSnapshotEn` | `VARCHAR(150)` | `String` | No | None | — | Immutable frozen service title (English). |
| `serviceNameSnapshotHi` | `VARCHAR(200)` | `String?` | Yes | None | — | Immutable frozen service title (Hindi). |
| `pricingTypeSnapshot` | `PricingType` | `PricingType` | No | None | — | Frozen pricing model (`FIXED`, `QUOTE`, `DAILY_WAGE`). |
| `unitSnapshot` | `VARCHAR(50)` | `String` | No | None | — | Frozen billing unit description. |
| `scheduledDate` | `DATE` | `DateTime` | No | None | — | Target execution date. |
| `scheduledTimeSlot` | `VARCHAR(50)` | `String` | No | None | — | Arrival slot (e.g. `'09:00 AM - 11:00 AM'`). |
| `addressHouseNo` | `VARCHAR(100)` | `String` | No | None | — | Immutable address snapshot: house/flat. |
| `addressStreet` | `VARCHAR(200)` | `String` | No | None | — | Immutable address snapshot: street/road. |
| `addressArea` | `VARCHAR(100)` | `String` | No | None | — | Immutable address snapshot: locality/mohalla. |
| `addressLandmark` | `VARCHAR(150)` | `String?` | Yes | None | — | Immutable address snapshot: nearby landmark. |
| `addressCity` | `VARCHAR(80)` | `String` | No | `'Lucknow'` | — | Immutable address snapshot: city. |
| `addressState` | `VARCHAR(80)` | `String` | No | `'Uttar Pradesh'`| — | Immutable address snapshot: state. |
| `addressPincode` | `VARCHAR(6)` | `String` | No | None | — | Immutable address snapshot: 6-digit PIN code. |
| `addressLatitude` | `NUMERIC(9, 6)` | `Decimal?`| Yes | None | — | Doorstep GPS latitude coordinate. |
| `addressLongitude` | `NUMERIC(9, 6)` | `Decimal?`| Yes | None | — | Doorstep GPS longitude coordinate. |
| `baseAmount` | `NUMERIC(10, 2)`| `Decimal` | No | None | — | Base service charge / labor estimate (INR). |
| `materialCharges` | `NUMERIC(10, 2)`| `Decimal` | No | `0.00` | — | Spare parts / materials billable to client (INR). |
| `platformFee` | `NUMERIC(10, 2)`| `Decimal` | No | `29.00` | — | Fixed platform convenience charge (INR). |
| `discountAmount` | `NUMERIC(10, 2)`| `Decimal` | No | `0.00` | — | Coupon discount deduction (INR). |
| `taxAmount` | `NUMERIC(10, 2)`| `Decimal` | No | `0.00` | — | GST tax component (INR). |
| `totalAmount` | `NUMERIC(10, 2)`| `Decimal` | No | None | — | Final gross payable by customer (INR). |
| `customerNotes` | `TEXT` | `String?` | Yes | None | — | Problem description submitted by customer. |
| `customerPhone` | `VARCHAR(15)` | `String` | No | None | — | Primary contact number for doorstep execution. |
| `alternatePhone` | `VARCHAR(15)` | `String?` | Yes | None | — | Secondary phone for emergency coordination. |
| `startOtpHash` | `VARCHAR(255)` | `String` | No | None | — | Salted hash of 4-digit arrival start token. |
| `endOtpHash` | `VARCHAR(255)` | `String` | No | None | — | Salted hash of 4-digit job completion handshake token. |
| `isEmergency` | `BOOLEAN` | `Boolean` | No | `false` | — | Priority dispatch flag (30-minute SLA). |
| `dispatchedAt` | `TIMESTAMPTZ` | `DateTime?`| Yes | None | — | Timestamp when pro accepted job. |
| `startedAt` | `TIMESTAMPTZ` | `DateTime?`| Yes | None | — | Timestamp when Start OTP was verified. |
| `completedAt` | `TIMESTAMPTZ` | `DateTime?`| Yes | None | — | Timestamp when Completion OTP was verified. |
| `cancelledAt` | `TIMESTAMPTZ` | `DateTime?`| Yes | None | — | Timestamp if booking was cancelled. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Booking creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.3.2 `BookingPhoto`
*On-site damage inspection, repair proof, and completion images.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Photo primary key. |
| `bookingId` | `UUID` | `String` | No | None | FK | Join to `Booking.id` (`ON DELETE CASCADE`). |
| `uploadedByUserId`| `UUID` | `String` | No | None | FK | Join to `User.id` (`ON DELETE RESTRICT`). |
| `fileUrl` | `VARCHAR(500)` | `String` | No | None | — | Private cloud storage URL. |
| `stage` | `PhotoStage` | `PhotoStage` | No | None | — | `BEFORE_SERVICE`, `IN_PROGRESS`, `AFTER_SERVICE`, `DEFECT_REPORT`. |
| `caption` | `VARCHAR(255)` | `String?` | Yes | None | — | Context note describing the image. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Upload timestamp. |

#### 2.3.3 `BookingStatusHistory`
*Immutable, tamper-proof state transition ledger.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Ledger primary key. |
| `bookingId` | `UUID` | `String` | No | None | FK | Join to `Booking.id` (`ON DELETE CASCADE`). |
| `actorUserId` | `UUID` | `String?` | Yes | None | FK | User who triggered transition (null for system). |
| `fromStatus` | `BookingStatus` | `BookingStatus?`| Yes | None | — | Previous state. |
| `toStatus` | `BookingStatus` | `BookingStatus` | No | None | — | New state transitioned into. |
| `reasonNote` | `TEXT` | `String?` | Yes | None | — | Explanatory note or operator comment. |
| `metadata` | `JSONB` | `Json?` | Yes | None | — | Supplemental context (e.g. coordinates, IP, timer). |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Transition occurrence timestamp. |

#### 2.3.4 `ProviderAssignment`
*Auditable dispatch broadcast and provider acceptance history.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Assignment record primary key. |
| `bookingId` | `UUID` | `String` | No | None | FK | Join to `Booking.id` (`ON DELETE CASCADE`). |
| `providerId` | `UUID` | `String` | No | None | FK | Join to `ProviderProfile.id` (`ON DELETE RESTRICT`). |
| `assignmentMethod`| `VARCHAR(30)` | `String` | No | `'MANUAL_ADMIN'`| — | `'AUTO_BROADCAST'`, `'MANUAL_ADMIN'`, `'EMERGENCY'`. |
| `status` | `AssignmentStatus`| `AssignmentStatus`| No | `ASSIGNED` | — | Current state of this assignment attempt. |
| `responseTimeoutSeconds`| `INTEGER` | `Int` | No | `180` | — | Acceptance countdown timer in seconds. |
| `offeredAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Timestamp lead was broadcast to provider. |
| `respondedAt` | `TIMESTAMPTZ` | `DateTime?`| Yes | None | — | Timestamp provider accepted or declined. |
| `rejectionReason`| `VARCHAR(255)` | `String?` | Yes | None | — | Reason code if declined by provider. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |

#### 2.3.5 `Quotation`
*Diagnostic on-site estimates for high-variance renovation tasks.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Quotation primary key. |
| `quotationNumber` | `VARCHAR(30)` | `String` | No | None | Unique | Formatted code (e.g. `'QT-89214-01'`). |
| `bookingId` | `UUID` | `String` | No | None | FK | Join to `Booking.id` (`ON DELETE RESTRICT`). |
| `inspectorProviderId`| `UUID` | `String` | No | None | FK | Provider/inspector who prepared the estimate. |
| `revisionNumber` | `INTEGER` | `Int` | No | `1` | — | Iteration counter (1 for initial, 2 for revision). |
| `status` | `QuotationStatus`| `QuotationStatus`| No | `PENDING_APPROVAL`| — | Customer decision state. |
| `laborCharges` | `NUMERIC(10, 2)`| `Decimal` | No | `0.00` | — | Estimated workmanship charges (INR). |
| `materialCharges`| `NUMERIC(10, 2)`| `Decimal` | No | `0.00` | — | Estimated materials/spares cost (INR). |
| `otherCharges` | `NUMERIC(10, 2)`| `Decimal` | No | `0.00` | — | Transport, equipment, or cleanup fees (INR). |
| `totalAmount` | `NUMERIC(10, 2)`| `Decimal` | No | None | — | Gross quoted project cost (INR). |
| `validityHours` | `INTEGER` | `Int` | No | `72` | — | Quote expiration window in hours. |
| `notes` | `TEXT` | `String?` | Yes | None | — | Detailed scope breakdown and material specs. |
| `submittedAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Submission timestamp. |
| `decisionAt` | `TIMESTAMPTZ` | `DateTime?`| Yes | None | — | Timestamp customer approved or rejected. |
| `rejectionReason`| `VARCHAR(255)` | `String?` | Yes | None | — | Customer feedback if rejected. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.3.6 `QuotationItem`
*Itemized bill-of-materials and labor line items.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Item primary key. |
| `quotationId` | `UUID` | `String` | No | None | FK | Join to `Quotation.id` (`ON DELETE CASCADE`). |
| `itemDescription`| `VARCHAR(255)` | `String` | No | None | — | Line item description (e.g. "Asian Paints Royal 20L"). |
| `quantity` | `NUMERIC(8, 2)` | `Decimal` | No | `1.00` | — | Quantity measure. |
| `unit` | `VARCHAR(30)` | `String` | No | `'unit'` | — | Unit (e.g. "liters", "bags", "sq ft", "hours"). |
| `unitPrice` | `NUMERIC(10, 2)`| `Decimal` | No | None | — | Unit price in INR. |
| `totalPrice` | `NUMERIC(10, 2)`| `Decimal` | No | None | — | Line total (`quantity * unitPrice`). |
| `itemType` | `VARCHAR(20)` | `String` | No | `'LABOR'` | — | `'LABOR'`, `'MATERIAL'`, or `'MISC'`. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |

#### 2.3.7 `BookingCancellation`
*Formal audit of booking terminations and penalty assessments.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Cancellation record primary key. |
| `bookingId` | `UUID` | `String` | No | None | FK, Unique | 1:1 join to `Booking.id` (`ON DELETE RESTRICT`). |
| `cancelledByUserId`| `UUID` | `String` | No | None | FK | User who initiated cancellation. |
| `cancelledByRole` | `CancellationActor`| `CancellationActor`| No | None | — | Actor classification (`CUSTOMER`, `PROVIDER`, `ADMIN`). |
| `reason` | `VARCHAR(255)` | `String` | No | None | — | Cancellation category code. |
| `detailedNotes` | `TEXT` | `String?` | Yes | None | — | Free-text explanation. |
| `cancellationFee` | `NUMERIC(10, 2)`| `Decimal` | No | `0.00` | — | Incurred penalty fee (e.g. ₹49 if pro en route). |
| `refundStatus` | `RefundStatus` | `RefundStatus` | No | `NOT_APPLICABLE`| — | Customer refund resolution state. |
| `cancelledAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Cancellation execution timestamp. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |

---

### 2.4 Payments & Financial Ledger Domain

#### 2.4.1 `Payment`
*Financial inflow transactions (Razorpay UPI, cards, and cash collections).*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Payment primary key. |
| `paymentReference`| `VARCHAR(30)` | `String` | No | None | Unique | Public payment reference (e.g. `'PAY-202611-10023'`). |
| `bookingId` | `UUID` | `String` | No | None | FK | Join to `Booking.id` (`ON DELETE RESTRICT`). |
| `customerId` | `UUID` | `String` | No | None | FK | Join to `User.id` (`ON DELETE RESTRICT`). |
| `amount` | `NUMERIC(10, 2)`| `Decimal` | No | None | — | Transaction amount in INR. |
| `currency` | `Currency` | `Currency` | No | `INR` | — | Currency code. |
| `paymentMethod` | `PaymentMethod` | `PaymentMethod` | No | None | — | `UPI`, `CARD`, `NET_BANKING`, `CASH_ON_DELIVERY`. |
| `status` | `PaymentStatus` | `PaymentStatus` | No | `PENDING` | — | Settlement state of this payment. |
| `gatewayProvider`| `VARCHAR(50)` | `String?` | Yes | `'RAZORPAY'` | — | Gateway name (null for cash). |
| `gatewayTransactionId`|`VARCHAR(100)`| `String?` | Yes | None | Unique | External payment ID (e.g. `'pay_Np991238'`). |
| `gatewayOrderId` | `VARCHAR(100)` | `String?` | Yes | None | — | External gateway order ID (e.g. `'order_818274'`). |
| `idempotencyKey` | `VARCHAR(100)` | `String` | No | None | Unique | Unique client token preventing double charges. |
| `gatewayResponse` | `JSONB` | `Json?` | Yes | None | — | Raw verified webhook response payload. |
| `paidAt` | `TIMESTAMPTZ` | `DateTime?`| Yes | None | — | Successful capture timestamp. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.4.2 `Refund`
*Financial outflow transactions resolving cancellations or disputes.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Refund primary key. |
| `refundReference` | `VARCHAR(30)` | `String` | No | None | Unique | Public refund code (e.g. `'RFD-202611-0012'`). |
| `paymentId` | `UUID` | `String` | No | None | FK | Join to `Payment.id` (`ON DELETE RESTRICT`). |
| `bookingId` | `UUID` | `String` | No | None | FK | Join to `Booking.id` (`ON DELETE RESTRICT`). |
| `amount` | `NUMERIC(10, 2)`| `Decimal` | No | None | — | Disbursed refund amount in INR. |
| `reason` | `VARCHAR(255)` | `String` | No | None | — | Reason for issuing refund. |
| `status` | `RefundStatus` | `RefundStatus` | No | `PENDING` | — | Gateway refund state (`PROCESSED`, `FAILED`). |
| `gatewayRefundId`| `VARCHAR(100)` | `String?` | Yes | None | Unique | External gateway refund ID (e.g. `'rfnd_1928'`). |
| `idempotencyKey` | `VARCHAR(100)` | `String` | No | None | Unique | Prevents duplicate refund issuance. |
| `processedAt` | `TIMESTAMPTZ` | `DateTime?`| Yes | None | — | Timestamp gateway processed refund. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.4.3 `Commission`
*Internal platform ledger entry calculating revenue and technician take-home pay.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Commission entry primary key. |
| `bookingId` | `UUID` | `String` | No | None | FK, Unique | 1:1 join to `Booking.id` (`ON DELETE RESTRICT`). |
| `providerId` | `UUID` | `String` | No | None | FK | Join to `ProviderProfile.id` (`ON DELETE RESTRICT`). |
| `settlementId` | `UUID` | `String?` | Yes | None | FK | Join to `Settlement.id` (`ON DELETE SET NULL`). |
| `grossAmount` | `NUMERIC(10, 2)`| `Decimal` | No | None | — | Total billable task value (base + materials). |
| `commissionRate` | `NUMERIC(5, 2)` | `Decimal` | No | `10.00` | — | Platform take-rate percentage (e.g. 10%). |
| `commissionAmount`| `NUMERIC(10, 2)`| `Decimal` | No | None | — | Platform retained revenue (`gross * rate%`). |
| `platformFee` | `NUMERIC(10, 2)`| `Decimal` | No | `29.00` | — | Customer convenience fee retained 100% by platform. |
| `netProviderEarnings`| `NUMERIC(10, 2)`| `Decimal` | No | None | — | Amount payable to technician wallet (`gross - commission`). |
| `status` | `SettlementStatus`| `SettlementStatus`| No | `UNSETTLED`| — | Payout status (`UNSETTLED`, `READY`, `SETTLED`). |
| `calculatedAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Timestamp ledger was generated. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.4.4 `Settlement`
*Batch or individual disbursement of accumulated earnings to provider bank/UPI.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Settlement primary key. |
| `settlementReference`| `VARCHAR(30)` | `String` | No | None | Unique | Public payout reference (e.g. `'SET-202611-0018'`). |
| `providerId` | `UUID` | `String` | No | None | FK | Join to `ProviderProfile.id` (`ON DELETE RESTRICT`). |
| `totalAmount` | `NUMERIC(10, 2)`| `Decimal` | No | None | — | Total INR disbursed in this payout batch. |
| `commissionCount`| `INTEGER` | `Int` | No | `1` | — | Number of completed bookings included. |
| `status` | `SettlementStatus`| `SettlementStatus`| No | `PROCESSING`| — | Payout state (`PROCESSING`, `SETTLED`, `FAILED`). |
| `payoutMethod` | `VARCHAR(30)` | `String` | No | `'UPI'` | — | Instrument used (`'UPI'`, `'IMPS'`, `'NEFT'`). |
| `payoutUpiId` | `VARCHAR(100)` | `String?` | Yes | None | — | Target VPA for the transfer. |
| `payoutTransactionId`|`VARCHAR(100)`| `String?` | Yes | None | Unique | Banking UTR / Razorpay Payout transaction ID. |
| `settledAt` | `TIMESTAMPTZ` | `DateTime?`| Yes | None | — | Confirmation timestamp from payment rails. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Payout initiation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.4.5 `Coupon`
*Promotional discount codes for customer acquisitions and festive campaigns.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Coupon primary key. |
| `code` | `VARCHAR(30)` | `String` | No | None | Unique | Promo code (e.g. `'LUCKNOWFIRST50'`). |
| `title` | `VARCHAR(100)` | `String` | No | None | — | Customer display title (e.g. "₹50 Off First Booking"). |
| `description` | `VARCHAR(255)` | `String?` | Yes | None | — | Terms and conditions description. |
| `discountType` | `DiscountType` | `DiscountType` | No | `FLAT_AMOUNT`| — | `PERCENTAGE` or `FLAT_AMOUNT`. |
| `discountValue` | `NUMERIC(10, 2)`| `Decimal` | No | None | — | Discount figure (e.g. `50.00` or `15.00`%). |
| `minimumOrderAmount`| `NUMERIC(10, 2)`| `Decimal` | No | `0.00` | — | Minimum basket size required (INR). |
| `maximumDiscount`| `NUMERIC(10, 2)`| `Decimal?`| Yes | None | — | Cap for percentage discounts (INR). |
| `maxUsesPerUser` | `INTEGER` | `Int` | No | `1` | — | Usage limit per customer account. |
| `totalUsesLimit` | `INTEGER` | `Int?` | Yes | None | — | Total platform-wide redemptions allowed. |
| `currentUsesCount`| `INTEGER` | `Int` | No | `0` | — | Counter of current redemptions. |
| `validFrom` | `DATE` | `DateTime` | No | None | — | Promotion activation date. |
| `validUntil` | `DATE` | `DateTime` | No | None | — | Promotion expiration date. |
| `isActive` | `BOOLEAN` | `Boolean` | No | `true` | — | Manual activation toggle. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

---

### 2.5 Governance, Support & Experience Domain

#### 2.5.1 `Review`
*Verified customer ratings and testimonials post-fulfillment.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Review primary key. |
| `bookingId` | `UUID` | `String` | No | None | FK, Unique | 1:1 join to `Booking.id` (`ON DELETE RESTRICT`). |
| `customerId` | `UUID` | `String` | No | None | FK | Join to `User.id` (`ON DELETE RESTRICT`). |
| `providerId` | `UUID` | `String` | No | None | FK | Join to `ProviderProfile.id` (`ON DELETE RESTRICT`). |
| `serviceId` | `UUID` | `String` | No | None | FK | Join to `Service.id` (`ON DELETE RESTRICT`). |
| `rating` | `INTEGER` | `Int` | No | None | CHECK (1-5) | Star rating (1 to 5). |
| `title` | `VARCHAR(100)` | `String?` | Yes | None | — | Short review headline. |
| `comment` | `TEXT` | `String` | No | None | — | Detailed qualitative feedback. |
| `isVerified` | `BOOLEAN` | `Boolean` | No | `true` | — | Verified booking badge. |
| `isPublic` | `BOOLEAN` | `Boolean` | No | `true` | — | Public visibility toggle (can be hidden for abuse). |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Review submission timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.5.2 `Complaint`
*Customer grievance tickets and 7-day warranty dispute tracking.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Complaint primary key. |
| `ticketId` | `VARCHAR(30)` | `String` | No | None | Unique | Public grievance code (e.g. `'TCK-2026-0042'`). |
| `bookingId` | `UUID` | `String` | No | None | FK | Join to `Booking.id` (`ON DELETE RESTRICT`). |
| `customerId` | `UUID` | `String` | No | None | FK | Join to `User.id` (`ON DELETE RESTRICT`). |
| `assignedAdminId`| `UUID` | `String?` | Yes | None | FK | Admin agent investigating ticket. |
| `category` | `ComplaintCategory`| `ComplaintCategory`| No | None | — | Issue type (`WORK_QUALITY`, `BEHAVIOUR`, etc.). |
| `severity` | `ComplaintSeverity`| `ComplaintSeverity`| No | `MEDIUM` | — | `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`. |
| `status` | `ComplaintStatus` | `ComplaintStatus` | No | `SUBMITTED` | — | Ticket resolution state. |
| `description` | `TEXT` | `String` | No | None | — | Detailed grievance explanation from customer. |
| `resolutionNotes`| `TEXT` | `String?` | Yes | None | — | Official resolution summary from operator. |
| `resolvedAt` | `TIMESTAMPTZ` | `DateTime?`| Yes | None | — | Resolution timestamp. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Ticket creation timestamp. |
| `updatedAt` | `TIMESTAMPTZ` | `DateTime` | No | Auto | — | Last update timestamp. |

#### 2.5.3 `Notification`
*Multi-channel customer and provider communications.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Notification primary key. |
| `userId` | `UUID` | `String` | No | None | FK | Recipient `User.id` (`ON DELETE CASCADE`). |
| `bookingId` | `UUID` | `String?` | Yes | None | FK | Associated `Booking.id` (`ON DELETE SET NULL`). |
| `channel` | `NotificationChannel`| `NotificationChannel`| No | `IN_APP` | — | Transport (`IN_APP`, `SMS`, `WHATSAPP`, `PUSH`). |
| `title` | `VARCHAR(150)` | `String` | No | None | — | Alert headline. |
| `body` | `TEXT` | `String` | No | None | — | Notification body content. |
| `actionUrl` | `VARCHAR(255)` | `String?` | Yes | None | — | Deep link URL (e.g. `'/bookings/KC-89214'`). |
| `isRead` | `BOOLEAN` | `Boolean` | No | `false` | — | Read acknowledgement flag. |
| `readAt` | `TIMESTAMPTZ` | `DateTime?`| Yes | None | — | Timestamp user opened message. |
| `sentAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Dispatch timestamp. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Record creation timestamp. |

#### 2.5.4 `AdminActivityLog`
*Tamper-proof administrative security and operational audit trail.*

| Column | PostgreSQL Type | Prisma Type | Nullable | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `UUID` | `String` | No | UUIDv7 | PK | Log entry primary key. |
| `adminUserId` | `UUID` | `String` | No | None | FK | Join to `User.id` (`ON DELETE RESTRICT`). |
| `actionType` | `VARCHAR(80)` | `String` | No | None | — | Identifier (e.g. `'REASSIGN_PROVIDER'`, `'APPROVE_KYC'`). |
| `targetEntityType`|`VARCHAR(50)` | `String` | No | None | — | Target table (e.g. `'Booking'`, `'ProviderProfile'`). |
| `targetEntityId` | `UUID` | `String` | No | None | — | Primary key of affected record. |
| `description` | `TEXT` | `String` | No | None | — | Human-readable audit narrative. |
| `ipAddress` | `VARCHAR(45)` | `String?` | Yes | None | — | Originating IPv4 or IPv6 address. |
| `diffSnapshot` | `JSONB` | `Json?` | Yes | None | — | Pre-action and post-action delta JSON. |
| `createdAt` | `TIMESTAMPTZ` | `DateTime` | No | `NOW()` | — | Audit event occurrence timestamp. |
