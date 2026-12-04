# KaamConnect — Admin Authentication & Authorization Architecture
### Phase 3, Batch 2D-A — Technical Architecture & Specification

> **Document Version:** 1.2.0  
> **Status:** Architectural Design (Batch 2D-A) — Security Hardened & Frozen for Implementation Approval  
> **Target Module:** `apps/api/` (Administrative Authentication & Authorization Service)  
> **Consumer Clients:** `apps/web/` (`/admin/*` Internal Operations Console)  
> **Security Baseline:** Designed in alignment with OWASP ASVS v4.0 Level 3, India DPDP Act 2023, CERT-In Cyber Security Directions, and NIST SP 800-63B guidelines (AAL2 standard baseline; conditional WebAuthn/FIDO2 AAL3 design target for `SUPER_ADMIN`).  
> *Note on Compliance:* This document specifies technical architecture designed in alignment with these standards; it does not claim formal third-party certification or regulatory accreditation.

---

## 1. Executive Summary & Architectural Invariants

KaamConnect is an on-demand hyperlocal home services marketplace in Lucknow, Uttar Pradesh. While Customers and Providers interface through mobile numbers and SMS OTPs, the **Administrative Domain** controls critical platform assets: verified provider identity records, customer PII, trade safety certifications, financial settlements, dispute resolutions, and system configurations.

Administrative access requires a **Zero-Trust, High-Assurance Architecture** founded on the following strict invariants:

1. **No Public Registration**: Admin accounts cannot be created via public registration or self-service endpoints. Provisioning is strictly an internal, authorized workflow initiated by a `SUPER_ADMIN` via high-entropy, cryptographically bound invitations.
2. **Multi-Factor Authentication (MFA) Standards**:
   - **Baseline (AAL2)**: Every standard administrative session requires dual-factor cryptographic verification (Argon2id password + RFC 6238 Time-based One-Time Password / TOTP). Single-factor passwords or SMS OTPs are strictly prohibited.
   - **Distinction from AAL3**: Software TOTP apps and backup codes do NOT provide channel binding or phishing resistance against Adversary-in-the-Middle (AiTM) proxies. Therefore, password + TOTP is strictly classified as **Authenticator Assurance Level 2 (AAL2)** under NIST SP 800-63B.
   - **High-Privilege Phishing Resistance (AAL3 Design Target)**: `SUPER_ADMIN` accounts and break-glass procedures are architected with an **AAL3 design target** utilizing hardware-backed, phishing-resistant **FIDO2 / WebAuthn security keys**. This qualification is strictly conditional upon the authenticator and verifier satisfying all applicable NIST SP 800-63B requirements (hardware cryptographic boundaries, User Verification, verifier-origin binding). Not every FIDO2 device (such as multi-device synced passkeys) automatically qualifies for AAL3.
3. **Short-Lived Access with Replay-Protected Rotation**: Admin JWT access tokens are clamped to a **10-minute maximum TTL**. Refresh tokens are high-entropy opaque strings rotated on every invocation with automated multi-device reuse detection and global session invalidation.
4. **Principle of Least Privilege & Separation of Duties**: Operational capabilities are partitioned into distinct administrative roles (`SUPER_ADMIN`, `ADMIN`, `KYC_REVIEWER`, `OPERATIONS_ADMIN`, `SUPPORT_ADMIN`, `FINANCE_ADMIN`). No administrator can grant themselves higher privileges or review/approve their own sensitive submissions.
5. **Real-Time State Validation**: In-flight access tokens are checked against server-side PostgreSQL state (`User.status`, `tokenVersion`, `deletedAt`). Administrative suspension or role deactivation instantly severs session validity without awaiting JWT expiration.
6. **Tamper-Evident, Concurrency-Safe Audit Logging**: Every administrative mutation, KYC review decision, status change, and PII inspection produces a tamper-evident audit record in `AdminActivityLog` and `KycReviewAction` utilizing RFC 8785 canonical serialization, cryptographic hash chaining, and transaction-level sequence serialization to prevent chain forks.

---

## 2. Admin Identity & Role Taxonomy

