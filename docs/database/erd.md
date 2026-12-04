# KaamConnect — Entity Relationship Diagram (ERD)

> **Document Version**: 1.0.0 (Phase 3, Batch 1A Baseline)  
> **Schema Format**: Normalized PostgreSQL 15+ (Prisma ORM Compliant)  
> **Notation**: Crow's Foot ERD (Mermaid) with Explicit Cardinality Constraints

---

## 1. Complete Marketplace Entity Relationship Diagram

```mermaid
erDiagram
    %% ==========================================
    %% 1. USERS & PROFILES DOMAIN
    %% ==========================================
    User ||--o| CustomerProfile : "has 1:1"
    User ||--o| ProviderProfile : "has 1:1"
    User ||--o{ Address : "saves 1:N"
    User ||--o{ SavedPaymentMethod : "saves 1:N"
    User ||--o{ Notification : "receives 1:N"
    User ||--o{ AdminActivityLog : "performs 1:N (as admin)"
    ProviderProfile ||--o{ ProviderDocument : "uploads 1:N"
    ProviderProfile ||--o{ ProviderService : "offers 1:N"
    ProviderProfile ||--o{ ProviderServiceArea : "serves 1:N"
    ProviderProfile ||--o{ ProviderAssignment : "receives 1:N"
    ProviderProfile ||--o{ Settlement : "receives 1:N"

    %% ==========================================
    %% 2. GEOGRAPHY & SERVICE CATALOGUE DOMAIN
    %% ==========================================
    CityHub ||--o{ ServiceArea : "contains 1:N"
    CityHub ||--o{ Booking : "originates in 1:N"
    ServiceArea ||--o{ Address : "locates 1:N"
    ServiceArea ||--o{ ProviderServiceArea : "covers 1:N"
    ServiceArea ||--o{ Booking : "delivers to 1:N"
    ServiceCategory ||--o{ Service : "categorizes 1:N"
    Service ||--o{ ProviderService : "skilled in 1:N"
    Service ||--o{ Booking : "booked in 1:N"

    %% ==========================================
    %% 3. BOOKINGS & FULFILLMENT DOMAIN
    %% ==========================================
    User ||--o{ Booking : "creates 1:N (as customer)"
    ProviderProfile ||--o{ Booking : "executes 1:N (as assigned pro)"
    Booking ||--o{ BookingPhoto : "attaches 1:N"
    Booking ||--o{ BookingStatusHistory : "logs 1:N"
    Booking ||--o{ ProviderAssignment : "audits 1:N"
    Booking ||--o{ Quotation : "estimates 1:N"
    Booking ||--o| BookingCancellation : "cancels via 1:1"
    Booking ||--o{ Payment : "settles via 1:N"
    Booking ||--o| Commission : "generates 1:1"
    Booking ||--o| Review : "receives 1:1"
    Booking ||--o{ Complaint : "raises 1:N"
    Quotation ||--o{ QuotationItem : "itemizes 1:N"

    %% ==========================================
    %% 4. PAYMENTS & FINANCIAL LEDGER DOMAIN
    %% ==========================================
    Coupon ||--o{ Booking : "applies discount to 1:N"
    Payment ||--o{ Refund : "refunds against 1:N"
    Commission ||--o| Settlement : "included in 0..1:1"

    %% ==========================================
    %% ENTITY DEFINITIONS & ATTRIBUTES
    %% ==========================================
    User {
        uuid id PK
        string phone UK
        string email UK
        string passwordHash
        enum role
        boolean isPhoneVerified
        boolean isEmailVerified
        enum status
        timestamptz createdAt
        timestamptz updatedAt
        timestamptz deletedAt
    }

    CustomerProfile {
        uuid id PK
        uuid userId FK,UK
        string fullName
        string preferredLanguage
        string avatarUrl
        timestamptz createdAt
        timestamptz updatedAt
    }

    ProviderProfile {
        uuid id PK
        uuid userId FK,UK
        string fullName
        string tradeCategory
        string tradeCategoryHi
        string avatarUrl
        decimal rating
        int reviewsCount
        int experienceYears
        int completedJobs
        enum verificationStatus
        enum availability
        decimal dailyRate
        decimal hourlyRate
        int workRadiusKm
        string maskedAadhaar
        string upiId
        boolean isSuspended
        timestamptz createdAt
        timestamptz updatedAt
    }

    ProviderDocument {
        uuid id PK
        uuid providerId FK
        enum documentType
        string documentNumberMasked
        string fileUrl
        enum verificationStatus
        string rejectionReason
        timestamptz verifiedAt
        timestamptz createdAt
        timestamptz updatedAt
    }

    Address {
        uuid id PK
        uuid userId FK
        uuid serviceAreaId FK
        enum label
        string recipientName
        string recipientPhone
        string houseNo
        string street
        string area
        string landmark
        string city
        string state
        string pincode
        decimal latitude
        decimal longitude
        boolean isDefault
        timestamptz createdAt
        timestamptz updatedAt
    }

    CityHub {
        uuid id PK
        string slug UK
        string nameEn
        string nameHi
        string state
        boolean isActive
        timestamptz createdAt
        timestamptz updatedAt
    }

    ServiceArea {
        uuid id PK
        uuid cityHubId FK
        string localityNameEn
        string localityNameHi
        string pincode
        decimal centerLatitude
        decimal centerLongitude
        boolean isActive
        timestamptz createdAt
        timestamptz updatedAt
    }

    ProviderServiceArea {
        uuid id PK
        uuid providerId FK
        uuid serviceAreaId FK
        boolean isPrimary
        timestamptz createdAt
    }

    ServiceCategory {
        uuid id PK
        string slug UK
        string nameEn
        string nameHi
        string iconName
        string descriptionEn
        string descriptionHi
        decimal startingPrice
        enum pricingType
        string unit
        string imageUrl
        boolean isPopular
        int activeCount
        boolean isActive
        timestamptz createdAt
        timestamptz updatedAt
    }

    Service {
        uuid id PK
        uuid categoryId FK
        string slug UK
        string nameEn
        string nameHi
        string descriptionEn
        string descriptionHi
        decimal price
        enum pricingType
        string unit
        string estimatedDuration
        boolean isPopular
        decimal inspectionPrice
        jsonb includedItems
        jsonb excludedItems
        string additionalChargesInfoEn
        string additionalChargesInfoHi
        boolean isActive
        timestamptz createdAt
        timestamptz updatedAt
    }

    ProviderService {
        uuid id PK
        uuid providerId FK
        uuid serviceId FK
        boolean isCustomRate
        decimal customDailyRate
        decimal customHourlyRate
        boolean isActive
        timestamptz createdAt
    }

    Booking {
        uuid id PK
        string bookingReference UK
        uuid customerId FK
        uuid serviceId FK
        uuid providerId FK
        uuid cityHubId FK
        uuid serviceAreaId FK
        uuid couponId FK
        enum status
        enum paymentStatus
        enum assignmentStatus
        enum quotationStatus
        enum settlementStatus
        enum pricingTypeSnapshot
        string serviceNameSnapshotEn
        string serviceNameSnapshotHi
        string unitSnapshot
        date scheduledDate
        string scheduledTimeSlot
        string addressHouseNo
        string addressStreet
        string addressArea
        string addressLandmark
        string addressCity
        string addressState
        string addressPincode
        decimal addressLatitude
        decimal addressLongitude
        decimal baseAmount
        decimal materialCharges
        decimal platformFee
        decimal discountAmount
        decimal taxAmount
        decimal totalAmount
        string customerNotes
        string customerPhone
        string alternatePhone
        string startOtpHash
        string endOtpHash
        boolean isEmergency
        timestamptz dispatchedAt
        timestamptz startedAt
        timestamptz completedAt
        timestamptz cancelledAt
        timestamptz createdAt
        timestamptz updatedAt
    }

    BookingPhoto {
        uuid id PK
        uuid bookingId FK
        uuid uploadedByUserId FK
        string fileUrl
        enum stage
        string caption
        timestamptz createdAt
    }

    BookingStatusHistory {
        uuid id PK
        uuid bookingId FK
        uuid actorUserId FK
        enum fromStatus
        enum toStatus
        string reasonNote
        jsonb metadata
        timestamptz createdAt
    }

    ProviderAssignment {
        uuid id PK
        uuid bookingId FK
        uuid providerId FK
        enum assignmentMethod
        enum status
        int responseTimeoutSeconds
        timestamptz offeredAt
        timestamptz respondedAt
        string rejectionReason
        timestamptz createdAt
    }

    Quotation {
        uuid id PK
        string quotationNumber UK
        uuid bookingId FK
        uuid inspectorProviderId FK
        int revisionNumber
        enum status
        decimal laborCharges
        decimal materialCharges
        decimal otherCharges
        decimal totalAmount
        int validityHours
        string notes
        timestamptz submittedAt
        timestamptz decisionAt
        string rejectionReason
        timestamptz createdAt
        timestamptz updatedAt
    }

    QuotationItem {
        uuid id PK
        uuid quotationId FK
        string itemDescription
        decimal quantity
        string unit
        decimal unitPrice
        decimal totalPrice
        enum itemType
        timestamptz createdAt
    }

    BookingCancellation {
        uuid id PK
        uuid bookingId FK,UK
        uuid cancelledByUserId FK
        enum cancelledByRole
        string reason
        string detailedNotes
        decimal cancellationFee
        enum refundStatus
        timestamptz cancelledAt
        timestamptz createdAt
    }

    Payment {
        uuid id PK
        string paymentReference UK
        uuid bookingId FK
        uuid customerId FK
        decimal amount
        enum currency
        enum paymentMethod
        enum status
        string gatewayProvider
        string gatewayTransactionId UK
        string gatewayOrderId
        string idempotencyKey UK
        jsonb gatewayResponse
        timestamptz paidAt
        timestamptz createdAt
        timestamptz updatedAt
    }

    Refund {
        uuid id PK
        string refundReference UK
        uuid paymentId FK
        uuid bookingId FK
        decimal amount
        string reason
        enum status
        string gatewayRefundId UK
        string idempotencyKey UK
        timestamptz processedAt
        timestamptz createdAt
        timestamptz updatedAt
    }

    Commission {
        uuid id PK
        uuid bookingId FK,UK
        uuid providerId FK
        uuid settlementId FK
        decimal grossAmount
        decimal commissionRate
        decimal commissionAmount
        decimal platformFee
        decimal netProviderEarnings
        enum status
        timestamptz calculatedAt
        timestamptz createdAt
        timestamptz updatedAt
    }

    Settlement {
        uuid id PK
        string settlementReference UK
        uuid providerId FK
        decimal totalAmount
        int commissionCount
        enum status
        string payoutMethod
        string payoutUpiId
        string payoutTransactionId UK
        timestamptz settledAt
        timestamptz createdAt
        timestamptz updatedAt
    }

    Coupon {
        uuid id PK
        string code UK
        string title
        string description
        enum discountType
        decimal discountValue
        decimal minimumOrderAmount
        decimal maximumDiscount
        int maxUsesPerUser
        int totalUsesLimit
        int currentUsesCount
        date validFrom
        date validUntil
        boolean isActive
        timestamptz createdAt
        timestamptz updatedAt
    }

    Review {
        uuid id PK
        uuid bookingId FK,UK
        uuid customerId FK
        uuid providerId FK
        uuid serviceId FK
        int rating
        string title
        string comment
        boolean isVerified
        boolean isPublic
        timestamptz createdAt
        timestamptz updatedAt
    }

    Complaint {
        uuid id PK
        string ticketId UK
        uuid bookingId FK
        uuid customerId FK
        uuid assignedAdminId FK
        enum category
        enum severity
        enum status
        string description
        string resolutionNotes
        timestamptz resolvedAt
        timestamptz createdAt
        timestamptz updatedAt
    }

    Notification {
        uuid id PK
        uuid userId FK
        uuid bookingId FK
        enum channel
        string title
        string body
        string actionUrl
        boolean isRead
        timestamptz readAt
        timestamptz sentAt
        timestamptz createdAt
    }

    AdminActivityLog {
        uuid id PK
        uuid adminUserId FK
        string actionType
        string targetEntityType
        uuid targetEntityId
        string description
        string ipAddress
        jsonb diffSnapshot
        timestamptz createdAt
    }

    SavedPaymentMethod {
        uuid id PK
        uuid customerId FK
        enum methodType
        enum cardNetwork
        string cardholderName
        string maskedNumber
        string expiryMonth
        string expiryYear
        string upiVpaMasked
        string gatewayToken
        boolean isDefault
        timestamptz createdAt
        timestamptz updatedAt
    }
```

