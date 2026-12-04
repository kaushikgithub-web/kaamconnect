# KaamConnect — Provider Authentication & Onboarding Architecture
### Phase 3, Batch 2C-A — Technical Architecture & Design Specification

> **Document Version:** 1.0.0  
> **Status:** Architecture Design (Batch 2C-A) — Approved for Documentation Only  
> **Target Module:** `apps/api/` (Provider Identity & Onboarding Services)  
> **Consumer Clients:** `apps/web/` (Provider Onboarding Wizard & Dashboard), Future Provider Mobile Apps  
> **Regulatory Baseline:** Digital Personal Data Protection (DPDP) Act 2023, Aadhaar (Targeted Delivery of Financial and Other Subsidies, Benefits and Services) Act 2016, IT (Intermediary Guidelines and Digital Media Ethics Code) Rules 2021  
> **Initial Launch Market:** Lucknow, Uttar Pradesh, India (Trans-Gomti & Cis-Gomti Hubs)  

---

## 1. Executive Summary & Architectural Principles

KaamConnect is a hyperlocal home services marketplace launching in Lucknow, Uttar Pradesh. While customers demand fast, reliable, and upfront-priced home services, providers (skilled technicians, electricians, plumbers, carpenters, appliance technicians, and painters) require steady local earnings, transparent platform fees, instant settlements, and a trustworthy professional identity.

Unlike customer accounts where phone verification and basic profile details suffice for transaction readiness, **provider accounts involve high physical trust, financial payouts, customer home entry, and regulatory compliance**. A provider visiting a customer's residence in Lucknow carries platform brand liability, requiring strict background verification, government identity checking (KYC), skill assessment, and location fencing before being permitted to view or accept customer bookings.

### Core Architectural Principles

1. **Reusability of Core Authentication Foundation**:  
   Provider authentication directly reuses the hardened security infrastructure established in Batch 2B:
   - **Argon2id** password hashing ($m=64\text{MB}, t=3, p=4$).
   - **Dual-token JWT sessions** with 15-minute access tokens in memory and rotating `HttpOnly` refresh tokens.
   - **PostgreSQL transaction-level advisory locks** (`pg_advisory_xact_lock`) enforcing a strict rolling 24-hour limit of 5 OTP dispatches per phone number across all purposes.
   - **Constant-time cryptographic comparisons** (`crypto.timingSafeEqual`) and zero plaintext OTP logging.
   - **CSRF, Origin, and W3C Fetch Metadata defense** (`Sec-Fetch-Site`, exact Origin validation).

2. **Strict Multi-Role Separation & Privilege Escalation Prevention**:  
   The underlying `User` model can represent Customers, Providers, and Admins. However, role assignment is exclusively backend-controlled. A customer cannot elevate themselves to a provider through an API payload. Provider registration creates a dedicated `ProviderProfile` linked to the `User`. Provider access tokens explicitly embed `role: "PROVIDER"`, and all provider endpoints enforce provider role gates and verified status checks.

3. **Personal Data Minimization & Privacy Segregation**:  
   - *Public Data*: Display name, primary trade, years of experience, badge status, average rating, completed job count, verified skills, and work portfolio photos. Accessible to customers.
   - *Private Personal Data*: In accordance with DPDP Act principles, `fatherName` and `gender` are optional. `dob` is staged (Step 2 requires age declaration $\ge 18$; exact DOB is collected at Step 4 for PAN tax matching). `emergencyPhone` is optional during initial registration to minimize drop-off, but strictly mandatory before dispatch eligibility, accessible **only** to the dedicated Safety Response Team.
   - *Private Financial Data*: Bank account/IFSC, UPI ID, and tax PAN are isolated and encrypted at rest.

4. **Centralized Seven-Factor Dispatch Eligibility Invariant**:  
   Live marketplace dispatch is controlled by a single, reusable backend query predicate. A provider is eligible to receive a booking offer if and only if all 7 conditions hold:
   $$\text{Eligible} = (\text{VERIFIED}) \land (\text{ACTIVE \& Not Suspended}) \land (\text{ONLINE}) \land (\text{Approved Service}) \land (\text{Approved Area}) \land (\text{Active CityHub}) \land (\text{Emergency Contact Present})$$
   Provider-side API requests can never bypass or simulate this check.

