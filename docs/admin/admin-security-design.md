# KaamConnect — Admin Security Design & Threat Model
### Phase 3, Batch 2D-A — Technical Architecture & Specification

> **Document Version:** 1.2.0  
> **Status:** Architectural Design (Batch 2D-A) — Security Hardened & Frozen for Implementation Approval  
> **Target Module:** `apps/api/` (Administrative Domain, Identity & Review Services)  
> **Security Baseline:** Designed in alignment with OWASP ASVS v4.0 Level 3, India DPDP Act 2023, CERT-In Cyber Security Directions, and NIST SP 800-63B guidelines (AAL2 standard baseline; conditional WebAuthn/FIDO2 AAL3 design target for `SUPER_ADMIN`).  
> *Note on Compliance:* This document defines engineering architecture aligned with these standards; it does not claim formal accredited certification.

---

## 1. Executive Security Architecture

The KaamConnect Administrative Portal oversees the platform's core trust boundary in Lucknow, Uttar Pradesh. Administrators possess elevated privileges to approve provider licenses, manage financial reconciliations, investigate disputes, and access identity records.

This document establishes the **defense-in-depth security architecture**, comprehensive **STRIDE threat model**, **tamper-evident audit logging engine**, **cryptographic specifications**, **data minimization controls**, and **failure mitigation protocols** governing all administrative operations.

