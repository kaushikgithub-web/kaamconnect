# KaamConnect — Admin Role-Based Access Control (RBAC) Matrix
### Phase 3, Batch 2D-A — Technical Architecture & Specification

> **Document Version:** 1.2.0  
> **Status:** Architectural Design (Batch 2D-A) — Security Hardened & Frozen for Implementation Approval  
> **Target Module:** `apps/api/` (Administrative Authorization Engine & Middleware)  
> **Security Baseline:** Designed in alignment with OWASP ASVS v4.0 Level 3, India DPDP Act 2023, and CERT-In directions.

---

## 1. Domain Permission Matrices

The permissions matrix enforces strict role-based access control (RBAC). Capabilities are categorized as:
- `ALLOW`: Permitted by default for this role.
- `DENY`: Strictly forbidden; API returns `403 Forbidden`.
- `SCOPED`: Permitted subject to contextual limits (e.g. monetary caps, assigned tickets).
- `FOUR_EYES`: Requires dual-authorization sign-off by two distinct administrative officers.

---

### 1.1 Provider Onboarding, KYC & Profile Review

| Capability / API Operation | `SUPER_ADMIN` | `ADMIN` | `KYC_REVIEWER` | `OPERATIONS_ADMIN` | `SUPPORT_ADMIN` | `FINANCE_ADMIN` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **View Pending KYC Queue** (`GET /api/v1/admin/kyc/queue`) | `ALLOW` | `ALLOW` | `ALLOW` | `ALLOW` | `DENY` | `DENY` |
| **Inspect Clean Document Binaries** (TTL $\le 300\text{s}$) | `ALLOW` | `ALLOW` | `ALLOW` | `ALLOW` | `DENY` | `DENY` |
| **Inspect Quarantined Binaries** | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Standard-Risk Service Approval (Single Approval)** | `ALLOW` | `ALLOW` | `ALLOW` | `ALLOW` | `DENY` | `DENY` |
| **High-Liability Service Stage 1 Endorsement** | `ALLOW` | `ALLOW` | `ALLOW` | `DENY` | `DENY` | `DENY` |
| **High-Liability Service Stage 2 Final Approval** | `ALLOW` | `DENY` | `DENY` | `ALLOW` | `DENY` | `DENY` |
| **Issue Structured KYC Rejection** | `ALLOW` | `ALLOW` | `ALLOW` | `ALLOW` | `DENY` | `DENY` |
| **Request Additional KYC Info** (`ACTION_REQUIRED`) | `ALLOW` | `ALLOW` | `ALLOW` | `ALLOW` | `DENY` | `DENY` |
| **Just-In-Time (JIT) Unmask Provider PAN** | `ALLOW` | `ALLOW` | `SCOPED` | `DENY` | `DENY` | `ALLOW` |
| **Set / Release Legal Hold** (`isLegalHold`) | `ALLOW` | `ALLOW` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Suspend / Ban Service Provider** | `ALLOW` | `ALLOW` | `DENY` | `ALLOW` | `DENY` | `DENY` |
| **Waive Adverse Background Check** | `FOUR_EYES` | `FOUR_EYES` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Revoke Provider Suspension / Ban** | `FOUR_EYES` | `FOUR_EYES` | `DENY` | `DENY` | `DENY` | `DENY` |

---

### 1.2 Customer Identity & Profile Management

| Capability / API Operation | `SUPER_ADMIN` | `ADMIN` | `KYC_REVIEWER` | `OPERATIONS_ADMIN` | `SUPPORT_ADMIN` | `FINANCE_ADMIN` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Search / View Customer List** | `ALLOW` | `ALLOW` | `DENY` | `ALLOW` | `ALLOW` | `DENY` |
| **View Customer Profile (Default Masked PII)** | `ALLOW` | `ALLOW` | `DENY` | `ALLOW` | `ALLOW` | `DENY` |
| **JIT Unmask Customer Phone / Address** | `ALLOW` | `ALLOW` | `DENY` | `SCOPED` | `SCOPED` | `DENY` |
| **Suspend / Block Malicious Customer** | `ALLOW` | `ALLOW` | `DENY` | `ALLOW` | `DENY` | `DENY` |
| **Process DPDP Right to Erasure / Deletion** | `ALLOW` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |

---

### 1.3 Service Catalog, Pricing & CityHub Governance

