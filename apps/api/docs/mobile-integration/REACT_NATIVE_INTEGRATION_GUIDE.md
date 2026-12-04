# KaamConnect React Native (Expo) Mobile Integration Guide
**Contract Version:** `v1` (`API_PREFIX=/api/v1`)  
**OpenAPI Specification:** [`apps/api/docs/openapi/openapi.v1.json`](../openapi/openapi.v1.json) (`OpenAPI 3.1.0`)

---

## 1. Base URL and Environment Configuration

The KaamConnect backend is a unified Modular Monolith (`Express + TypeScript + Prisma + PostgreSQL`) serving **one React Native mobile app** with selectable **Customer** and **Partner (Service Provider)** personas under a single authenticated `User` identity.

| Environment | Base URL | Notes |
| --- | --- | --- |
| Local (Android Emulator) | `http://10.0.2.2:5000` | Map host `localhost:5000`; HTTP allowed only in local dev |
| Local (iOS Simulator / Physical) | `http://localhost:5000` / LAN IP | Use `http://<LAN_IP>:5000` on device |
| Staging | `https://api-staging.kaamconnect.example` | Mandatory TLS 1.2+ |
| Production | `https://api.kaamconnect.example` | Mandatory HTTPS/TLS; HTTP rejected |

All endpoints (except `GET /health`) live under `/api/v1`.  
Always include `Accept: application/json`, and `Content-Type: application/json` on every `POST`, `PUT`, or `PATCH` mutation request (`csrfProtection` enforces `application/json` for mutation bodies and blocks browser-style cross-site headers).

---

## 2. Authentication and Token Lifecycle

### Security & Storage Rules (Mobile)
- **Never** use `AsyncStorage` or `localStorage` for `accessToken` or `refreshToken`.
- Use hardware-backed **`expo-secure-store`** (iOS Keychain / Android Keystore) for:
  - `kc_access_token` (short-lived JWT, **15 minutes / 900s**)
  - `kc_refresh_token` (opaque 64-byte rotated secret persisted per session)
- Refresh tokens are **never returned in JSON bodies**. Web browsers rely on `HttpOnly`, `SameSite=Lax`, `__Host-kaamconnect_rt` cookies; **React Native apps must not assume browser cookie-jar persistence** across cold restarts.
- Instead, native mobile requests include:
  - Request header on login/OTP-verify/refresh: `X-Client-Platform: mobile` (must be omitted by web browsers; only treated as a **transport-selection hint**, never an authorization credential, and suppressed whenever browser `Origin`, `Referer`, or `Sec-Fetch-Site` headers are present).
  - Server returns the rotated credential in HTTP response header **`X-Mobile-Refresh-Token`** alongside `Cache-Control: no-store`.
  - **Production Transport & Reverse-Proxy Requirement:** Mobile builds must communicate exclusively over **HTTPS/TLS**. Production load balancers and reverse proxies (e.g., NGINX, ALB, CDN) must strip or redact `Authorization`, `Cookie`, `Set-Cookie`, `X-Refresh-Token`, and `X-Mobile-Refresh-Token` from access logs.
  - Mobile extracts `response.headers.get("X-Mobile-Refresh-Token")` into `expo-secure-store` and sends it on subsequent refresh/logout calls via request header **`X-Refresh-Token: <token>`**.

```mermaid
sequenceDiagram
  autonumber
  actor U as User (RN App)
  participant App as RN Auth Client + SecureStore
  participant API as KaamConnect API (/api/v1)
  participant DB as PostgreSQL (users, refresh_tokens)

  U->>App: Enter mobile & password (or OTP)
  App->>API: POST /api/v1/auth/login (X-Client-Platform: mobile)
  API->>DB: Verify Argon2id / OTP + create RefreshToken row
  API-->>App: 200 { accessToken, expiresIn: 900, user } + Header: X-Mobile-Refresh-Token
  App->>App: Store accessToken & refreshToken in SecureStore
  App->>API: GET /api/v1/auth/context (Authorization: Bearer accessToken)
  API->>DB: Load User, CustomerProfile, ProviderProfile, RefreshToken session
  API-->>App: 200 { availablePersonas, activePersona, customer, partner, permittedNextActions }
  alt User holds both personas and switches to Partner
    U->>App: Select Partner Mode
    App->>API: POST /api/v1/auth/persona/switch { persona: "PROVIDER" }
    API->>DB: Update RefreshToken.activePersona (session-scoped)
    API-->>App: 200 Updated IdentityContext (activePersona: "PROVIDER")
  end
```

