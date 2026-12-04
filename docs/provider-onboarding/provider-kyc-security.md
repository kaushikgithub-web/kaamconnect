

# KaamConnect — Provider KYC & Document Security Specification
### Phase 3, Batch 2C-A — Document Ingestion, Cryptographic Storage, Aadhaar Privacy & Audit Trails

> **Document Version:** 2.1.0  
> **Status:** Architecture Design (Batch 2C-A Final Closure) — Approved for Documentation Only  
> **Target Module:** `apps/api/` (Document Storage & Verification Engine)  
> **Regulatory Reference:** Designed to align with core principles under The Aadhaar Act 2016, Income Tax Act 1961 (TDS obligations), Digital Personal Data Protection (DPDP) Act 2023, and CERT-In Security Guidelines; all retention periods and compliance policies represent proposed operational defaults subject to formal review and verification by competent corporate legal counsel prior to commercial launch.  

---

## 1. Executive Summary & Security Baseline

Provider identity documents contain highly sensitive Personally Identifiable Information (PII) and government credentials, including Aadhaar cards, Permanent Account Numbers (PAN), driving licenses, voter IDs, and profile selfies. Handling these assets requires a defensive, multi-layered security architecture.

The document security architecture enforces:
1. **Zero Public Cloud Storage**: Buckets are 100% private. Direct public internet access is blocked.
2. **Short-Lived Pre-Signed URLs**: Download and view URLs carry a strict 15-minute Time-To-Live (TTL) and are generated on demand only for authenticated owners and audited administrators.
3. **Storage-Provider-Accurate Ingestion**: Correctly separates pre-signed `PUT` constraints from pre-signed `POST` policies, with mandatory backend post-upload independent validation.
4. **Decoupled Two-Tier State Model**: Clearly separates **Technical Binary Ingestion** (`UPLOAD_PENDING` $\rightarrow$ `QUARANTINED` $\rightarrow$ `SCANNING` $\rightarrow$ `CLEAN` / `REJECTED`) from **Administrative Verification** (`CLEAN` $\rightarrow$ `ADMIN_REVIEW` $\rightarrow$ `VERIFIED` / `REJECTED`).
5. **Fail-Closed Malware Scanning**: If antivirus inspection is unavailable or fails, files remain in `QUARANTINED` status and are never promoted to `CLEAN`.
6. **Strict Inaccessible Isolation**: Unscanned, failed, suspicious, expired, and rejected files remain strictly inaccessible to ordinary application workflows and customer interfaces.
7. **Strict Aadhaar Separation & Multi-Document Equality**: Unambiguously delineates Full Aadhaar vs. Masked Aadhaar vs. Document Image vs. Verification Reference. Full Aadhaar is **never persisted**. Alternative government IDs (Voter ID, Driving License, Passport) are fully accepted.
8. **Configurable Retention, Legal Holds & Approval Gates**: Operational defaults for retention are configurable, support non-deletable legal holds (`isLegalHold`), and require dual sign-off (Legal + DPO) before production purging.

---

## 2. Document Taxonomy & Acceptable Alternative Identity Proofs

Under Indian legal precedent and data protection principles, Aadhaar cannot be made the sole mandatory identity document for private platform registration. KaamConnect allows providers to verify their identity and address using alternative government credentials.

### 2.1 Identity Document Options (Primary Identity Proof — Select At Least One)

| Document Identifier | Document Type | Verification Purpose | Accepted Formats | Sizing Ceiling | Mandatory / Alternative |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `AADHAAR_CARD_FRONT` & `BACK` | National Identity & Address | Name, Photo (Front) & Residential Address (Back). | JPEG, PNG, PDF | 5.0 MB each | Alternative Choice A |
| `VOTER_ID` (EPIC) | Election Commission ID | Name, Father/Husband Name, Photo, Address. | JPEG, PNG, PDF | 5.0 MB | Alternative Choice B |
| `DRIVING_LICENSE` | Transport Department ID | Name, Photo, Residential Address, Vehicle Class. | JPEG, PNG, PDF | 5.0 MB | Alternative Choice C |
| `PASSPORT` | Government Passport | Name, Photo, Address, Citizenship. | JPEG, PNG, PDF | 5.0 MB | Alternative Choice D |

### 2.2 Tax, Skill & Safety Documents

