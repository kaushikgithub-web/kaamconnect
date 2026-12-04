# KaamConnect — Admin API Contracts & OpenAPI Specification
### Phase 3, Batch 2D-A — Technical Architecture & Specification

> **Document Version:** 1.2.0  
> **Status:** Architectural Design (Batch 2D-A) — Security Hardened & Frozen for Implementation Approval  
> **Target Module:** `apps/api/` (Administrative Routes & Controllers)  
> **Base Path:** `/api/v1/admin`  
> **Authentication:** Bearer JWT Access Token (Header: `Authorization: Bearer <token>`, TTL 10m) + `__Host-kaamconnect_admin_refresh` Cookie (TTL 8h)  
> **CSRF Protection:** Header `X-CSRF-Token: <token>` required on all mutation methods (`POST`, `PUT`, `PATCH`, `DELETE`)  
> **Specification Format:** RESTful JSON / OpenAPI 3.0 Compatible

---

## 1. Global Administrative API Conventions

### 1.1 Uniform Base Path Normalization
All administrative endpoints are strictly normalized under the `/api/v1/admin` prefix. No operational or administrative endpoint shall be exposed outside this path hierarchy.

### 1.2 Response Envelope Structure

All administrative endpoints return standardized JSON response envelopes:

```typescript
// Standard Success Envelope (200 OK, 201 Created)
interface AdminSuccessResponse<T> {
  success: true;
  data: T;
  meta?: {
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
    requestId: string;
    timestamp: string; // ISO 8601 UTC
  };
}

// Standard Error Envelope (4xx, 5xx)
interface AdminErrorResponse {
  success: false;
  error: {
    code: string;           // e.g., "MFA_REQUIRED", "ANTI_COLLUSION_VIOLATION"
    message: string;        // Human-readable description
    details?: unknown;      // Detailed Zod schema validation errors
    requestId: string;
    timestamp: string;
  };
}
```

---

## 2. Admin Onboarding & Invitation Endpoints

### 2.1 `POST /api/v1/admin/invitations`
**Description:** Initiates an admin onboarding invitation. Generates a 256-bit CSPRNG token, stores its SHA-256 hash, and dispatches an invitation link.

- **Access Control:** `SUPER_ADMIN` only. (Inviting another `SUPER_ADMIN` requires dual authorization).
- **Request Body:**
  ```json
  {
    "email": "priya.sharma@kaamconnect.com",
    "assignedRole": "KYC_REVIEWER",
    "department": "Trust & Safety"
  }
  ```
- **Success Response (201 Created):**
  ```json
  {
    "success": true,
    "data": {
      "invitationId": "inv_01HQZ89...",
      "email": "priya.sharma@kaamconnect.com",
      "assignedRole": "KYC_REVIEWER",
      "expiresAt": "2026-11-25T17:00:00.000Z",
      "status": "PENDING"
    }
  }
  ```

---

### 2.2 `POST /api/v1/admin/invitations/:id/resend`
**Description:** Revokes existing invitation token and issues a fresh 256-bit token with a new 48-hour expiration.

- **Access Control:** `SUPER_ADMIN` only.
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": {
      "invitationId": "inv_01HQZ89...",
      "newExpiresAt": "2026-11-25T17:30:00.000Z",
      "message": "Fresh invitation token generated and dispatched."
    }
  }
  ```

---

### 2.3 `DELETE /api/v1/admin/invitations/:id`
**Description:** Immediately revokes a pending invitation.

- **Access Control:** `SUPER_ADMIN` only.
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": { "message": "Invitation successfully revoked." }
  }
  ```

---

### 2.4 `POST /api/v1/admin/auth/invitation/accept`
**Description:** Invitee sets their Argon2id password. Transitions account to `PENDING_MFA_ENROLLMENT`. Does not grant session tokens.

