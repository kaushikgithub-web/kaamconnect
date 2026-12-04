# KaamConnect — Authentication & Authorization Architecture
### Phase 3, Batch 2A — Technical Design Specification

> **Document Version:** 1.0.0  
> **Status:** Architecture Design (Batch 2A) — Awaiting Implementation Approval  
> **Target Module:** `apps/api/` (Backend Authentication Service)  
> **Consumer Clients:** `apps/web/` (Next.js Customer/Provider/Admin Portal), Future Mobile Apps  
> **Security Baseline:** OWASP ASVS v4.0 Level 2, DPDP Act 2023, RBI Digital Security Framework  

---

## 1. Executive Summary & Architectural Principles

KaamConnect is an on-demand hyperlocal home services marketplace launched in Lucknow, Uttar Pradesh. The platform coordinates three primary user personas: **Customers** (homeowners and tenants hiring technicians), **Providers** (skilled blue-collar technicians, mistris, and laborers), and **Administrators / Operators** (platform operations, dispute arbiters, and verification officers).

The Authentication and Authorization system is designed around the following foundational security and operational principles:

1. **Zero Trust & Defense in Depth**: Every API request arriving at `apps/api/` must establish cryptographic proof of identity and undergo granular permission validation. No implicit trust is granted based on internal networks, caller origins, or previous interactions.
2. **Stateless Verification with Stateful Revocation**: Short-lived, digitally signed JSON Web Tokens (JWT) enable high-throughput, horizontally scalable stateless verification across API endpoints, while stateful refresh tokens backed by PostgreSQL allow immediate session invalidation, theft detection, and global revocation.
3. **Mobile-First Identity (India Market Context)**: In accordance with Indian consumer behavior, the primary user identifier is the 10-digit Indian mobile number (`+91 [6-9]\d{9}`). Authentication supports both **Password-based** and **SMS OTP-based** entry points, backed by hardened cryptographic protections against brute-force guessing and offline rainbow-table cracking.
4. **Argon2id for Password Protection**: All passwords are encrypted using **Argon2id**, the winner of the Password Hashing Competition (PHC) and recommended standard by OWASP and IETF RFC 9106, offering superior defense against both GPU and ASIC-based offline attacks.
5. **Decoupled Architecture & Strict Monorepo Preservation**: Authentication services are built cleanly inside `apps/api/src/` without mutating existing approved frontend booking workflows, maintaining backward-compatible response envelopes and clear migration paths.

---

## 2. Actor Personas & Role Definitions

KaamConnect supports three canonical roles (defined in the database as `UserRole`):

```
                                ┌───────────────────────────┐
                                │      KaamConnect User     │
                                │   (Identity & Credentials)│
                                └─────────────┬─────────────┘
                                              │
                     ┌────────────────────────┼────────────────────────┐
                     │                        │                        │
                     ▼                        ▼                        ▼
           ┌───────────────────┐    ┌───────────────────┐    ┌───────────────────┐
           │     CUSTOMER      │    │     PROVIDER      │    │       ADMIN       │
           │  (Home Services)  │    │ (Skilled Trades)  │    │  (Ops & Support)  │
           └─────────┬─────────┘    └─────────┬─────────┘    └─────────┬─────────┘
                     │                        │                        │
                     ▼                        ▼                        ▼
           ┌───────────────────┐    ┌───────────────────┐    ┌───────────────────┐
           │  CustomerProfile  │    │  ProviderProfile  │    │ AdminActivityLog  │
           │ (Preferences, Lang│    │ (KYC, Trade, Bank,│    │ (Audited Actions, │
           │  Saved Addresses) │    │  Service Areas)   │    │  Role Operations) │
           └───────────────────┘    └───────────────────┘    └───────────────────┘
```

### 2.1 The CUSTOMER Persona
- **Identifier**: 10-digit Indian mobile phone (`User.phone`), optional verified email (`User.email`).
- **Profile**: 1-to-1 link to `CustomerProfile` (`fullName`, `preferredLanguage`, `avatarUrl`).
- **Authentication**: Phone + Password OR Phone + SMS OTP (Passwordless).
- **Scope**: Can book services, view own bookings/invoices, manage saved addresses, save payment tokens, post reviews for completed jobs, and register complaints.