```
                                  ┌─────────────────────────────┐
                                  │      Administrative User    │
                                  │     (Corporate Identity)    │
                                  └──────────────┬──────────────┘
                                                 │
                        ┌────────────────────────┼────────────────────────┐
                        │                        │                        │
                        ▼                        ▼                        ▼
              ┌───────────────────┐    ┌───────────────────┐    ┌───────────────────┐
              │    SUPER_ADMIN    │    │       ADMIN       │    │   KYC_REVIEWER    │
              │(Root, IAM, Config)│    │ (Platform Ops Lead│    │(Provider Ingestion│
              └───────────────────┘    └───────────────────┘    └───────────────────┘
                        │                        │                        │
                        ▼                        ▼                        ▼
              ┌───────────────────┐    ┌───────────────────┐    ┌───────────────────┐
              │ OPERATIONS_ADMIN  │    │   SUPPORT_ADMIN   │    │   FINANCE_ADMIN   │
              │(Dispatch, Hubs,   │    │ (Disputes, Customer│   │(Settlements, Fees,│
              │  Service Areas)   │    │  Grievances, Tickets)  │ Refunds, Ledgers) │
              └───────────────────┘    └───────────────────┘    └───────────────────┘
```

### 2.1 Role Definitions & Functional Responsibilities

| Role Identifier | Security Clearance | Functional Responsibilities | Restrictions |
| :--- | :--- | :--- | :--- |
| **`SUPER_ADMIN`** | Tier 0 (Root) | Admin user provisioning and deactivation, role assignments, security policy modifications, emergency break-glass procedures, full audit log inspection. Architected for hardware FIDO2 WebAuthn (AAL3 design target) or dual-custody MFA. | Cannot bypass audit logging; mutations require dual-confirmation for destructive changes. Cannot self-approve invitations or role changes. |
| **`ADMIN`** | Tier 1 (Managerial) | General operational leadership, service catalog management, escalation handling, cross-domain managerial overrides, dispute sign-offs. Baseline AAL2 MFA. | Cannot provision `SUPER_ADMIN` accounts or modify IAM security policies. |
| **`KYC_REVIEWER`** | Tier 2 (Operational) | Ingestion and review of provider KYC documents, magic-byte/clean binary inspection, ID matching, standard service approvals, high-risk trade Stage 1 endorsements, structured rejections. Baseline AAL2 MFA. | Blocked from viewing customer financial records, modifying commissions, or altering admin permissions. Cannot perform Stage 2 sign-off. |
| **`OPERATIONS_ADMIN`** | Tier 2 (Operational) | Lucknow CityHub oversight, service area boundary mapping, category configuration, provider availability overrides, dispatch reassignments, and Stage 2 dual-authorization for high-liability services. Baseline AAL2 MFA. | Blocked from performing Stage 1 KYC endorsements or authorizing payouts/refunds. Cannot approve dossiers they submitted or reviewed. |
| **`SUPPORT_ADMIN`** | Tier 3 (Customer Care) | Customer and provider complaint investigation, dispute ticketing, order status tracking, communication mediation, issuing platform credits within bounded caps. Baseline AAL2 MFA. | All customer and provider PII is masked by default; no direct settlement or payout modification access. |
| **`FINANCE_ADMIN`** | Tier 2 (Financial) | Provider settlement processing, bank account verification, customer refund approvals, TDS and GST tax compliance, platform commission rate configuration. Baseline AAL2 MFA. | Blocked from reviewing KYC identity documents or managing admin accounts. |

---

## 3. Administrative Authentication Lifecycle & NIST Assurance Levels

The admin authentication pipeline enforces strict multi-factor verification:

```
[ Admin Client ]                [ Backend API ]                  [ PostgreSQL / Cache ]
       │                               │                                    │
       │  Step 1: POST /api/v1/admin/  │                                    │
       │         auth/login-initiate   │                                    │
       │  (email, password)            │                                    │
       ├──────────────────────────────>│                                    │
       │                               │──> Lookup User (role in ADMIN_ROLES)
       │                               │──> Verify Account Active & Not Locked
       │                               │──> Verify Argon2id Password Hash  │
       │                               │──> Issue MFA Challenge (TTL 5m)   │
       │  200 OK                       │                                    │
       │  { mfaToken, mfaRequired:true }│                                   │
       │<──────────────────────────────┤                                    │
       │                               │                                    │
       │  Step 2: POST /api/v1/admin/  │                                    │
       │         auth/login-verify-mfa │                                    │
       │  (mfaToken, totp / WebAuthn)  │                                    │
       ├──────────────────────────────>│                                    │
       │                               │──> Validate mfaToken Cryptographic Sig
       │                               │──> Verify TOTP (RFC 6238) / FIDO2  │
       │                               │──> Check Replay & Drift Protection │
       │                               │──> Generate Session & Opaque Refresh
       │                               │──> Store Refresh Hash in DB        │
       │                               │──> Issue Short-Lived Access JWT    │
       │  200 OK                       │                                    │
       │  { accessToken (10m) }        │                                    │
       │  Set-Cookie: admin_refresh    │                                    │
       │<──────────────────────────────┤                                    │
```