- **Access Control:** Public with valid one-time invite token.
- **Request Body:**
  ```json
  {
    "token": "a4f89b2c3d...",
    "password": "SecureEnterprisePassword2026!#"
  }
  ```
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": {
      "accountStatus": "PENDING_MFA_ENROLLMENT",
      "totpSetup": {
        "qrCodeUri": "otpauth://totp/KaamConnect:priya.sharma@kaamconnect.com?secret=JBSWY3DPEHPK3PXP&issuer=KaamConnect",
        "secretBase32": "JBSWY3DPEHPK3PXP"
      },
      "message": "Password registered. Please complete mandatory TOTP MFA enrollment."
    }
  }
  ```

---

### 2.5 `POST /api/v1/admin/auth/invitation/complete-mfa`
**Description:** Invitee submits their first valid TOTP code. Activates account (`ACTIVE`) and issues 10 single-use recovery codes.

- **Request Body:**
  ```json
  {
    "token": "a4f89b2c3d...",
    "totpCode": "582910"
  }
  ```
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": {
      "accountStatus": "ACTIVE",
      "backupRecoveryCodes": [
        "A892-K294-M830",
        "P910-V482-B109",
        "C381-X902-L441",
        "D820-Q193-N772",
        "E910-W482-K109",
        "F381-Y902-M441",
        "G820-R193-P772",
        "H910-Z482-Q109",
        "J381-A902-R441",
        "K820-B193-S772"
      ],
      "message": "MFA activated. Securely save your backup recovery codes."
    }
  }
  ```

---

## 3. Administrative Authentication & Session Endpoints

### 3.1 `POST /api/v1/admin/auth/login-initiate`
**Description:** Step 1 of administrative login. Verifies email + password. Returns `mfaToken`.

- **Access Control:** Public (IP rate limited: 5 attempts per 15 min).
- **Request Body:**
  ```json
  {
    "email": "operations.lead@kaamconnect.com",
    "password": "SecurePassword123!#$"
  }
  ```
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": {
      "mfaRequired": true,
      "mfaToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3Jf...",
      "mfaExpiresInSeconds": 300,
      "supportedMfaTypes": ["TOTP", "WEBAUTHN"]
    }
  }
  ```

---

### 3.2 `POST /api/v1/admin/auth/login-verify-mfa`
**Description:** Step 2 of administrative login. Validates TOTP code, WebAuthn assertion, or single-use recovery code.

- **Request Body (TOTP / Recovery Code):**
  ```json
  {
    "mfaToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "code": "482910",
    "isBackupCode": false
  }
  ```
- **Set-Cookie Headers:**
  ```http
  Set-Cookie: __Host-kaamconnect_admin_refresh=f3a8b2c4...; Path=/api/v1/admin/auth; Secure; HttpOnly; SameSite=Strict; Max-Age=28800
  Set-Cookie: __Host-kaamconnect_admin_csrf=91a7c02b...; Path=/; Secure; SameSite=Strict; Max-Age=28800
  ```
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": {
      "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
      "expiresInSeconds": 600,
      "admin": {
        "id": "usr_01HQZ8...",
        "email": "operations.lead@kaamconnect.com",
        "fullName": "Amit Verma",
        "role": "OPERATIONS_ADMIN",
        "employeeId": "KC-LKO-0042",
        "department": "City Operations"
      }
    }
  }
  ```

---

### 3.3 `POST /api/v1/admin/auth/refresh`
**Description:** Rotates refresh token cookie and issues new 10-minute access token. Enforces automatic replay detection.

- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": {
      "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
      "expiresInSeconds": 600
    }
  }
  ```

---

### 3.4 `POST /api/v1/admin/auth/logout`
**Description:** Terminates current session and clears cookies.

- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": { "message": "Administrative session terminated." }
  }
  ```

---

### 3.5 Emergency MFA Reset Endpoints (Normalized Dual Authorization)

