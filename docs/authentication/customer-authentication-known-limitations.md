# Customer Authentication Known Limitations & Future Roadmap

**Project:** KaamConnect  
**Phase:** Phase 3 — Backend Development  
**Batch:** 2B — Customer Authentication & Authorization Implementation (Final Security Verification)  
**Date:** November 2026  
**Status:** Documented  

---

## 1. Scope Boundaries & Current Environmental Status

1. **Customer Role Exclusivity**:
   - In accordance with the batch requirements, only the `CUSTOMER` role authentication and session lifecycle is implemented.
   - Provider (`PROVIDER`) authentication and onboard verification workflows are deferred to **Batch 2C**.
   - Admin (`ADMIN`) authentication and RBAC workflows are deferred to **Batch 2D**.
2. **PostgreSQL Migration Execution Status: APPLIED & VERIFIED**:
   - Native PostgreSQL 16 instance is running on `localhost:5432` (`npm run db:start`).
   - The Prisma migration files `20261116000000_init` and `20261119000000_customer_auth` were applied successfully via `prisma migrate deploy`.
   - Schema was seeded with Lucknow localities and starter service catalogue via `prisma/seed.ts`.
   - Real PostgreSQL integration tests verified atomic advisory locking and daily concurrency limits.
3. **SMS Mock Implementation**:
   - Outgoing OTPs in local development are handled by `MockSmsProvider` to allow offline testing.
   - A runtime safety check halts server execution if `MockSmsProvider` is invoked with `NODE_ENV === "production"`.

---

## 2. Technical Limitations & Operational Requirements

### 2.1 Telecom Integration (TRAI DLT)
- **Limitation**: SMS dispatch in development logs messages to the application logger rather than cellular carriers.
- **Requirement for Launch**: Production operations in Lucknow, Uttar Pradesh require an active account with a DLT-registered telecom gateway (Gupshup / MSG91 / Twilio) using pre-approved transactional templates.

### 2.2 Rate Limiting Architecture (Single-Instance vs. Distributed)
- **Limitation**: Current rate limiters (`express-rate-limit`) and in-memory fallback stores maintain sliding windows within the single Node.js process memory.
- **Requirement for Multi-Instance Deployments**: When scaling horizontally across multiple container replicas or instances behind a load balancer, a distributed Redis store (`ioredis` + `rate-limit-redis`) must be integrated to synchronize IP rate limits, daily OTP counters, and concurrent session tracking across all backend instances.

### 2.3 Biometric & WebAuthn / Passkeys
- **Current State**: Customers authenticate via 10-digit Indian phone numbers with either an SMS OTP or an Argon2id password.
- **Future Roadmap**: Support for FIDO2/WebAuthn passkeys will be evaluated after core marketplace booking operations are stabilized.

### 2.4 Multi-Factor Step-Up Authentication for High-Value Actions
- **Current State**: OTP challenges are enforced for registration, passwordless login, and password resets.
- **Future Roadmap**: Step-up re-authentication will be integrated into future batches governing wallet transactions, banking detail modifications, and high-value dispute resolutions.

### 2.5 Strict Refresh-Token Multi-Tab Race Behavior
- **Design Policy**: To uphold the highest security standards against token theft and replay attacks, refresh token rotation (RTR) enforces immediate, complete token family revocation whenever an already-revoked parent token is presented.
- **Multi-Tab Concurrency**: In multi-tab browsing without cross-tab broadcast synchronization, if two tabs simultaneously invoke the refresh endpoint using the same cookie before the new cookie is written, the slower tab will present a revoked parent token. This correctly triggers reuse detection and revokes the session family, requiring the user to re-authenticate.
- **Frontend Safeguards**: The frontend client (`apps/web/src/lib/authApi.ts`) includes in-memory deduplication (`isRefreshing` promise sharing) within each tab. On receiving 401 on refresh, it clears stored tokens and transitions to logged-out state cleanly without entering an infinite refresh loop. Cross-tab synchronization via `BroadcastChannel` can be considered in future releases if multi-tab reauthentication frequency warrants it.