5. **Storage-Provider-Accurate Ingestion & Two-Tier Document State Machine**:  
   Pre-signed `PUT` URLs require exact pre-declared sizes; form `POST` policies enforce size ranges `[51200, 5242880]`. The backend conducts independent `HeadObject` validation, magic byte verification, and ClamAV scanning. The technical pipeline (`UPLOAD_PENDING` $\rightarrow$ `QUARANTINED` $\rightarrow$ `SCANNING` $\rightarrow$ `CLEAN` / `REJECTED`) is decoupled from the administrative review pipeline (`CLEAN` $\rightarrow$ `ADMIN_REVIEW` $\rightarrow$ `VERIFIED` / `REJECTED`). **Only `CLEAN` documents enter the admin review queue.**

6. **Four-Way Aadhaar Privacy & Alternative Document Equality**:  
   Full 12-digit Aadhaar numbers are **never stored, logged, or indexed**. The system distinguishes between Full Aadhaar, Masked Aadhaar (`XXXX-XXXX-1234`), Uploaded Document Image (AES-256-GCM private storage), and Verification Reference Tokens. Alternative government photo IDs (Voter ID, Driving License, Passport) are fully accepted for identity and address proof.

7. **Anti-Cascade Relational Integrity, Legal Holds & Operational Retention Defaults**:  
   Hard SQL deletion of provider records is permanently prohibited. Past bookings, settlements, commission ledgers, and dispute records are protected via `onDelete: Restrict`. Account closure triggers soft deactivation (`status: INACTIVE`, `isSuspended: true`). Retention periods (7 years financial, 3 years dispute, 180 days KYC) are proposed operational defaults subject to legal counsel review, with legal holds (`isLegalHold`) overriding automated purges, and dual sign-off (Legal + DPO) required for production data destruction.

8. **Strict Admin Verification Decoupling (Batch 2D Integration Boundary)**:  
   Admin verification endpoints, reviewer authentication, and approval logic are strictly reserved for **Batch 2D**. Batch 2C will create no unauthenticated admin backdoors, no hardcoded credentials, and no self-approval pathways.

---

## 2. Multi-Role Identity Architecture

### 2.1 Relationship between User and Profiles

```
                             ┌─────────────────────────────────┐
                             │           User Model            │
                             │  (Unified Credentials & Auth)   │
                             │─────────────────────────────────│
                             │  id: UUID (PK)                  │
                             │  phone: VarChar(15) (Unique)    │
                             │  email: VarChar(255) (Optional) │
                             │  passwordHash: VarChar(255)     │
                             │  role: UserRole (Enum)          │
                             │  status: UserStatus (Enum)      │
                             │  tokenVersion: Int              │
                             └───────────────┬─────────────────┘
                                             │
                     ┌───────────────────────┴───────────────────────┐
                     │ (1-to-1 Optional)                             │ (1-to-1 Optional)
                     ▼                                               ▼
     ┌───────────────────────────────┐               ┌───────────────────────────────┐
     │     CustomerProfile Model     │               │     ProviderProfile Model     │
     │───────────────────────────────│               │───────────────────────────────│
     │  id: UUID                     │               │  id: UUID                     │
     │  userId: UUID (FK, Unique)    │               │  userId: UUID (FK, Unique)    │
     │  fullName: VarChar(120)       │               │  fullName: VarChar(120)       │
     │  preferredLanguage: String    │               │  tradeCategory: VarChar(80)   │
     │  avatarUrl: String?           │               │  verificationStatus: Enum     │
     │                               │               │  availability: Enum           │
     │                               │               │  isSuspended: Boolean         │
     └───────────────────────────────┘               └───────────────┬───────────────┘
                                                                     │
                                             ┌───────────────────────┼───────────────────────┐
                                             ▼                       ▼                       ▼
                                   ┌──────────────────┐    ┌──────────────────┐    ┌──────────────────┐
                                   │ ProviderDocument │    │ ProviderService  │    │ProviderServiceArea
                                   │ (Aadhaar, PAN)   │    │ (Approved Trades)│    │(Approved Localities)
                                   └──────────────────┘    └──────────────────┘    └──────────────────┘
```