### 3.1 Qualification of NIST SP 800-63B Authenticator Assurance Levels (AAL)

| Assurance Level | NIST SP 800-63B Requirements | KaamConnect Implementation | Qualification Constraints & Limitations |
| :--- | :--- | :--- | :--- |
| **AAL2 (Standard Baseline)** | Multi-factor authentication using two distinct factors (memorized secret + software TOTP / out-of-band / look-up secret). Phishing resistance is **not** required. | **Argon2id password + RFC 6238 software TOTP** (Google Authenticator, Microsoft Authenticator) + 10 hashed backup recovery codes. | **AiTM Vulnerability**: Software TOTP does not bind to the TLS channel. Susceptible to real-time reverse-proxy phishing (e.g. Evilginx). Classified strictly as AAL2. |
| **AAL3 (High Privilege Target)** | Requires a verifiably **phishing-resistant** hardware authenticator using public-key cryptography. Authenticator must be cryptographically bound to the TLS session and origin. | **WebAuthn / FIDO2 Hardware Security Key** (YubiKey 5 Series) with User Verification (PIN/biometric) + physical presence touch. | **Conditional Qualification**: Applies only when using a certified hardware token (FIPS 140-2/3 Level 3 or Common Criteria EAL6+ crypto boundary). Multi-device or cloud-synced passkeys do **not** qualify for AAL3. |

> [!IMPORTANT]
> **WebAuthn AAL3 Qualification Requirements**:
> WebAuthn/FIDO2 for `SUPER_ADMIN` is designed as an AAL3 target subject to strict verification:
> 1. **Hardware-Backed Protection**: Keys must reside in dedicated tamper-resistant secure elements; export or extraction is physically impossible.
> 2. **User Verification**: The authenticator must enforce local PIN or biometric verification (`userVerification: "required"`).
> 3. **Verifier-Origin Binding**: The signature must cryptographically bind to `rpId: "admin.kaamconnect.com"` over TLS 1.3, preventing proxy relay.
> 4. **Enterprise Attestation**: Key enrollment validates authenticator AAGUID against an approved FIDO Alliance certified device list.

---

## 4. Secure TOTP Secret Protection Architecture

For standard administrative tiers operating at AAL2, TOTP secret keys are protected through multi-layered cryptographic controls:

```
                  TOTP Provisioning & Decryption Boundary
 ┌────────────────────────────────────────────────────────────────────────┐
 │ 1. Key Generation: crypto.randomBytes(20) -> 160-bit Base32 Secret     │
 └───────────────────────────────────┬────────────────────────────────────┘
                                     │
                                     ▼
 ┌────────────────────────────────────────────────────────────────────────┐
 │ 2. Encryption at Rest: AES-256-GCM using Managed KEK (AWS/GCP KMS)     │
 │    - Stored: totpSecretEncrypted, totpAuthTag, totpIv (unique 96-bit)  │
 └───────────────────────────────────┬────────────────────────────────────┘
                                     │
                                     ▼
 ┌────────────────────────────────────────────────────────────────────────┐
 │ 3. Decryption Boundary: In-Memory Only During Step 2 Auth              │
 │    - Decrypted buffer destroyed immediately after HMAC evaluation.     │
 │    - Strictly ZERO logging: Redacted from all API logs, Sentry & debug │
 └───────────────────────────────────┬────────────────────────────────────┘
                                     │
                                     ▼
 ┌────────────────────────────────────────────────────────────────────────┐
 │ 4. Replay & Drift Check: RFC 6238 (30s window, +-1 drift tolerance)    │
 │    - lastTotpStep updated atomically to prevent 30s token re-use.      │
 └────────────────────────────────────────────────────────────────────────┘
```

### 4.1 Key Management & Encryption at Rest
1. **Managed Key Protection**: The Key Encryption Key (`ADMIN_MFA_ENCRYPTION_KEY`) is managed via an enterprise Key Management Service (AWS KMS or GCP Cloud KMS) with IAM policies restricting access exclusively to the API production runtime role.
2. **Encryption Parameters**: AES-256-GCM authenticated encryption. Each secret is encrypted with a cryptographically unique 96-bit Initialization Vector (`totpIv`) and produces a 128-bit authentication tag (`totpAuthTag`).
3. **Decryption Boundary**: Decryption occurs strictly in-memory during Step 2 authentication. Plaintext secret strings are never written to disk, never cached in Redis, and never included in error stack traces or logs.
4. **Key Rotation Protocol**: When the KMS KEK is rotated, a background maintenance script decrypts the Data Encryption Keys (DEKs) using the previous KMS key version and re-encrypts them under the new KMS key version without altering user secrets.