```
                              Zero-Trust Administrative Boundary
 ┌────────────────────────────────────────────────────────────────────────────────────────┐
 │                                                                                        │
 │  Incoming Request                                                                      │
 │  (Admin Console)                                                                       │
 │         │                                                                              │
 │         ▼                                                                              │
 │  ┌──────────────┐     Strict Origin / Referer Validation (ADMIN_APP_URL allowlist)     │
 │  │ Edge Ingress │ ──> IP Geo-fencing & Edge Rate Limiting                              │
 │  └──────┬───────┘     WAF / TLS 1.3 Termination Only                                   │
 │         │                                                                              │
 │         ▼                                                                              │
 │  ┌──────────────┐     Argon2id Hash + Constant-Time Comparison                         │
 │  │ Auth Service │ ──> AAL2 Baseline: RFC 6238 TOTP (AES-256-GCM Encrypted Secret at Rest)│
 │  │              │ ──> AAL3 Conditional Target: WebAuthn/FIDO2 Hardware Key for Root    │
 │  └──────┬───────┘     Replay-Proof Rotating Refresh Tokens (__Host- Cookie)            │
 │         │                                                                              │
 │         ▼                                                                              │
 │  ┌──────────────┐     Fine-Grained RBAC Guard (SUPER_ADMIN, KYC_REVIEWER, etc.)        │
 │  │ Policy Guard │ ──> Four-Eyes Authorization for High-Liability Approvals             │
 │  └──────┬───────┘     Anti-Collusion Self-Action Blockers                              │
 │         │                                                                              │
 │         ▼                                                                              │
 │  ┌──────────────┐     PII Masked by Default (DPDP Act 2023)                            │
 │  │ Data & S3    │ ──> JIT Unmasking with Mandatory Audit Justification                 │
 │  │ Secure Layer │ ──> CLEAN-Only S3 Access via Short-Lived Presigned URLs (<= 300s)    │
 │  └──────┬───────┘     Aadhaar Uploads DISABLED (AADHAAR_UPLOAD_DISABLED)               │
 │         │                                                                              │
 │         ▼                                                                              │
 │  ┌──────────────┐     Transaction-Serialized Sequence Lock (Prevents Chain Forks)      │
 │  │ Tamper-      │ ──> RFC 8785 Canonical JSON Serialization (JCS)                      │
 │  │ Evident Log  │ ──> Cryptographic SHA-256 Hash Chaining (prevHash + recordHash)      │
 │  │ Engine       │ ──> Database Ownership Separation (kaamconnect_owner vs api role)    │
 │  │              │ ──> External WORM S3 Object Lock (7-Year Immutable Retention)        │
 │  └──────────────┘                                                                      │
 └────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. STRIDE Threat Model & Mitigations

The STRIDE framework analyzes administrative vulnerabilities across six threat categories:

| Threat Category | Potential Attack Vector | Impact Level | Architectural Mitigation |
| :--- | :--- | :--- | :--- |
| **S - Spoofing** | Credential stuffing, brute-force password guessing, session hijacking, or stolen MFA tokens. | **Critical** | • Mandatory Argon2id password hashing with dummy verification.<br>• **AAL2 Baseline**: Mandatory RFC 6238 TOTP with 30s rotation.<br>• **AAL3 Target**: Conditional hardware FIDO2/WebAuthn keys for `SUPER_ADMIN`.<br>• Refresh tokens rotated on every request; token reuse triggers immediate family revocation.<br>• `tokenVersion` server-side invalidation allows instant global termination. |
| **T - Tampering** | Manipulating KYC verification requests, altering document integrity during review, tampering with session cookies, or mutating audit records. | **Critical** | • Strict cryptographic signature verification on JWTs using distinct admin private key (`ADMIN_JWT_SECRET`).<br>• Cookie protection via `__Host-` prefix, `HttpOnly`, `Secure`, `SameSite=Strict`.<br>• SHA-256 checksum validation on all permanent storage objects.<br>• Double-submit CSRF token validation on all state-altering mutation endpoints.<br>• **Tamper-evident audit logs**: Hash-chained records with PostgreSQL permissions revoking `UPDATE`, `DELETE`, and `TRUNCATE`. |
| **R - Repudiation** | An admin reviews or rejects a provider, unmasks PII, or modifies commission rates and denies having performed the action. | **High** | • Structured, tamper-evident `AdminActivityLog` and `KycReviewAction` populated atomically within PostgreSQL transactions.<br>• Every log captures canonical payload, sequence number, `prevHash`, `recordHash`, actor identity, IP, user-agent, action, and targets.<br>• Automated streaming to external WORM S3 Object Lock storage with KMS checkpoint signing. |
| **I - Information Disclosure** | Exposure of provider PAN, bank account numbers, or KYC documents through APIs, client caching, or log aggregation. | **Critical** | • PII masked by default across all admin responses.<br>• Just-In-Time (JIT) unmasking requires dedicated rationale, generating an explicit audit record.<br>• Document inspection uses temporary presigned GET URLs strictly clamped to $\le 300\text{s}$ TTL.<br>• S3 buckets enforce block-public-access; direct public object URLs are impossible.<br>• Aadhaar document ingestion is strictly disabled (`AADHAAR_UPLOAD_DISABLED`). |
| **D - Denial of Service** | Flooding admin login/MFA endpoints to exhaust compute, or locking out legitimate administrators through repeated failed attempts. | **High** | • Multi-tier rate limiting: 5 failed logins per 15 minutes per IP; 5 failed attempts per account triggers 30-minute lockout.<br>• Exponential backoff delay on failed password/MFA evaluations.<br>• Ingress reverse-proxy rate limiting before hitting API workers.<br>• Dual-custody break-glass root recovery protocol available during severe operational lockouts. |
| **E - Elevation of Privilege** | A `KYC_REVIEWER` or `SUPPORT_ADMIN` invoking `SUPER_ADMIN` endpoints (e.g., creating admin users, modifying commissions). | **Critical** | • Fine-grained RBAC middleware evaluating permissions per route.<br>• **Four-Eyes Principle**: Mandatory dual-authorization for high-liability service approvals.<br>• Anti-collusion checks preventing admins from reviewing/approving their own accounts or participating in both approval stages.<br>• Invariant database checks verifying `User.status === ACTIVE` and `User.deletedAt === null` on every query. |

---

## 3. Lucknow Regional Data Minimization & PII Handling

Under the **Digital Personal Data Protection (DPDP) Act 2023**, KaamConnect operates as a Data Fiduciary. Administrative personnel must only process the minimum personal data required for operational duties.

### 3.1 PII Masking Defaults

All API responses returning customer or provider entities must apply default visual and serialization masking:

| Data Element | Default Display Format | Example Masked Output | Permitted Unmasked Roles |
| :--- | :--- | :--- | :--- |
| **Mobile Number** | International prefix + 5 masked digits + last 3 digits | `+91-XXXXX-XX345` | `SUPPORT_ADMIN` (JIT only), `SUPER_ADMIN` |
| **Email Address** | First character + asterisks + domain | `r***@gmail.com` | `SUPER_ADMIN`, `ADMIN` |
| **PAN Card Number** | First 5 chars masked + last 4 chars | `*****1234A` | `KYC_REVIEWER` (JIT only), `FINANCE_ADMIN` |
| **Bank Account No.** | All digits masked except last 4 | `XXXXXXXXXXXX4589` | `FINANCE_ADMIN` (JIT only) |
| **Bank IFSC Code** | Visible bank prefix + masked branch digits | `SBIN000****` | `FINANCE_ADMIN` |
| **Residential Address**| Lucknow Ward/Sector only (e.g., Gomti Nagar, Alambagh) | `Gomti Nagar, Lucknow [Full Address Masked]` | `OPERATIONS_ADMIN` (JIT for dispatch escalations) |
| **Aadhaar Number** | **STRICTLY PROHIBITED** | N/A — Zero Aadhaar storage | **None** (`AADHAAR_UPLOAD_DISABLED`) |

### 3.2 Aadhaar Document Ingestion Freeze Invariant
Following the Batch 2C-C security determination:
1. Aadhaar document uploads are **strictly disabled** platform-wide (`AADHAAR_UPLOAD_DISABLED = true`).
2. The administrative interface shall neither request, render, nor store unmasked or masked Aadhaar physical documents until a cryptographic client-side masking or authorized UIDAI offline e-KYC pipeline is certified.
3. Any attempt to upload or review Aadhaar files is blocked at both client and API validation layers.

### 3.3 Just-In-Time (JIT) PII Unmasking Workflow
When an administrator requires unmasked data (e.g., a `KYC_REVIEWER` verifying a provider's PAN against the Income Tax e-filing portal):
1. **Request**: Admin client sends `POST /api/v1/admin/kyc/providers/:id/unmask-pii` specifying target field (`PAN_NUMBER`) and mandatory text `reason` ($\ge 15$ characters).
2. **Authorization**: RBAC guard checks whether caller's role has `CAN_UNMASK_PII` permission.
3. **Audit Dispatch**: Unmasking event written to `AdminActivityLog` recording `adminId`, `targetProviderId`, `fieldRequested`, and `reason`.
4. **Time-Limited Response**: Unmasked value returned with `Cache-Control: no-store, no-cache, private`. Admin console displays value in a protected view that automatically re-masks after **60 seconds**.

---

## 4. Multi-Factor Authentication (MFA) & WebAuthn / FIDO2 Specifications

### 4.1 Qualification of NIST SP 800-63B Authenticator Assurance Levels (AAL)

Under **NIST SP 800-63B**, authenticator assurance levels are strictly qualified:
- **AAL2 (Standard Admin Baseline)**:
  - Multi-factor authentication combining a memorized secret (Argon2id password) with a software time-based one-time password (RFC 6238 TOTP via Google Authenticator, Microsoft Authenticator) and single-use backup recovery codes.
  - **Phishing Exposure Note**: Software TOTP does **not** provide cryptographic binding to the TLS channel or domain origin. It is susceptible to real-time Adversary-in-the-Middle (AiTM) phishing proxies (e.g., Evilginx) that capture and replay OTP codes within the 30-second window. It is strictly classified as **AAL2**.
- **AAL3 (High Privilege Design Target)**:
  - Designed as an AAL3 target utilizing hardware cryptographic keys (FIDO2 / WebAuthn).
  - **Conditional Qualification Requirements**:
    1. **Hardware-Backed Protection**: Keys must reside in dedicated tamper-resistant secure hardware (FIPS 140-2/3 Level 3 or Common Criteria EAL6+ crypto boundary).
    2. **User Verification**: Local PIN or biometric verification must be enforced by the token (`userVerification: "required"`).
    3. **Verifier-Origin Binding**: The browser and hardware key cryptographically bind the ephemeral server challenge to `rpId: "admin.kaamconnect.com"` over TLS 1.3, preventing proxy relay.
    4. **Attestation Validation**: Authenticator AAGUID must be validated against a verified FIDO Alliance certified device list.
    5. **Explicit Limitation**: Software passkeys, cloud-synced multi-device passkeys, or authenticators lacking hardware cryptographic boundaries do **not** qualify for AAL3.

### 4.2 Secure TOTP Secret Protection Architecture
1. **Encryption at Rest**: Stored Base32 secrets are encrypted using **AES-256-GCM** with a Key Encryption Key (`ADMIN_MFA_ENCRYPTION_KEY`) managed via an external Key Management Service (AWS KMS or GCP Cloud KMS).
   - Stored columns: `totpSecretEncrypted`, `totpAuthTag`, `totpIv` (cryptographically unique 96-bit IV per admin).
2. **Key Access & Decryption Boundary**:
   - Decryption occurs **strictly in-memory** during Step 2 authentication.
   - Plaintext secrets are destroyed immediately following HMAC evaluation.
   - Strictly zero logging: Secrets are excluded from all logging pipelines, Sentry reports, and API responses.
3. **Key Rotation Protocol**:
   - When KMS KEK is rotated, data keys are re-wrapped without altering the underlying user secrets.
4. **Backup Recovery Codes as Alternative Recovery**:
   - Backup recovery codes are strictly an **alternative recovery mechanism** to regain access when an authenticator device is lost or inaccessible. They are **never** used as an additional factor concurrently with TOTP.
   - 10 single-use codes formatted as `XXXX-XXXX-XXXX` are generated during enrollment and displayed exactly once.
   - Stored as **Argon2id** hashes in `admin_recovery_codes`.
   - Atomically marked `usedAt = now()` upon redemption in a serializable transaction. Re-use is prohibited.

### 4.3 Dual-Authorization Emergency MFA Reset
If an administrator loses their authenticator device **and** exhausts all backup codes:
1. **Self-Reset Strictly Blocked**: Admins cannot reset their own MFA.
2. **Offline Out-of-Band Identity Verification**: Verified by Operations/HR via physical presence or verified video call + government photo ID check.
3. **Dual Authorization Sign-Off**:
   - Initiated by `SUPER_ADMIN` via `POST /api/v1/admin/users/:id/mfa-reset-initiate`.
   - Signed off by a second independent `SUPER_ADMIN` via `POST /api/v1/admin/users/:id/mfa-reset-confirm`.
   - Anti-collusion enforces `initiatorId !== approverId`.
4. **Post-Reset State**: Target account transitions to `PENDING_MFA_ENROLLMENT`; active sessions are terminated; audit event `ADMIN_MFA_RESET_EXECUTED` logged.

---

## 5. Admin Invitation & Onboarding Lifecycle

Admin accounts **cannot** be provisioned through self-service registration:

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

1. **Token Generation & Single-Use Consumption**: High-entropy 256-bit CSPRNG token (`crypto.randomBytes(32).toString('hex')`). Consumed atomically in a database transaction (`UPDATE admin_invitations SET status = 'ACCEPTED' WHERE id = :id AND status = 'PENDING' AND expiresAt > now()`).
2. **Storage**: Only the SHA-256 hash (`invitationTokenHash`) is stored in `admin_invitations`.
3. **Configurable Expiry**: Maximum **48 hours**. Expired tokens return `410 Gone`.
4. **Strict Identity & Role Binding**: Bound immutably to the target corporate `email` and pre-assigned `assignedRole`. The invitee cannot alter either during setup. Recipient proves control of the email address via a signed callback link.
5. **SUPER_ADMIN Authorization & Privilege Protection**:
   - Only `SUPER_ADMIN` accounts can issue invitations.
   - An administrator cannot invite a user to a tier higher than their own.
   - Inviting another `SUPER_ADMIN` requires **Dual Authorization** (confirmation by a second `SUPER_ADMIN`).
6. **Revocation & Resend**: `SUPER_ADMIN` can revoke invitations. Resending generates a new 256-bit token, revokes the prior token, and resets the 48-hour window.
7. **No Operational Access Before MFA Enrollment**: Account remains in `PENDING_MFA_ENROLLMENT`. No operational API calls or access tokens can be issued until password creation + TOTP verification + backup code acknowledgement are completed.

---

## 6. Tamper-Evident Audit Logging Architecture & Concurrency Control

Administrative accountability requires non-repudiation, tamper-evidence, and forensic resilience.

```
       Concurrent Admin Mutations
        (Worker 1)      (Worker 2)
            │                │
            ▼                ▼
 ┌──────────────────────────────────────────────┐
 │ 1. Acquire PostgreSQL Row-Level Lock         │
 │    SELECT record_hash, sequence_number       │ ──> Serializes Concurrent Appends
 │    FROM audit_chain_head FOR UPDATE          │     (Eliminates Chain Forks)
 └──────────────────────┬───────────────────────┘
                        │
                        ▼
 ┌──────────────────────────────────────────────┐
 │ 2. Compute Canonical Payload (RFC 8785 JCS)  │ ──> Deterministic UTF-8 Byte Ordering
 └──────────────────────┬───────────────────────┘
                        │
                        ▼
 ┌──────────────────────────────────────────────┐
 │ 3. Compute SHA-256 recordHash                │ ──> SHA-256(prevHash + ":" + canonicalPayload)
 └──────────────────────┬───────────────────────┘
                        │
                        ▼
 ┌──────────────────────────────────────────────┐
 │ 4. Atomic PostgreSQL Insert & Release Lock   │ ──> REVOKE UPDATE, DELETE, TRUNCATE FROM app role
 └──────────────────────┬───────────────────────┘
                        │
                        ▼
 ┌──────────────────────────────────────────────┐
 │ 5. External S3 WORM Sync (Object Lock)       │ ──> 7-Year Immutable Compliance Retention
 └──────────────────────────────────────────────┘