### 2.2 Role Transition and Coexistence Rules

1. **New Provider Registration**:
   - When a user registers via `/api/v1/providers/register`, if the phone number does not exist, a new `User` is created with `role: PROVIDER` and `status: PENDING_VERIFICATION`. A `ProviderProfile` is simultaneously created with `verificationStatus: PENDING`.
2. **Existing Customer Applying to Become a Provider**:
   - If an existing customer (holding `role: CUSTOMER` with a `CustomerProfile`) wishes to register as a provider using the same verified mobile number, the system creates a linked `ProviderProfile`.
   - The user's primary `role` is updated to `PROVIDER` upon administrative verification, or dual-role claims are supported via persona-switching sessions.
   - Crucially, an untrusted client request cannot toggle roles. A customer cannot access `/api/v1/providers/*` protected endpoints without completing the verified onboarding lifecycle.
3. **Session Role Claim**:
   - JWT access tokens issued from `/api/v1/providers/*` carry `role: "PROVIDER"`. The auth middleware asserts that `req.user.role === UserRole.PROVIDER`. A customer token presented at a provider endpoint is rejected with HTTP 403 `FORBIDDEN`.

---

## 3. Provider Authentication Architecture

Provider authentication reuses the established Batch 2B endpoints and service patterns, namespaced under `/api/v1/providers/*` to maintain clean client separation:

```
[ Provider Client ]             [ Express API Gateway ]              [ PostgreSQL DB ]
        │                                  │                                 │
        │── 1. POST /providers/register ──>│                                 │
        │   (Phone, Trade, Password)       │── Advisory Lock (cleanPhone) ──>│
        │                                  │── Count OTPs in 24h (< 5) ─────>│
        │                                  │── Create User & ProviderProfile>│
        │                                  │── Insert OtpChallenge ─────────>│
        │                                  │<── Commit Transaction ──────────│
        │                                  │── Dispatch SMS OTP via Mock ───>│
        │<── 201 Created (Challenge ID) ───│                                 │
        │                                  │                                 │
        │── 2. POST /providers/verify-otp ─>│                                │
        │   (Phone, OTP)                   │── Verify HMAC-SHA256 OTP ──────>│
        │                                  │── Mark OTP consumed ───────────>│
        │                                  │── Set User.isPhoneVerified=true>│
        │                                  │── Issue 64-byte Refresh Token ──>│
        │                                  │── Generate 15m JWT Access Token │
        │<── 200 OK + Set-Cookie (RT) ─────│                                 │
        │    (Access Token in JSON body)   │                                 │
```

### 3.1 Authentication Features
- **Phone Verification**: Indian 10-digit mobile number (`^[6-9]\d{9}$`).
- **OTP Protection**: Max 5 verification attempts per challenge (5-strike policy), 60-second resend cooldown, max 3 resends per session, and atomic rolling 24-hour dispatch limit of 5 per phone number across all purposes.
- **Argon2id Credentials**: Passwords must be at least 8 characters with upper, lower, number, and special character. Verified in constant time with dummy verification on nonexistent accounts to prevent timing-based user enumeration.
- **Account Lockout**: 5 consecutive failed password attempts triggers a 15-minute progressive account lockout.
- **Session Tokens**: Access token (15-minute lifespan, stored in client memory) and refresh token (7-day or 30-day with Remember Me, delivered via secure `HttpOnly` cookie with `Path=/` and `SameSite=Lax`).
- **Token Theft Detection**: Refresh Token Rotation (RTR). Replay of a previously rotated token revokes the entire token family (`familyId`) and increments `User.tokenVersion`.