### 2.2 The PROVIDER Persona
- **Identifier**: 10-digit Indian mobile phone, mandatory bank/UPI payout details, government ID numbers (Aadhaar, PAN).
- **Profile**: 1-to-1 link to `ProviderProfile` (`tradeCategory`, `dailyRate`, `hourlyRate`, `workRadiusKm`, `verificationStatus`, `availability`).
- **Authentication**: Phone + Password OR Phone + SMS OTP. Must pass administrative KYC verification (`verificationStatus = VERIFIED`) to accept broadcasts or go `ONLINE`.
- **Scope**: Can view dispatched job broadcasts in assigned service areas, accept/reject assignments, inspect jobs and submit itemized quotations, verify customer start/end OTPs, and track wallet earnings and payout settlements.

### 2.3 The ADMIN Persona
- **Identifier**: Verified corporate email or administrative mobile number.
- **Profile**: Internal operators, verification managers, and platform owners.
- **Authentication**: Email/Phone + Strong Password (minimum 12 characters, complexity required). Future roadmap integrates Time-based One-Time Password (TOTP) hardware/software MFA.
- **Scope**: Full operational oversight over catalog, users, verification queues, pricing overrides, dispute resolution, settlements, and system configuration. Every mutation produces an immutable record in `AdminActivityLog`.

---

## 3. Cryptographic Primitives & Password Hashing

### 3.1 Password Hashing Strategy: Argon2id
In strict adherence to OWASP Password Storage Cheat Sheet and RFC 9106, KaamConnect utilizes **Argon2id** (a hybrid of Argon2d and Argon2i, combining resistance against side-channel cache timing attacks and GPU-powered cracking).

#### Cryptographic Parameters:
- **Type**: `Argon2id` (v=19)
- **Memory Cost ($m$)**: `65,536 KiB` ($64\text{ MB}$)
- **Time Cost / Iterations ($t$)**: `3` iterations
- **Parallelism ($p$)**: `4` threads
- **Salt Length**: `16` bytes (generated using cryptographically secure random bytes via `crypto.randomBytes(16)`)
- **Key Output Length**: `32` bytes ($256\text{ bits}$)
- **Hash Encoding**: Standard Modular Crypt Format (MCF):
  ```text
  $argon2id$v=19$m=65536,t=3,p=4$<salt-base64>$<hash-base64>
  ```

#### Password Complexity Policy:
- Minimum length: 8 characters for Customers and Providers; 12 characters for Admin.
- Maximum length: 128 characters (mitigates DoS via expensive hash computation on huge inputs).
- Must contain at least one uppercase letter, one lowercase letter, one digit, and one special symbol (`[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]`).

---

## 4. Token Architecture & Session Management

KaamConnect employs a dual-token authentication pattern combining **stateless JWT access tokens** with **stateful rotating refresh tokens**.

```
                ┌────────────────────────────────────────────────────────┐
                │                 Dual-Token Architecture                │
                └───────────────────────────┬────────────────────────────┘
                                            │
                ┌───────────────────────────┴────────────────────────────┐
                │                                                        │
                ▼                                                        ▼
    ┌───────────────────────┐                                ┌───────────────────────┐
    │  Short-Lived Access   │                                │  Long-Lived Refresh   │
    │      Token (JWT)      │                                │     Token (Opaque)    │
    ├───────────────────────┤                                ├───────────────────────┤
    │ • Lifetime: 15 mins   │                                │ • Lifetime: 7–30 days │
    │ • Stateless payload   │                                │ • 64-byte CSPRNG hex  │
    │ • Cryptographically  │                                │ • Stored as SHA-256   │
    │   signed (HS256/RS256)│                                │   hash in PostgreSQL  │
    │ • Transport: Bearer   │                                │ • Transport: httpOnly │
    │   header or Secure    │                                │   SameSite=Lax Cookie │
    │   Cookie              │                                │ • Bound to TokenFamily│
    └───────────────────────┘                                └───────────────────────┘
```

