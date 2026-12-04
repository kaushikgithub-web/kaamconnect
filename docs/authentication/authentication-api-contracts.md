# KaamConnect — Authentication API Contracts & Specifications
### Phase 3, Batch 2A — Technical Design Specification

> **Document Version:** 1.0.0  
> **Status:** Architecture Design (Batch 2A) — Awaiting Implementation Approval  
> **Base URL:** `/api/v1/auth`  
> **Standard Request Headers:** `Content-Type: application/json`, `x-request-id: <uuid>`  
> **Response Envelope:** Canonical `ApiSuccessResponse<T>` and `ApiErrorResponse`  

---

## 1. Response Envelope Standard

All endpoints adhere to the standard envelope defined in [`apps/api/src/types/index.ts`](file:///d:/NEW/KaamConnection/apps/api/src/types/index.ts):

### Success Envelope (2xx):
```json
{
  "success": true,
  "data": { ... },
  "message": "Operation completed successfully.",
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

### Error Envelope (4xx / 5xx):
```json
{
  "success": false,
  "error": {
    "code": "INVALID_CREDENTIALS",
    "message": "Invalid phone number or password.",
    "details": [
      {
        "field": "phone",
        "message": "Enter a valid 10-digit Indian mobile number."
      }
    ]
  },
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

---

## 2. API Endpoints Specification

### 2.1 Register New Account
- **Endpoint**: `POST /api/v1/auth/register`
- **Access**: Public / Anonymous
- **Purpose**: Creates a pending customer account and dispatches a 6-digit phone verification OTP.

#### Request Headers:
```http
Content-Type: application/json
```

#### Request Body (Zod Schema):
```typescript
z.object({
  fullName: z.string().trim().min(2, "Full name must be at least 2 characters").max(120),
  phone: z.string().regex(/^[6-9]\d{9}$/, "Must be a valid 10-digit Indian mobile number starting with 6-9"),
  password: z.string().min(8, "Password must be at least 8 characters").max(128)
    .regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?])/, 
      "Password must contain uppercase, lowercase, number, and special character"),
  email: z.string().email("Enter a valid email address").optional().or(z.literal("")),
  preferredLanguage: z.enum(["hi", "en"]).default("hi"),
  termsAccepted: z.literal(true, { errorMap: () => ({ message: "You must accept the Terms of Service" }) }),
});
```

#### Success Response (`201 Created`):
```json
{
  "success": true,
  "data": {
    "userId": "018f6c42-8921-789a-b456-7890abcdef12",
    "phone": "9811122334",
    "status": "PENDING_VERIFICATION",
    "cooldownSeconds": 60,
    "expiresInSeconds": 600
  },
  "message": "Registration initiated. Verification OTP sent to mobile number.",
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

#### Error Responses:
- `400 Bad Request` (`VALIDATION_ERROR`): Invalid name, phone format, or weak password.
- `409 Conflict` (`PHONE_ALREADY_REGISTERED`): Mobile number already exists and is active.
- `429 Too Many Requests` (`RATE_LIMIT_EXCEEDED`): IP or phone attempt limit exceeded.

---

### 2.2 Verify Registration OTP
- **Endpoint**: `POST /api/v1/auth/verify-otp`
- **Access**: Public / Anonymous
- **Purpose**: Validates the 6-digit OTP, marks phone as verified, activates account, and issues authentication tokens.

#### Request Body:
```json
{
  "phone": "9811122334",
  "otp": "482910",
  "purpose": "REGISTRATION"
}
```

#### Success Response (`200 OK`):
- **Set-Cookie**: `kc_refresh_token=<64-byte-token>; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=604800`
```json
{
  "success": true,
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6...",
    "expiresIn": 900,
    "user": {
      "id": "018f6c42-8921-789a-b456-7890abcdef12",
      "phone": "9811122334",
      "email": "customer@example.com",
      "role": "CUSTOMER",
      "status": "ACTIVE",
      "isPhoneVerified": true,
      "profile": {
        "fullName": "Dr. Rajeshwar Saxena",
        "preferredLanguage": "hi",
        "avatarUrl": null
      }
    }
  },
  "message": "Mobile number successfully verified. You are now signed in.",
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

#### Error Responses:
- `400 Bad Request` (`OTP_EXPIRED`): The 10-minute window has elapsed.
- `401 Unauthorized` (`INVALID_OTP`): Code does not match. Returns `{ attemptsRemaining: 3 }`.
- `403 Forbidden` (`OTP_ATTEMPTS_EXCEEDED`): 5 invalid attempts reached; challenge locked.

---

### 2.3 Resend Verification OTP
- **Endpoint**: `POST /api/v1/auth/resend-otp`
- **Access**: Public / Anonymous
- **Purpose**: Dispatches a fresh 6-digit OTP respecting the 60-second cooldown and daily quotas.

#### Request Body:
```json
{
  "phone": "9811122334",
  "purpose": "REGISTRATION"
}
```

#### Success Response (`200 OK`):
```json
{
  "success": true,
  "data": {
    "phone": "9811122334",
    "cooldownSeconds": 60,
    "resendsRemaining": 2
  },
  "message": "Fresh verification OTP dispatched.",
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

#### Error Responses:
- `429 Too Many Requests` (`RESEND_COOLDOWN_ACTIVE`): Less than 60 seconds since last dispatch. Returns `{ retryAfterSeconds: 42 }`.
- `429 Too Many Requests` (`MAX_RESENDS_EXCEEDED`): 3 resend limit reached for this session.

---

### 2.4 Login with Password
- **Endpoint**: `POST /api/v1/auth/login`
- **Access**: Public / Anonymous
- **Purpose**: Authenticates a user with mobile number and password.

#### Request Body:
```json
{
  "phone": "9811122334",
  "password": "Password@123",
  "rememberMe": true
}
```

#### Success Response (`200 OK`):
- **Set-Cookie**: `kc_refresh_token=<token>; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` (30 days if rememberMe)
```json
{
  "success": true,
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6...",
    "expiresIn": 900,
    "user": {
      "id": "018f6c42-8921-789a-b456-7890abcdef12",
      "phone": "9811122334",
      "email": "customer@example.com",
      "role": "CUSTOMER",
      "status": "ACTIVE",
      "isPhoneVerified": true,
      "profile": {
        "fullName": "Dr. Rajeshwar Saxena",
        "preferredLanguage": "hi",
        "avatarUrl": null
      }
    }
  },
  "message": "Sign in successful.",
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

#### Error Responses:
- `401 Unauthorized` (`INVALID_CREDENTIALS`): Generic message preventing enumeration.
- `403 Forbidden` (`ACCOUNT_SUSPENDED`): Account administratively frozen.
- `403 Forbidden` (`PHONE_NOT_VERIFIED`): Account created but mobile OTP not verified.
- `429 Too Many Requests` (`ACCOUNT_TEMPORARILY_LOCKED`): 5 failed attempts triggered 15m lockout.

---

### 2.5 Request Passwordless Login OTP
- **Endpoint**: `POST /api/v1/auth/login/otp-request`
- **Access**: Public / Anonymous
- **Purpose**: Sends a login OTP to registered users.

#### Request Body:
```json
{
  "phone": "9811122334"
}
```

#### Success Response (`200 OK`):
```json
{
  "success": true,
  "data": {
    "phone": "9811122334",
    "cooldownSeconds": 60
  },
  "message": "If this number is registered, a sign-in OTP has been sent.",
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

---

### 2.6 Verify Passwordless Login OTP
- **Endpoint**: `POST /api/v1/auth/login/otp-verify`
- **Access**: Public / Anonymous
- **Purpose**: Authenticates a user using the received SMS login OTP.

#### Request Body:
```json
{
  "phone": "9811122334",
  "otp": "482910"
}
```

#### Success Response (`200 OK`):
- Same payload shape as §2.4 (tokens + user profile).

---

### 2.7 Refresh Access Token (Token Family Rotation)
- **Endpoint**: `POST /api/v1/auth/refresh`
- **Access**: Public (Authenticated via `kc_refresh_token` Cookie or JSON body)
- **Purpose**: Issues a new 15-minute access token and rotates the refresh token.

#### Request Headers / Cookies:
```http
Cookie: kc_refresh_token=<token>
```
*(Optional body for native mobile clients: `{ "refreshToken": "<token>" }`)*

#### Success Response (`200 OK`):
- **Set-Cookie**: `kc_refresh_token=<new-rotated-token>; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Lax`
```json
{
  "success": true,
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6...",
    "expiresIn": 900
  },
  "message": "Token refreshed successfully.",
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

#### Error Responses:
- `401 Unauthorized` (`INVALID_REFRESH_TOKEN`): Missing, expired, or malformed token.
- `401 Unauthorized` (`SECURITY_BREACH_DETECTED`): Token reuse detected; entire family invalidated.

---

### 2.8 Logout (Single Session)
- **Endpoint**: `POST /api/v1/auth/logout`
- **Access**: Authenticated or Cookie-bearer
- **Purpose**: Revokes the caller's specific refresh token and clears client cookies.

#### Success Response (`200 OK`):
- **Clear-Cookie**: `kc_refresh_token=; Path=/api/v1/auth; Expires=Thu, 01 Jan 1970 00:00:00 GMT`
```json
{
  "success": true,
  "data": null,
  "message": "Signed out successfully.",
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

---

### 2.9 Logout All Sessions
- **Endpoint**: `POST /api/v1/auth/logout-all`
- **Access**: Authenticated (Requires valid Access Token Bearer)
- **Purpose**: Revokes all refresh tokens and increments `User.tokenVersion`, immediately invalidating all devices.

#### Request Headers:
```http
Authorization: Bearer <accessToken>
```

#### Success Response (`200 OK`):
```json
{
  "success": true,
  "data": null,
  "message": "All active sessions have been terminated.",
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

---

### 2.10 Forgot Password Request
- **Endpoint**: `POST /api/v1/auth/forgot-password`
- **Access**: Public / Anonymous
- **Purpose**: Initiates account recovery by sending a password reset OTP.

#### Request Body:
```json
{
  "phone": "9811122334"
}
```

#### Success Response (`200 OK`):
```json
{
  "success": true,
  "data": {
    "cooldownSeconds": 60
  },
  "message": "If the mobile number is registered, a password reset code has been sent.",
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

---

### 2.11 Reset Password
- **Endpoint**: `POST /api/v1/auth/reset-password`
- **Access**: Public / Anonymous
- **Purpose**: Consumes reset OTP and sets a new Argon2id password.

#### Request Body:
```json
{
  "phone": "9811122334",
  "otp": "482910",
  "newPassword": "NewSecurePassword@2026"
}
```

#### Success Response (`200 OK`):
```json
{
  "success": true,
  "data": null,
  "message": "Password has been successfully reset. Please sign in with your new credentials.",
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

---

### 2.12 Get Current User (`Me`)
- **Endpoint**: `GET /api/v1/auth/me`
- **Access**: Authenticated (`CUSTOMER`, `PROVIDER`, `ADMIN`)
- **Purpose**: Returns the authenticated user's current identity and associated profile.

#### Request Headers:
```http
Authorization: Bearer <accessToken>
```

#### Success Response (`200 OK`):
```json
{
  "success": true,
  "data": {
    "id": "018f6c42-8921-789a-b456-7890abcdef12",
    "phone": "9811122334",
    "email": "customer@example.com",
    "role": "CUSTOMER",
    "status": "ACTIVE",
    "isPhoneVerified": true,
    "isEmailVerified": false,
    "createdAt": "2026-11-16T10:00:00.000Z",
    "customerProfile": {
      "fullName": "Dr. Rajeshwar Saxena",
      "preferredLanguage": "hi",
      "avatarUrl": null
    }
  },
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

---

### 2.13 List Active Sessions
- **Endpoint**: `GET /api/v1/auth/sessions`
- **Access**: Authenticated
- **Purpose**: Lists all active devices and sessions for the caller.

#### Success Response (`200 OK`):
```json
{
  "success": true,
  "data": [
    {
      "sessionId": "018f6c42-8921-789a-b456-1111abcdef11",
      "deviceInfo": "Chrome on Windows 11",
      "ipAddress": "103.25.42.12",
      "isCurrentSession": true,
      "createdAt": "2026-11-19T10:00:00.000Z",
      "expiresAt": "2026-12-19T10:00:00.000Z"
    },
    {
      "sessionId": "018f6c42-8921-789a-b456-2222abcdef22",
      "deviceInfo": "Safari on iPhone 15",
      "ipAddress": "103.25.42.55",
      "isCurrentSession": false,
      "createdAt": "2026-11-18T14:30:00.000Z",
      "expiresAt": "2026-11-25T14:30:00.000Z"
    }
  ],
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```

---

### 2.14 Revoke Specific Session
- **Endpoint**: `DELETE /api/v1/auth/sessions/:sessionId`
- **Access**: Authenticated
- **Purpose**: Terminates a specific remote session.

#### Success Response (`200 OK`):
```json
{
  "success": true,
  "data": null,
  "message": "Session terminated successfully.",
  "timestamp": "2026-11-19T13:45:00.000Z"
}
```