---

## 4. Hyperlocal Geography & Booking Dispatch Architecture

KaamConnect operates strictly within approved city hubs and localities. The initial launch city is **Lucknow, Uttar Pradesh, India**.

```
┌────────────────────────────────────────────────────────────────────────┐
│                        CityHub: "LUCKNOW"                              │
│              (Center Lat: 26.8467, Center Lng: 80.9462)                │
│────────────────────────────────────────────────────────────────────────│
│                                                                        │
│   ┌───────────────────────────┐      ┌───────────────────────────┐     │
│   │   ServiceArea: GOMTI_NAGAR│      │   ServiceArea: ALAMBAGH   │     │
│   │   (Pincodes: 226010)      │      │   (Pincodes: 226005)      │     │
│   └─────────────┬─────────────┘      └─────────────┬─────────────┘     │
│                 │                                  │                   │
│                 ▼                                  ▼                   │
│   ┌───────────────────────────┐      ┌───────────────────────────┐     │
│   │   ProviderServiceArea     │      │   ProviderServiceArea     │     │
│   │   (Provider A Approved)   │      │   (Provider B Approved)   │     │
│   └───────────────────────────┘      └───────────────────────────┘     │
└────────────────────────────────────────────────────────────────────────┘
```

### 4.1 Dispatch Match Invariants
A provider is eligible to receive a booking notification if and only if **all** of the following conditions evaluate to `true`:
1. `ProviderProfile.verificationStatus === VerificationStatus.VERIFIED`
2. `ProviderProfile.isSuspended === false`
3. `User.status === UserStatus.ACTIVE`
4. `ProviderProfile.availability === ProviderAvailability.ONLINE`
5. An active `ProviderService` mapping exists matching `Booking.serviceId` with `isActive = true`.
6. An active `ProviderServiceArea` mapping exists matching `Booking.serviceAreaId`.
7. The provider does not have an overlapping active booking in `IN_PROGRESS` status.

---

## 5. End-to-End Mermaid Sequence Diagrams

### 5.1 Provider Registration & OTP Verification

```mermaid
sequenceDiagram
    autonumber
    actor P as Provider (Client)
    participant API as Express API Gateway
    participant DB as PostgreSQL Database
    participant SMS as Telecom SMS Gateway

    P->>API: POST /api/v1/providers/register { phone, primaryTrade, password, termsAccepted }
    activate API
    API->>API: Validate input (Zod: 10-digit Indian phone, strong password)
    API->>DB: BEGIN TRANSACTION (SERIALIZABLE)
    API->>DB: SELECT pg_advisory_xact_lock(hashtext('otp_limit:' || phone))
    API->>DB: Count OtpChallenges in rolling 24h for phone
    alt Count >= 5
        API->>DB: ROLLBACK
        API-->>P: 429 Too Many Requests (OTP_DAILY_LIMIT_EXCEEDED)
    else Count < 5
        API->>DB: Check if phone exists in User table
        alt User exists & ACTIVE
            API->>DB: ROLLBACK
            API-->>P: 409 Conflict (PHONE_ALREADY_REGISTERED)
        else User not exists or PENDING
            API->>API: Hash password with Argon2id ($m=64MB, t=3, p=4$)
            API->>API: Generate 6-digit CSPRNG OTP & HMAC-SHA256 hash
            API->>DB: INSERT User (status: PENDING_VERIFICATION, role: PROVIDER)
            API->>DB: INSERT ProviderProfile (verificationStatus: PENDING, trade: primaryTrade)
            API->>DB: INSERT OtpChallenge (purpose: PROVIDER_REGISTRATION, attempts: 0)
            API->>DB: COMMIT TRANSACTION
            API->>SMS: sendOtp({ phone, otp, purpose: PROVIDER_REGISTRATION })
            alt SMS delivery fails
                API->>DB: DELETE OtpChallenge reservation
                API-->>P: 502 Bad Gateway (SMS_DELIVERY_FAILED)
            else SMS delivery succeeds
                API-->>P: 201 Created { userId, phone, status: "PENDING_VERIFICATION", cooldownSeconds: 60 }
            end
        end
    end
    deactivate API

    P->>API: POST /api/v1/providers/verify-otp { phone, otp, purpose: "PROVIDER_REGISTRATION" }
    activate API
    API->>DB: SELECT active OtpChallenge for phone & purpose
    alt Challenge not found or expired (> 10m)
        API-->>P: 400 Bad Request (OTP_EXPIRED / CHALLENGE_NOT_FOUND)
    else Challenge locked (attempts >= 5)
        API-->>P: 403 Forbidden (OTP_ATTEMPTS_EXCEEDED)
    else Invalid OTP
        API->>DB: UPDATE OtpChallenge SET attempts = attempts + 1
        API-->>P: 401 Unauthorized (INVALID_OTP, attemptsRemaining: N)
    else Valid OTP (crypto.timingSafeEqual match)
        API->>DB: BEGIN TRANSACTION
        API->>DB: UPDATE OtpChallenge SET isVerified = true, verifiedAt = now()
        API->>DB: UPDATE User SET status = ACTIVE, isPhoneVerified = true
        API->>DB: INSERT RefreshToken (familyId, tokenHash, expiresAt: 7d)
        API->>DB: COMMIT TRANSACTION
        API->>API: Generate 15m JWT Access Token { sub: userId, role: PROVIDER }
        API-->>P: 200 OK + Set-Cookie (__Host-kaamconnect_rt) { accessToken, user, onboardingStep: "PERSONAL_DETAILS" }
    end
    deactivate API
```