### 4.1 Short-Lived Access Token (JWT)
- **Format**: JSON Web Token (RFC 7519).
- **Signing Algorithm**: `HS256` (HMAC with SHA-256) using a 256-bit high-entropy secret (`JWT_ACCESS_SECRET`) for Phase 3, designed with an upgrade path to asymmetric `RS256` (RSA-SHA256) for multi-service microservice expansion.
- **Expiration Time ($t_{\text{exp}}$)**: **15 minutes** (`900` seconds).
- **Payload Claims Structure**:
  ```json
  {
    "sub": "018f6c42-8921-789a-b456-7890abcdef12",
    "role": "CUSTOMER",
    "status": "ACTIVE",
    "phone": "9811122334",
    "sessionId": "018f6c42-8921-789a-b456-9999abcdef34",
    "tokenVersion": 1,
    "iat": 1794900000,
    "exp": 1794900900,
    "iss": "kaamconnect-auth-service",
    "aud": "kaamconnect-api"
  }
  ```
- **Validation Rules**:
  1. Valid signature check using server secret.
  2. Not expired (`now < exp`).
  3. Valid issuer and audience claims.
  4. User `status` check (if token status indicates `SUSPENDED`, immediate 403 rejection).

### 4.2 Long-Lived Refresh Token & Token Family Rotation (RTR)
- **Token Format**: 64-byte high-entropy string generated via `crypto.randomBytes(64).toString('hex')`.
- **Storage Strategy**:
  - Raw token is sent to the client **only once** upon generation.
  - The database **NEVER stores the raw token**. The database stores `tokenHash = SHA256(rawToken)`.
- **Expiration Time**: 7 days for standard sessions; 30 days if "Remember Me" is selected.
- **Transport Security**:
  - Delivered via an `httpOnly`, `Secure`, `SameSite=Lax` cookie (`kc_refresh_token`) to completely prevent JavaScript XSS exfiltration.
  - Optional fallback via JSON response body for native mobile clients where cookies are not used.

#### Refresh Token Family Rotation & Reuse Detection (RTR):
To defend against refresh token theft and replay attacks:
1. Every login initiates a new **Token Family** (`familyId = UUIDv7`).
2. When the client presents a refresh token to obtain a new access token, the server verifies the hash, marks the used token as `isRevoked = true`, and generates a **new child refresh token** belonging to the **same `familyId`**.
3. **Theft Detection Trigger**: If a token marked as `isRevoked = true` is ever presented again (meaning an attacker intercepted and replayed an older token), the server assumes the family is compromised. **It immediately revokes all tokens sharing that `familyId` and invalidates the active session.** The legitimate user is forced to re-authenticate, stopping the attacker's unauthorized access.

### 4.3 Session Revocation Workflows
- **Single Session Logout (`POST /api/v1/auth/logout`)**:
  - Marks the specific session/refresh token as revoked (`isRevoked = true`).
  - Clears the `kc_refresh_token` client cookie.
- **Global Logout-All-Sessions (`POST /api/v1/auth/logout-all`)**:
  - Sets `isRevoked = true` on all active refresh token records for the user.
  - Increments `User.tokenVersion` in the database.
  - Any outstanding access tokens with an older `tokenVersion` are immediately rejected by the authentication middleware on their next request.

---

## 5. Phone OTP & Verification Architecture

In the Indian marketplace, mobile phone verification is essential for identity verification, field technician dispatch, and fraud prevention.

### 5.1 OTP Generation & Cryptographic Hashing
- **OTP Length**: Exactly 6 numeric digits (`[0-9]{6}`).
- **CSPRNG Generation**: Generated using cryptographic random integer logic:
  ```typescript
  const otp = crypto.randomInt(100000, 999999).toString();
  ```
- **Storage Security (Zero Plaintext)**:
  - OTPs are **never stored in plaintext** in the database.
  - Stored hash: `HMAC-SHA256(otp, OTP_SECRET_PEPPER + ":" + phone + ":" + purpose)`.
  - Without the server's private `OTP_SECRET_PEPPER`, an attacker possessing a database dump cannot brute-force the 6-digit space (1,000,000 possibilities).

### 5.2 OTP Challenge Lifecycle & Anti-Abuse Controls
- **Validity Window**: Exactly **10 minutes** (`600` seconds).
- **Resend Cooldown**: Exactly **60 seconds** between consecutive requests. Attempting to resend before 60 seconds returns HTTP 429 (`RESEND_COOLDOWN_ACTIVE`).
- **Maximum Resends**: Maximum 3 resend attempts per challenge session.
- **Maximum Verification Attempts**: Maximum **5 invalid attempts**. Upon the 5th failed attempt, the challenge is immediately invalidated (`isVerified = false`, attempts locked). The user must wait 15 minutes before requesting a new OTP.
- **Single-Use Consumption**: Once verified, the challenge is flagged `isVerified = true` and cannot be verified again.

