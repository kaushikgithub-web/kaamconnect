# Customer Authentication Implementation

**Project:** KaamConnect  
**Phase:** Phase 3 — Backend Development  
**Batch:** 2B — Customer Authentication & Authorization Implementation (Hardened)  
**Market:** Lucknow, Uttar Pradesh, India  
**Date:** November 2026  
**Status:** Verified & Hardened (Pending Final Approval)  

---

## 1. Executive Summary

Batch 2B implements a production-grade, hardened, secure, and compliant customer authentication and session management architecture for KaamConnect. The implementation links the Next.js frontend customer portal (`apps/web`) with the Express + TypeScript backend API (`apps/api`), backed by PostgreSQL and Prisma ORM.

The system is designed specifically for customer workflows in Indian hyperlocal marketplaces, supporting:
1. Mobile-first onboarding with E.164 phone normalization (+91 for Lucknow).
2. Dual authentication mechanisms:
   - **Password-based authentication** using Argon2id with memory-hard parameters ($m=64\text{MB}, t=3, p=4$).
   - **Passwordless authentication** using cryptographically secure 6-digit OTPs over SMS.
3. Dual-token JWT session architecture:
   - Short-lived Access Tokens (15 minutes) kept in memory on the client (never in `localStorage`).
   - Long-lived Refresh Tokens (7 days or 30 days with "Remember Me") delivered via `HttpOnly`, `SameSite=Lax`, `Secure` HTTP cookies (`__Host-kaamconnect_rt` in production, `kaamconnect_rt_dev` in development).
4. Refresh Token Rotation (RTR) with automated token reuse / theft detection that revokes entire compromised token families and increments `User.tokenVersion`.
5. Concurrency-safe atomic token rotation preventing simultaneous requests from generating duplicate child sessions.
6. Brute-force protection with progressive lockout (5 failed password attempts locks the account for 15 minutes).
7. Rate-limited OTP challenges: maximum 5 verification attempts per OTP challenge, 60-second resend cooldowns, maximum 3 resends per session, and maximum 5 OTP dispatches per phone number per 24 hours.
8. Comprehensive CSRF and Origin protection on all state-changing cookie-authenticated endpoints.
9. Timing-attack-resistant cryptographic comparisons.
10. Automated customer profile initialization on registration.
11. Role-Based Access Control (RBAC) and Insecure Direct Object Reference (IDOR) defense.

---

## 2. Architecture & Security Specifications

### 2.1 Cryptographic Parameterization

| Security Control | Implementation Standard | Parameter Value / Rationale |
| :--- | :--- | :--- |
| **Password Hashing** | Argon2id | Memory cost: 65,536 KiB (64 MB), Time cost: 3 iterations, Parallelism: 4 threads. Exceeds OWASP recommendations. |
| **Dummy Verification** | Pre-computed Argon2id hash | Constant-time execution path when user is not found to prevent user enumeration via timing analysis. |
| **OTP Generation** | Node.js `crypto.randomInt` | 6-digit CSPRNG integer in range $[100000, 999999]$. |
| **OTP Hashing** | HMAC-SHA256 | Keyed with server-side `OTP_SECRET_KEY` pepper. Raw OTP is never persisted. |
| **OTP Comparison** | `crypto.timingSafeEqual` | Fixed-length buffer comparison preventing byte-by-byte timing leaks. |
| **Refresh Token Entropy**| `crypto.randomBytes(64)` | 512-bit cryptographically secure pseudorandom token string. |
| **Refresh Token Storage**| SHA-256 Hash | Database stores only hexadecimal hash of refresh token; plaintext sent only to user in cookie. |
| **Access Token** | JWT (HMAC-SHA256) | Claims: `sub`, `phone`, `role`, `tokenVersion`, `email`, `iat`, `exp` (15 minutes). |

### 2.2 RFC 6265bis Compliant Cookie Security

| Environment | Cookie Name | Secure Flag | HttpOnly | Path | Domain | SameSite | Expiry |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Production** | `__Host-kaamconnect_rt` | `true` | `true` | `/` | *None* | `Lax` | 7 days / 30 days |
| **Development** | `kaamconnect_rt_dev` | `false` | `true` | `/` | *None* | `Lax` | 7 days / 30 days |

> [!IMPORTANT]
> The `__Host-` prefix enforces that the cookie is accepted only over HTTPS, applies to the entire origin with `Path=/`, and prevents domain delegation or subdomain hijacking. In local development where HTTPS is not available, the system switches automatically to `kaamconnect_rt_dev` without weakening production security. Cookie clearing uses matching attributes (`Path=/`, `HttpOnly=true`).

### 2.3 Token Lifecycle, Rotation (RTR) & Concurrency Lock