### Auth Endpoints (Shared Identity)
- `POST /api/v1/auth/register` (`{ fullName, phone, password, email?, preferredLanguage? }`)
- `POST /api/v1/auth/verify-otp` (`{ phone, otp, purpose: "CUSTOMER_REGISTRATION" }`)
- `POST /api/v1/auth/resend-otp` (`{ phone, purpose }`) — 60s cooldown, max 3 resends/challenge, max 5 dispatches/24h/phone
- `POST /api/v1/auth/login` (`{ phone, password, rememberMe? }`)
- `POST /api/v1/auth/login/otp-request` & `POST /api/v1/auth/login/otp-verify` — anti-enumeration response
- `POST /api/v1/auth/refresh` — **Single-flight mutex required on client** (one concurrent refresh only; replaying an already rotated refresh token triggers **RTR theft detection**, revoking the entire session family and incrementing `User.tokenVersion` -> `401 REFRESH_TOKEN_THEFT_DETECTED`)
- `POST /api/v1/auth/logout` (`{ deviceToken? }` + `X-Refresh-Token`)
- `POST /api/v1/auth/logout-all` (`Bearer` -> increments `tokenVersion`, revokes all `RefreshToken` rows and all `NotificationDevice` rows)
- `GET /api/v1/auth/sessions` & `DELETE /api/v1/auth/sessions/{sessionId}`
- `POST /api/v1/auth/forgot-password`, `POST /api/v1/auth/reset-password`, `POST|PUT /api/v1/auth/change-password`

*(Existing `/api/v1/providers/register`, `/verify-otp`, `/resend-otp`, `/login`, `/refresh`, `/logout` remain supported and also emit `X-Mobile-Refresh-Token` when `X-Client-Platform: mobile` is sent.)*

---

## 3. Persona Discovery and Switching

After sign-in, always fetch **`GET /api/v1/auth/context`** to hydrate app routing:
- **`availablePersonas`**: `["CUSTOMER"]`, `["PROVIDER"]`, or `["CUSTOMER", "PROVIDER"]`
- **`activePersona`**: `"CUSTOMER"` or `"PROVIDER"` persisted per session in `refresh_tokens.activePersona`
- **`customer`**: `{ profileId, fullName, preferredLanguage, avatarUrl, isEligible }` or `null`
- **`partner`**: `{ profileId, fullName, tradeCategory, verificationStatus, onboardingStep, onboardingProgressPercent, availability, isSuspended, isDeactivated, isUnderIntegrityRestriction, emergencyContactConfigured, canGoOnline, failedOnlinePrerequisites, rejectedDocumentsCount, latestDocumentRejectionReason }` or `null`
- **`permittedNextActions`**: action hints (`ENABLE_PARTNER_PERSONA`, `COMPLETE_PARTNER_ONBOARDING`, `GO_ONLINE`, `CREATE_BOOKING`, etc.)

### Dual-Persona Activation & Switching
- Signed-in Customer enabling Partner mode: `POST /api/v1/auth/personas/partner/enable` (`{ primaryTrade, fullName?, termsAccepted: true }`) -> attaches `ProviderProfile` to the same `User` (`201`) without altering password or sessions.
- Signed-in Partner enabling Customer mode: `POST /api/v1/auth/personas/customer/enable` (`{ fullName?, preferredLanguage }`) -> attaches `CustomerProfile` to the same `User` (`201`).
- Switching active mode: `POST /api/v1/auth/persona/switch` (`{ persona: "CUSTOMER" | "PROVIDER" }`).
- **Rule:** Authorization always checks database profiles (`requireCustomer` checks `CustomerProfile`; `requireProvider` / `requireVerifiedProvider` checks `ProviderProfile`), never client-supplied role headers. If a partner's KYC is `REJECTED` or `UNDER_REVIEW`, customer endpoints stay completely accessible (`customer.isEligible === true`).

---

## 4. Customer API Journey