### 4.2 Backup Recovery Codes as Alternative Recovery
- **Alternative Recovery Invariant**: Backup recovery codes are strictly an **alternative recovery mechanism** to regain access when an authenticator device is lost or inaccessible. They are **never** used as an additional factor concurrently with TOTP.
- **Generation & Display**: 10 single-use codes formatted as `XXXX-XXXX-XXXX` are generated during enrollment and displayed exactly once.
- **Argon2id Hashing**: Stored exclusively as Argon2id hashes in `admin_recovery_codes`. Raw codes are never stored.
- **Atomic Consumption**: When redeemed, the code record is atomically updated (`usedAt = now()`) inside a serializable transaction. Re-use is cryptographically and logically impossible.

---

## 5. Admin Provisioning, Invitations & Onboarding Lifecycle

Admin accounts **cannot** be created through self-service or public registration:

```
    [ SUPER_ADMIN ]                               [ Invitee Admin ]
           │                                              │
           │ 1. POST /api/v1/admin/invitations            │
           │    (email, role, department)                 │
           ▼                                              │
    ┌──────────────┐                                      │
    │ Generates    │                                      │
    │ 256-bit CSPRNG│                                     │
    │ Token Hash   │                                      │
    └──────┬───────┘                                      │
           │                                              │
           │ 2. Email dispatched with one-time link       │
           ├─────────────────────────────────────────────>│
           │                                              │ 3. Follows link (within 48h)
           │                                              │    POST /api/v1/admin/auth/invitation/accept
           │                                              │    (sets strong Argon2id password)
           │                                              ▼
           │                                       ┌──────────────┐
           │                                       │ Status:      │
           │                                       │ PENDING_MFA_ │
           │                                       │ ENROLLMENT   │
           │                                       └──────┬───────┘
           │                                              │
           │                                              │ 4. Scans QR Code (RFC 6238)
           │                                              │    POST /api/v1/admin/auth/invitation/complete-mfa
           │                                              │    (submits first valid code)
           │                                              ▼
           │                                       ┌──────────────┐
           │                                       │ Issues 10    │
           │                                       │ Backup Codes │
           │                                       │ Status:ACTIVE│
           │                                       └──────┬───────┘
           │                                              │
           │                                              ▼
           │                                    Admin Session Created
```

### 5.1 Invitation Security Controls
1. **Token Entropy**: Invitations use a 256-bit cryptographically secure pseudorandom token (`crypto.randomBytes(32).toString('hex')`).
2. **Database Storage**: The raw token is **never stored**. Only its SHA-256 hash (`invitationTokenHash`) is stored in `admin_invitations`.
3. **Configurable Expiry**: Maximum **48 hours**. Expired tokens return `410 Gone`.
4. **Strict Identity & Role Binding**:
   - The invitation is bound immutably to the target corporate `email` and pre-assigned `assignedRole`.
   - The invitee cannot alter their email address or elevate their assigned role during acceptance.
   - Acceptance requires proving control of the target email inbox via a cryptographically signed callback link.
5. **SUPER_ADMIN Authorization & Privilege Protection**:
   - Only `SUPER_ADMIN` accounts can issue invitations.
   - An administrator cannot invite a user to a tier higher than their own.
   - Inviting another `SUPER_ADMIN` requires **Dual Authorization** (confirmation by a second `SUPER_ADMIN`).
6. **Revocation & Resend Policy**:
   - A `SUPER_ADMIN` may revoke any pending invitation via `DELETE /api/v1/admin/invitations/:id`.
   - Resending an invitation generates a brand-new 256-bit token, atomically marks the prior token revoked (`isRevoked = true`), and resets the 48-hour window.
7. **No Operational Access Before MFA Enrollment**:
   - Accepting an invitation creates the user account in state `PENDING_MFA_ENROLLMENT`.
   - The account is **barred from operational API calls and access tokens** until password setup, TOTP verification, and backup code acknowledgment are fully completed.

---

## 6. MFA Device Replacement, Emergency Reset & Break-Glass Recovery

### 6.1 Device Replacement (Self-Service with Active MFA)
If an administrator acquires a new phone or authenticator device while still possessing access:
1. Admin navigates to `/admin/security/mfa/replace`.
2. Admin must authenticate with their current active TOTP code.
3. System generates a new AES-256-GCM encrypted TOTP secret and QR code.
4. Admin submits a valid code from the new device.
5. Old secret is purged; old backup codes are revoked; 10 fresh backup recovery codes are issued; existing active sessions are terminated globally (`tokenVersion` incremented).