---

## 2. Comprehensive Relationship & Cardinality Matrix

The following matrix documents each relationship, the exact cardinality, foreign key constraints, and business intent:

| Parent Entity | Child Entity | Cardinality | Foreign Key Column | Constraint / Action | Business Intent |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `User` | `CustomerProfile` | `1 : 0..1` | `CustomerProfile.userId` | `ON DELETE CASCADE` | 1-to-1 profile extension for customers. |
| `User` | `ProviderProfile` | `1 : 0..1` | `ProviderProfile.userId` | `ON DELETE CASCADE` | 1-to-1 profile extension for providers/tradesmen. |
| `User` | `Address` | `1 : 0..N` | `Address.userId` | `ON DELETE CASCADE` | Saved customer addresses (Home, Work, etc.). |
| `User` | `SavedPaymentMethod` | `1 : 0..N` | `SavedPaymentMethod.customerId`| `ON DELETE CASCADE` | Tokenized cards/UPI VPAs saved for repeat checkout. |
| `User` | `Booking` | `1 : 0..N` | `Booking.customerId` | `ON DELETE RESTRICT` | Customer booking history. Deleting user forbidden if bookings exist. |
| `User` | `Notification` | `1 : 0..N` | `Notification.userId` | `ON DELETE CASCADE` | Notifications delivered to customers, providers, or admins. |
| `User` | `AdminActivityLog`| `1 : 0..N` | `AdminActivityLog.adminUserId` | `ON DELETE RESTRICT` | Audit log of actions taken by administrators. |
| `ProviderProfile` | `ProviderDocument` | `1 : 0..N` | `ProviderDocument.providerId` | `ON DELETE CASCADE` | Aadhaar, ITI diploma, police verification files. |
| `ProviderProfile` | `ProviderService` | `1 : 0..N` | `ProviderService.providerId` | `ON DELETE CASCADE` | Trade skills and verified service types of the pro. |
| `ProviderProfile` | `ProviderServiceArea`| `1 : 0..N` | `ProviderServiceArea.providerId`| `ON DELETE CASCADE` | Localities covered by the provider in a city. |
| `ProviderProfile` | `ProviderAssignment`| `1 : 0..N` | `ProviderAssignment.providerId` | `ON DELETE RESTRICT` | Dispatch requests offered to this technician. |
| `ProviderProfile` | `Booking` | `1 : 0..N` | `Booking.providerId` | `ON DELETE RESTRICT` | Active and historical jobs completed by provider. |
| `ProviderProfile` | `Settlement` | `1 : 0..N` | `Settlement.providerId` | `ON DELETE RESTRICT` | Financial payout batches to the technician's UPI/bank. |
| `CityHub` | `ServiceArea` | `1 : 1..N` | `ServiceArea.cityHubId` | `ON DELETE RESTRICT` | Neighborhoods / PIN codes within a city (e.g. Lucknow). |
| `CityHub` | `Booking` | `1 : 0..N` | `Booking.cityHubId` | `ON DELETE RESTRICT` | City hub where the booking occurred (for reporting/partitioning). |
| `ServiceArea` | `ProviderServiceArea`| `1 : 0..N` | `ProviderServiceArea.serviceAreaId` | `ON DELETE CASCADE` | M:N link associating providers with delivery zones. |
| `ServiceArea` | `Booking` | `1 : 0..N` | `Booking.serviceAreaId` | `ON DELETE RESTRICT` | Pincode/locality of the customer doorstep. |
| `ServiceCategory`| `Service` | `1 : 1..N` | `Service.categoryId` | `ON DELETE RESTRICT` | Services grouped under category (Plumbing, Electrical, etc.). |
| `Service` | `ProviderService` | `1 : 0..N` | `ProviderService.serviceId` | `ON DELETE RESTRICT` | Junction establishing provider skill qualifications. |
| `Service` | `Booking` | `1 : 0..N` | `Booking.serviceId` | `ON DELETE RESTRICT` | Catalog service requested. |
| `Booking` | `BookingPhoto` | `1 : 0..N` | `BookingPhoto.bookingId` | `ON DELETE CASCADE` | Pre-service damage photos and post-service proofs. |
| `Booking` | `BookingStatusHistory`| `1 : 1..N`| `BookingStatusHistory.bookingId`| `ON DELETE CASCADE` | Immutable chronological status transition log. |
| `Booking` | `ProviderAssignment`| `1 : 0..N` | `ProviderAssignment.bookingId` | `ON DELETE CASCADE` | Sequential broadcast and dispatch attempts. |
| `Booking` | `Quotation` | `1 : 0..N` | `Quotation.bookingId` | `ON DELETE RESTRICT` | Estimates submitted for inspection-first work. |
| `Booking` | `BookingCancellation`| `1 : 0..1` | `BookingCancellation.bookingId` | `ON DELETE RESTRICT` | Audit record of cancellation reasons and fees. |
| `Booking` | `Payment` | `1 : 0..N` | `Payment.bookingId` | `ON DELETE RESTRICT` | Online payments or cash receipts for this job. |
| `Booking` | `Commission` | `1 : 0..1` | `Commission.bookingId` | `ON DELETE RESTRICT` | Financial ledger splitting platform fee & pro wage. |
| `Booking` | `Review` | `1 : 0..1` | `Review.bookingId` | `ON DELETE RESTRICT` | Customer rating & review left after completion. |
| `Booking` | `Complaint` | `1 : 0..N` | `Complaint.bookingId` | `ON DELETE RESTRICT` | Grievance tickets lodged against the job. |
| `Quotation` | `QuotationItem` | `1 : 1..N` | `QuotationItem.quotationId` | `ON DELETE CASCADE` | Itemized labor and material line items. |
| `Payment` | `Refund` | `1 : 0..N` | `Refund.paymentId` | `ON DELETE RESTRICT` | Full or partial refund transactions. |
| `Commission` | `Settlement` | `0..1 : 1` | `Commission.settlementId` | `ON DELETE SET NULL` | Batch payout grouping multiple earned commissions. |
| `Coupon` | `Booking` | `1 : 0..N` | `Booking.couponId` | `ON DELETE RESTRICT` | Promotional discount applied to booking. |
