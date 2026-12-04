# KaamConnect — Architecture Decision Records (ADR)
### Phase 3, Batch 2C-A — Provider Authentication & Onboarding Architecture Corrections

> **Document Version:** 1.0.0  
> **Status:** Architecture Decisions Approved for Documentation Only  
> **Target Module:** `docs/provider-onboarding/`  
> **Author:** KaamConnect Core Architecture Team  

---

## Index of Architecture Decisions

1. [ADR-001: Personal Data Minimization in Provider Onboarding](#adr-001-personal-data-minimization-in-provider-onboarding)
2. [ADR-002: Four-Way Aadhaar Privacy & Alternative Document Equality](#adr-002-four-way-aadhaar-privacy--alternative-document-equality)
3. [ADR-003: Storage-Provider-Accurate Ingestion & Document Ingestion States](#adr-003-storage-provider-accurate-ingestion--document-ingestion-states)
4. [ADR-004: Anti-Cascade Relational Integrity, Soft Deletion & Statutory Record Retention](#adr-004-anti-cascade-relational-integrity-soft-deletion--statutory-record-retention)
5. [ADR-005: Admin Verification Decoupling & Batch 2C/2D Integration Boundary](#adr-005-admin-verification-decoupling--batch-2c2d-integration-boundary)
6. [ADR-006: Centralized Seven-Factor Dispatch Eligibility Invariant](#adr-006-centralized-seven-factor-dispatch-eligibility-invariant)

---

## ADR-001: Personal Data Minimization in Provider Onboarding

### Context
During Step 2 of provider onboarding, the frontend collects `fullName`, `fatherName`, `dob`, `gender`, and `emergencyPhone`. Under the **Digital Personal Data Protection (DPDP) Act 2023**, personal data collection must be limited strictly to what is necessary for the specified purpose. Blue-collar tradespeople frequently abandon onboarding flows when faced with high-friction, sensitive personal disclosures before platform value is demonstrated. Storing unnecessary personal information also increases organizational liability in the event of a security breach.

### Decision
1. **`fatherName`**: Made **strictly optional**. Legacy Indian address verification and UP Police character certificates frequently reference guardian names; however, modern digital identity verification does not require an independent database column. If omitted by the provider, verification proceeds solely against the uploaded identity document.
2. **`dob` (Date of Birth)**:
   - **Step 2 (Registration)**: Full exact date of birth is **not required**. The provider makes a simple, auditable legal declaration of age of majority ($\ge 18$ years old) to prevent child labor and satisfy platform terms.
   - **Step 4 (PAN / Tax Verification)**: Exact DOB is **mandatory** at Step 4 exclusively for algorithmic matching against the Income Tax Department / NSDL PAN database for TDS compliance. Exact DOB is encrypted at rest (**AES-256-GCM**) and accessible solely to verification officers and the provider.
3. **`gender`**: Made **strictly optional**. Collected solely to support opt-in matching for female customers requesting verified female service professionals for personal care and in-home cleaning services. Never displayed publicly on the provider profile card.
4. **`emergencyPhone`**:
   - **Step 2 (Registration)**: Made **optional** during initial profile registration to minimize onboarding friction and drop-off.
   - **Dispatch & Marketplace Activation**: Made **strictly mandatory** before dispatch eligibility can evaluate to `true` (the provider cannot toggle `ONLINE` or receive booking assignments without an emergency contact).
   - **Access Segregation**: Accessible **exclusively** to the Safety and Incident Response Team during physical field emergencies, on-site injuries, or road accidents in Lucknow. Completely hidden from customers, standard operators, and marketing systems.

### Consequences
- **Positive:** Complies with DPDP purpose limitation and data minimization; dramatically lowers onboarding drop-off; guarantees worker safety protections prior to field dispatch; segregates emergency contact data.
- **Negative:** Providers who omit emergency contacts during Step 2 must be prompted to provide one before they can go online to receive bookings.

---

## ADR-002: Four-Way Aadhaar Privacy & Alternative Document Equality

### Context
Aadhaar is India's national biometric identification system. Under Supreme Court precedent (*Puttaswamy 2018*) and UIDAI regulations, private commercial entities cannot mandate Aadhaar as the exclusive identity document, nor can they store raw 12-digit Aadhaar numbers without specialized license (CIDR / AUA / KUA).

### Decision
1. **Four-Way Architectural Delineation**:
   - **Full Aadhaar (12 digits):** Strictly prohibited from storage in any database, cache, log, or telemetry.
   - **Masked Aadhaar (`XXXX-XXXX-1234`):** Only the last 4 digits are stored in `ProviderProfile.maskedAadhaar` for customer and dispute reference.
   - **Uploaded Document Image:** Binary image stored in private cloud storage using server-side encryption (**AES-256-GCM**). Providers are instructed to redact the first 8 digits or upload masked e-Aadhaar.
   - **Verification Reference & Result:** Cryptographic assertion token (`kycReferenceId`), status (`VERIFIED`/`REJECTED`), timestamp, and officer ID stored in PostgreSQL.
2. **Alternative Document Equality**: Aadhaar cannot be the sole acceptable document. The architecture grants full parity to alternative government credentials:
   - **Voter ID (EPIC)**
   - **Driving License**
   - **Passport**
   - **PAN Card** (Mandatory for TDS tax compliance under Section 194C/194M)

### Consequences
- **Positive:** Complies with UIDAI directives and constitutional privacy standards; prevents catastrophic identity leak; accommodates workers without Aadhaar access.
- **Negative:** Admin verification workflows must support multiple document layouts and manual verification patterns.

---

## ADR-003: Storage-Provider-Accurate Ingestion & Two-Tier Ingestion State Machine

### Context
Earlier specifications assumed cloud storage pre-signed `PUT` URLs support arbitrary `Content-Length-Range` headers. In reality, cloud storage providers (AWS S3, Google Cloud Storage) require an **exact `Content-Length`** header matching the signature for `PUT` operations, or support ranges only via form-based `POST` policies. Furthermore, conflating technical binary malware scanning with administrative business verification introduces severe risks of infected files entering administrative queues or being viewed by staff.

### Decision
1. **Accurate Upload Architecture**:
   - The backend signs `PUT` URLs against the client's pre-declared exact byte count, or issues storage `POST` policies with range conditions `[51200, 5242880]` (50 KB to 5 MB).
2. **Mandatory Backend Independent Verification**:
   - On confirmation (`POST /documents/confirm`), the backend queries `HeadObject` on cloud storage to retrieve the actual byte size.
   - The backend reads the initial 16 bytes via HTTP range request to verify magic numbers (JPEG: `FF D8 FF`, PNG: `89 50 4E 47`, PDF: `%PDF-`).
   - The backend computes a SHA-256 checksum and marks the file as `QUARANTINED` before queueing an asynchronous ClamAV virus scan.
3. **Decoupled Two-Tier State Machine**:
   - **Tier 1 — Technical Ingestion Pipeline (`ingestionStatus`)**:
     $$\text{UPLOAD\_PENDING} \longrightarrow \text{QUARANTINED} \longrightarrow \text{SCANNING} \longrightarrow \begin{cases} \text{CLEAN} \\ \text{REJECTED} \end{cases}$$
   - **Tier 2 — Administrative Review Pipeline (`verificationStatus`)**:
     $$\text{CLEAN} \longrightarrow \text{ADMIN\_REVIEW} \longrightarrow \begin{cases} \text{VERIFIED} \\ \text{REJECTED} \end{cases}$$
   - **Fail-Closed Security Invariant**: Unscanned, quarantined, scanning, failed, expired, and rejected files remain **inaccessible** to the admin review queue and public endpoints. A file must achieve technical `CLEAN` status before it can enter `ADMIN_REVIEW`. If the antivirus scanner fails or times out, the file fails closed into `REJECTED`.
4. **Auditable Orphan File Cleanup**:
   - Abandoned `UPLOAD_PENDING` and `REJECTED` quarantine files are swept after 24 hours by an auditable background job, preserving an audit log entry while deleting the binary payload.

### Consequences
- **Positive:** Mathematically prevents malicious binaries and unverified uploads from reaching administrative staff; handles storage upload protocols correctly; establishes clear failure boundaries.
- **Negative:** Requires background queue processing (BullMQ / Redis) for ClamAV scans and a 2-tier database state model.

---

## ADR-004: Anti-Cascade Relational Integrity, Soft Deletion, Legal Holds & Operational Retention Defaults

### Context
The initial database schema defined `onDelete: Cascade` on several provider relationships. If a provider record is hard-deleted from SQL, linked bookings, dispute histories, payment settlements, and commission ledgers would be permanently erased. Previous drafts cited Sections 194C/194M as establishing a universal seven-year statutory retention rule; however, Sections 194C and 194M of the Income Tax Act 1961 strictly govern TDS deduction obligations on payments to contractors, rather than dictating a blanket 7-year document retention period across all platform data. Data retention policies must balance Indian corporate, taxation, and limitation periods with DPDP minimization principles, and must be treated as proposed operational defaults pending formal legal verification.

### Decision
1. **Permanent Prohibition of Hard SQL Deletion**:
   - Deleting an operational provider using `DELETE FROM provider_profiles` is blocked at both the application and database foreign key level (`onDelete: Restrict` on `Booking`, `Settlement`, `Commission`, and `Review`).
2. **Soft Deletion Protocol**:
   - Account closure marks `User.status = INACTIVE`, `ProviderProfile.isSuspended = true`, `availability = OFFLINE`, and records `deactivatedAt = now()`.
3. **Proposed Operational Retention Defaults (Subject to Legal Verification)**:
   - All retention durations are defined as configurable operational defaults (`RETENTION_*_DAYS`) rather than statutory absolutes until formally ratified by corporate legal counsel:
     - **Financial & Settlement Ledgers**: Proposed default of **7 years** (2,555 days) to support tax assessments and financial auditing.
     - **Booking & Consumer Dispute History**: Proposed default of **3 years** (1,095 days) aligned with the Indian Limitation Act 1963 for commercial contractual claims.
     - **KYC Document Binaries**: Proposed default of **180 days** post-deactivation to handle pending chargebacks and law enforcement inquiries, after which cloud storage lifecycles purge the binary objects while retaining an anonymized cryptographic verification audit hash.
4. **Legal-Hold Override (`isLegalHold`)**:
   - When `ProviderProfile.isLegalHold === true`, all automated deletion, anonymization, and lifecycle purge routines are **strictly paused** for that provider, overriding all standard retention expirations.
5. **Dual Sign-Off Approval Gate for Production Deletion**:
   - Physical deletion or irreversible anonymization of production records requires documented dual authorization (Legal Counsel + Data Protection Officer / Admin lead). No automated routine may bypass this sign-off.
   - PII anonymization is preferred over row deletion to preserve relational and reporting integrity.

### Consequences
- **Positive:** Protects financial auditability, dispute defense, and tax compliance; prevents unlawful destruction of records during active disputes via legal holds; ensures safe, auditable operational retention.
- **Negative:** Requires operational tooling for managing legal holds and approval workflows prior to data destruction.

---

## ADR-005: Admin Verification Decoupling & Batch 2C/2D Integration Boundary

### Context
Admin authentication and operations are scheduled for Batch 2D. Implementing partial admin verification or mock bypasses during Batch 2C introduces critical security backdoors, hardcoded credentials, and privilege escalation vulnerabilities.

### Decision
1. **Strict Batch 2C Scope**:
   - Batch 2C-B implements provider onboarding endpoints up to submitting the completed application (`POST /api/v1/providers/onboarding/submit`), which transitions the status to `UNDER_REVIEW`.
2. **Admin Verification Reserved for Batch 2D**:
   - Admin verification endpoints (`/api/v1/admin/providers/*`) are specified in Batch 2C-A as interface contracts, but **will not be implemented or exposed** in Batch 2C-B.
   - Batch 2C will contain **zero hardcoded admin credentials**, zero public verification routes, and zero self-approval mechanisms.
   - Automated testing in Batch 2C will invoke internal service mocks or direct database state fixtures to simulate verified providers, without compromising API gateway route security.

### Consequences
- **Positive:** Eliminates security backdoors; maintains clean separation of concerns between provider and admin personas.
- **Negative:** End-to-end verification via public HTTP endpoints requires Batch 2D implementation.

---

## ADR-006: Centralized Seven-Factor Dispatch Eligibility Invariant

### Context
Unverified or suspended providers receiving live customer dispatch offers poses severe physical safety, brand liability, and regulatory risks. Scattering eligibility checks across multiple controllers or relying on client query parameters leads to logic drift and bypass vulnerabilities.

### Decision
1. **Centralized Predicate**:
   - A single, reusable pure function `isProviderEligibleForDispatch(provider, booking)` governs dispatch eligibility.
2. **The Seven Mandatory Factors**:
   $$\text{Eligible}(P, B) \iff C_1 \land C_2 \land C_3 \land C_4 \land C_5 \land C_6 \land C_7$$
   - $C_1$: `verificationStatus === "VERIFIED"`
   - $C_2$: `isSuspended === false` AND `user.status === "ACTIVE"`
   - $C_3$: `availability === "ONLINE"`
   - $C_4$: `ProviderService.isActive === true` for the exact booking's `serviceId`
   - $C_5$: `ProviderServiceArea` mapped to the exact booking's `serviceAreaId`
   - $C_6$: `CityHub.isActive === true` (Lucknow Hub operational)
   - $C_7$: `emergencyPhone !== null && emergencyPhone.length >= 10` (Field safety next-of-kin verified)
3. **Database-Level Enforcement**:
   - The same 7 conditions are embedded as non-bypassable `WHERE` clauses in SQL dispatch broadcast queries.

### Consequences
- **Positive:** Mathematically impossible for unverified, suspended, or unmapped providers to receive bookings; single source of truth for marketplace dispatch.
- **Negative:** Requires joining `provider_services`, `provider_service_areas`, `service_areas`, and `city_hubs` in dispatch queries, requiring composite database indexes on `[serviceId, isActive]` and `[serviceAreaId, providerId]`.