| Document Identifier | Document Type | Verification Purpose | Mandatory / Optional | Accepted Formats | Sizing Ceiling |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `PAN_CARD` | Income Tax Permanent Account | Mandatory for TDS withholding and statutory tax remittance. | **Mandatory for Payouts** | JPEG, PNG, PDF | 5.0 MB |
| `PROFILE_SELFIE` | Biometric Face Liveness | In-app frontal photo matching identity document photo. | **Mandatory** | JPEG, PNG | 5.0 MB |
| `TRADE_CERTIFICATE` | Technical Qualification | ITI diploma, skill certification (PMKVY/NSDC). | Optional (Trust Badge) | JPEG, PNG, PDF | 5.0 MB |
| `POLICE_VERIFICATION` | Criminal Background Check | Character certificate issued by Uttar Pradesh Police. | Optional (Priority Listing)| PDF, JPEG | 5.0 MB |

---

## 3. Four-Way Aadhaar & Identity Privacy Distinction

To prevent legal and architectural ambiguities, the system explicitly separates four distinct representations of government identity:

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ 1. Full 12-Digit Aadhaar Number (UID)                                                  │
│    • Status: STRICTLY PROHIBITED FROM PERSISTENCE                                      │
│    • Rule: NEVER stored in databases, Redis, logs, file paths, or backups.             │
│    • Enforcement: Scanned and filtered by client-side and server-side log interceptors.  │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ 2. Masked Aadhaar Number                                                               │
│    • Format: "XXXX-XXXX-1234" (First 8 digits masked; last 4 digits visible).           │
│    • Storage: Persisted in ProviderProfile.maskedAadhaar (VarChar 20).                 │
│    • Purpose: Non-sensitive record reference and provider support disambiguation.      │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ 3. Uploaded Identity Document Image                                                    │
│    • Storage: Encrypted binary in private cloud storage bucket (AES-256-GCM / KMS).    │
│    • Pre-Condition: Provider instructed to upload masked e-Aadhaar or obscure first 8. │
│    • Access: Private IAM only; accessed via 15-minute pre-signed GET URLs.             │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ 4. Identity Verification Reference & Result                                            │
│    • Storage: kycReferenceId (UUID/String), verificationStatus, verifiedAt, verifiedBy.│
│    • Data Content: Cryptographic proof of verification from DigiLocker / Admin audit.  │
│    • Purpose: Proves verification was completed without storing raw identity data.      │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### 3.1 Consent, Encryption & Lifecycle Rules
1. **Explicit Informed Consent**: Before requesting an upload intent, the provider must check an explicit, unbundled consent checkbox complying with DPDP Act principles, detailing:
   - Purpose: Identity validation, tax reporting (TDS), and police background vetting.
   - Storage location and encryption standards.
   - Provider's right to request correction or account closure.
2. **Encryption in Transit & at Rest**:
   - Transit: TLS 1.3 mandatory for all upload and download streams (`HSTS max-age=31536000`).
   - At Rest: Server-Side Encryption with customer-managed or cloud-provider keys using **AES-256-GCM**.
3. **Alternative Document Equality**: A provider selecting Voter ID, Driving License, or Passport faces zero algorithmic disadvantage or fee discrimination compared to a provider using Aadhaar.

---

## 4. Pre-Signed Upload Architecture & Storage Constraints

### 4.1 Storage Provider Upload Realities: PUT vs. POST

> [!WARNING]
> **Cloud Storage Technical Reality**: Pre-signed `PUT` URLs generated by AWS S3 or Google Cloud Storage do **NOT** support arbitrary `Content-Length-Range` header enforcement. In HTTP `PUT`, the signed URL requires an **exact signed `Content-Length`**, or if unsigned, accepts streams until the client finishes or the server times out.

To enforce deterministic sizing and prevent arbitrary storage attacks, KaamConnect supports two valid cloud storage upload architectures:

```
Approach A (Standard - Exact Sized PUT):
Client pre-declares exact file size (e.g. 1,428,512 bytes) 
  ──> Backend generates pre-signed PUT with exact Content-Length 
  ──> Cloud storage rejects any upload differing by even 1 byte.

Approach B (Form-Based S3/GCS POST Policy):
Client requests POST policy 
  ──> Backend generates POST policy with condition: ["content-length-range", 51200, 5242880]
  ──> Cloud storage enforces range natively.
```

Regardless of whether Approach A or B is configured, **the backend Express API must NEVER trust client claims blindly**. The backend performs independent server-side verification during confirmation.