| Capability / API Operation | `SUPER_ADMIN` | `ADMIN` | `KYC_REVIEWER` | `OPERATIONS_ADMIN` | `SUPPORT_ADMIN` | `FINANCE_ADMIN` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Create / Modify Service Categories** | `ALLOW` | `ALLOW` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Configure CityHub Boundaries & Zones** | `ALLOW` | `ALLOW` | `DENY` | `ALLOW` | `DENY` | `DENY` |
| **Define Base Pricing & Inspection Fees** | `ALLOW` | `ALLOW` | `DENY` | `DENY` | `DENY` | `FOUR_EYES` |
| **Override Provider Availability / Offline** | `ALLOW` | `ALLOW` | `DENY` | `ALLOW` | `DENY` | `DENY` |

---

### 1.4 Bookings, Dispatch & Dispute Mediation

| Capability / API Operation | `SUPER_ADMIN` | `ADMIN` | `KYC_REVIEWER` | `OPERATIONS_ADMIN` | `SUPPORT_ADMIN` | `FINANCE_ADMIN` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **View Live Booking Feed** (`GET /bookings`) | `ALLOW` | `ALLOW` | `DENY` | `ALLOW` | `ALLOW` | `DENY` |
| **Cancel Booking (Administrative Override)** | `ALLOW` | `ALLOW` | `DENY` | `ALLOW` | `SCOPED` | `DENY` |
| **Override Inspection Quotation Price** | `ALLOW` | `ALLOW` | `DENY` | `ALLOW` | `DENY` | `DENY` |
| **View Customer Complaints Queue** | `ALLOW` | `ALLOW` | `DENY` | `ALLOW` | `ALLOW` | `DENY` |
| **Assign / Escalate Complaint Ticket** | `ALLOW` | `ALLOW` | `DENY` | `ALLOW` | `ALLOW` | `DENY` |
| **Resolve Complaint & Close Dispute** | `ALLOW` | `ALLOW` | `DENY` | `DENY` | `ALLOW` | `DENY` |
| **Issue Platform Goodwill Credits / Coupons** | `ALLOW` | `ALLOW` | `DENY` | `DENY` | `SCOPED` ($\le ₹500$) | `DENY` |

---

### 1.5 Financials, Settlements, Refunds & Commissions

| Capability / API Operation | `SUPER_ADMIN` | `ADMIN` | `KYC_REVIEWER` | `OPERATIONS_ADMIN` | `SUPPORT_ADMIN` | `FINANCE_ADMIN` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **View Financial & Payout Ledgers** | `ALLOW` | `ALLOW` | `DENY` | `DENY` | `DENY` | `ALLOW` |
| **Authorize Provider Settlement Payout** | `ALLOW` | `ALLOW` | `DENY` | `DENY` | `DENY` | `ALLOW` |
| **Place Financial Hold on Provider Payout** | `ALLOW` | `ALLOW` | `DENY` | `ALLOW` | `DENY` | `ALLOW` |
| **Approve Customer Refund ($\le ₹2,000$)** | `ALLOW` | `ALLOW` | `DENY` | `DENY` | `SCOPED` | `ALLOW` |
| **Approve Customer Refund ($> ₹2,000$)** | `ALLOW` | `ALLOW` | `DENY` | `DENY` | `DENY` | `ALLOW` |
| **Modify Platform Commission Rates** | `ALLOW` | `ALLOW` | `DENY` | `DENY` | `DENY` | `FOUR_EYES` |
| **Export Tax, TDS & GST Reports** | `ALLOW` | `ALLOW` | `DENY` | `DENY` | `DENY` | `ALLOW` |

---

### 1.6 Administrator Administration, Audit & Security

| Capability / API Operation | `SUPER_ADMIN` | `ADMIN` | `KYC_REVIEWER` | `OPERATIONS_ADMIN` | `SUPPORT_ADMIN` | `FINANCE_ADMIN` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Invite New Admin User** (`POST /api/v1/admin/invitations`) | `ALLOW` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Invite New SUPER_ADMIN** | `FOUR_EYES` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Assign / Change Admin Role** | `ALLOW` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Deactivate / Suspend Admin User** | `ALLOW` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Initiate Admin MFA Reset** | `ALLOW` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Confirm Admin MFA Reset (Dual Sign-Off)** | `FOUR_EYES` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **View Audit Logs** (`GET /api/v1/admin/audit-logs`) | `ALLOW` | `ALLOW` | `DENY` | `DENY` | `DENY` | `SCOPED` (Finance) |
| **Export Audit Logs ($\le 1,000$ records)** | `ALLOW` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Bulk Export Audit Logs ($> 1,000$ records)** | `FOUR_EYES` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |
| **Modify Security Configuration / Secrets** | `ALLOW` | `DENY` | `DENY` | `DENY` | `DENY` | `DENY` |

