# KaamConnect — Provider API Contracts & Specification
### Phase 3, Batch 2C-B — Versioned REST Endpoints, Payloads, Schemas & Delivery Evidence

> **Document Version:** 2.0.0  
> **Status:** Batch 2C-B Implemented, Integrated & Verified (113 Passing Tests)  
> **Base Path:** `/api/v1/providers`  
> **Admin Endpoints:** `/api/v1/admin/providers` (Strictly Reserved for Batch 2D)  
> **Content-Type:** `application/json` (State-changing mutation requests enforce this via CSRF middleware)  

---

## 1. Global API Response Envelopes

Every provider endpoint adheres to the standardized KaamConnect response envelope format:

### Success Envelope
```json
{
  "success": true,
  "data": { ... },
  "message": "Operation completed successfully.",
  "timestamp": "2026-11-20T07:30:00.000Z"
}
```

### Error Envelope
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid input provided.",
    "details": [
      {
        "field": "phone",
        "message": "Enter a valid 10-digit Indian mobile number starting with 6-9"
      }
    ]
  },
  "timestamp": "2026-11-20T07:30:00.000Z"
}
```

---

## 2. Authentication & Session Endpoints

### 2.1 Provider Registration (Step 1)
- **Route**: `POST /api/v1/providers/register`
- **Auth**: None (Public)
- **Rate Limit**: 15 requests / hour / IP
- **Daily OTP Cap**: Enforces atomic PostgreSQL advisory lock on `phone` (max 5 dispatches per 24h across all purposes).

#### Request Body
```json
{
  "phone": "9876543210",
  "primaryTrade": "PLUMBING",
  "password": "StrongProviderPassword@2026",
  "termsAccepted": true
}
```

#### Validation Schema (Zod)
```typescript
export const providerRegisterSchema = z.object({
  phone: z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number"),
  primaryTrade: z.enum(["PLUMBING", "ELECTRICAL", "CARPENTRY", "APPLIANCE_REPAIR", "PAINTING", "CLEANING"]),
  password: z.string().min(8, "Password must be at least 8 characters").regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])/, "Password must contain upper, lower, digit and special character"),
  termsAccepted: z.literal(true, { errorMap: () => ({ message: "You must accept partner terms and conditions" }) }),
});
```

#### Response (`201 Created`)
```json
{
  "success": true,
  "data": {
    "userId": "01a1f7a3-fcfc-7d90-8a20-a38b3164383e",
    "phone": "9876543210",
    "status": "PENDING_VERIFICATION",
    "cooldownSeconds": 60,
    "expiresInSeconds": 600
  },
  "message": "Partner registration initiated. Verification OTP sent to mobile number.",
  "timestamp": "2026-11-20T07:30:00.000Z"
}
```

---

### 2.2 Verify Registration OTP
- **Route**: `POST /api/v1/providers/verify-otp`
- **Auth**: None (Public)
- **Rate Limit**: 10 requests / 15 min / IP

#### Request Body
```json
{
  "phone": "9876543210",
  "otp": "481923",
  "purpose": "PROVIDER_REGISTRATION"
}
```

#### Response (`200 OK`)
*Sets `Set-Cookie: __Host-kaamconnect_rt=...; Path=/; HttpOnly; Secure; SameSite=Lax`*
```json
{
  "success": true,
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "expiresIn": 900,
    "user": {
      "id": "01a1f7a3-fcfc-7d90-8a20-a38b3164383e",
      "phone": "9876543210",
      "role": "PROVIDER",
      "status": "ACTIVE",
      "isPhoneVerified": true
    },
    "onboarding": {
      "currentStep": "PERSONAL_DETAILS",
      "progressPercent": 20
    }
  },
  "message": "Mobile number verified successfully.",
  "timestamp": "2026-11-20T07:30:00.000Z"
}
```

---

### 2.3 Provider Password Login
- **Route**: `POST /api/v1/providers/login`
- **Auth**: None (Public)
- **Rate Limit**: 10 requests / 15 min / IP

#### Request Body
```json
{
  "phone": "9876543210",
  "password": "StrongProviderPassword@2026",
  "rememberMe": true
}
```

#### Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "expiresIn": 900,
    "user": {
      "id": "01a1f7a3-fcfc-7d90-8a20-a38b3164383e",
      "phone": "9876543210",
      "role": "PROVIDER",
      "status": "ACTIVE"
    },
    "providerProfile": {
      "id": "01a1f7a3-fcfc-7d90-8a20-a38b31641111",
      "fullName": "Ram Prasad Sharma",
      "tradeCategory": "PLUMBING",
      "verificationStatus": "VERIFIED",
      "availability": "ONLINE",
      "rating": "4.92",
      "completedJobs": 48
    }
  },
  "message": "Authentication successful.",
  "timestamp": "2026-11-20T07:30:00.000Z"
}
```

---

## 3. Provider Onboarding Endpoints