### 4.2 Private S3-Compatible Storage Enforcement & Least Privilege

To ensure that provider KYC binaries are never exposed to the public internet, the storage layer strictly enforces the following controls:

1. **Amazon S3 Block Public Access (Account & Bucket Level)**:
   The KYC bucket must have all four S3 Block Public Access settings permanently enabled:
   - `BlockPublicAcls: true`
   - `IgnorePublicAcls: true`
   - `BlockPublicPolicy: true`
   - `RestrictPublicBuckets: true`
2. **S3 Object Ownership & ACL Compatibility (Bucket Owner Enforced Standard)**:
   Modern cloud storage architectures (AWS S3 post-April 2023) mandate **Bucket owner enforced** Object Ownership, where ACLs are completely disabled. Under this standard, sending `x-amz-acl` headers results in `AccessControlListNotSupported` API errors.
   - **Default Behavior (`STORAGE_ENABLE_ACL=false`)**: Presigned upload URLs and `CopyObject` operations omit all `x-amz-acl` headers. Signed headers match browser upload requirements exactly (`Content-Type`, `Content-Length`, `x-amz-server-side-encryption`).
   - **Legacy Provider Support (`STORAGE_ENABLE_ACL=true`)**: If an S3-compatible provider explicitly requires ACLs (e.g. older MinIO or Ceph clusters), the adapter conditionally includes `x-amz-acl: private`.
   - **Zero Public Access**: Public access remains strictly prohibited under all configurations. Bucket privacy is achieved through Block Public Access, bucket policies, and least-privilege IAM roles rather than object ACLs.
3. **No Permanent Public URLs**:
   The application never stores or returns unauthenticated, permanent S3 object URLs (`https://<bucket>.s3.amazonaws.com/<key>`). All read/view access is mediated strictly via temporary presigned GET URLs with a maximum Time-To-Live (TTL) of **900 seconds (15 minutes)**.
4. **Encryption vs. Privacy Distinction**:
   > [!IMPORTANT]
   > **Server-Side Encryption Does Not Imply Privacy**: Server-side encryption (`x-amz-server-side-encryption: AES256` or `aws:kms`) secures data at rest on physical disk media against physical theft. It does **not** restrict access permissions or make a bucket private. Privacy is enforced exclusively through IAM policies, bucket access controls, Block Public Access flags, and private bucket policies.
5. **Least-Privilege IAM Policy**:
   The backend API application credentials operate under a restricted IAM role containing only the minimal permissions required for KYC processing:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Sid": "AllowKYCDocumentObjectOpsOnly",
         "Effect": "Allow",
         "Action": [
           "s3:PutObject",
           "s3:GetObject",
           "s3:DeleteObject",
           "s3:AbortMultipartUpload"
         ],
         "Resource": "arn:aws:s3:::kaamconnect-provider-kyc/kyc/*"
       }
     ]
   }
   ```
   Administrative bucket permissions (`s3:CreateBucket`, `s3:DeleteBucket`, `s3:PutBucketPolicy`, `s3:PutBucketAcl`) are strictly prohibited from application-tier credentials.

---

## 5. Two-Tier Decoupled Document State Machine (Correction 2)

The architecture strictly decouples **Technical Binary Ingestion** (`ingestionStatus`) from **Administrative Identity Verification** (`verificationStatus`). These are orthogonal concerns representing different stages of trust.

```mermaid
stateDiagram-v2
    [*] --> UPLOAD_PENDING : POST /documents/upload-intent (15m TTL)

    UPLOAD_PENDING --> QUARANTINED : Binary uploaded & Confirmed (POST /confirm)
    UPLOAD_PENDING --> EXPIRED : 15m elapsed without confirmation

    QUARANTINED --> SCANNING : Dispatched to Malware Inspection Worker
    
    SCANNING --> QUARANTINED : Scanner Timeout / Failure (FAIL CLOSED)
    SCANNING --> REJECTED : Malware Detected / Binary Signature Corrupted
    SCANNING --> CLEAN : 0 Viruses, Magic Bytes Match, Size Validated

    state "Administrative Verification Pipeline" as AdminPipeline {
        CLEAN --> ADMIN_REVIEW : Provider submits completed onboarding
        ADMIN_REVIEW --> VERIFIED : Human Officer Approves Legible ID
        ADMIN_REVIEW --> REJECTED : Human Officer Flags Blurry / Name Mismatch
    }

    REJECTED --> UPLOAD_PENDING : Provider initiates replacement upload
    EXPIRED --> [*] : Safe automated cleanup