#### `POST /api/v1/admin/users/:id/mfa-reset-initiate`
- **Access Control:** `SUPER_ADMIN` only.
- **Request Body:**
  ```json
  {
    "verificationMethod": "OFFLINE_IN_PERSON",
    "reason": "Admin lost authenticator phone and exhausted recovery codes. Physical ID verified."
  }
  ```
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": {
      "resetRequestId": "mfa_rst_01HQZ9...",
      "status": "PENDING_DUAL_CONFIRMATION",
      "message": "MFA reset initiated. Awaiting confirmation from second Super Admin."
    }
  }
  ```

#### `POST /api/v1/admin/users/:id/mfa-reset-confirm`
- **Access Control:** Second distinct `SUPER_ADMIN`.
- **Request Body:**
  ```json
  {
    "resetRequestId": "mfa_rst_01HQZ9...",
    "confirmationNotes": "Concurred. Identity checked via executive HR records."
  }
  ```
- **Error Responses:**
  - `403 Forbidden` (`ANTI_COLLUSION_VIOLATION`): Confirmer cannot be the same Super Admin who initiated the reset.

---

## 4. Provider KYC Review Endpoints

### 4.1 `GET /api/v1/admin/kyc/queue`
**Description:** Retrieves paginated queue of providers in `UNDER_REVIEW` or `PENDING_STAGE2_APPROVAL`.

- **Access Control:** `SUPER_ADMIN`, `ADMIN`, `KYC_REVIEWER`, `OPERATIONS_ADMIN`.
- **Query Parameters:**
  - `page`: Integer ($\ge 1$, default: 1).
  - `limit`: Integer (1–50, default: 20).
  - `tradeCategory`: String (e.g. `"Electrical"`).
  - `riskTier`: Enum (`STANDARD`, `HIGH_LIABILITY`, `ALL`).
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": [
      {
        "providerId": "prv_01HQZ78...",
        "fullName": "Rajesh Kumar",
        "phone": "+91-XXXXX-XX456",
        "tradeCategory": "Electrical",
        "serviceName": "Main Distribution Board (DB) Wiring",
        "riskTier": "HIGH_LIABILITY",
        "status": "UNDER_REVIEW",
        "requiresDualSignoff": true,
        "submittedAt": "2026-11-23T14:20:00.000Z"
      }
    ]
  }
  ```

---

### 4.2 `POST /api/v1/admin/kyc/providers/:id/documents/:docId/view-url`
**Description:** Generates short-lived presigned GET URL (TTL $\le 300\text{s}$) for inspecting `CLEAN` documents.

- **Access Control:** `SUPER_ADMIN`, `ADMIN`, `KYC_REVIEWER`, `OPERATIONS_ADMIN`.
- **Request Body:**
  ```json
  { "viewReason": "Verifying ITI Wireman License" }
  ```
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": {
      "viewUrl": "https://s3.ap-south-1.amazonaws.com/kaamconnect-clean/providers/.../clean/doc_01...?X-Amz-Expires=300...",
      "expiresInSeconds": 300,
      "mimeType": "application/pdf",
      "sha256": "4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a"
    }
  }
  ```
- **Error Responses:**
  - `403 Forbidden` (`DOCUMENT_NOT_CLEAN`): Ingestion status is not `CLEAN`.

---

### 4.3 `POST /api/v1/admin/kyc/providers/:id/approve` (Standard Risk Only)
**Description:** Approves standard-risk service for a provider in a single review step. Immediately enables dispatch for that service if all Batch 2C-B checks pass.

- **Access Control:** `SUPER_ADMIN`, `ADMIN`, `KYC_REVIEWER`.
- **Request Body:**
  ```json
  {
    "serviceId": "srv_plumb_01",
    "approvalNotes": "Valid plumbing certifications and verified ID."
  }
  ```
- **Error Responses:**
  - `400 Bad Request` (`HIGH_LIABILITY_REQUIRES_STAGE1_ENDORSEMENT`): High-liability services cannot use single approval.

---

### 4.4 `POST /api/v1/admin/kyc/providers/:id/endorse-stage1` (High Liability)
**Description:** Stage 1 endorsement for high-liability service. Sets status to `PENDING_STAGE2_APPROVAL` (TTL 72 hours).

- **Access Control:** `KYC_REVIEWER`, `ADMIN`.
- **Request Body:**
  ```json
  {
    "serviceId": "srv_elec_db_01",
    "endorsementNotes": "ITI Electrician Grade-1 verified authentic. Endorsed for Stage 2 sign-off.",
    "hazardChecklistConfirmed": true
  }
  ```
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": {
      "providerId": "prv_01HQZ78...",
      "serviceId": "srv_elec_db_01",
      "status": "PENDING_STAGE2_APPROVAL",
      "endorsementExpiresAt": "2026-11-26T17:30:00.000Z",
      "message": "Stage 1 endorsement recorded. Transferred to Operations Admin queue."
    }
  }
  ```