---

## 2. Definitive Four-Eyes Approval Rules & Service-Level Risk Matrix

To balance operational agility with customer safety, KaamConnect enforces **service-level risk classification** rather than relying solely on broad trade categories.

```
                             Provider Verification Intake
                                          │
                     ┌────────────────────┴────────────────────┐
                     ▼                                         ▼
         Standard-Risk Services                     High-Liability Services
      (e.g., Faucet Repair, Painting)            (e.g., Mains Pressurization, HV)
                     │                                         │
                     ▼                                         ▼
          Single Review Approval                     Stage 1 Endorsement
          ┌────────────────────┐                   ┌─────────────────────────┐
          │    KYC_REVIEWER    │                   │   KYC_REVIEWER / ADMIN  │
          │  Signs Off (200 OK)│                   │   (Endorses Dossier)    │
          └──────────┬─────────┘                   └───────────┬─────────────┘
                     │                                         │
                     │                                         ▼ Pending Stage 2 (TTL 72h)
                     │                             Stage 2 Final Sign-Off
                     │                             ┌─────────────────────────┐
                     │                             │  OPERATIONS_ADMIN /     │
                     │                             │  SUPER_ADMIN (Approves) │
                     │                             └───────────┬─────────────┘
                     │                                         │
                     └────────────────────┬────────────────────┘
                                          ▼
                                   Provider VERIFIED
                      (Eligible ONLY for Approved Active Services)
```

### 2.1 Service-Level Risk Classification

Within broad trade trades, individual service catalog items are classified individually to manage mixed-risk workloads:

| Trade Category | Service Catalog Item | Risk Level | Rationale | Approval Pathway |
| :--- | :--- | :--- | :--- | :--- |
| **Plumbing** | Faucet, Tap & Shower Repair | **Standard** | Low physical hazard; minor localized leakage liability. | **Single Approval** (`KYC_REVIEWER`) |
| **Plumbing** | Drain & Sink Unblocking | **Standard** | Non-pressurized residential drainage. | **Single Approval** (`KYC_REVIEWER`) |
| **Plumbing** | Pressurized Main Pipeline Works | **High** | Risk of building flooding, pipe burst, municipal line damage. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 |
| **Plumbing** | Commercial Booster Pump Installation | **High** | High-pressure hydraulic electrical systems. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 |
| **Electrical** | Light Fixture & Ceiling Fan Fitting | **Standard** | Standard low-voltage residential branch circuit. | **Single Approval** (`KYC_REVIEWER`) |
| **Electrical** | Switchboard & Socket Replacement | **Standard** | Isolated low-voltage residential branch circuit. | **Single Approval** (`KYC_REVIEWER`) |
| **Electrical** | Main Distribution Board (DB) & 3-Phase | **High** | Risk of arc flash, severe electrocution, structural fire. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 |
| **Electrical** | Solar Inverter & Grid Tie-In | **High** | Grid interconnection hazards, battery chemical explosion. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 |
| **Appliances** | Refrigerator / Washing Machine Repair | **Standard** | Standard mechanical/electronic servicing. | **Single Approval** (`KYC_REVIEWER`) |
| **Appliances** | LPG Gas Stove & Pipeline Maintenance | **High** | Risk of combustible gas leak, asphyxiation, explosion. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 |
| **Carpentry** | Door Lock / Handle Installation | **Standard** | Basic residential assembly. | **Single Approval** (`KYC_REVIEWER`) |
| **Carpentry** | Structural Roof Truss & Framing | **High** | Fall-from-height and load-bearing collapse risks. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 |
| **Masonry** | Wall Plastering & Floor Tiling | **Standard** | Non-structural aesthetic masonry. | **Single Approval** (`KYC_REVIEWER`) |
| **Masonry** | Load-Bearing Wall Demolition / Beams | **High** | Structural collapse and life-safety hazards. | **Four-Eyes (Dual)**: Stage 1 + Stage 2 |

### 2.2 Preservation of Existing Batch 2C-B Dispatch Invariants
Approval of a service does **not** bypass existing platform safety checks. To become dispatch-eligible, a provider must satisfy **all** of the following conditions established in Batch 2C-B:
1. Provider verification status must be `VERIFIED` (`isVerified === true`).
2. Account status must be `ACTIVE` (`status === ACTIVE`, `isSuspended === false`).
3. Emergency contact phone must be present and verified.
4. Active service mapping: The requested booking's specific service ID must exist in `ProviderService` with `isActive === true`. Standard-risk approval enables dispatch **only** for approved standard services; high-risk services remain blocked until Stage 2 sign-off.
5. Active service area mapping: The requested booking's CityHub and ward must exist in `ProviderServiceArea` with `isActive === true`.
6. CityHub status must be active in Lucknow operations.
7. Availability must be toggled to `ONLINE`.