```

### 5.1 Technical Binary Ingestion States (`ingestionStatus`)

| State | Definition & Operational Meaning | Storage Location | Inaccessible To |
| :--- | :--- | :--- | :--- |
| **`UPLOAD_PENDING`** | Signed URL issued; client has 15 minutes to complete upload. Pre-flight record in cache/DB. | Awaiting binary | All workflows & admins |
| **`QUARANTINED`** | Binary uploaded; placed immediately in isolated quarantine storage. Awaiting or re-evaluating malware scan. | `kyc/quarantine/` | All workflows & admins |
| **`SCANNING`** | Binary is currently streaming through containerized ClamAV / VirusTotal scanner. | Isolated worker | All workflows & admins |
| **`CLEAN`** | Passed exact size check, MIME verification, magic bytes match, and verified zero malware. | `kyc/clean/` | Public workflows (Accessible to Admin) |
| **`REJECTED`** | Binary rejected due to malware detection, magic byte mismatch, or fatal corruption. | Scheduled purge | All workflows & admins |
| **`EXPIRED`** | Upload intent timed out without client confirmation. Nonce invalidated. | Cleaned up | All workflows |

### 5.2 Administrative Identity Verification States (`verificationStatus`)

| State | Definition & Operational Meaning | Triggering Actor | Invariant |
| :--- | :--- | :--- | :--- |
| **`PENDING`** | Document confirmed as `CLEAN`, but onboarding application not yet fully submitted. | System | Pre-submission state |
| **`ADMIN_REVIEW`**| Provider submitted completed application; queued in Lucknow Admin Verification Queue. | Provider | Only `CLEAN` documents enter this state |
| **`VERIFIED`** | Human officer verified name, photo, and address against provider profile. | Admin / Ops | Document is active & trusted |
| **`REJECTED`** | Human officer flagged document for business reason (`BLURRY`, `EXPIRED`, `NAME_MISMATCH`).| Admin / Ops | Provider prompted to re-upload |

### 5.3 Critical Security Invariants for Ingestion
1. **Review Queue Invariant**: Only files in the **`CLEAN`** ingestion state may enter the `ADMIN_REVIEW` queue or be included in onboarding submission payloads.
2. **Fail-Closed Scanning Invariant**: If the malware scanner is offline, crashes, or times out, the file **fails closed**. It remains in `QUARANTINED` status and cannot be promoted to `CLEAN`.
3. **Application Inaccessibility**: Unscanned, failed, suspicious, quarantined, expired, and rejected files remain strictly inaccessible to ordinary application workflows, customer portals, and standard API responses.
4. **Safe Orphan Cleanup**: Files in `UPLOAD_PENDING` that expire (15-minute TTL) are purged via automated cloud storage lifecycle rules without leaving dangling database references. All cleanup events are logged to the security audit trail.

---

## 6. Backend Independent Validation Pipeline

When the client calls `POST /api/v1/providers/onboarding/documents/confirm`, the API executes a mandatory 6-step independent validation pipeline:

```
[ POST /documents/confirm ]
         │
         ▼
[ Step 1: Upload Intent & Ownership Assert ] ──> Is objectKey issued to this provider within 15m?
         │ (Yes)
         ▼
[ Step 2: Cloud HeadObject Query ] ───────────> Does object exist? Retrieve actual ContentLength & ETag.
         │ (Exists)
         ▼
[ Step 3: Server-Side Size Validation ] ──────> Is 50 KB <= actualSize <= 5 MB?
         │ (Valid)
         ▼
[ Step 4: Magic-Number Binary Header Read ] ──> Stream first 16 bytes. Do bytes match declared format?
         │ (Match: JPEG/PNG/PDF)
         ▼
[ Step 5: Checksum Verification ] ────────────> Compute SHA-256 hash; store for tamper detection.
         │ (Computed)
         ▼