### Account & Discovery
- `GET /api/v1/customers/profile` / `PATCH /api/v1/customers/profile`
- `GET /api/v1/customers/addresses`, `POST /api/v1/customers/addresses`, `PATCH /api/v1/customers/addresses/{id}`, `POST /api/v1/customers/addresses/{id}/default`, `DELETE /api/v1/customers/addresses/{id}`
- `GET /api/v1/city-hubs` & `GET /api/v1/city-hubs/{cityHubId}/service-areas` & `GET /api/v1/service-areas`
- `GET /api/v1/service-categories` & `GET /api/v1/services` (`?categoryId=&pricingModel=FIXED_PRICE|INSPECTION_QUOTE&search=&sortBy=&sortOrder=&page=&limit=`) & `GET /api/v1/services/{serviceId}`
- `GET /api/v1/customers/services/{serviceId}/pricing`

### Booking, Quotation, Completion & Finance
```mermaid
sequenceDiagram
  autonumber
  actor C as Customer (Mobile)
  participant API as KaamConnect API
  actor P as Partner (Mobile)

  C->>API: POST /api/v1/customers/bookings (Idempotency-Key)
  API-->>C: 201 { status: "REQUESTED", pricingSnapshot, totalAmountPaise }
  Note over API,P: Ops assigns partner / dispatch -> status: ASSIGNED
  P->>API: POST /api/v1/providers/bookings/{id}/accept
  API-->>P: 200 { status: "ACCEPTED" }
  P->>API: POST /api/v1/providers/bookings/{id}/on-the-way
  P->>API: POST /api/v1/providers/bookings/{id}/start
  P->>API: POST /api/v1/providers/bookings/{id}/completion-request { summary, evidencePhotoIds }
  API-->>C: Notification: Completion OTP ready
  C->>API: POST /api/v1/customers/bookings/{id}/confirm-completion { otp }
  API-->>C: 200 { status: "COMPLETED" }
```

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer (Mobile)
  participant API as KaamConnect API
  actor P as Partner (Mobile)

  C->>API: POST /api/v1/customers/bookings (INSPECTION_QUOTE service)
  P->>API: POST /api/v1/providers/bookings/{id}/accept -> /on-the-way
  P->>API: POST /api/v1/providers/bookings/{id}/inspection { notes }
  P->>API: POST /api/v1/providers/bookings/{id}/quotations { quotationScope: "PRIMARY", items }
  API-->>C: Push + In-App QUOTATION_SUBMITTED
  C->>API: GET /api/v1/customers/bookings/{id}/quotations
  C->>API: POST /api/v1/customers/bookings/{id}/quotations/{qId}/approve { expectedVersion, expectedTotalPaise, expectedCurrency: "INR" }
  P->>API: POST /api/v1/providers/bookings/{id}/start
```

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer (Mobile)
  participant API as KaamConnect API
  participant Admin as Admin Dashboard API
  actor P as Partner (Mobile)

  C->>API: POST /api/v1/customers/bookings/{id}/complaints { category, description }
  C->>API: POST /api/v1/customers/complaints/{cId}/evidence/upload-intent -> upload -> confirm
  P->>API: POST /api/v1/providers/complaints/{cId}/responses { message }
  Admin->>API: POST /api/v1/admin/complaints/{cId}/reopen-booking
  API-->>P: Booking reopened for corrective work
  P->>API: Complete corrective steps -> /completion-request
  C->>API: POST /api/v1/customers/bookings/{id}/confirm-completion { otp }
```

- Booking management: `GET /api/v1/customers/bookings`, `GET /api/v1/customers/bookings/{id}`, `GET /api/v1/customers/bookings/{id}/timeline`, `GET /api/v1/customers/bookings/{id}/invoice`, `POST /api/v1/customers/bookings/{id}/cancel`, `POST /api/v1/customers/bookings/{id}/completion-otp`
- Quotations: `GET /api/v1/customers/bookings/{id}/quotations`, `POST .../approve`, `POST .../reject`, `POST .../request-clarification`
- Payments & Refunds: `POST /api/v1/customers/bookings/{id}/payments`, `GET /api/v1/customers/bookings/{id}/payment`, `GET /api/v1/customers/payments`, `GET /api/v1/customers/payments/{paymentId}`, `POST /api/v1/customers/payments/{paymentId}/retry`, `POST /api/v1/customers/payments/{paymentId}/refund-requests`, `GET /api/v1/customers/refunds`, `GET /api/v1/customers/refunds/{refundId}`
- Complaints & Integrity: `/api/v1/customers/complaints*` and `/api/v1/customers/integrity-reports*`