### 3.1 Update Personal Details (Step 2)
- **Route**: `PUT /api/v1/providers/profile/personal`
- **Auth**: Bearer Token (`role: PROVIDER`)
- **CSRF**: Enforced (`Origin` validation + `application/json`)
- **Data Minimization Policy**: `fatherName` and `gender` are optional. `emergencyPhone` is optional at Step 2 to minimize registration friction, but **strictly mandatory** before dispatch eligibility (going `ONLINE`). `dob` establishes age of majority ($\ge 18$); exact DOB is matched against PAN at Step 4.

#### Request Body
```json
{
  "fullName": "Ram Prasad Sharma",
  "fatherName": "Shiv Prasad Sharma",
  "dob": "1988-06-15",
  "gender": "MALE",
  "emergencyPhone": "9811122233",
  "avatarUrl": "https://storage.kaamconnect.in/public/avatars/provider_ram.jpg"
}
```

#### Validation Rules (Zod)
```typescript
export const updatePersonalSchema = z.object({
  fullName: z.string().min(3).max(120),
  fatherName: z.string().min(3).max(120).optional(),
  dob: z.string().refine((d) => {
    const age = (Date.now() - new Date(d).getTime()) / (365.25 * 24 * 60 * 60 * 1000);
    return age >= 18 && age <= 70;
  }, "Provider must be between 18 and 70 years old (age of majority)").optional(),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]).optional(),
  emergencyPhone: z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number for emergency contact").optional(),
  avatarUrl: z.string().url().optional(),
}).strict();
```

#### Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "nextStep": "SKILLS_AND_RATES",
    "progressPercent": 40
  },
  "message": "Personal details saved successfully.",
  "timestamp": "2026-11-20T07:30:00.000Z"
}
```

---

### 3.2 Update Skills & Rates (Step 3)
- **Route**: `PUT /api/v1/providers/profile/skills`
- **Auth**: Bearer Token (`role: PROVIDER`)

#### Request Body
```json
{
  "experienceYears": 7,
  "dailyRate": 850.00,
  "hourlyRate": 150.00,
  "hasOwnTools": true,
  "selectedServiceIds": [
    "01a1f7a3-fcfc-7d90-8a20-a38b31640001",
    "01a1f7a3-fcfc-7d90-8a20-a38b31640002"
  ],
  "specificSkills": ["Leakage Repair", "Pipe Fitting CPVC", "Water Tank Cleaning"]
}
```

#### Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "servicesMapped": 2,
    "nextStep": "DOCUMENT_KYC",
    "progressPercent": 60
  },
  "message": "Trade skills and rates recorded.",
  "timestamp": "2026-11-20T07:30:00.000Z"
}
```

---

### 3.3 Request KYC Upload Intent (Step 4)
- **Route**: `POST /api/v1/providers/documents/upload-intent`
- **Auth**: Bearer Token (`role: PROVIDER`)

#### Request Body
```json
{
  "documentType": "AADHAAR_CARD_FRONT",
  "fileSizeBytes": 1450280,
  "mimeType": "image/jpeg"
}
```

#### Validation Rules (Zod)
```typescript
export const uploadIntentSchema = z.object({
  documentType: z.enum([
    "AADHAAR_CARD_FRONT",
    "AADHAAR_CARD_BACK",
    "PAN_CARD",
    "PROFILE_SELFIE",
    "TRADE_CERTIFICATE",
    "POLICE_VERIFICATION"
  ]),
  fileSizeBytes: z.number().int().min(51200, "File must be at least 50 KB").max(5242880, "File exceeds maximum 5 MB limit"),
  mimeType: z.enum(["image/jpeg", "image/png", "application/pdf"]),
});
```

#### Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "uploadUrl": "https://storage.googleapis.com/kaamconnect-provider-kyc-private/kyc/providers/01a1f7a3/AADHAAR_FRONT/1795156000.jpg?X-Goog-Algorithm=...",
    "objectKey": "kyc/providers/01a1f7a3/AADHAAR_FRONT/1795156000.jpg",
    "expiresInSeconds": 900
  },
  "message": "Pre-signed upload URL generated. Upload directly within 15 minutes.",
  "timestamp": "2026-11-20T07:30:00.000Z"
}
```

---

### 3.4 Confirm KYC Document Upload
- **Route**: `POST /api/v1/providers/documents/confirm`
- **Auth**: Bearer Token (`role: PROVIDER`)
- **Backend Validation**: Executes server-side `HeadObject`, validates actual size, verifies magic bytes (first 16 bytes), calculates SHA-256 checksum, transitions file to `QUARANTINED`, and queues an asynchronous ClamAV virus scan (`SCANNING`). Upon passing scan, the file transitions to `CLEAN`. Only `CLEAN` files can subsequently enter `ADMIN_REVIEW`.

#### Request Body
```json
{
  "documentType": "AADHAAR_CARD_FRONT",
  "objectKey": "kyc/providers/01a1f7a3/AADHAAR_FRONT/1795156000.jpg",
  "documentNumberMasked": "XXXX-XXXX-9012"
}
```

#### Response (`201 Created`)
```json
{
  "success": true,
  "data": {
    "documentId": "01a1f7a3-fcfc-7d90-8a20-a38b31649988",
    "documentType": "AADHAAR_CARD_FRONT",
    "documentNumberMasked": "XXXX-XXXX-9012",
    "ingestionStatus": "QUARANTINED",
    "verificationStatus": "PENDING",
    "createdAt": "2026-11-20T07:30:00.000Z"
  },
  "message": "Document binary confirmed, quarantined, and queued for malware scan.",
  "timestamp": "2026-11-20T07:30:00.000Z"
}
```

---

### 3.5 Set Work Location & Service Areas (Step 5)
- **Route**: `PUT /api/v1/providers/profile/location`
- **Auth**: Bearer Token (`role: PROVIDER`)

#### Request Body
```json
{
  "cityHubId": "01a1f7a3-fcfc-7d90-8a20-a38b31640001",
  "serviceAreaIds": [
    "01a1f7a3-fcfc-7d90-8a20-a38b31640010",
    "01a1f7a3-fcfc-7d90-8a20-a38b31640011"
  ],
  "workRadiusKm": 10,
  "vehicleType": "TWO_WHEELER"
}
```

#### Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "city": "Lucknow",
    "serviceAreasCount": 2,
    "workRadiusKm": 10,
    "nextStep": "FINAL_SUBMISSION",
    "progressPercent": 90
  },
  "message": "Operational service area saved.",
  "timestamp": "2026-11-20T07:30:00.000Z"
}
```