### 5.3 Email Verification (Secondary Channel)
- Customers may optionally provide an email address for receiving PDF GST tax invoices, booking receipts, and critical account security notices.
- Verification is performed via a 64-character cryptographically secure token sent to the email address with a 24-hour expiration window.
- Email verification does not block core booking features; `User.isEmailVerified` tracks verification status independently of `User.isPhoneVerified`.

---

## 6. End-to-End Authentication Workflows & Sequence Diagrams

### 6.1 Workflow 1: Customer Registration with Phone OTP Verification

```mermaid
sequenceDiagram
    autonumber
    actor Customer as Customer Client
    participant API as Auth API Gateway
    participant DB as PostgreSQL Database
    participant SMS as SMS Gateway (Mock/Provider)

    Customer->>API: POST /api/v1/auth/register<br/>{fullName, phone, password, email?}
    API->>API: Validate input (Zod regex, password strength)
    API->>DB: Check if phone already exists
    alt Phone Already Registered & Active
        API-->>Customer: 409 Conflict ("Phone number already registered")
    else New Registration
        API->>API: Generate 6-digit OTP & compute HMAC-SHA256 hash
        API->>API: Hash password with Argon2id
        API->>DB: Create User (status: PENDING_VERIFICATION, isPhoneVerified: false)<br/>Create CustomerProfile<br/>Create OtpChallenge (purpose: REGISTRATION)
        API->>SMS: Dispatch SMS with 6-digit OTP
        API-->>Customer: 201 Created<br/>{message: "OTP sent to mobile", phone: "9811122334", cooldownSeconds: 60}
    end

    Customer->>API: POST /api/v1/auth/verify-otp<br/>{phone, otp, purpose: "REGISTRATION"}
    API->>DB: Fetch active OtpChallenge for phone & purpose
    alt Challenge Expired or Attempts >= 5
        API-->>Customer: 400 Bad Request ("OTP expired or attempts exceeded")
    else Valid Challenge & Incorrect OTP
        API->>DB: Increment challenge attempts (+1)
        API-->>Customer: 401 Unauthorized ("Invalid OTP. 3 attempts remaining")
    else Correct OTP
        API->>DB: Mark OtpChallenge as verified<br/>Update User (status: ACTIVE, isPhoneVerified: true)
        API->>API: Generate Access Token (15m) & Refresh Token (7d)
        API->>DB: Store hashed Refresh Token & new Token Family
        API-->>Customer: 200 OK + Set-Cookie: kc_refresh_token<br/>{accessToken, user: {id, phone, role, status}}
    end
```

---

### 6.2 Workflow 2: Phone + Password Login

```mermaid
sequenceDiagram
    autonumber
    actor User as User Client
    participant RateLimiter as Rate Limiter (IP & Account)
    participant API as Auth Controller
    participant DB as PostgreSQL Database

    User->>API: POST /api/v1/auth/login<br/>{phone, password, rememberMe: true}
    API->>RateLimiter: Check IP & phone attempt limits
    alt Rate Limit Exceeded
        RateLimiter-->>User: 429 Too Many Requests ("Account temporarily locked. Try in 15m")
    else Under Rate Limit
        API->>DB: Find User by phone (include passwordHash)
        alt User Not Found or Soft-Deleted
            API->>API: Run dummy Argon2id hash (prevent timing attack)
            API-->>User: 401 Unauthorized ("Invalid phone number or password")
        else User Found but SUSPENDED
            API-->>User: 403 Forbidden ("Account has been suspended. Contact support")
        else User Found & ACTIVE
            API->>API: Verify password using Argon2id.verify(hash, password)
            alt Password Incorrect
                API->>DB: Increment failedLoginAttempts (+1)
                API-->>User: 401 Unauthorized ("Invalid phone number or password")
            else Password Correct
                API->>DB: Reset failedLoginAttempts = 0, update lastLoginAt
                API->>API: Generate Access Token (JWT, 15m) & Refresh Token (30d)
                API->>DB: Save hashed Refresh Token (new TokenFamily)
                API-->>User: 200 OK + Set-Cookie: kc_refresh_token<br/>{accessToken, user: {id, phone, role, customerProfile}}
            end
        end
    end
```