---

## 5. Partner API Journey

### Onboarding & Verification Gate
1. `PUT /api/v1/providers/profile/personal` (`{ fullName, emergencyPhone?, fatherName?, gender?, avatarUrl? }`)
2. `PUT /api/v1/providers/profile/skills` (`{ selectedServiceIds, experienceYears?, dailyRate?, hourlyRate? }`)
3. `PUT /api/v1/providers/profile/location` (`{ cityHubId, serviceAreaIds, workRadiusKm? }`)
4. KYC upload (`POST /api/v1/providers/documents/upload-intent` -> `PUT uploadUrl` -> `POST /api/v1/providers/documents/confirm`)
5. `POST /api/v1/providers/onboarding/submit` (`{ agreeTerms: true }`) -> transitions `PENDING -> UNDER_REVIEW`
6. Poll `GET /api/v1/providers/onboarding/status` & `GET /api/v1/providers/dispatch/eligibility`
7. Go online once `VERIFIED`: `PUT /api/v1/providers/availability` (`{ availability: "ONLINE" }`)

### Live Jobs, Quotations, Earnings & Settlements
- `GET /api/v1/providers/bookings`, `GET /api/v1/providers/bookings/{bookingId}`, `/timeline`, `/invoice`
- `POST .../accept`, `/reject`, `/on-the-way`, `/start`, `/progress`, `/completion-request`, `/cancel`
- Inspection & Quotes: `POST .../inspection`, `GET .../quotations`, `POST .../quotations`, `POST .../quotations/{qId}/revise`, `POST .../start-additional-work`, `POST .../complete-additional-work`
- Code of Conduct: `GET /api/v1/providers/code-of-conduct`, `POST /api/v1/providers/code-of-conduct/acknowledge` (`{ policyVersionId }`)
- Finance (read-only earnings + settlement requests; ledger/commission snapshots are server-immutable):
  - `GET /api/v1/providers/earnings/summary`
  - `GET /api/v1/providers/earnings`
  - `GET /api/v1/providers/settlements`, `GET /api/v1/providers/settlements/{settlementId}`, `POST /api/v1/providers/settlements`
- Integrity & Complaints: `GET/POST /api/v1/providers/complaints*`, `GET/POST /api/v1/providers/integrity-cases*` (`/response`, `/appeal`), `GET/POST /api/v1/providers/integrity-reports*`

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer (Mobile)
  participant API as KaamConnect API
  participant GW as Payment Gateway + Webhook
  participant Admin as Admin Dashboard
  actor P as Partner (Mobile)

  C->>API: POST /api/v1/customers/bookings/{id}/payments (Idempotency-Key)
  API->>GW: Create payment order
  API-->>C: 201 { status: "PENDING", gatewayOrderId }
  GW-->>API: POST /api/v1/webhooks/payments/razorpay (HMAC rawBody)
  API-->>API: Capture payment + double-entry ledger + Commission snapshot
  P->>API: POST /api/v1/providers/settlements (Idempotency-Key)
  API-->>P: 201 Settlement RESERVED
  Admin->>API: POST /api/v1/admin/settlements/{id}/approve -> /mark-paid
  API-->>P: Push + In-App SETTLEMENT_PAID