[ Step 6: Mark QUARANTINED & Queue Scan ] ────> Move to QUARANTINED. ClamAV promotes to CLEAN on pass.
```

### 6.1 Magic-Number Binary Signatures
The backend reads the first 16 bytes directly from cloud storage (via HTTP range request `bytes=0-15`):

| File Format | Allowed Extension | Expected Magic Bytes (Hexadecimal) |
| :--- | :--- | :--- |
| **JPEG / JPG** | `.jpg`, `.jpeg` | `FF D8 FF` |
| **PNG** | `.png` | `89 50 4E 47 0D 0A 1A 0A` |
| **PDF** | `.pdf` | `25 50 44 46 2D` (`%PDF-`) |

### 6.2 Retry-Safe Object Promotion: Quarantine to Clean Storage Prefix with SHA-256 Verification

> [!IMPORTANT]
> **Cloud Object Storage Move Semantics (Non-Atomic Reality)**: S3-compatible cloud object stores (AWS S3, Cloudflare R2, MinIO) do **not** support atomic cross-key rename or multi-object transactional moves. Moving an object is inherently a two-step operation: `CopyObject` (PUT with `x-amz-copy-source`) followed by `DeleteObject` (DELETE). Describing S3 copy-then-delete as "atomic" is technically inaccurate. The system therefore implements and guarantees a **retry-safe, idempotent move protocol with cryptographic SHA-256 verification**.

#### 6.2.1 Invariant Stages of Object Movement
```
[ Step 1: Pre-Execution Idempotency & Checksum Check ]
       │──> If clean destination exists: Verify BOTH exact size AND SHA-256 checksum!
       │      If checksum matches: Skip copy; delete quarantine source.
       │      If checksum missing or mismatched: ABORT (Fail Closed with StorageIntegrityError).
       │──> If source is deleted & clean destination exists with valid SHA-256: Complete cleanly.
       ▼
[ Step 2: S3 CopyObject to Clean Prefix ]
       │──> PUT /kyc/clean/... with x-amz-copy-source: /<bucket>/kyc/quarantine/...
       │──> Supplies documented AWS S3 header: x-amz-checksum-algorithm: SHA256
       │──> Supplies x-amz-metadata-directive: REPLACE and x-amz-meta-checksum-sha256: <canonical-hex>
       │──> Omits x-amz-checksum-sha256 from CopyObject request (prohibited on bodyless PUT copy)
       │──> Enforces AES-256 encryption (and conditional x-amz-acl: private if enableAcl: true)
       │──> Inspects response body for embedded S3 XML <Error> tags (S3 can return 200 OK with <Error> body)
       │──> If Copy fails or contains embedded error: ABORT. Source remains untouched in quarantine.
       ▼
[ Step 3: Destination Integrity Verification (Pre-Deletion Gate) ]
       │──> HeadObject on /kyc/clean/... with x-amz-checksum-mode: ENABLED
       │──> Server-side computed checksum (x-amz-checksum-sha256) is converted from AWS Base64 to canonical lowercase hex.
       │──> Validates checksum is a complete 32-byte hash, rejecting incompatible multipart composite checksums (-1, -2).
       │──> User metadata (x-amz-meta-checksum-sha256) is treated strictly as a metadata claim, NEVER as proof of integrity.
       │──> Verify: 1) Object exists, 2) Size matches declared size, 3) Server-computed SHA-256 matches trusted checksum.
       │──> If destination checksum is missing, invalid, composite, or mismatched: FAIL CLOSED!
       │──> Source is NEVER deleted until destination existence, size, and server-computed SHA-256 are proven!
       ▼
[ Step 4: Delete Quarantine Source ]
       │──> DELETE /kyc/quarantine/...
       │──> If delete fails: Log reconciliation notice. Destination is verified intact; retry cleans source.
       ▼
[ Step 5: Database Promotion Gate ]
       │──> prisma.providerDocument.update(status: CLEAN, storageKey: cleanKey)
       │──> Document is NEVER promoted to CLEAN in PostgreSQL until Step 3 passes.