### 2.3 Strict Invariant Anti-Collusion Rules

1. **Strict Prohibition on Self-Approval**:
   - An administrator cannot approve, endorse, or sign off on their own account, profile, documents, or relatives (`approverId !== targetUserId`).
2. **Strict Prohibition on Dual-Stage Participation by Same Individual**:
   - An administrator who executes Stage 1 endorsement is **cryptographically and logically barred** from executing Stage 2 final approval (`approverId !== reviewerId`).
   - This holds true even if the user possesses `SUPER_ADMIN` privileges or holds dual role assignments. Dual authorization strictly mandates two distinct human beings.
3. **Audit Attribution**:
   - Both Stage 1 and Stage 2 actions produce discrete, non-repudiable audit events in `KycReviewAction` and `AdminActivityLog` capturing `reviewerId`, `approverId`, timestamps, IP addresses, and rationale.

### 2.4 Endorsement Lifecycle, Disagreement & Expiry

1. **Endorsement Validity Window (72-Hour TTL)**:
   - When a `KYC_REVIEWER` endorses a high-risk service in Stage 1, the dossier enters state `PENDING_STAGE2_APPROVAL`.
   - The endorsement carries a **72-hour TTL**. If Stage 2 approval is not completed within 72 hours, the endorsement auto-expires back to `UNDER_REVIEW`, returning the provider to the general review pool.
2. **Disagreement & Stage 2 Rejection**:
   - If the Stage 2 approver disagrees with the endorsement:
     - Approver executes `POST /api/v1/admin/kyc/providers/:id/reject-stage2` with structured feedback.
     - The endorsement is revoked.
     - If the issue is remediable by the provider, the status transitions to `ACTION_REQUIRED` with specific instructions.
     - If fraudulent, the provider is transitioned to `REJECTED` / `SUSPENDED`.
3. **Automatic Endorsement Revocation on Mutation**:
   - If the provider modifies their profile, uploads replacement documents, or is flagged for a consumer dispute while in `PENDING_STAGE2_APPROVAL`, the Stage 1 endorsement is **immediately invalidated**.

---

## 3. Just-In-Time (JIT) PII Unmasking Architecture

To uphold India's **Digital Personal Data Protection (DPDP) Act 2023**:
1. All customer and provider PII (phone numbers, full addresses, bank account numbers, PAN numbers) is masked by default in administrative API responses.
2. An authorized administrator (`KYC_REVIEWER` for PAN, `SUPPORT_ADMIN` for phone/address) may request unmasked data via `POST /api/v1/admin/kyc/providers/:id/unmask-pii`.
3. **Mandatory Audit Rationale**: The API rejects unmasking requests without a valid, specific business rationale ($\ge 15$ characters).
4. **Time-Limited Presentation**: Unmasked data is returned with `Cache-Control: no-store`. Client-side UI automatically re-masks the data after **60 seconds**.
5. **Audit Dispatch**: Dispatches an immutable `KYC_PII_UNMASKED` event recording the administrator's identity, target entity, field unmasked, and rationale.

---

## 4. Tamper-Evident Audit Logging Specification

Every authorized administrative mutation writes to `AdminActivityLog` and `KycReviewAction` within the **same PostgreSQL database transaction** as the operational mutation.

### 4.1 Database Engine Protections & Ownership Separation
- Audit tables are owned exclusively by `kaamconnect_owner`.
- `kaamconnect_api` runtime role is granted `INSERT` and `SELECT` only.
- `UPDATE`, `DELETE`, and `TRUNCATE` permissions are revoked at the PostgreSQL engine level.

### 4.2 Hash Chaining & External Replication
- Every record computes a cryptographic SHA-256 hash chaining to the preceding record using RFC 8785 Canonical JSON Serialization.
- Records are asynchronously replicated to external **AWS S3 Object Lock in Compliance Mode** (7-year retention), establishing dual-layer forensic durability.
- Chain breaks or sequence gaps trigger immediate automated `CHAIN_INTEGRITY_BREACH` security incidents.
- Bulk exports exceeding 1,000 records require independent approval by a second `SUPER_ADMIN`.