---

### 4.5 `POST /api/v1/admin/kyc/providers/:id/approve-stage2` (High Liability Final Sign-Off)
**Description:** Stage 2 final sign-off. Enforces anti-collusion (`approverId !== reviewerId`).

- **Access Control:** `OPERATIONS_ADMIN`, `SUPER_ADMIN`.
- **Request Body:**
  ```json
  {
    "serviceId": "srv_elec_db_01",
    "approverNotes": "Secondary verification of wireman safety protocols complete. Approved."
  }
  ```
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": {
      "providerId": "prv_01HQZ78...",
      "serviceId": "srv_elec_db_01",
      "status": "VERIFIED",
      "verifiedAt": "2026-11-23T17:35:00.000Z",
      "message": "High-liability service verification approved by Operations Admin."
    }
  }
  ```
- **Error Responses:**
  - `403 Forbidden` (`ANTI_COLLUSION_VIOLATION`): The Stage 2 approver cannot be the same administrator who performed Stage 1.
  - `409 Conflict` (`STAGE1_ENDORSEMENT_EXPIRED`): The 72-hour endorsement window has lapsed.

---

### 4.6 `POST /api/v1/admin/kyc/providers/:id/reject-stage2` (Stage 2 Disagreement)
**Description:** Stage 2 approver disagrees with Stage 1 endorsement and rejects or sends back for remediation.

- **Access Control:** `OPERATIONS_ADMIN`, `SUPER_ADMIN`.
- **Request Body:**
  ```json
  {
    "serviceId": "srv_elec_db_01",
    "disagreementReason": "DOC_UNREADABLE",
    "approverNotes": "The uploaded wireman certification seal is illegible. Re-upload required.",
    "action": "ACTION_REQUIRED"
  }
  ```

---

### 4.7 `POST /api/v1/admin/kyc/providers/:id/reject`
**Description:** Issues a structured rejection with code and mandatory notes.

- **Request Body:**
  ```json
  {
    "rejectionCode": "DOC_EXPIRED",
    "documentId": "doc_01HQZ80...",
    "reviewerNotes": "The submitted license expired on October 2026. Please upload a renewed certificate.",
    "action": "REQUEST_REUPLOAD"
  }
  ```

---

## 5. Audit Log Access & Export Endpoints

### 5.1 `GET /api/v1/admin/audit-logs`
**Description:** Paginated search on audit logs. Dispatches an `AUDIT_LOG_ACCESSED` event.

- **Access Control:** `SUPER_ADMIN`, `ADMIN`.
- **Query Parameters:**
  - `adminUserId`: UUID (optional filter).
  - `actionType`: String (optional filter).
  - `from`: ISO timestamp.
  - `to`: ISO timestamp.

---

### 5.2 `POST /api/v1/admin/audit-logs/export`
**Description:** Requests audit log export. If records $> 1,000$, transitions to `PENDING_SECOND_APPROVAL`.

- **Access Control:** `SUPER_ADMIN` only.
- **Request Body:**
  ```json
  {
    "format": "JSON_CANONICAL",
    "from": "2026-11-01T00:00:00.000Z",
    "to": "2026-11-23T23:59:59.000Z",
    "justification": "External CERT-In cybersecurity quarterly compliance audit"
  }
  ```
- **Success Response (200 OK / 202 Accepted):**
  ```json
  {
    "success": true,
    "data": {
      "exportId": "exp_01HQZ90...",
      "status": "PENDING_SECOND_APPROVAL",
      "recordCount": 4250,
      "message": "Export exceeds 1,000 records. Awaiting dual-authorization by second Super Admin."
    }
  }
  ```

---

### 5.3 `POST /api/v1/admin/audit-logs/export/:id/approve`
**Description:** Second Super Admin authorizes bulk audit export. Enforces anti-collusion.

- **Access Control:** Second distinct `SUPER_ADMIN`.
- **Request Body:**
  ```json
  {
    "approvalJustification": "Verified CERT-In regulatory compliance request."
  }
  ```
- **Error Responses:**
  - `403 Forbidden` (`ANTI_COLLUSION_VIOLATION`): Approver cannot be the same Super Admin who requested the export.