### 6.2 Emergency MFA Reset (Dual-Authorization Protocol)
If an administrator loses their authenticator device **and** exhausts all 10 backup codes:
1. **Self-Service Reset Prohibited**: Admins cannot reset their own MFA under any circumstances.
2. **Offline Out-of-Band Identity Verification**: Verified by Operations/HR via physical presence or verified video call + government photo ID check.
3. **Dual-Authorization Workflow**:
   - **Stage 1 (Initiation)**: A `SUPER_ADMIN` submits `POST /api/v1/admin/users/:id/mfa-reset-initiate` documenting verification method and rationale.
   - **Stage 2 (Sign-Off)**: A **second independent `SUPER_ADMIN`** reviews the request and signs off via `POST /api/v1/admin/users/:id/mfa-reset-confirm`.
   - Anti-collusion enforces `initiatorId !== approverId`.
4. **Post-Reset State**: Target account transitions to `PENDING_MFA_ENROLLMENT`; active sessions are terminated; audit event `ADMIN_MFA_RESET_EXECUTED` logged.

### 6.3 `SUPER_ADMIN` Recovery & Emergency Break-Glass Protocol
1. **Split-Secret Architecture**: Emergency root credentials partitioned into 2-of-3 Shamir Secret Shards stored in physical tamper-evident safes in separate Lucknow locations.
2. **Dual Custody**: Reconstructing credentials requires the physical presence of at least two designated corporate officers.
3. **Strict Time-Bound Access**: Break-glass sessions are clamped to an **ephemeral 4-hour maximum TTL**.
4. **Immediate Real-Time Alerting**: SMS, email, and Slack broadcasts sent to all directors and technical leads upon activation.
5. **Mandatory Post-Use Audit & Credential Disposal**: Mandatory incident post-mortem within 24 hours; all break-glass credentials and Shamir shares must be permanently destroyed and re-generated under full dual-custody audit.

---

## 7. Session Architecture & Token Lifecycle

### 7.1 Short-Lived Access JWTs
- **Payload**:
  ```json
  {
    "sub": "usr_adm_01HQZ8X...",
    "email": "operations.lead@kaamconnect.com",
    "role": "OPERATIONS_ADMIN",
    "adminProfileId": "adm_01HQZ9...",
    "tokenVersion": 3,
    "aud": "kaamconnect-admin-api",
    "iss": "kaamconnect-auth-engine",
    "iat": 1774345000,
    "exp": 1774345600
  }
  ```
- **Lifetime**: 10 minutes (600 seconds) maximum.
- **Signing**: HMAC-SHA256 with dedicated `ADMIN_JWT_SECRET`.

### 7.2 Opaque Rotating Refresh Tokens
- **Representation**: 256-bit cryptographically secure random bytes (`crypto.randomBytes(32).toString('hex')`).
- **Database Storage**: Stored exclusively as SHA-256 hashes in `admin_sessions`.
- **Lifetime**: 8 hours with inactivity timeout of 60 minutes.
- **Rotation Protocol**: Every call to `POST /api/v1/admin/auth/refresh` issues a new refresh token and invalidates the previous one.
- **Replay Theft Detection**: If an already-rotated token is presented, the system terminates the entire session family immediately and increments `User.tokenVersion`.

### 7.3 Cookie Protection
- Stored in cookie `__Host-kaamconnect_admin_refresh`:
  - `Path=/api/v1/admin/auth`: Scoped exclusively to the admin auth path.
  - `HttpOnly`: Inaccessible to JavaScript.
  - `Secure`: Transmitted only over TLS 1.3/HTTPS.
  - `SameSite=Strict`: Immune to ambient cross-site transmission.

---

## 8. Summary of Architectural Assurance Decisions

1. **AAL2 Baseline**: Password + software TOTP + backup codes meet NIST SP 800-63B AAL2 for operational administrative tiers.
2. **Conditional AAL3 Target for Super Admin**: Hardware-backed FIDO2 / WebAuthn security keys specified for root credentials, subject to certified hardware attestation, user verification, and verifier-origin binding.
3. **Zero Plaintext Secrets**: Argon2id for passwords and recovery codes; AES-256-GCM for TOTP secrets; SHA-256 for invitations and refresh tokens.
4. **No Pre-MFA Entry**: Invitations require password creation and verified MFA enrollment before granting administrative standing.
5. **Fail-Closed Dual Custody**: Break-glass recovery requires multi-party authorization and triggers real-time executive alerts.