---

### 6.3 Workflow 3: Passwordless Phone + OTP Login

```mermaid
sequenceDiagram
    autonumber
    actor User as User Client
    participant API as Auth Controller
    participant DB as PostgreSQL Database
    participant SMS as SMS Gateway Provider

    User->>API: POST /api/v1/auth/login/otp-request<br/>{phone: "9811122334"}
    API->>DB: Find active User by phone
    alt User Does Not Exist
        API->>API: Simulate delay (prevent user enumeration)
        API-->>User: 200 OK ("If registered, an OTP has been sent")
    else User Exists & ACTIVE
        API->>API: Generate 6-digit OTP & compute HMAC-SHA256
        API->>DB: Create OtpChallenge (purpose: LOGIN, expiresAt: now + 10m)
        API->>SMS: Send SMS with login OTP
        API-->>User: 200 OK ("OTP sent to registered mobile number")
    end

    User->>API: POST /api/v1/auth/login/otp-verify<br/>{phone: "9811122334", otp: "482910"}
    API->>DB: Fetch active OtpChallenge & verify HMAC hash
    alt Invalid OTP or Max Attempts Exceeded
        API-->>User: 401 Unauthorized ("Invalid or expired OTP")
    else OTP Verified
        API->>DB: Mark OtpChallenge consumed<br/>Update User lastLoginAt
        API->>API: Generate Access Token (15m) & Refresh Token (7d)
        API->>DB: Insert new Refresh Token session
        API-->>User: 200 OK + Set-Cookie: kc_refresh_token<br/>{accessToken, user: {id, phone, role}}
    end
```

---

### 6.4 Workflow 4: Refresh Token Rotation & Theft Detection

```mermaid
sequenceDiagram
    autonumber
    actor Client as Legitimate Client / Attacker
    participant API as Auth Controller
    participant DB as PostgreSQL Database

    Client->>API: POST /api/v1/auth/refresh<br/>Cookie: kc_refresh_token (Token T1)
    API->>API: Hash presented token: SHA256(T1)
    API->>DB: Query RefreshToken by tokenHash

    alt Token Not Found
        API-->>Client: 401 Unauthorized ("Invalid refresh token session")
    else Token Found but isRevoked == true (THEFT DETECTED!)
        API->>DB: Revoke ALL tokens in familyId (Emergency Invalidation)
        API->>DB: Increment User.tokenVersion
        API-->>Client: 401 Unauthorized ("Security breach detected: session terminated")
    else Token Found & Active & Not Expired
        API->>DB: Mark Token T1 as isRevoked = true
        API->>API: Generate new Child Refresh Token (Token T2, same familyId)
        API->>API: Generate new Access Token (JWT, 15m)
        API->>DB: Insert Token T2 (hashed, same familyId)
        API-->>Client: 200 OK + Set-Cookie: kc_refresh_token (Token T2)<br/>{accessToken}
    end
```

---

### 6.5 Workflow 5: Logout & Session Invalidation

```mermaid
sequenceDiagram
    autonumber
    actor User as User Client
    participant API as Auth Controller
    participant DB as PostgreSQL Database

    alt Single Session Logout (POST /api/v1/auth/logout)
        User->>API: POST /api/v1/auth/logout<br/>Cookie: kc_refresh_token
        API->>API: Compute SHA256(kc_refresh_token)
        API->>DB: Update RefreshToken SET isRevoked = true WHERE tokenHash = ...
        API-->>User: 200 OK + Clear-Cookie: kc_refresh_token<br/>{message: "Session successfully terminated"}
    else Logout All Sessions (POST /api/v1/auth/logout-all)
        User->>API: POST /api/v1/auth/logout-all<br/>Header: Bearer <AccessToken>
        API->>API: Verify AccessToken claims (sub = userId)
        API->>DB: Update RefreshToken SET isRevoked = true WHERE userId = ...
        API->>DB: Update User SET tokenVersion = tokenVersion + 1 WHERE id = ...
        API-->>User: 200 OK + Clear-Cookie: kc_refresh_token<br/>{message: "All active sessions have been invalidated"}
    end
```

---

### 6.6 Workflow 6: Forgot Password & Account Recovery