```
[ Client ]                                     [ API Server ]                                [ Database ]
    |                                                |                                             |
    |--- POST /api/v1/auth/refresh ----------------->|                                             |
    |    (Cookie: __Host-kaamconnect_rt)             |                                             |
    |                                                |--- Hash token & query active session ------>|
    |                                                |<-- Return RefreshToken record --------------|
    |                                                |                                             |
    |                                                |-- IF token already REVOKED:                 |
    |                                                |   [ THEFT DETECTED ]                        |
    |                                                |   Revoke ENTIRE family -------------------->|
    |                                                |   Increment User.tokenVersion ------------->|
    |                                                |   Return 401 Unauthorized ----------------->|
    |                                                |                                             |
    |                                                |-- IF token valid & active:                  |
    |                                                |   ATOMIC CONDITIONAL UPDATE:                |
    |                                                |   UPDATE WHERE id = token.id                |
    |                                                |   AND isRevoked = false ------------------->|
    |                                                |   (If count = 0: CONCURRENT RACE DETECTED)  |
    |                                                |   Insert NEW child token in same family --->|
    |                                                |   Generate NEW 15m Access Token             |
    |<-- 200 OK (New Access Token in JSON) ----------|                                             |
    |<-- Set-Cookie (New Refresh Token, Path=/) -----|                                             |
```

---

## 3. Database Schema & Entities

The customer authentication system utilizes the following Prisma models in `apps/api/prisma/schema.prisma`:

### 3.1 User & CustomerProfile Modifications
- `User.failedLoginAttempts`: Integer counter, resets on successful login; 5 consecutive failures triggers lockout.
- `User.lockoutUntil`: Timestamp for 15-minute temporary account lockout.
- `User.lastLoginAt`: Timestamp of latest successful authentication.
- `User.lastLoginIp`: IP address recorded for audit and fraud detection.
- `User.tokenVersion`: Monotonically increasing counter; incrementing instantly invalidates all issued JWTs.
- `CustomerProfile`: Created automatically during registration transaction with default Lucknow location preference.

### 3.2 RefreshToken Model
- `id`: UUID primary key.
- `userId`: Foreign key to `User` (cascade delete).
- `tokenHash`: Unique SHA-256 hash of refresh token.
- `familyId`: UUID grouping rotation lineages.
- `parentTokenId`: Identifier of previous token in the rotation chain.
- `isRevoked`: Boolean flag.
- `revocationReason`: Enum/String tracking rotation, user logout, password reset, or theft detection.
- `expiresAt`: Timestamp with indexing.

### 3.3 OtpChallenge Model
- `id`: UUID primary key.
- `userId`: Optional foreign key to `User`.
- `phone`: Mobile number.
- `otpHash`: HMAC-SHA256 hash of OTP.
- `purpose`: `CUSTOMER_REGISTRATION`, `CUSTOMER_LOGIN`, `CUSTOMER_PASSWORD_RESET`.
- `attempts`: Failed verification attempts counter (max 5).
- `maxAttempts`: 5.
- `resendCount`: Number of resends dispatched (max 3).
- `lastSentAt`: Timestamp for 60-second resend cooldown calculation.
- `isVerified`: Boolean flag ensuring one-time consumption.

---

## 4. Endpoints & Route Definitions

All customer authentication routes are accessible under `/api/v1/auth/*` and `/api/v1/auth/customer/*`:

| HTTP Method | Route | Description | Auth Required | CSRF Guard | Rate Limit |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` | Register customer with name, phone, password. Sends OTP. | No | Yes | 15 / hour |
| `POST` | `/api/v1/auth/verify-otp` | Verify OTP (max 5 attempts) and activate account. | No | Yes | 10 / 15 min |
| `POST` | `/api/v1/auth/resend-otp` | Resend OTP with 60s cooldown & 24h daily limit check. | No | Yes | 10 / 15 min |
| `POST` | `/api/v1/auth/login` | Password login with lockout detection and dual session. | No | Yes | 10 / 15 min |
| `POST` | `/api/v1/auth/login/otp-request` | Request passwordless OTP login code. | No | Yes | 10 / 15 min |
| `POST` | `/api/v1/auth/login/otp-verify` | Verify passwordless OTP (max 5 attempts) and issue session. | No | Yes | 10 / 15 min |
| `POST` | `/api/v1/auth/refresh` | Concurrency-safe RTR issuing new 15m access token. | Cookie | Yes | Normal |
| `POST` | `/api/v1/auth/logout` | Revoke current refresh token and clear cookie. | Cookie / Bearer | Yes | Normal |
| `POST` | `/api/v1/auth/logout-all` | Revoke all sessions and increment `tokenVersion`. | Bearer | Yes | Normal |
| `POST` | `/api/v1/auth/forgot-password` | Request password reset OTP (neutral response). | No | Yes | 10 / 15 min |
| `POST` | `/api/v1/auth/reset-password` | Reset password using verified OTP and revoke all sessions. | No | Yes | Normal |
| `POST` / `PUT` | `/api/v1/auth/customer/change-password` | Authenticated password change with Argon2id and session revoke. | Bearer | Yes | Normal |
| `GET` | `/api/v1/auth/me` | Fetch authenticated customer profile and user record. | Bearer | No | Normal |
| `GET` | `/api/v1/auth/sessions` | List active user device sessions. | Bearer | No | Normal |
| `DELETE` | `/api/v1/auth/sessions/:id` | Revoke specific device session (with IDOR check). | Bearer | Yes | Normal |

---

## 5. Security Protections & Defenses

1. **CSRF & Origin Protection (`csrfProtection`)**:
   - Rejects untrusted `Origin` headers with 403 Forbidden (`INVALID_ORIGIN` / `CORS_FORBIDDEN`).
   - Blocks cross-site requests via W3C Fetch Metadata (`Sec-Fetch-Site: cross-site`) with 403 `CROSS_SITE_REQUEST_BLOCKED`.
   - Enforces `Content-Type: application/json` for mutation requests to block simple-request form submissions with 415 `INVALID_CONTENT_TYPE`.
   - Safely permits same-origin requests, non-browser server-to-server calls, and Bearer-token authenticated clients where `Origin` is absent.
   - Enforces exact origin validation on cookie-authenticated requests.
2. **OTP Daily Dispatch Concurrency & Reservation Strategy**:
   - Multi-tier atomic reservation: Process-level mutex queue (`withPhoneLock`) combined with PostgreSQL transaction-level advisory locking (`SELECT pg_advisory_xact_lock(hashtext('otp_limit:' || cleanPhone))` via `$queryRaw`).
   - Zero-row protection: Because advisory locks operate on 32-bit hash keys rather than row-level table locks, they strictly serialize concurrent requests for a phone number even when no previous rows exist in `OtpChallenge`.
   - Atomic verification & reservation: Inside the locked transaction, the service queries all challenges created in the past 24 hours (`createdAt >= now() - 24 hours`), counts initial dispatches plus resends, verifies count < 5, inserts the new challenge, and commits.
   - Shared limit: All OTP purposes (`CUSTOMER_REGISTRATION`, `CUSTOMER_LOGIN`, `CUSTOMER_PASSWORD_RESET`) and resend attempts share the single 5-dispatch rolling 24-hour limit for that mobile number.
   - IP-independent: Requests from different IP addresses targeting the same phone number are serialized and bounded by the 5-dispatch cap.
   - Safe SMS failure recovery: If telecom SMS gateway delivery fails (`sendOtp` throws), `dispatchSmsSafely` catches the error, automatically reverts/deletes the reserved challenge slot, and raises 502 `SMS_DELIVERY_FAILED`, preventing telecom outages from consuming the user's daily quota.
   - Cryptographic privacy: No plaintext OTP is ever persisted; only HMAC-SHA256 digests (`otpHash`) are stored.
3. **Strict Refresh-Token Rotation & Frontend Promise Lock**:
   - Atomic conditional rotation: `prisma.refreshToken.updateMany({ where: { id: parentId, isRevoked: false }, data: { isRevoked: true } })`.
   - Winner-takes-all: The first request atomically revokes the parent and issues a child token with a new access token.
   - Simultaneous reuse rejection: A simultaneous request presenting the already-revoked parent token receives `{ count: 0 }` and is treated as token theft / replay.
   - Family revocation: The system revokes the entire token family (`familyId`) and increments `User.tokenVersion` to protect against token theft.
   - Multi-tab behavior: In uncoordinated multi-tab scenarios where two tabs simultaneously attempt refresh with the same parent cookie, the second tab will trigger theft detection and require the user to re-authenticate.
   - Frontend Promise Lock (`apps/web/src/lib/authApi.ts` & `auth.ts`): Implements `requestTokenRefresh()`, a canonical shared Promise lock. The first request initializes `activeRefreshPromise`, and all concurrent callers await that exact same Promise. Exactly one HTTP request is sent. On success, all callers receive the new token; on failure, tokens are cleared and 401 is returned cleanly. In `finally`, `activeRefreshPromise` is cleared, ensuring zero infinite loops and zero false replay conflicts.
4. **Brute Force & Credential Stuffing**:
   - Progressive account lockout after 5 consecutive failed passwords (locks for 15 minutes).
   - 5-strike maximum verification limit per OTP challenge.
   - 5-dispatch maximum limit per mobile number per 24 hours.
5. **Timing Attack Immunity**:
   - Dummy Argon2id hash verification on non-existent phone numbers.
   - Keyed HMAC with `crypto.timingSafeEqual` for all OTP comparisons.
6. **Mock SMS Production Safety & Zero Plaintext Logging**:
   - `MockSmsProvider` throws fatal security exceptions if initialized or invoked in production (`NODE_ENV === "production"`).
   - Plaintext OTP is NEVER printed to console, stdout, Pino logs, request logs, error logs, or persistent storage.
   - Only in-memory records are accessible via test-only helpers that throw in production.
7. **Log Data Redaction**:
   - Pino logger redacts `password`, `currentPassword`, `newPassword`, `otp`, `otpHash`, `refreshToken`, `accessToken`, `authorization`, and cookie headers across all levels.
8. **Database Migration Execution Status**:
   - Local embedded PostgreSQL 16 cluster is running on `localhost:5432`.
   - Migrations `20261116000000_init` and `20261119000000_customer_auth` deployed successfully via `prisma migrate deploy`.
   - Seed data loaded via `prisma/seed.ts`.
   - Live PostgreSQL integration tests verified with real database-backed transactions.