```

### 6.1 Concurrency Serialization & Elimination of Chain Forks
When multiple administrative API workers process mutations concurrently:
1. **Transaction-Level Serialization**: Each audit insertion transaction acquires an exclusive row lock on a dedicated singleton anchor table:
   ```sql
   SELECT sequence_number, record_hash FROM audit_chain_head FOR UPDATE;
   ```
2. **Ordered Sequence Numbering**: The lock serializes transactions, ensuring that Worker B cannot read `record_hash` until Worker A has committed its append. Sequence numbers increase monotonically without gaps or forks.

### 6.2 Genesis Record & Initial Anchor Hash
The hash chain is anchored at system deployment by an immutable **Genesis Record** (`sequenceNumber: 0`):
- `prevHash`: `"0000000000000000000000000000000000000000000000000000000000000000"` (64 zeros).
- `canonicalPayload`: Deterministic initialization string containing platform deployment public keys and UTC epoch.
- `recordHash`: Cryptographic SHA-256 hash of the genesis payload.

### 6.3 Exact Fields in RFC 8785 Canonical Payload (JCS)
To eliminate ambiguity across platforms, serializers, and programming languages, the payload is normalized according to **RFC 8785 JSON Canonicalization Scheme (JCS)**:
```json
{
  "action": "KYC_ENDORSED_STAGE1",
  "actor": {
    "email": "amit.verma@kaamconnect.com",
    "ipAddress": "103.25.44.12",
    "role": "KYC_REVIEWER",
    "userAgent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    "userId": "usr_01HQZ8X9..."
  },
  "eventId": "evt_01HQZ8Y2...",
  "prevHash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "relevantMetadata": {
    "description": "ITI Electrician Grade-1 verified authentic. Endorsed for Stage 2 sign-off.",
    "diffSnapshot": { "verificationStatus": "PENDING_STAGE2_APPROVAL" },
    "justification": "Mandatory high-liability trade review"
  },
  "sequenceNumber": "10482",
  "target": {
    "entityId": "prv_01HQZ78...",
    "entityType": "PROVIDER_PROFILE"
  },
  "timestamp": "2026-11-23T17:15:00.000Z"
}
```

### 6.4 Database Ownership Separation & Permissions
To prevent compromised application roles from subverting audit records:
1. **Table Ownership**: `admin_activity_logs` and `kyc_review_actions` are owned exclusively by `kaamconnect_owner` (migration/DDL superuser).
2. **Runtime Application Role (`kaamconnect_api`)**:
   ```sql
   GRANT SELECT, INSERT ON admin_activity_logs TO kaamconnect_api;
   GRANT SELECT, INSERT ON kyc_review_actions TO kaamconnect_api;
   REVOKE UPDATE, DELETE, TRUNCATE ON admin_activity_logs FROM kaamconnect_api;
   REVOKE UPDATE, DELETE, TRUNCATE ON kyc_review_actions FROM kaamconnect_api;
   ```
3. Even in the event of total application-layer code execution or SQL injection, the database engine strictly rejects any modification or deletion of historical audit records.

### 6.5 Hash Verification, Anomaly Detection & Checkpoints
1. **Automated Verification Engine**: A background worker audits the chain hourly by sequentially recalculating:
   $$\text{expectedHash} = \text{SHA-256}(\text{prevHash} \mathbin{\Vert} \text{":"} \mathbin{\Vert} \text{canonicalPayload})$$
2. **Anomaly Triggers**:
   - Missing sequence numbers (sequence gaps).
   - Duplicate sequence numbers (fork detection).
   - Inverted or non-monotonic timestamps.
   - Hash mismatches.
   - Any anomaly raises an immediate `CHAIN_INTEGRITY_BREACH` critical security alert to the Chief Security Officer and triggers emergency operational review.
3. **Signed Integrity Checkpoints**: Every 1,000 records (or every 6 hours), the system publishes an **Integrity Checkpoint** signed by an asymmetric KMS key (`secp256r1`) anchoring the sequence number and `recordHash` to an external ledger or RFC 3161 Time-Stamp Authority (TSA).

### 6.6 External WORM Storage (S3 Object Lock Compliance Mode)
- Audit logs are streamed in real time to an external AWS S3 bucket configured with **Object Lock in Compliance Mode**:
  - In Compliance Mode, no user—including the AWS account root user—can overwrite or delete objects during the 7-year retention period.
  - **Replication Retries**: Ingestion pipeline uses exponential backoff and a persistent dead-letter queue (DLQ) if external S3 is temporarily unreachable.
  - **Replication Failure Alerting**: Failure to sync after 5 minutes triggers high-priority operational alerts.
  - **Restoration Verification**: Monthly automated jobs verify that logs restored from S3 produce identical cryptographic hash chains to the live database.

### 6.7 Complete Audit Coverage Taxonomy

Every administrative action triggers an immutable audit log:

| Category | Audit Event Identifier | Triggering Operation | Captured Metadata |
| :--- | :--- | :--- | :--- |
| **Authentication** | `ADMIN_AUTH_SUCCESS`<br>`ADMIN_AUTH_FAILED`<br>`ADMIN_AUTH_LOCKED` | Password or MFA verification outcome. | IP, User-Agent, user ID, failure reason. |
| **Invitations** | `ADMIN_INVITATION_CREATED`<br>`ADMIN_INVITATION_ACCEPTED`<br>`ADMIN_INVITATION_REVOKED`<br>`ADMIN_INVITATION_RESENT` | Onboarding lifecycle transitions. | Inviter ID, invitee email, role, token hash. |
| **MFA Lifecycle** | `ADMIN_MFA_ENROLLED`<br>`ADMIN_MFA_REPLACED`<br>`ADMIN_MFA_RESET_INITIATED`<br>`ADMIN_MFA_RESET_CONFIRMED`<br>`ADMIN_RECOVERY_CODE_USED` | TOTP setup, backup code use, or emergency reset. | Admin ID, reset reason, both Super Admin identities for reset. |
| **Session Control** | `ADMIN_SESSION_CREATED`<br>`ADMIN_SESSION_REFRESHED`<br>`ADMIN_SESSION_REVOKED`<br>`ADMIN_SESSION_EXPIRED` | JWT/refresh lifecycle, logout, replay detection. | Family ID, IP, user-agent, termination reason. |
| **IAM & Roles** | `ADMIN_ROLE_CHANGED`<br>`ADMIN_PERMISSION_UPDATED` | Role alterations, permission modifications. | Initiating Super Admin, target admin, old role, new role. |
| **Break-Glass** | `ADMIN_BREAK_GLASS_ACTIVATED`<br>`ADMIN_BREAK_GLASS_DEACTIVATED` | Emergency root session activation. | Both custodian identities, session duration, actions taken. |
| **KYC Operations** | `KYC_DOCUMENT_INSPECTED`<br>`KYC_PII_UNMASKED`<br>`KYC_APPROVED_STAGE1`<br>`KYC_ENDORSED_STAGE1`<br>`KYC_APPROVED_STAGE2`<br>`KYC_REJECTED`<br>`KYC_REJECTED_STAGE2` | Provider document reviews, approvals, and rejections. | Reviewer ID, approver ID, provider ID, document ID, rationale. |
| **Audit Log Access**| `AUDIT_LOG_ACCESSED`<br>`AUDIT_LOG_EXPORT_REQUESTED`<br>`AUDIT_LOG_EXPORT_APPROVED`<br>`AUDIT_LOG_EXPORT_DOWNLOADED` | Inspecting or exporting audit logs. | Query filters, export size, second authorizer ID for bulk export. |
| **Security Config** | `SECURITY_CONFIG_MODIFIED`<br>`SYSTEM_SETTING_CHANGED` | Modifying secrets, rate limits, or CityHub zones. | Diff snapshot, justification. |

### 6.8 Restricted Access to Audit Exports & Dual Authorization
- Only `SUPER_ADMIN` accounts may query or export audit logs.
- Bulk exports exceeding 1,000 records require **Dual Authorization** (confirmation by a second `SUPER_ADMIN`). Self-approval is strictly barred. Both administrator identities and the export justification are recorded permanently.

### 6.9 Distinction: Tamper-Evidence vs. WORM vs. Cryptographic Attribution
> [!IMPORTANT]
> **Engineering Trust Boundary Clarification**:
> - **Tamper-Evidence**: PostgreSQL hash chains detect unauthorized alterations within the application database.
> - **WORM Retention**: S3 Object Lock prevents physical deletion/overwriting by infrastructure administrators.
> - **Cryptographic Attribution & Non-Repudiation**: Non-repudiation is achieved only when records are digitally signed with hardware-backed private keys (HSM/KMS) and anchored via external RFC 3161 timestamps. WORM retention alone preserves data; cryptographic signing proves authorship.

---

## 7. Cookie, Session & Transport Security

1. **Cookie Configuration**:
   - `__Host-kaamconnect_admin_refresh`: `Secure; HttpOnly; SameSite=Strict; Path=/api/v1/admin/auth; Max-Age=28800`.
   - `__Host-kaamconnect_admin_csrf`: `Secure; SameSite=Strict; Path=/`.
2. **Strict Origin & Referer Verification**:
   - All mutation endpoints (`POST`, `PUT`, `PATCH`, `DELETE`) require `Origin` matching `https://admin.kaamconnect.com` (`ADMIN_APP_URL`). Missing or cross-origin requests are rejected with `403 Forbidden`.