```mermaid
sequenceDiagram
    autonumber
    actor Customer as Customer Client
    participant API as Auth Controller
    participant DB as PostgreSQL Database
    participant SMS as SMS Gateway Provider

    Customer->>API: POST /api/v1/auth/forgot-password<br/>{phone: "9811122334"}
    API->>DB: Find User by phone
    alt User Found & ACTIVE
        API->>API: Generate 6-digit OTP & compute HMAC-SHA256
        API->>DB: Save OtpChallenge (purpose: PASSWORD_RESET, expiresAt: 10m)
        API->>SMS: Send SMS with reset code
    end
    API-->>Customer: 200 OK ("If the number is registered, an OTP has been sent")

    Customer->>API: POST /api/v1/auth/reset-password<br/>{phone, otp, newPassword}
    API->>API: Validate newPassword complexity (min 8 chars, mixed case, symbol)
    API->>DB: Fetch OtpChallenge (purpose: PASSWORD_RESET) & verify OTP
    alt Invalid or Expired OTP
        API-->>Customer: 400 Bad Request ("Invalid or expired password reset OTP")
    else OTP Verified
        API->>DB: Mark OtpChallenge consumed
        API->>API: Hash newPassword with Argon2id
        API->>DB: Update User.passwordHash = newHash<br/>Update User.tokenVersion = tokenVersion + 1
        API->>DB: Revoke all active RefreshTokens for User (terminate other sessions)
        API-->>Customer: 200 OK ("Password successfully reset. Please sign in with new credentials")
    end
```

---

## 7. Account Lifecycle & State Governance

The platform governs account status transitions via the `UserStatus` state machine:

```
                  ┌──────────────────────┐
                  │ PENDING_VERIFICATION │
                  └──────────┬───────────┘
                             │ (Phone OTP Verified)
                             ▼
 ┌───────────────┐        ┌──────────────┐        ┌───────────────┐
 │   SUSPENDED   │<──────>│    ACTIVE    │<──────>│   INACTIVE    │
 └───────────────┘        └──────┬───────┘        └───────────────┘
                                 │ (User Requested Erasure / DPDP)
                                 ▼
                          ┌──────────────┐
                          │ SOFT_DELETED │ (deletedAt != null)
                          └──────────────┘
```

1. **`PENDING_VERIFICATION`**: User profile created, but mobile phone OTP has not been confirmed. Blocked from booking services or receiving technician broadcasts.
2. **`ACTIVE`**: Fully verified account in good standing. Can perform all permitted actions within their role.
3. **`INACTIVE`**: Account voluntarily paused by user (e.g. seasonal absence). Can be re-activated by signing in.
4. **`SUSPENDED`**: Administratively frozen due to unresolved policy violations, fraud, or customer harassment. All authentication attempts immediately return HTTP 403. All existing tokens are revoked.
5. **`SOFT_DELETED`** (`deletedAt != null`): User requested account deletion under the Digital Personal Data Protection (DPDP) Act 2023. Historical financial and tax invoices are preserved for 7 years as required by Indian law, but personal identifiers are scrubbed/anonymized and sign-in is permanently blocked.

---

## 8. Summary of Batch 2A Architecture Deliverables

The complete specification is detailed across five synchronized architecture documents:

| Document | Primary Focus |
| :--- | :--- |
| **`authentication-architecture.md`** *(This file)* | End-to-end authentication system, Argon2id, dual-token JWT/RTR, OTP security, session lifecycle, and sequence diagrams. |
| **[`authorization-matrix.md`](file:///d:/NEW/KaamConnection/docs/authentication/authorization-matrix.md)** | Role-Based Access Control (RBAC), multi-tenant resource ownership (IDOR defense), and admin audit logging. |
| **[`security-design.md`](file:///d:/NEW/KaamConnection/docs/authentication/security-design.md)** | Threat model, brute-force mitigation, XSS/CSRF defense, token theft response, and DPDP Act compliance. |
| **[`authentication-api-contracts.md`](file:///d:/NEW/KaamConnection/docs/authentication/authentication-api-contracts.md)** | Precise REST API specifications, Zod schemas, HTTP status codes, and JSON error envelope definitions. |
| **[`authentication-database-requirements.md`](file:///d:/NEW/KaamConnection/docs/authentication/authentication-database-requirements.md)** | Comprehensive schema gap analysis, proposed Prisma models (`RefreshToken`, `OtpChallenge`), and migration roadmap. |