```

---

## 6. Standardized Envelopes, Types & Examples

- **Success Envelope:** `{ "success": true, "data": { ... }, "message": "optional", "timestamp": "2026-12-03T07:00:00.000Z" }`
- **Error Envelope:** `{ "success": false, "error": { "code": "ERROR_CODE", "message": "Human readable summary", "details": [] }, "timestamp": "2026-12-03T07:00:00.000Z" }`
- **Currency & Money:** Always `currency: "INR"`; calculations and comparisons use integer paise (`amountPaise`, `totalAmountPaise`, `baseAmountPaise`), with formatted `"XX.XX"` strings for display only. Never convert currency using floats for equality checks.
- **Timestamps & UUIDs:** ISO-8601 UTC timestamps (`Z`); all entity IDs are UUID (`uuid(7)`).

---

## 7. Error Handling and Retry Rules

| Status | Error Codes (Examples) | Client Behavior |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR`, `INVALID_JSON` | Fix request fields (`error.details`); do **not** auto-retry |
| `401` | `TOKEN_EXPIRED`, `UNAUTHORIZED` | Trigger single-flight `/auth/refresh`, then retry once |
| `401` | `REFRESH_TOKEN_THEFT_DETECTED`, `SESSION_REVOKED`, `TOKEN_REVOKED` | Clear SecureStore immediately; navigate to sign-in |
| `403` | `CUSTOMER_PROFILE_REQUIRED`, `PROVIDER_PROFILE_REQUIRED`, `PROVIDER_NOT_VERIFIED`, `ACCOUNT_SUSPENDED`, `ACCOUNT_INACTIVE` | Redirect to persona enablement / onboarding / support screen |
| `404` | `BOOKING_NOT_FOUND`, `REFUND_NOT_FOUND`, `SERVICE_NOT_FOUND` | Remove stale list item or show empty state |
| `409` | `QUOTATION_EXPIRED`, `INVALID_BOOKING_TRANSITION`, `CONFLICT`, `IDEMPOTENCY_KEY_CONFLICT` | Reload server state before re-acting; never loop retries |
| `429` | `TOO_MANY_REQUESTS`, `RESEND_COOLDOWN_ACTIVE`, `OTP_DAILY_LIMIT_EXCEEDED` | Respect `retryAfterSeconds` / backoff timer |
| `500`/`502`/`503` | `INTERNAL_SERVER_ERROR`, `SMS_DELIVERY_FAILED` | Safe exponential backoff only on `GET` or idempotent `POST` with the **same** `idempotencyKey` |

---

## 8. Two-Step Private Upload & Evidence Flow

Applies to Partner KYC documents (`/providers/documents/*`), Booking Job Photos (`/providers/bookings/{id}/evidence/*`), Complaint Evidence (`/customers|providers/complaints/{id}/evidence/*`), and Integrity Evidence (`/customers|providers/integrity-reports/{id}/evidence/*`):
1. Request intent (`POST .../upload-intent` with `{ mimeType, fileSizeBytes, ... }`) -> receive `{ uploadUrl, documentId | photoId | evidenceId }`.
2. Upload binary directly via `PUT uploadUrl` with exact `Content-Type` header (do **not** send KaamConnect `Bearer` JWT to external S3/object storage URL).
3. Confirm (`POST .../confirm` with optional `checksumSha256`) -> backend validates magic bytes, size, checksum, and malware scan.
4. Retrieve view URL (`GET .../view`) -> renders short-lived signed `viewUrl` (`expiresInSeconds`). **Never** persist signed `viewUrl` long-term; always re-fetch when needed or on `403`/expiry.

---

## 9. Notification Inbox and Unread Count

Inboxes are strictly segregated per persona for the same `User`:
- **Customer Inbox:** `GET /api/v1/customers/notifications` (`?unreadOnly=true&category=QUOTATION&page=1&pageSize=20`), `GET /api/v1/customers/notifications/unread-count`, `PATCH /api/v1/customers/notifications/{id}/read`, `POST /api/v1/customers/notifications/read-all`
- **Partner Inbox:** `GET /api/v1/providers/notifications`, `GET /api/v1/providers/notifications/unread-count`, `PATCH /api/v1/providers/notifications/{id}/read`, `POST /api/v1/providers/notifications/read-all`
- **Preferences:** `GET / PATCH /api/v1/customers/notification-preferences` and `/api/v1/providers/notification-preferences`

---

## 10. Push Device Registration and Revocation

- Register on app boot / token refresh (`FCM` on Android, `APNs` on iOS):
  `POST /api/v1/devices/register` with `{ platform: "ANDROID" | "IOS", deviceToken, deviceInstallationId?, previousDeviceToken?, appRoleContext?: "CUSTOMER" | "PROVIDER" }`.
