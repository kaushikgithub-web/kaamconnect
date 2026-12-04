# KaamConnect — Authentication Security Design & Threat Mitigation
### Phase 3, Batch 2A — Technical Design Specification

> **Document Version:** 1.0.0  
> **Status:** Architecture Design (Batch 2A) — Awaiting Implementation Approval  
> **Compliance Baseline:** OWASP Top 10 (2021), OWASP ASVS 4.0, DPDP Act 2023, RBI Master Direction on Cyber Security  
> **Target Scope:** Threat Modeling, Defensive Controls, Zero-Plaintext Storage, and Privacy Engineering  

---

## 1. Threat Modeling & Attack Surface Overview

As an online marketplace connecting verified blue-collar workers with households, KaamConnect faces threats ranging from credential stuffing and SMS toll fraud to technician impersonation and customer data scraping. The following threat model informs all technical controls:

```
               ┌────────────────────────────────────────────────────────┐
               │             Threat Surface & Attack Vectors            │
               └───────────────────────────┬────────────────────────────┘
                                           │
         ┌───────────────────┬─────────────┴───────┬───────────────────┐
         │                   │                     │                   │
         ▼                   ▼                     ▼                   ▼
┌──────────────────┐┌──────────────────┐┌───────────────────┐┌──────────────────┐
│   Brute-Force &  ││ OTP Exploitation ││ Token Theft &     ││  Data Scraping & │
│Credential Stufing││ & SMS Toll Fraud ││ Session Hijacking ││  Enumeration     │
└──────────────────┘└──────────────────┘└───────────────────┘└──────────────────┘
```

---

## 2. Defensive Controls Against Primary Threat Vectors

### 2.1 Threat 1: Brute-Force Login & Credential Stuffing
- **Risk**: Attackers use automated tools (Hydra, Burp Suite, botnets) to test stolen credential dumps against `/api/v1/auth/login`.
- **Defensive Architecture**:
  1. **Dual-Tier Rate Limiting**:
     - **IP-Level Limiting**: Standard API rate limit allows max 100 requests per 15 minutes per IP (`RATE_LIMIT_WINDOW_MS = 900000`, `RATE_LIMIT_MAX = 100`).
     - **Route-Specific Auth Limiting**: `POST /api/v1/auth/login*` enforces a tighter window: **5 attempts per 15 minutes per IP + target mobile number**.
  2. **Account Lockout Policy**:
     - Each failed password attempt increments `User.failedLoginAttempts`.
     - Upon reaching **5 consecutive failures**, the user record enters temporary lockout: `User.lockoutUntil = now() + 15 minutes`.
     - Any login attempts during the lockout period are rejected immediately with HTTP 429 (`ACCOUNT_TEMPORARILY_LOCKED`) without executing the password hashing algorithm.
  3. **Argon2id Memory Hardness**:
     - Argon2id requires $64\text{ MB}$ of RAM per hash evaluation. A botnet attempting 10,000 hashes concurrently would require $640\text{ GB}$ of RAM, severely crippling high-throughput GPU cluster attacks.
  4. **Progressive Backoff**:
     - After 3 consecutive failed attempts, an artificial incremental delay (e.g., $1000\text{ ms} \times \text{attempts}$) is introduced before returning the response.