---

### 5.2 Provider Login & Refresh Token Rotation (RTR)

```mermaid
sequenceDiagram
    autonumber
    actor P as Provider (Client)
    participant API as Express API Gateway
    participant DB as PostgreSQL Database

    P->>API: POST /api/v1/providers/login { phone, password, rememberMe }
    activate API
    API->>DB: SELECT User WHERE phone = cleanPhone
    alt User not found
        API->>API: Constant-time dummy Argon2id verify (anti-enumeration)
        API-->>P: 401 Unauthorized (INVALID_CREDENTIALS)
    else Account locked (lockoutUntil > now())
        API-->>P: 429 Too Many Requests (ACCOUNT_TEMPORARILY_LOCKED)
    else User is SUSPENDED
        API-->>P: 403 Forbidden (ACCOUNT_SUSPENDED)
    else Valid User
        API->>API: Verify password with Argon2id
        alt Password Invalid
            API->>DB: UPDATE User SET failedAttempts = failedAttempts + 1
            alt failedAttempts >= 5
                API->>DB: UPDATE User SET lockoutUntil = now() + 15m
                API-->>P: 429 Too Many Requests (ACCOUNT_TEMPORARILY_LOCKED)
            else
                API-->>P: 401 Unauthorized (INVALID_CREDENTIALS)
            end
        else Password Valid
            API->>DB: UPDATE User SET failedAttempts = 0, lastLoginAt = now()
            API->>DB: INSERT RefreshToken (familyId, tokenHash, 7d/30d expiry)
            API->>API: Generate 15m JWT Access Token { sub: userId, role: PROVIDER }
            API-->>P: 200 OK + Set-Cookie (__Host-kaamconnect_rt) { accessToken, user, providerProfile }
        end
    end
    deactivate API

    Note over P,API: Silent Token Refresh (15 minutes later)
    P->>API: POST /api/v1/providers/refresh (Cookie: __Host-kaamconnect_rt)
    activate API
    API->>API: Hash cookie token with SHA-256
    API->>DB: SELECT RefreshToken WHERE tokenHash = hash
    alt Token record not found
        API-->>P: 401 Unauthorized (INVALID_REFRESH_TOKEN)
    else Token already REVOKED (Theft Replay Detected)
        API->>DB: Revoke ENTIRE familyId & increment User.tokenVersion
        API-->>P: 401 Unauthorized (REFRESH_TOKEN_THEFT_DETECTED)
    else Valid Active Token
        API->>DB: UPDATE RefreshToken SET isRevoked = true WHERE id = token.id AND isRevoked = false
        alt Count == 0 (Concurrent Race Detected)
            API->>DB: Revoke familyId & increment User.tokenVersion
            API-->>P: 401 Unauthorized (REFRESH_TOKEN_THEFT_DETECTED)
        else Count == 1 (Success)
            API->>DB: INSERT child RefreshToken (same familyId, parentTokenId)
            API->>API: Generate new 15m JWT Access Token
            API-->>P: 200 OK + Set-Cookie (New Refresh Token) { accessToken }
        end
    end
    deactivate API
```