---

### 3.6 Submit Onboarding Application
- **Route**: `POST /api/v1/providers/onboarding/submit`
- **Auth**: Bearer Token (`role: PROVIDER`)
- **Pre-Condition**: All required identity documents must be in `CLEAN` ingestion status.

#### Request Body
```json
{
  "declarationAccepted": true
}
```

#### Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "verificationStatus": "UNDER_REVIEW",
    "submittedAt": "2026-11-20T07:30:00.000Z",
    "estimatedReviewHours": 24
  },
  "message": "Application submitted successfully. Our Lucknow verification team will review your credentials within 24 hours.",
  "timestamp": "2026-11-20T07:30:00.000Z"
}
```

---

## 4. Availability & Operational Endpoints

### 4.1 Toggle Availability
- **Route**: `PUT /api/v1/providers/availability`
- **Auth**: Bearer Token (`role: PROVIDER`)
- **Central Eligibility Check**: Only accessible when `verificationStatus === "VERIFIED"` AND `isSuspended === false`.

#### Request Body
```json
{
  "availability": "ONLINE"
}
```

#### Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "availability": "ONLINE",
    "canReceiveBookings": true
  },
  "message": "You are now ONLINE. You will receive booking notifications for approved services in your areas.",
  "timestamp": "2026-11-20T07:30:00.000Z"
}
```

#### Error Response (If unverified provider attempts to go ONLINE — `403 Forbidden`)
```json
{
  "success": false,
  "error": {
    "code": "PROVIDER_NOT_VERIFIED",
    "message": "You cannot go online or accept bookings until your profile and KYC documents are verified by KaamConnect admin."
  },
  "timestamp": "2026-11-20T07:30:00.000Z"
}
```

---

## 5. Admin Verification Contracts (Batch 2D Integration Boundary)

> [!IMPORTANT]
> **Strict Batch 2C / Batch 2D Boundary**: Admin authentication, authorization, and review workflows are strictly reserved for **Batch 2D**.  
> In Batch 2C:
> 1. No public or unauthenticated admin verification endpoints will be created.
> 2. No hardcoded admin credentials or bypass mechanisms will be used.
> 3. Providers are strictly blocked from approving their own documents or escalating their status to `VERIFIED`.
> 4. The contracts below serve as the frozen architectural specification that Batch 2D will implement under the administrative RBAC middleware.

The following REST contracts define the Batch 2D admin verification surface:

1. `GET /api/v1/admin/providers/verification-queue?status=UNDER_REVIEW&hub=LUCKNOW`
   - **Auth**: Bearer Token (`role: ADMIN` | `role: OPERATOR`)
   - Returns paginated list of submitted provider applications.
2. `GET /api/v1/admin/providers/:id/documents/:docId/secure-url`
   - **Auth**: Bearer Token (`role: ADMIN`)
   - Generates pre-signed GET URL (15m TTL) and commits immutable audit entry to `admin_activity_logs`.
3. `POST /api/v1/admin/providers/:id/approve`
   - **Auth**: Bearer Token (`role: ADMIN`)
   - Sets `verificationStatus = VERIFIED`, marks `ProviderService.isActive = true`, records `verifiedBy = admin.id`, and notifies provider via SMS.
4. `POST /api/v1/admin/providers/:id/reject`
   - **Auth**: Bearer Token (`role: ADMIN`)
   - Requires structured rejection code (`DOC_BLURRY`, `NAME_MISMATCH`, etc.) and optional guidance text; sets `verificationStatus = REJECTED`; notifies provider to sign in and resubmit.
5. `POST /api/v1/admin/providers/:id/suspend`
   - **Auth**: Bearer Token (`role: ADMIN`)
   - Sets `isSuspended = true`, forces `availability = OFFLINE`, increments provider `tokenVersion` to invalidate active access tokens, and re-broadcasts any active assignment offers.