### 2.2 Threat 2: OTP Brute-Force, Replay & SMS Toll Fraud
- **Risk**: A 6-digit numeric OTP has only $10^6$ ($1,000,000$) possibilities. Attackers may attempt high-speed dictionary scanning, replay previously intercepted OTPs, or abuse the SMS endpoint to exhaust the startup's SMS budget (toll fraud).
- **Defensive Architecture**:
  1. **Attempt Hard Cap**: Maximum **5 invalid attempts** per OTP challenge. Upon the 5th failed attempt, the challenge record is immediately locked (`attempts = 5`, `isVerified = false`). Further verification attempts are rejected.
  2. **Short Temporal Validity**: OTP expires strictly in **10 minutes** (`expiresAt = now() + 10m`).
  3. **Resend Cooldown Enforcement**: A mandatory **60-second cooldown** between SMS dispatches. Requests made before the cooldown expires are rejected with HTTP 429 (`RESEND_COOLDOWN_ACTIVE`).
  4. **Max Daily SMS Quota per Number**: Maximum 5 SMS OTP requests per mobile number per 24 hours. Prevents SMS provider billing exhaustion and harassment of subscribers.
  5. **Single-Use Invalidation**: The moment an OTP is successfully verified, `isVerified = true` is set in the database within a transaction, preventing token replay.
  6. **HMAC-SHA256 Storage with Pepper**: The OTP is never stored in plaintext. The hash combines the code with a server pepper, phone number, and purpose string:
     $$\text{Hash} = \text{HMAC-SHA256}\left(\text{OTP}, \text{OTP\_PEPPER} + \text{":"} + \text{phone} + \text{":"} + \text{purpose}\right)$$