- Tokens are encrypted at rest with AES-256-GCM + SHA-256 lookup hash; `GET /api/v1/devices` returns only masked `tokenPreview`.
- On **token rotation**, pass `previousDeviceToken` so the old token revokes atomically.
- On **single-device logout**, pass `{ deviceToken }` to `POST /api/v1/auth/logout` (or `DELETE /api/v1/devices/{deviceId}`). `POST /api/v1/auth/logout-all` automatically revokes all push devices.

---

## 11. Deep-Link Expectations

Notifications carry normalized `deepLink` routes:
- `/bookings/{bookingId}`
- `/bookings/{bookingId}/quotations/{quotationId}`
- `/bookings/{bookingId}/payments/{paymentId}`
- `/provider/bookings/{bookingId}`
- `/provider/settlements/{settlementId}`
- `/provider/integrity-cases/{caseId}`
- `/complaints/{complaintId}`

When opening any `/provider/*` deep link while `activePersona === "CUSTOMER"`, switch persona (`POST /api/v1/auth/persona/switch` -> `PROVIDER`) before navigating.

---

## 12. Pagination and Idempotency

- **Standard Pagination:** Query params `?page=1&limit=20` (`limit <= 50`), response shape `{ items: [...], pagination: { total, page, limit, totalPages } }`. Notification endpoints accept `pageSize` (`1..50`).
- **Idempotency:** Generate a fresh UUIDv4 per user action intent for `createBooking`, `createPayment`, `retryPayment`, `requestRefund`, `approveQuotation`, `rejectQuotation`, `requestClarification`, `requestSettlement`, and `createIntegrityReport`. Reusing the same `idempotencyKey` with identical payload replays the committed result; reusing it with a mismatched payload returns `409`.

---

## 13. Offline and Network Interruption Behavior

- **Offline bookings and offline payments are NOT supported.** Any mutation requiring server pricing snapshots, availability locks, OTP validation, or payment orders must fail cleanly when offline and prompt retry when connectivity returns.
- Retain idempotency keys in memory across in-flight network timeouts for the **exact same confirmed action** so retrying a timed-out `POST /bookings` or `POST /payments` never creates duplicate orders.

---

## 14. Session Expiry and Recovery

1. Intercept `401 TOKEN_EXPIRED` in your HTTP client.
2. Enqueue concurrent requests behind one single-flight promise calling `POST /api/v1/auth/refresh` with `X-Client-Platform: mobile` and `X-Refresh-Token: <stored>`.
3. Save new `accessToken` + `X-Mobile-Refresh-Token` in `SecureStore`, then replay queued requests.
4. On `401 REFRESH_TOKEN_EXPIRED`, `REFRESH_TOKEN_THEFT_DETECTED`, `SESSION_REVOKED`, `TOKEN_REVOKED`, or `403 ACCOUNT_SUSPENDED` / `ACCOUNT_INACTIVE`, wipe `SecureStore`, deregister local push listener, and reset navigation stack to Auth.

---

## 15. Sensitive Data Handling

- Never log `Authorization`, `X-Refresh-Token`, `X-Mobile-Refresh-Token`, OTPs, passwords, Aadhaar/PAN numbers, or signed storage URLs in JS console or crash/analytics SDKs.
- Always fetch KYC/complaint/booking evidence via short-lived `/view` URLs rather than storing permanent public file links.

---

## 16. Version Compatibility and Production Gates

- Routes are versioned under `/api/v1/*`; additive backwards-compatible fields may appear on responses, so clients must ignore unknown JSON properties when parsing.
- **External Production Gates Still Pending Before Live Store Release:**
  1. Live SMS/OTP provider (`SMS_PROVIDER` != `mock`: `fast2sms`/`msg91`/`twilio`)
  2. Live Payment Gateway & verified webhook secret (`PAYMENT_GATEWAY_PROVIDER=razorpay`, live `PAYMENT_WEBHOOK_SECRET`)
  3. Live Push Adapters (Firebase FCM & Apple APNs replacing mock adapters + `PUSH_TOKEN_ENCRYPTION_KEY`)
  4. Private S3 object storage (`STORAGE_PROVIDER=s3`) and ClamAV malware scanner (`MALWARE_SCANNER_PROVIDER=clamav`)
  5. Managed PostgreSQL deployment with least-privilege runtime credentials and TLS certificates.