---

### 5.3 Provider 5-Step Onboarding Workflow

```mermaid
sequenceDiagram
    autonumber
    actor P as Provider (Client)
    participant API as Express API Gateway
    participant DB as PostgreSQL Database

    Note over P,API: Step 1: Registration completed (status: REGISTERED)

    P->>API: PUT /api/v1/providers/profile/personal { fullName, fatherName, dob, gender, emergencyPhone, avatarUrl }
    activate API
    API->>API: Validate DOB (age >= 18), 10-digit emergency phone != personal phone
    API->>DB: UPDATE ProviderProfile SET personal details, onboardingStep = "SKILLS"
    API-->>P: 200 OK { nextStep: "SKILLS", progressPercent: 40 }
    deactivate API

    P->>API: PUT /api/v1/providers/profile/skills { experienceYears, dailyRate, hourlyRate, hasTools, serviceIds, skillTags }
    activate API
    API->>API: Validate rates (> 0), verify serviceIds exist in catalog
    API->>DB: BEGIN TRANSACTION
    API->>DB: UPDATE ProviderProfile SET rates, experienceYears, onboardingStep = "DOCUMENTS"
    API->>DB: UPSERT ProviderService records (isActive: false until verified)
    API->>DB: COMMIT TRANSACTION
    API-->>P: 200 OK { nextStep: "DOCUMENTS", progressPercent: 60 }
    deactivate API

    Note over P,API: Step 4: Document KYC (detailed in Section 5.4)

    P->>API: PUT /api/v1/providers/profile/location { cityHubId: "LUCKNOW", serviceAreaIds: ["GOMTI_NAGAR", "HAZRATGANJ"], workRadiusKm: 10, vehicleType }
    activate API
    API->>API: Validate cityHubId === LUCKNOW, serviceAreaIds valid
    API->>DB: BEGIN TRANSACTION
    API->>DB: UPDATE ProviderProfile SET workRadiusKm, cityHubId, onboardingStep = "REVIEW"
    API->>DB: UPSERT ProviderServiceArea records
    API->>DB: COMMIT TRANSACTION
    API-->>P: 200 OK { nextStep: "SUBMISSION", progressPercent: 90 }
    deactivate API

    P->>API: POST /api/v1/providers/onboarding/submit { declarationAccepted: true }
    activate API
    API->>DB: Verify mandatory documents exist (Aadhaar Front/Back, PAN, Selfie)
    API->>DB: UPDATE ProviderProfile SET verificationStatus = "UNDER_REVIEW", submittedAt = now()
    API-->>P: 200 OK { status: "UNDER_REVIEW", message: "Application submitted for verification." }
    deactivate API
```

---

### 5.4 KYC Document Upload & Secure Storage