3. **Double-Submit CSRF Protection**:
   - Client must transmit the value of `__Host-kaamconnect_admin_csrf` in header `X-CSRF-Token`.

---

## 8. S3 & KYC Document Review Security

1. **Clean-Only Access Invariant**: Admin endpoints strictly refuse to generate presigned view URLs for any document where `ingestionStatus !== 'CLEAN'` or `deletedAt !== null`.
2. **Ephemeral Presigned URLs**: Clamped to a maximum TTL of **300 seconds (5 minutes)** with `response-content-disposition: inline`.
3. **Aadhaar Document Invariant**: Aadhaar uploads are disabled (`AADHAAR_UPLOAD_DISABLED = true`).
4. **Independent Legal Hold**: If `ProviderProfile.isLegalHold === true`, all document deletion is hard-blocked.

---

## 9. Failure Scenarios & Incident Response Protocols

| Incident Scenario | Security Impact | Operational & Technical Mitigation |
| :--- | :--- | :--- |
| **Lost MFA Device & Backup Codes** | Administrator cannot access operational portal. | Self-reset prohibited. Requires offline identity verification + dual-authorization sign-off by two `SUPER_ADMIN`s (`POST /api/v1/admin/users/:id/mfa-reset-confirm`). |
| **Audit Hash Chain Break** | Audit log tampering or database corruption detected. | Verification worker flags `CHAIN_INTEGRITY_BREACH`; alerts security team; reconciles broken sequence against immutable WORM S3 backups. |
| **Session Hijacking / Token Replay** | Attacker presents an already-rotated refresh token. | Immediate revocation of entire token family; `User.tokenVersion` incremented globally; account locked; alert dispatched. |
| **Infrastructure Outage / Total Lockout** | All administrative endpoints or IdP services unreachable. | **Emergency Break-Glass Protocol**: 2-of-3 Shamir split-secret shares combined under dual custody. Ephemeral 4-hour root session with automated real-time alerts and mandatory post-incident audit within 24 hours. |
| **Rogue Reviewer Velocity Anomaly** | Insider attempts to rapidly approve fraudulent providers. | Velocity cap throttles reviewers to max 25 decisions/hour. High-liability services require Four-Eyes approval by an independent Operations Admin. |