```

#### 6.2.2 Failure-Mode Guarantees
1. **Matching File Size is NOT Proof of Integrity**: File size checks detect truncation or inflation, but do not prevent bit-rot, truncation-substitution attacks, or incomplete stream mutations. Both size and SHA-256 must match.
2. **Server-Computed Checksum vs. User Metadata**: User metadata (`x-amz-meta-checksum-sha256`) is an unvalidated user claim. The system requires and verifies the server-calculated cryptographic checksum (`x-amz-checksum-sha256`), requested via `x-amz-checksum-mode: ENABLED`.
3. **Canonical Format & Base64 Normalization**: The database and verification pipeline standardize on a canonical lowercase 64-character hexadecimal SHA-256 format. AWS S3's Base64 checksum responses are decoded and converted to canonical hex prior to comparison.
4. **Rejection of Multipart Composite Checksums**: S3 multipart uploads generate composite checksums (containing `-<partCount>`, such as `-1` or `-2`). Because KYC uploads are bounded by the 5 MB single-PUT limit, multipart composite checksums are strictly rejected as invalid for document verification.
5. **Copy Fails (HTTP 500 / Network Error / Embedded XML Error)**: If the S3 CopyObject API returns an error or returns HTTP 200 with an embedded XML `<Error>` payload, the operation aborts. Source object in quarantine is preserved untouched. Document remains in `QUARANTINED` status.
6. **Destination Verification Mismatch**: If the destination object is missing, corrupted, returns mismatched `contentLength`, or returns mismatched/missing/composite `checksumSha256`, the operation throws `StorageIntegrityError`. Source object in quarantine is preserved.
7. **Retry on Pre-Existing Destination**: If a clean destination already exists from a prior run, its server-computed SHA-256 checksum is strictly verified before skipping copy. A mismatched checksum or missing checksum fails closed immediately.
8. **Copy Succeeds, Source Deletion Fails**: Destination is safely in place. System logs `[StorageReconciliationWarning]` and completes. On subsequent retry, the idempotency check detects the verified clean destination and cleans up the orphaned quarantine source.
9. **Copy Succeeds, Database Commit Fails**: Binary is present at destination. On retry of confirmation, system locates the verified clean destination, validates SHA-256 integrity, and updates PostgreSQL without creating duplicated copies.
10. **ETag vs. SHA-256 Distinction**: S3 `ETag` headers represent MD5 hashes (or multipart hash digests) and are **never** treated as SHA-256 checksums. Checksums are verified via server-computed `x-amz-checksum-sha256`.
11. **Fail-Closed Principle**: At no point is a document marked `CLEAN` in the database without prior verification of the clean destination binary. If verification fails, document status remains `QUARANTINED`.

---

## 7. Configurable Retention, Legal Holds & Deletion Governance (Correction 1)

All retention schedules defined herein represent **proposed operational defaults** designed to establish a baseline for engineering implementation. They do not constitute fixed legal absolutes and are subject to formal verification, amendment, or override by corporate legal counsel and tax advisors.

### 7.1 Proposed Operational Retention Defaults

| Category | Proposed Operational Default | Primary Operational Purpose | Statutory Context |
| :--- | :---: | :--- | :--- |
| **Financial & Payout Ledgers** | **7 Years** | Auditability of commission deductions, contractor payouts, and TDS filings. | Standard corporate record-keeping practices (e.g. Income Tax assessment limitation periods; Companies Act). |
| **Booking & Dispute Records** | **3 Years** | Defending against customer grievance claims, chargebacks, and consumer disputes. | Standard limitation period for commercial contract and tort claims in India. |
| **KYC Identity Evidence** | **180 Days** post-deactivation | Resolving post-termination fraud allegations, unpaid claims, or police inquiries. | Proportionality under DPDP Act 2023; prevents indefinite retention of personal IDs. |

### 7.2 Configurable Retention & Environment Policies
Retention periods are not hardcoded in business logic; they are managed through centralized configuration parameters:
- `RETENTION_FINANCIAL_DAYS` (Default: `2555` days / ~7 years)
- `RETENTION_DISPUTE_DAYS` (Default: `1095` days / ~3 years)
- `RETENTION_KYC_POST_DEACTIVATION_DAYS` (Default: `180` days)

### 7.3 Independent Legal Hold Protocol (`isLegalHold`) vs. Operational Suspension (`isSuspended`)

To maintain clean regulatory compliance and avoid confusion between day-to-day platform operations and formal legal freezes:

```
┌──────────────────────────────────────────────┬──────────────────────────────────────────────┐
│        OPERATIONAL SUSPENSION                │                 LEGAL HOLD                   │
│      (`ProviderProfile.isSuspended`)         │      (`isLegalHold` Profile & Document)      │
├──────────────────────────────────────────────┼──────────────────────────────────────────────┤
│ • Purpose: Marketplace safety & discipline   │ • Purpose: Regulatory, statutory, or dispute │
│ • Trigger: Low rating, dispute, ops review   │ • Trigger: Police notice, court order, claim │
│ • Effect: Availability OFFLINE, no bookings  │ • Effect: Freezes ALL deletion and purging   │
│ • Deletion: Provider CAN delete draft docs   │ • Deletion: Strictly BLOCKED (HTTP 403)      │
└──────────────────────────────────────────────┴──────────────────────────────────────────────┘
```

#### 7.3.1 Six Deletion Scenarios & Governance Rules
Every deletion request to `DELETE /api/v1/providers/documents/:id` evaluates the following six canonical scenarios:

| # | Scenario Description | Account State | Expected HTTP Outcome | Invariant Enforcement |
| :-: | :--- | :--- | :-: | :--- |
| **1** | Suspended provider without legal hold | `isSuspended: true`<br>`isLegalHold: false` | **`200 OK`** | Operational suspension does not restrict soft-deletion of unverified draft documents. |
| **2** | Active provider with legal hold | `isSuspended: false`<br>`isLegalHold: true` | **`403 FORBIDDEN`**<br>`LEGAL_HOLD_ACTIVE` | Account-level legal hold freezes all document deletions. |
| **2B**| Active provider with document-level hold | `isSuspended: false`<br>`doc.isLegalHold: true`| **`403 FORBIDDEN`**<br>`LEGAL_HOLD_ACTIVE` | Document-level legal hold freezes deletion even if profile is clear. |
| **3** | Suspended provider with legal hold | `isSuspended: true`<br>`isLegalHold: true` | **`403 FORBIDDEN`**<br>`LEGAL_HOLD_ACTIVE` | Conjunction of suspension and legal hold blocks deletion. |
| **4** | Active engagement without legal hold | In-progress booking assigned or accepted | **`400 BAD_REQUEST`**<br>`ACTIVE_ENGAGEMENT_EXISTS`| Cannot delete identity credentials while actively serving customers. |
| **5** | Verified document deletion attempt | `verificationStatus: VERIFIED` | **`403 FORBIDDEN`**<br>`VERIFIED_DOCUMENT_IMMUTABLE`| Verified documents cannot be self-deleted; requires admin authorization. |
| **6** | Normal eligible document soft deletion | Active/pending, no holds, no active jobs | **`200 OK`** | Record marked `deletedAt: now()`. Metadata and SHA-256 preserved in PostgreSQL. |

### 7.4 Documented Production Deletion Approval Gate
Under no circumstances may production deletion or PII anonymization occur via unmonitored scripts. Production purging requires:
1. **Automated Deletion Eligibility Report**: Generated weekly, listing accounts whose retention window has lapsed and verifying `isLegalHold === false` and `hasPendingDisputes === false`.
2. **Dual Sign-Off Gate**: A batch deletion job requires digital authorization from both:
   - **Compliance / Legal Officer**
   - **Data Protection Officer (DPO)**
3. **Anonymization over Destruction**:
   - PII fields (`fullName`, `emergencyPhone`, `maskedAadhaar`, `avatarUrl`) are replaced with cryptographically pseudonymous strings (`ANON_PROVIDER_01a1f7a3`).
   - Transaction IDs, service categories, commission amounts, and settlement dates are preserved immutably for financial ledger integrity.
   - Private binary documents in cloud storage are permanently purged with cryptographic shredding.

---

## 8. Testing Methodology & Integration Environment Scope

To maintain rigorous architectural clarity regarding test coverage and production capabilities:

1. **Automated Unit & Integration Test Suites**:
   - Automated tests executed during development and CI (`apps/api/tests/storage.s3-adapter.test.ts` and `apps/api/tests/provider.kyc-storage.test.ts`) verify architectural contracts, Zod schemas, HTTP handlers, failure-injection branches, and PostgreSQL persistence.
   - Testing leverages the high-fidelity `MemoryStorageAdapter` and simulated `S3HttpHandler` to exercise S3 protocol behaviors (presigned PUT generation, private ACL verification, 900-second TTL clamping, byte-range magic-byte checks, retry-safe move idempotency) deterministically without requiring live cloud credentials or external cloud billing.
2. **Production Cloud Integration Boundaries**:
   - Production deployment to live AWS S3, Cloudflare R2, MinIO, or containerized ClamAV instances requires live cloud IAM credentials, bucket policy deployment, and production VPC networking.
   - Live cloud integration testing is performed as part of dedicated staging infrastructure verification, rather than mocked local unit test runs. Cloud integrations are never claimed as executed unless live cloud API interactions have taken place.