### 2.3 Threat 3: Refresh Token Theft & Session Hijacking
- **Risk**: An attacker steals a refresh token through local storage exfiltration, network eavesdropping, or server compromise, attempting to maintain persistent access.
- **Defensive Architecture**:
  1. **httpOnly Secure Cookies**: The primary transport for the refresh token on web clients is an `httpOnly`, `Secure`, `SameSite=Lax` cookie (`kc_refresh_token`). Client-side JavaScript (`document.cookie`) has zero access, completely neutralizing XSS-based token theft.
  2. **Database Hashing**: The database stores only `SHA-256(refreshToken)`. A read-only database dump will not grant an attacker usable refresh tokens.
  3. **Token Family Rotation (RTR) & Reuse Detection**:
     - Each issued refresh token belongs to a cryptographically unique `familyId`.
     - Whenever a refresh token is used, it is rotated: the old token is marked `isRevoked = true`, and a new child token is generated.
     - **Intrusion Response**: If a revoked token is ever presented again (the classic signature of an attacker replaying a captured token after the victim's client rotated it), the backend **immediately revokes all active tokens in that `familyId`** and increments `User.tokenVersion`. Both the victim and attacker are signed out, stopping the compromise immediately.

### 2.4 Threat 4: Session Fixation
- **Risk**: An attacker pre-creates a session ID and tricks a victim into authenticating with it.
- **Defensive Architecture**:
  - Fresh session generation on every authentication event. Upon successful login or registration, the previous session state is completely discarded and a brand-new `sessionId`, JWT access token, and refresh token family are issued.

### 2.5 Threat 5: Cross-Site Scripting (XSS) & Cross-Site Request Forgery (CSRF)
- **Defensive Architecture**:
  1. **XSS Prevention**:
     - No JWT access tokens or refresh tokens stored in `localStorage` or `sessionStorage` in production.
     - HTTP response headers set via `helmet`:
       - `Content-Security-Policy`: Disallows untrusted script execution.
       - `X-Content-Type-Options: nosniff`
       - `X-Frame-Options: DENY` (prevents clickjacking)
  2. **CSRF Prevention**:
     - Refresh cookies use `SameSite=Lax` (or `SameSite=Strict`), preventing browsers from sending the auth cookie on cross-site state-changing POST requests.
     - All API state mutations (`POST`, `PATCH`, `DELETE`) require the `Content-Type: application/json` header, which triggers browser CORS preflight (`OPTIONS`), blocking simple cross-site form submissions.

### 2.6 Threat 6: Unauthorized Role Escalation
- **Risk**: A customer submits `role: "ADMIN"` in the registration body or manipulates a JWT payload to gain administrative access.
- **Defensive Architecture**:
  1. **Server-Side Role Assignment**: Public registration routes strictly ignore any `role` attribute passed in the request body; new accounts registered via `/api/v1/auth/register` are hardcoded to `role = "CUSTOMER"`.
  2. **Cryptographic JWT Signature**: JWT claims cannot be altered without the server's private secret (`JWT_ACCESS_SECRET`). Tampered tokens fail signature validation with HTTP 401.
  3. **Database-Backed Verification for High-Privilege Actions**: Sensitive administrative mutations re-verify user role directly against the PostgreSQL database rather than relying solely on the JWT payload.

### 2.7 Threat 7: Insecure Direct Object References (IDOR)
- **Risk**: A user alters URL parameters (e.g., `GET /api/v1/bookings/018f...`) to access another customer's booking or invoice.
- **Defensive Architecture**:
  - Covered in detail in [`authorization-matrix.md`](file:///d:/NEW/KaamConnection/docs/authentication/authorization-matrix.md): Mandatory ownership filters at the service layer (`booking.customerId === req.user.id`).

### 2.8 Threat 8: Account Enumeration
- **Risk**: Attackers probe `/api/v1/auth/login` or `/api/v1/auth/forgot-password` to determine which phone numbers are registered on KaamConnect.
- **Defensive Architecture**:
  1. **Uniform Responses**:
     - Failed login always returns: `"Invalid phone number or password"` regardless of whether the phone number exists or the password was incorrect.
     - Password reset request always returns: `"If this mobile number is registered with KaamConnect, an OTP has been sent"` regardless of account existence.
  2. **Constant-Time Verification**:
     - When a user does not exist during a password login attempt, the backend executes a dummy Argon2id hash verification against a static dummy hash to eliminate timing discrepancies between existing and non-existing accounts.

### 2.9 Threat 9: Credential Leakage Through Logs & Telemetry
- **Risk**: Plaintext passwords, tokens, or OTPs leak into server log files, bug trackers, or third-party APM services.
- **Defensive Architecture**:
  - Pino logger in `apps/api/src/config/logger.ts` enforces automated field redaction:
    ```typescript
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "req.body.password",
        "req.body.confirmPassword",
        "req.body.newPassword",
        "req.body.token",
        "req.body.refreshToken",
        "req.body.secret",
        "req.body.otp",
        "req.body.cvv",
        "password",
        "token",
        "refreshToken",
        "secret",
        "otp",
        "cvv"
      ],
      censor: "[REDACTED]"
    }
    ```

---

## 3. Zero-Plaintext Cryptographic Storage Standards

Under no circumstances does KaamConnect store sensitive credentials in plaintext:

| Credential Type | Storage Mechanism | Cryptographic Algorithm | Key / Salt Strategy |
| :--- | :--- | :--- | :--- |
| **User Password** | Modular Crypt Format String | **Argon2id** (v=19, m=64MB, t=3, p=4) | 16-byte unique CSPRNG salt per password |
| **SMS Phone OTP** | Hex Hash String | **HMAC-SHA256** | Salted with server-side `OTP_SECRET_PEPPER` + `phone` + `purpose` |
| **Technician Handshake OTP** | Hex Hash String | **HMAC-SHA256** | Salted with server-side `PEPPER` + `bookingId` |
| **Refresh Token** | Hex Hash String | **SHA-256** | One-way cryptographic hash of 64-byte random token |
| **Password Reset Token** | Hex Hash String | **SHA-256** | One-way cryptographic hash of 32-byte random token |
| **Card Data / CVV** | **NEVER STORED** | RBI Tokenization | Network Token ID stored only; PAN/CVV never touch server |

---

## 4. Privacy Engineering & DPDP Act 2023 Compliance

The Digital Personal Data Protection Act (DPDP Act 2023) of India mandates explicit user rights, purpose limitation, and secure retention:

1. **Right to Erasure (Account Deletion)**:
   - When a user requests account deactivation, the system sets `User.deletedAt = now()`.
   - Personal profile attributes (`fullName`, `email`, `avatarUrl`) are pseudonymized/anonymized.
   - All active sessions, refresh tokens, and saved payment tokens are purged immediately.
2. **7-Year Tax Retention Exception**:
   - Under Section 44AA of the Indian Income Tax Act and GST regulations, financial invoices (`Booking`, `Payment`, `Commission`, `Settlement`) must be retained for 7 years. These records are decoupled from the user's personal profile and preserved for legal compliance.
3. **Consent Artifact Tracking**:
   - Customer terms acceptance is recorded with IP address, timestamp, and terms version upon registration.