```mermaid
sequenceDiagram
    autonumber
    actor P as Provider (Client)
    participant API as Express API Gateway
    participant DB as PostgreSQL Database
    participant S3 as Private Object Storage (GCS/S3)

    P->>API: POST /api/v1/providers/documents/upload-intent { documentType: "AADHAAR_CARD_FRONT", fileSizeBytes, mimeType }
    activate API
    API->>API: Verify mimeType in [image/jpeg, image/png, application/pdf]
    API->>API: Verify fileSizeBytes <= 5MB
    API->>API: Generate private object key: `kyc/providers/{providerId}/{docType}_{timestamp}_{uuid}`
    API->>S3: Generate Pre-Signed PUT URL (15m expiry, Content-Type strict)
    S3-->>API: Pre-Signed URL
    API-->>P: 200 OK { uploadUrl, objectKey, expiresInSeconds: 900 }
    deactivate API

    P->>S3: PUT [Binary file data] directly to uploadUrl
    activate S3
    S3-->>P: 200 OK (ETag returned)
    deactivate S3

    P->>API: POST /api/v1/providers/documents/confirm { documentType: "AADHAAR_CARD_FRONT", objectKey, documentNumberMasked: "XXXX-XXXX-1234" }
    activate API
    API->>S3: HeadObject(objectKey) — verify file exists, size matches, content-type
    API->>DB: INSERT ProviderDocument { providerId, documentType, documentNumberMasked, fileUrl: objectKey, verificationStatus: PENDING }
    API-->>P: 201 Created { documentId, status: "PENDING" }
    deactivate API
```

---

### 5.5 Admin Verification & Provider Activation

```mermaid
sequenceDiagram
    autonumber
    actor A as Verification Admin / Ops
    participant API as Admin API Gateway (Batch 2D)
    participant DB as PostgreSQL Database
    participant S3 as Private Object Storage
    participant SMS as Telecom SMS Gateway
    actor P as Provider (Client)

    A->>API: GET /api/v1/admin/providers/verification-queue?status=UNDER_REVIEW
    activate API
    API->>DB: Query ProviderProfiles in UNDER_REVIEW ordered by submittedAt ASC
    API-->>A: 200 OK [ ProviderApplications ]
    deactivate API

    A->>API: GET /api/v1/admin/providers/{providerId}/documents/{docId}/secure-url
    activate API
    API->>DB: Log Document Access in AdminAuditLog { adminId, docId, ip, timestamp }
    API->>S3: Generate Pre-Signed GET URL (15m TTL)
    API-->>A: 200 OK { secureViewUrl, expiresAt }
    deactivate API

    alt Admin Rejects Application
        A->>API: POST /api/v1/admin/providers/{providerId}/reject { reasonCode: "BLURRY_AADHAAR", notes: "Please re-upload front side" }
        activate API
        API->>DB: UPDATE ProviderProfile SET verificationStatus = "REJECTED", rejectionReason = notes
        API->>DB: UPDATE ProviderDocument SET verificationStatus = "REJECTED" WHERE id = docId
        API->>SMS: sendNotification(phone, "Your KaamConnect KYC requires correction. Please sign in to update.")
        API-->>A: 200 OK { status: "REJECTED" }
        deactivate API
    else Admin Approves Application
        A->>API: POST /api/v1/admin/providers/{providerId}/approve { approvedServices: [...], approvedAreas: [...] }
        activate API
        API->>DB: BEGIN TRANSACTION
        API->>DB: UPDATE ProviderProfile SET verificationStatus = "VERIFIED", verifiedAt = now()
        API->>DB: UPDATE ProviderDocument SET verificationStatus = "VERIFIED", verifiedAt = now()
        API->>DB: UPDATE ProviderService SET isActive = true WHERE serviceId IN (approvedServices)
        API->>DB: COMMIT TRANSACTION
        API->>SMS: sendNotification(phone, "Congratulations! Your KaamConnect partner account is verified. You can now go online to receive bookings.")
        API-->>A: 200 OK { status: "VERIFIED" }
        deactivate API
    end

    Note over P,API: Provider Goes Online
    P->>API: PUT /api/v1/providers/availability { availability: "ONLINE" }
    activate API
    API->>DB: Verify ProviderProfile.verificationStatus === "VERIFIED"
    alt Not verified
        API-->>P: 403 Forbidden (PROVIDER_NOT_VERIFIED)
    else Verified
        API->>DB: UPDATE ProviderProfile SET availability = "ONLINE"
        API-->>P: 200 OK { availability: "ONLINE", readyForBookings: true }
    end
    deactivate API
```
