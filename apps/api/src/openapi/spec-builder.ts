import { Express } from "express";
import { extractExpressRoutes, MountedRouteInfo } from "./route-inspector";

type PersonaScope = "PUBLIC" | "SHARED_AUTH" | "CUSTOMER" | "PROVIDER" | "ADMIN";

interface OperationSpecMeta {
  tag: string;
  summary: string;
  persona: PersonaScope;
  requestSchema?: string;
  responseSchema?: string;
  successStatus?: "200" | "201";
  paginated?: boolean;
  idempotent?: boolean;
  requiresVerifiedProvider?: boolean;
  requiredPermission?: string;
  queryParams?: Array<{
    name: string;
    type: "string" | "integer" | "boolean";
    enum?: string[];
    description: string;
  }>;
  stateTransition?: string;
  uploadWorkflow?: boolean;
}

function inferPersonaAndTag(pathStr: string): {
  persona: PersonaScope;
  tag: string;
  requiresAuth: boolean;
} {
  if (pathStr === "/health" || pathStr === "/api/v1/health") {
    return { persona: "PUBLIC", tag: "Health", requiresAuth: false };
  }
  if (pathStr.startsWith("/api/v1/neon/")) {
    return { persona: "ADMIN", tag: "Admin", requiresAuth: true };
  }
  if (pathStr.startsWith("/api/v1/webhooks/")) {
    return { persona: "PUBLIC", tag: "Webhooks", requiresAuth: false };
  }
  if (
    pathStr.startsWith("/api/v1/city-hubs") ||
    pathStr.startsWith("/api/v1/service-areas") ||
    pathStr.startsWith("/api/v1/service-categories") ||
    pathStr === "/api/v1/services" ||
    pathStr.startsWith("/api/v1/services/")
  ) {
    return { persona: "PUBLIC", tag: "Discovery", requiresAuth: false };
  }
  if (pathStr.startsWith("/api/v1/devices")) {
    return { persona: "SHARED_AUTH", tag: "Devices", requiresAuth: true };
  }
  if (pathStr.startsWith("/api/v1/auth/")) {
    const publicAuthSuffixes = [
      "/register",
      "/verify-otp",
      "/resend-otp",
      "/login",
      "/login/otp-request",
      "/login/otp-verify",
      "/refresh",
      "/logout",
      "/forgot-password",
      "/reset-password",
    ];
    const isPublicAuth = publicAuthSuffixes.some((suffix) => pathStr.endsWith(suffix));
    return {
      persona: isPublicAuth ? "PUBLIC" : "SHARED_AUTH",
      tag: "Auth & Shared Identity",
      requiresAuth: !isPublicAuth,
    };
  }
  if (pathStr.startsWith("/api/v1/providers/")) {
    const publicProviderAuth = [
      "/api/v1/providers/register",
      "/api/v1/providers/verify-otp",
      "/api/v1/providers/resend-otp",
      "/api/v1/providers/login",
      "/api/v1/providers/refresh",
      "/api/v1/providers/logout",
    ];
    return {
      persona: publicProviderAuth.includes(pathStr) ? "PUBLIC" : "PROVIDER",
      tag: "Partner",
      requiresAuth: !publicProviderAuth.includes(pathStr),
    };
  }
  if (pathStr.startsWith("/api/v1/customers/")) {
    return { persona: "CUSTOMER", tag: "Customer", requiresAuth: true };
  }
  if (pathStr.startsWith("/api/v1/admin/")) {
    const publicAdminAuth = [
      "/api/v1/admin/auth/invitation/accept",
      "/api/v1/admin/auth/complete-mfa",
      "/api/v1/admin/auth/login-initiate",
      "/api/v1/admin/auth/login-verify-mfa",
      "/api/v1/admin/auth/refresh",
      "/api/v1/admin/auth/logout",
    ];
    return {
      persona: "ADMIN",
      tag: "Admin",
      requiresAuth: !publicAdminAuth.includes(pathStr),
    };
  }
  return { persona: "PUBLIC", tag: "General", requiresAuth: false };
}

const EXACT_OPERATION_META: Record<string, Partial<OperationSpecMeta>> = {
  "GET /health": { summary: "Service health probe", responseSchema: "HealthResponse" },
  "GET /api/v1/health": { summary: "API v1 health probe", responseSchema: "HealthResponse" },

  // Protected Admin Infrastructure Diagnostics (Sanitized + Rate-Limited)
  "GET /api/v1/neon/status": {
    summary: "Admin-only sanitized infrastructure connectivity summary (no secrets/endpoints/SQL exposed)",
    requiredPermission: "ADMIN_AUDIT_READ",
  },
  "GET /api/v1/neon/postgres": {
    summary: "Admin-only sanitized database connectivity probe",
    requiredPermission: "ADMIN_AUDIT_READ",
  },
  "GET /api/v1/neon/storage": {
    summary: "Admin-only sanitized object storage probe",
    requiredPermission: "ADMIN_AUDIT_READ",
  },
  "GET /api/v1/neon/ai-gateway": {
    summary: "Admin-only sanitized AI gateway connectivity probe",
    requiredPermission: "ADMIN_AUDIT_READ",
  },
  "GET /api/v1/neon/functions": {
    summary: "Admin-only sanitized serverless functions probe",
    requiredPermission: "ADMIN_AUDIT_READ",
  },
  "GET /api/v1/neon/realtime": {
    summary: "Admin-only sanitized realtime probe",
    requiredPermission: "ADMIN_AUDIT_READ",
  },
  "GET /api/v1/neon/auth": {
    summary: "Admin-only sanitized managed auth connectivity probe",
    requiredPermission: "ADMIN_AUDIT_READ",
  },

  // Discovery (Public / Shared Mobile Browse)
  "GET /api/v1/city-hubs": {
    summary: "List active operational city hubs",
    responseSchema: "PaginatedCityHubList",
    paginated: true,
    queryParams: [
      { name: "page", type: "integer", description: "1-based page index (default 1)" },
      { name: "limit", type: "integer", description: "Items per page (1..50, default 20)" },
      { name: "search", type: "string", description: "Filter city hub name, slug, or state" },
    ],
  },
  "GET /api/v1/city-hubs/{cityHubId}/service-areas": {
    summary: "List active service areas inside a city hub",
    responseSchema: "PaginatedServiceAreaList",
    paginated: true,
  },
  "GET /api/v1/service-areas": {
    summary: "Search active service areas by city hub or pincode",
    responseSchema: "PaginatedServiceAreaList",
    paginated: true,
    queryParams: [
      { name: "cityHubId", type: "string", description: "Optional CityHub UUID filter" },
      { name: "pincode", type: "string", description: "Optional 6-digit pincode filter" },
      { name: "search", type: "string", description: "Locality or pincode substring filter" },
      { name: "page", type: "integer", description: "Page number" },
      { name: "limit", type: "integer", description: "Page limit (1..50)" },
    ],
  },
  "GET /api/v1/service-categories": {
    summary: "List active service categories",
    responseSchema: "PaginatedServiceCategoryList",
    paginated: true,
  },
  "GET /api/v1/services": {
    summary: "Browse active catalogue services with hybrid pricing metadata",
    responseSchema: "PaginatedServiceList",
    paginated: true,
  },
  "GET /api/v1/services/{serviceId}": {
    summary: "Get detailed active service metadata, pricing terms, and policy",
    responseSchema: "ServicePricingDetail",
  },

  // Shared Identity & Auth
  "POST /api/v1/auth/register": {
    summary: "Register customer account & dispatch registration OTP",
    requestSchema: "RegisterCustomerRequest",
    successStatus: "201",
  },
  "POST /api/v1/auth/verify-otp": {
    summary: "Verify registration OTP and establish authenticated session",
    requestSchema: "VerifyOtpRequest",
    responseSchema: "AuthSessionResponse",
  },
  "POST /api/v1/auth/resend-otp": {
    summary: "Resend verification OTP respecting 60s cooldown and daily caps",
    requestSchema: "ResendOtpRequest",
  },
  "POST /api/v1/auth/login": {
    summary: "Sign in with mobile number and password",
    requestSchema: "LoginPasswordRequest",
    responseSchema: "AuthSessionResponse",
  },
  "POST /api/v1/auth/login/otp-request": {
    summary: "Request passwordless sign-in OTP (anti-enumeration)",
    requestSchema: "OtpPhoneRequest",
  },
  "POST /api/v1/auth/login/otp-verify": {
    summary: "Verify passwordless sign-in OTP and establish session",
    requestSchema: "OtpLoginVerifyRequest",
    responseSchema: "AuthSessionResponse",
  },
  "POST /api/v1/auth/refresh": {
    summary: "Rotate refresh token with reuse/theft detection",
    requestSchema: "RefreshTokenRequest",
    responseSchema: "RefreshSessionResponse",
  },
  "POST /api/v1/auth/logout": {
    summary: "Revoke current session and optionally deregister mobile device token",
    requestSchema: "LogoutRequest",
  },
  "POST /api/v1/auth/logout-all": {
    summary: "Revoke all sessions, increment tokenVersion, and revoke all push devices",
  },
  "GET /api/v1/auth/me": {
    summary: "Get current authenticated user and customer profile summary",
  },
  "GET /api/v1/auth/context": {
    summary: "Get shared-identity context, available personas, active persona, KYC status & next actions",
    responseSchema: "IdentityContextResponse",
  },
  "POST /api/v1/auth/persona/switch": {
    summary: "Switch active persona (CUSTOMER or PROVIDER) for the current session",
    requestSchema: "SwitchPersonaRequest",
    responseSchema: "IdentityContextResponse",
  },
  "POST /api/v1/auth/personas/partner/enable": {
    summary: "Enable Partner (ProviderProfile) persona on authenticated user identity",
    requestSchema: "EnablePartnerPersonaRequest",
    responseSchema: "EnablePersonaResponse",
    successStatus: "201",
  },
  "POST /api/v1/auth/personas/customer/enable": {
    summary: "Enable Customer (CustomerProfile) persona on authenticated user identity",
    requestSchema: "EnableCustomerPersonaRequest",
    responseSchema: "EnablePersonaResponse",
    successStatus: "201",
  },

  // Customer
  "GET /api/v1/customers/profile": {
    summary: "Get customer profile, saved addresses, and sanitized payment methods",
    responseSchema: "CustomerProfileResponse",
  },
  "PATCH /api/v1/customers/profile": {
    summary: "Update customer profile fields without clobbering omitted properties",
    requestSchema: "UpdateCustomerProfileRequest",
  },
  "GET /api/v1/customers/addresses": {
    summary: "List customer addresses ordered by default first",
  },
  "POST /api/v1/customers/addresses": {
    summary: "Create a customer address",
    requestSchema: "AddressInput",
    successStatus: "201",
  },
  "PATCH /api/v1/customers/addresses/{id}": {
    summary: "Update an owned customer address",
    requestSchema: "AddressPartialInput",
  },
  "POST /api/v1/customers/addresses/{id}/default": {
    summary: "Promote an owned address as customer's default booking address",
  },
  "DELETE /api/v1/customers/addresses/{id}": {
    summary: "Delete an owned customer address",
  },
  "GET /api/v1/customers/bookings": {
    summary: "List customer's bookings with pagination and optional status filter",
    paginated: true,
    queryParams: [
      { name: "page", type: "integer", description: "1-based page index" },
      { name: "limit", type: "integer", description: "Items per page (1..50)" },
      { name: "status", type: "string", description: "Optional BookingStatus filter" },
    ],
  },
  "POST /api/v1/customers/bookings": {
    summary: "Create a server-priced booking with immutable BookingPricingSnapshot",
    requestSchema: "CreateBookingRequest",
    successStatus: "201",
    idempotent: true,
    stateTransition: "null -> REQUESTED",
  },
  "POST /api/v1/customers/bookings/{bookingId}/cancel": {
    summary: "Cancel a booking with structured reason code and anti-bypass policy audit",
    requestSchema: "CancelBookingRequest",
    stateTransition: "REQUESTED|ASSIGNED|ACCEPTED|IN_PROGRESS|QUOTATION_SUBMITTED -> CANCELLED",
  },
  "POST /api/v1/customers/bookings/{bookingId}/confirm-completion": {
    summary: "Verify 6-digit completion OTP to transition booking to COMPLETED",
    requestSchema: "ConfirmCompletionRequest",
    stateTransition: "COMPLETION_REQUESTED -> COMPLETED",
  },
  "POST /api/v1/customers/bookings/{bookingId}/payments": {
    summary: "Initiate idempotent customer payment order",
    requestSchema: "CreatePaymentRequest",
    idempotent: true,
    stateTransition: "CREATED -> PENDING",
  },
  "GET /api/v1/customers/payments": {
    summary: "List customer's sanitized payment history",
    paginated: true,
  },
  "GET /api/v1/customers/refunds": {
    summary: "List customer's refund requests and statuses",
    paginated: true,
  },
  "GET /api/v1/customers/refunds/{refundId}": {
    summary: "Get customer refund status detail (strict ownership isolation)",
  },
  "POST /api/v1/customers/payments/{paymentId}/refund-requests": {
    summary: "Submit idempotent refund request for captured payment",
    requestSchema: "CreateRefundRequest",
    idempotent: true,
  },
  "POST /api/v1/customers/bookings/{bookingId}/quotations/{quotationId}/approve": {
    summary: "Approve exact quotation version & paise amount",
    requestSchema: "ApproveQuotationRequest",
    idempotent: true,
    stateTransition: "PENDING_APPROVAL|CLARIFICATION_REQUESTED -> APPROVED",
  },
  "POST /api/v1/customers/bookings/{bookingId}/quotations/{quotationId}/reject": {
    summary: "Reject a pending quotation version with reason",
    requestSchema: "RejectQuotationRequest",
    idempotent: true,
    stateTransition: "PENDING_APPROVAL|CLARIFICATION_REQUESTED -> REJECTED",
  },
  "POST /api/v1/customers/bookings/{bookingId}/quotations/{quotationId}/request-clarification": {
    summary: "Request clarification on a pending quotation",
    requestSchema: "ClarifyQuotationRequest",
    idempotent: true,
    stateTransition: "PENDING_APPROVAL -> CLARIFICATION_REQUESTED",
  },

  // Partner
  "POST /api/v1/providers/register": {
    summary: "Initiate partner registration or link partner persona & send OTP",
    requestSchema: "ProviderRegisterRequest",
    successStatus: "201",
  },
  "POST /api/v1/providers/verify-otp": {
    summary: "Verify partner OTP and issue authenticated session",
    requestSchema: "VerifyOtpRequest",
  },
  "POST /api/v1/providers/login": {
    summary: "Partner mobile + password sign-in",
    requestSchema: "LoginPasswordRequest",
  },
  "POST /api/v1/providers/refresh": {
    summary: "Rotate partner session refresh token",
    requestSchema: "RefreshTokenRequest",
    responseSchema: "RefreshSessionResponse",
  },
  "POST /api/v1/providers/logout": {
    summary: "Revoke partner session & optional device token",
    requestSchema: "LogoutRequest",
  },
  "PUT /api/v1/providers/profile/personal": {
    summary: "Onboarding Step 2: save personal & emergency contact details",
    requestSchema: "UpdateProviderPersonalRequest",
  },
  "PUT /api/v1/providers/profile/skills": {
    summary: "Onboarding Step 3: select active catalogue services & experience",
    requestSchema: "UpdateProviderSkillsRequest",
  },
  "PUT /api/v1/providers/profile/location": {
    summary: "Onboarding Step 4: select operational CityHub & service areas",
    requestSchema: "UpdateProviderLocationRequest",
  },
  "POST /api/v1/providers/documents/upload-intent": {
    summary: "Request pre-signed KYC document upload intent",
    requestSchema: "ProviderDocUploadIntentRequest",
    successStatus: "201",
    uploadWorkflow: true,
  },
  "POST /api/v1/providers/documents/confirm": {
    summary: "Confirm uploaded KYC binary & trigger validation/malware scan",
    requestSchema: "ProviderDocConfirmRequest",
    uploadWorkflow: true,
  },
  "POST /api/v1/providers/onboarding/submit": {
    summary: "Onboarding Step 5: submit completed KYC application for Four-Eyes review",
    requestSchema: "SubmitOnboardingRequest",
    stateTransition: "PENDING -> UNDER_REVIEW",
  },
  "PUT /api/v1/providers/availability": {
    summary: "Toggle provider dispatch availability (ONLINE requires verification & readiness prerequisites)",
    requestSchema: "UpdateAvailabilityRequest",
  },
  "POST /api/v1/providers/bookings/{bookingId}/accept": {
    summary: "Accept assigned booking",
    requiresVerifiedProvider: true,
    stateTransition: "ASSIGNED -> ACCEPTED",
  },
  "POST /api/v1/providers/bookings/{bookingId}/on-the-way": {
    summary: "Mark provider en-route / arrived",
    requiresVerifiedProvider: true,
    stateTransition: "ACCEPTED -> PROVIDER_ON_THE_WAY",
  },
  "POST /api/v1/providers/bookings/{bookingId}/start": {
    summary: "Start work on fixed-price or quotation-approved booking",
    requiresVerifiedProvider: true,
  },
  "POST /api/v1/providers/bookings/{bookingId}/inspection": {
    summary: "Record on-site inspection findings prior to quotation",
    requestSchema: "RecordInspectionRequest",
    requiresVerifiedProvider: true,
    stateTransition: "PROVIDER_ON_THE_WAY -> INSPECTION_COMPLETED",
  },
  "POST /api/v1/providers/bookings/{bookingId}/quotations": {
    summary: "Submit immutable itemised PRIMARY or ADDITIONAL quotation",
    requestSchema: "CreateQuotationRequest",
    successStatus: "201",
    requiresVerifiedProvider: true,
    stateTransition: "INSPECTION_COMPLETED -> QUOTATION_SUBMITTED",
  },
  "POST /api/v1/providers/bookings/{bookingId}/quotations/{quotationId}/revise": {
    summary: "Create next immutable quotation revision superseding prior rejected/expired/clarification quote",
    requestSchema: "ReviseQuotationRequest",
    successStatus: "201",
    requiresVerifiedProvider: true,
  },
  "POST /api/v1/providers/bookings/{bookingId}/completion-request": {
    summary: "Submit work completion evidence to trigger customer 6-digit completion OTP",
    requestSchema: "CompletionRequestBody",
    requiresVerifiedProvider: true,
    stateTransition: "IN_PROGRESS -> COMPLETION_REQUESTED",
  },
  "POST /api/v1/providers/settlements": {
    summary: "Request payout settlement against payable balance",
    requestSchema: "RequestSettlementRequest",
    idempotent: true,
    requiresVerifiedProvider: true,
  },

  // Devices
  "POST /api/v1/devices/register": {
    summary: "Register encrypted FCM/APNs push device token for active user",
    requestSchema: "RegisterDeviceRequest",
  },
  "GET /api/v1/devices": {
    summary: "List masked registered push devices for authenticated user",
  },
  "DELETE /api/v1/devices/{deviceId}": {
    summary: "Revoke a registered push device",
  },
};

function defaultSummaryForRoute(route: MountedRouteInfo): string {
  const clean = route.openApiPath.replace("/api/v1/", "");
  return `${route.method} /${clean}`;
}

function buildSecurityRequirement(
  persona: PersonaScope,
  requiresAuth: boolean,
  openApiPath: string
): Array<Record<string, string[]>> {
  if (!requiresAuth) {
    if (openApiPath.startsWith("/api/v1/webhooks/")) {
      return [{ WebhookSignatureAuth: [] }];
    }
    return [];
  }
  if (persona === "ADMIN") {
    return [{ AdminBearerAuth: [] }];
  }
  return [{ CustomerOrPartnerBearerAuth: [] }];
}

function extractPathParameters(openApiPath: string) {
  const matches = [...openApiPath.matchAll(/\{([A-Za-z0-9_]+)\}/g)];
  return matches.map((m) => {
    const paramName = m[1];
    const isUuid =
      paramName.endsWith("Id") || paramName === "id";
    return {
      name: paramName,
      in: "path",
      required: true,
      schema: isUuid
        ? { type: "string", format: "uuid" }
        : { type: "string", minLength: 1 },
      description: `Resource identifier (${paramName})`,
    };
  });
}

function resolveSchemaComponents() {
  return {
    ApiErrorDetail: {
      type: "object",
      required: ["message"],
      properties: {
        field: { type: "string" },
        message: { type: "string" },
        code: { type: "string" },
      },
    },
    ApiErrorResponse: {
      type: "object",
      required: ["success", "error", "timestamp"],
      properties: {
        success: { type: "boolean", enum: [false] },
        error: {
          type: "object",
          required: ["code", "message"],
          properties: {
            code: { type: "string", example: "VALIDATION_ERROR" },
            message: { type: "string" },
            details: {},
          },
        },
        timestamp: { type: "string", format: "date-time" },
      },
    },
    ApiSuccessEnvelope: {
      type: "object",
      required: ["success", "data", "timestamp"],
      properties: {
        success: { type: "boolean", enum: [true] },
        data: {},
        message: { type: "string" },
        timestamp: { type: "string", format: "date-time" },
      },
    },
    PaginationMeta: {
      type: "object",
      required: ["total", "page", "limit", "totalPages"],
      properties: {
        total: { type: "integer", minimum: 0 },
        page: { type: "integer", minimum: 1 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
        totalPages: { type: "integer", minimum: 1 },
      },
    },
    HealthResponse: {
      type: "object",
      required: ["success", "name", "status", "environment", "timestamp", "uptime"],
      properties: {
        success: { type: "boolean", enum: [true] },
        name: { type: "string" },
        status: { type: "string", enum: ["healthy"] },
        environment: { type: "string" },
        timestamp: { type: "string", format: "date-time" },
        uptime: { type: "number" },
      },
    },
    RegisterCustomerRequest: {
      type: "object",
      required: ["fullName", "phone", "password"],
      properties: {
        fullName: { type: "string", minLength: 2, maxLength: 120 },
        phone: { type: "string", pattern: "^[6-9]\\d{9}$" },
        password: { type: "string", minLength: 8, maxLength: 128 },
        email: { type: "string", format: "email" },
        preferredLanguage: { type: "string", enum: ["hi", "en"], default: "hi" },
      },
    },
    VerifyOtpRequest: {
      type: "object",
      required: ["phone", "otp", "purpose"],
      properties: {
        phone: { type: "string", pattern: "^[6-9]\\d{9}$" },
        otp: { type: "string", pattern: "^\\d{6}$" },
        purpose: {
          type: "string",
          enum: [
            "CUSTOMER_REGISTRATION",
            "CUSTOMER_LOGIN",
            "CUSTOMER_PASSWORD_RESET",
            "PROVIDER_REGISTRATION",
            "PROVIDER_LOGIN",
            "PROVIDER_PASSWORD_RESET",
          ],
        },
      },
    },
    ResendOtpRequest: {
      type: "object",
      required: ["phone", "purpose"],
      properties: {
        phone: { type: "string", pattern: "^[6-9]\\d{9}$" },
        purpose: { type: "string" },
      },
    },
    LoginPasswordRequest: {
      type: "object",
      required: ["phone", "password"],
      properties: {
        phone: { type: "string", pattern: "^[6-9]\\d{9}$" },
        password: { type: "string", minLength: 1 },
        rememberMe: { type: "boolean", default: true },
      },
    },
    OtpPhoneRequest: {
      type: "object",
      required: ["phone"],
      properties: {
        phone: { type: "string", pattern: "^[6-9]\\d{9}$" },
      },
    },
    OtpLoginVerifyRequest: {
      type: "object",
      required: ["phone", "otp"],
      properties: {
        phone: { type: "string", pattern: "^[6-9]\\d{9}$" },
        otp: { type: "string", pattern: "^\\d{6}$" },
      },
    },
    RefreshTokenRequest: {
      type: "object",
      properties: {
        refreshToken: {
          type: "string",
          description: "Optional fallback when not supplied via HttpOnly cookie or X-Refresh-Token header",
        },
      },
    },
    LogoutRequest: {
      type: "object",
      properties: {
        refreshToken: { type: "string" },
        deviceToken: { type: "string", minLength: 16, maxLength: 512 },
      },
    },
    AuthSessionResponse: {
      type: "object",
      required: ["accessToken", "expiresIn", "user"],
      description: "Refresh tokens are NEVER included in JSON bodies; sent via HttpOnly cookie and X-Mobile-Refresh-Token header (native mobile only).",
      properties: {
        accessToken: { type: "string" },
        expiresIn: { type: "integer", example: 900 },
        user: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            phone: { type: "string" },
            email: { type: ["string", "null"] },
            role: { type: "string", enum: ["CUSTOMER", "PROVIDER", "OPERATOR", "ADMIN"] },
            status: { type: "string", enum: ["ACTIVE", "INACTIVE", "SUSPENDED", "PENDING_VERIFICATION"] },
            isPhoneVerified: { type: "boolean" },
          },
        },
      },
    },
    RefreshSessionResponse: {
      type: "object",
      required: ["accessToken", "expiresIn"],
      properties: {
        accessToken: { type: "string" },
        expiresIn: { type: "integer", example: 900 },
      },
    },
    SwitchPersonaRequest: {
      type: "object",
      additionalProperties: false,
      required: ["persona"],
      properties: {
        persona: { type: "string", enum: ["CUSTOMER", "PROVIDER"] },
      },
    },
    EnablePartnerPersonaRequest: {
      type: "object",
      additionalProperties: false,
      required: ["primaryTrade", "termsAccepted"],
      properties: {
        primaryTrade: { type: "string", minLength: 2, maxLength: 80 },
        fullName: { type: "string", minLength: 2, maxLength: 120 },
        termsAccepted: { type: "boolean", enum: [true] },
      },
    },
    EnableCustomerPersonaRequest: {
      type: "object",
      additionalProperties: false,
      properties: {
        fullName: { type: "string", minLength: 2, maxLength: 120 },
        preferredLanguage: { type: "string", enum: ["hi", "en"], default: "hi" },
      },
    },
    IdentityContextResponse: {
      type: "object",
      required: ["user", "availablePersonas", "activePersona", "permittedNextActions"],
      properties: {
        user: {
          type: "object",
          required: ["id", "phone", "status", "isPhoneVerified"],
          properties: {
            id: { type: "string", format: "uuid" },
            phone: { type: "string" },
            email: { type: ["string", "null"] },
            status: { type: "string", enum: ["ACTIVE", "INACTIVE", "SUSPENDED", "PENDING_VERIFICATION"] },
            isPhoneVerified: { type: "boolean" },
            isEmailVerified: { type: "boolean" },
            createdAt: { type: "string", format: "date-time" },
          },
        },
        availablePersonas: {
          type: "array",
          items: { type: "string", enum: ["CUSTOMER", "PROVIDER"] },
        },
        activePersona: {
          type: ["string", "null"],
          enum: ["CUSTOMER", "PROVIDER", null],
        },
        sessionId: { type: ["string", "null"] },
        customer: {
          type: ["object", "null"],
          properties: {
            profileId: { type: "string", format: "uuid" },
            fullName: { type: "string" },
            preferredLanguage: { type: "string" },
            avatarUrl: { type: ["string", "null"] },
            isEligible: { type: "boolean" },
          },
        },
        partner: {
          type: ["object", "null"],
          properties: {
            profileId: { type: "string", format: "uuid" },
            fullName: { type: "string" },
            tradeCategory: { type: "string" },
            tradeCategoryHi: { type: "string" },
            avatarUrl: { type: ["string", "null"] },
            verificationStatus: { type: "string", enum: ["PENDING", "UNDER_REVIEW", "VERIFIED", "REJECTED"] },
            onboardingStep: {
              type: "string",
              enum: ["PERSONAL_DETAILS", "SKILLS_AND_RATES", "SERVICE_AREAS", "DOCUMENT_KYC", "COMPLETED"],
            },
            onboardingProgressPercent: { type: "integer", minimum: 0, maximum: 100 },
            availability: { type: "string", enum: ["ONLINE", "OFFLINE", "BUSY"] },
            isSuspended: { type: "boolean" },
            isDeactivated: { type: "boolean" },
            isUnderIntegrityRestriction: { type: "boolean" },
            emergencyContactConfigured: { type: "boolean" },
            canGoOnline: { type: "boolean" },
            failedOnlinePrerequisites: { type: "array", items: { type: "string" } },
            rejectedDocumentsCount: { type: "integer" },
            latestDocumentRejectionReason: { type: ["string", "null"] },
          },
        },
        permittedNextActions: {
          type: "array",
          items: { type: "string" },
        },
      },
    },
    EnablePersonaResponse: {
      type: "object",
      required: ["alreadyEnabled", "context"],
      properties: {
        alreadyEnabled: { type: "boolean" },
        context: { $ref: "#/components/schemas/IdentityContextResponse" },
      },
    },
    PaginatedCityHubList: {
      type: "object",
      required: ["items", "pagination"],
      properties: {
        items: { type: "array", items: { type: "object" } },
        pagination: { $ref: "#/components/schemas/PaginationMeta" },
      },
    },
    PaginatedServiceAreaList: {
      type: "object",
      required: ["items", "pagination"],
      properties: {
        items: { type: "array", items: { type: "object" } },
        pagination: { $ref: "#/components/schemas/PaginationMeta" },
      },
    },
    PaginatedServiceCategoryList: {
      type: "object",
      required: ["items", "pagination"],
      properties: {
        items: { type: "array", items: { type: "object" } },
        pagination: { $ref: "#/components/schemas/PaginationMeta" },
      },
    },
    PaginatedServiceList: {
      type: "object",
      required: ["items", "pagination"],
      properties: {
        items: { type: "array", items: { type: "object" } },
        pagination: { $ref: "#/components/schemas/PaginationMeta" },
      },
    },
    ServicePricingDetail: {
      type: "object",
      properties: {
        serviceId: { type: "string", format: "uuid" },
        pricingModel: { type: "string", enum: ["FIXED_PRICE", "INSPECTION_QUOTE"] },
        currency: { type: "string", enum: ["INR"] },
        baseAmountPaise: { type: "integer" },
        inspectionFeePaise: { type: "integer" },
        platformFeePaise: { type: "integer" },
        taxAmountPaise: { type: "integer" },
        estimatedInitialPayablePaise: { type: "integer" },
      },
    },
    CustomerProfileResponse: {
      type: "object",
      properties: {
        id: { type: "string", format: "uuid" },
        phone: { type: "string" },
        email: { type: ["string", "null"] },
        role: { type: "string" },
        status: { type: "string" },
        customerProfile: { type: "object" },
        addresses: { type: "array", items: { type: "object" } },
        savedPaymentMethods: { type: "array", items: { type: "object" } },
      },
    },
    UpdateCustomerProfileRequest: {
      type: "object",
      properties: {
        fullName: { type: "string", minLength: 2, maxLength: 120 },
        preferredLanguage: { type: "string", enum: ["hi", "en"] },
        avatarUrl: { type: "string" },
        email: { type: "string" },
      },
    },
    AddressInput: {
      type: "object",
      required: ["houseNo", "street", "area", "pincode"],
      properties: {
        label: { type: "string", enum: ["HOME", "WORK", "OTHER"], default: "HOME" },
        recipientName: { type: "string" },
        recipientPhone: { type: "string" },
        houseNo: { type: "string" },
        street: { type: "string" },
        area: { type: "string" },
        landmark: { type: "string" },
        city: { type: "string", default: "Lucknow" },
        state: { type: "string", default: "Uttar Pradesh" },
        pincode: { type: "string", pattern: "^\\d{6}$" },
        isDefault: { type: "boolean", default: false },
      },
    },
    AddressPartialInput: {
      type: "object",
      additionalProperties: false,
      properties: {
        label: { type: "string", enum: ["HOME", "WORK", "OTHER"] },
        recipientName: { type: "string" },
        recipientPhone: { type: "string" },
        houseNo: { type: "string" },
        street: { type: "string" },
        area: { type: "string" },
        landmark: { type: "string" },
        city: { type: "string" },
        state: { type: "string" },
        pincode: { type: "string", pattern: "^\\d{6}$" },
        isDefault: { type: "boolean" },
      },
    },
    CreateBookingRequest: {
      type: "object",
      additionalProperties: false,
      required: ["serviceId", "addressId", "scheduledDate", "scheduledTimeSlot"],
      properties: {
        serviceId: { type: "string", format: "uuid" },
        addressId: { type: "string", format: "uuid" },
        scheduledDate: { type: "string", format: "date-time" },
        scheduledTimeSlot: { type: "string", minLength: 3, maxLength: 50 },
        customerNotes: { type: "string", maxLength: 1000 },
        isEmergency: { type: "boolean" },
        alternatePhone: { type: "string", pattern: "^\\d{10}$" },
        idempotencyKey: { type: "string", minLength: 8, maxLength: 100 },
      },
    },
    CancelBookingRequest: {
      type: "object",
      additionalProperties: false,
      properties: {
        reasonCode: { type: "string" },
        explanation: { type: "string", minLength: 3, maxLength: 1000 },
        reason: { type: "string", minLength: 5, maxLength: 255 },
        detailedNotes: { type: "string", maxLength: 1000 },
      },
    },
    ConfirmCompletionRequest: {
      type: "object",
      additionalProperties: false,
      required: ["otp"],
      properties: {
        otp: { type: "string", pattern: "^\\d{6}$" },
      },
    },
    CreatePaymentRequest: {
      type: "object",
      additionalProperties: false,
      required: ["paymentMethod"],
      properties: {
        paymentMethod: { type: "string", enum: ["UPI", "CARD", "NET_BANKING", "WALLET"] },
        idempotencyKey: { type: "string", minLength: 8, maxLength: 100 },
      },
    },
    CreateRefundRequest: {
      type: "object",
      additionalProperties: false,
      required: ["reason"],
      properties: {
        amountPaise: { type: "integer", minimum: 1, maximum: 100000000 },
        refundType: { type: "string", enum: ["CANCELLATION", "COMPLAINT", "FULL", "PARTIAL"] },
        reason: { type: "string", minLength: 10, maxLength: 255 },
        idempotencyKey: { type: "string", minLength: 8, maxLength: 100 },
        complaintId: { type: "string", format: "uuid" },
        cancellationId: { type: "string", format: "uuid" },
      },
    },
    ApproveQuotationRequest: {
      type: "object",
      additionalProperties: false,
      required: ["expectedVersion", "expectedTotalPaise"],
      properties: {
        expectedVersion: { type: "integer", minimum: 1 },
        expectedTotalPaise: { type: "integer", minimum: 1 },
        expectedCurrency: { type: "string", enum: ["INR"], default: "INR" },
        idempotencyKey: { type: "string", minLength: 8, maxLength: 100 },
      },
    },
    RejectQuotationRequest: {
      type: "object",
      additionalProperties: false,
      required: ["expectedVersion", "reason"],
      properties: {
        expectedVersion: { type: "integer", minimum: 1 },
        reason: { type: "string", minLength: 5, maxLength: 500 },
        idempotencyKey: { type: "string", minLength: 8, maxLength: 100 },
      },
    },
    ClarifyQuotationRequest: {
      type: "object",
      additionalProperties: false,
      required: ["expectedVersion", "note"],
      properties: {
        expectedVersion: { type: "integer", minimum: 1 },
        note: { type: "string", minLength: 5, maxLength: 1000 },
        idempotencyKey: { type: "string", minLength: 8, maxLength: 100 },
      },
    },
    ProviderRegisterRequest: {
      type: "object",
      required: ["phone", "password", "primaryTrade", "termsAccepted"],
      properties: {
        phone: { type: "string", pattern: "^[6-9]\\d{9}$" },
        password: { type: "string", minLength: 8, maxLength: 128 },
        primaryTrade: { type: "string", minLength: 2 },
        fullName: { type: "string", minLength: 2, maxLength: 120 },
        email: { type: "string", format: "email" },
        termsAccepted: { type: "boolean", enum: [true] },
      },
    },
    UpdateProviderPersonalRequest: {
      type: "object",
      additionalProperties: false,
      required: ["fullName"],
      properties: {
        fullName: { type: "string", minLength: 2, maxLength: 120 },
        fatherName: { type: "string" },
        gender: { type: "string" },
        emergencyPhone: { type: "string" },
        avatarUrl: { type: "string" },
        ageConfirmed: { type: "boolean" },
      },
    },
    UpdateProviderSkillsRequest: {
      type: "object",
      additionalProperties: false,
      required: ["selectedServiceIds"],
      properties: {
        experienceYears: { type: "integer", minimum: 0, maximum: 60 },
        dailyRate: { type: "number" },
        hourlyRate: { type: "number" },
        selectedServiceIds: {
          type: "array",
          minItems: 1,
          items: { type: "string", format: "uuid" },
        },
      },
    },
    UpdateProviderLocationRequest: {
      type: "object",
      additionalProperties: false,
      required: ["cityHubId", "serviceAreaIds"],
      properties: {
        cityHubId: { type: "string", format: "uuid" },
        serviceAreaIds: {
          type: "array",
          minItems: 1,
          items: { type: "string", format: "uuid" },
        },
        workRadiusKm: { type: "integer", minimum: 1, maximum: 50 },
      },
    },
    ProviderDocUploadIntentRequest: {
      type: "object",
      additionalProperties: false,
      required: ["documentType", "fileSizeBytes", "mimeType"],
      properties: {
        documentType: { type: "string" },
        fileSizeBytes: { type: "integer", minimum: 1, maximum: 5242880 },
        mimeType: { type: "string", enum: ["image/jpeg", "image/png", "application/pdf"] },
        documentNumberMasked: { type: ["string", "null"], maxLength: 50 },
      },
    },
    ProviderDocConfirmRequest: {
      type: "object",
      additionalProperties: false,
      required: ["documentId"],
      properties: {
        documentId: { type: "string", format: "uuid" },
        documentNumberMasked: { type: ["string", "null"], maxLength: 50 },
      },
    },
    SubmitOnboardingRequest: {
      type: "object",
      additionalProperties: false,
      required: ["agreeTerms"],
      properties: {
        agreeTerms: { type: "boolean", enum: [true] },
      },
    },
    UpdateAvailabilityRequest: {
      type: "object",
      additionalProperties: false,
      required: ["availability"],
      properties: {
        availability: { type: "string", enum: ["ONLINE", "OFFLINE", "BUSY"] },
      },
    },
    RecordInspectionRequest: {
      type: "object",
      additionalProperties: false,
      required: ["notes"],
      properties: {
        notes: { type: "string", minLength: 5, maxLength: 2000 },
        expectedStatus: { type: "string" },
      },
    },
    CreateQuotationRequest: {
      type: "object",
      additionalProperties: false,
      required: ["items"],
      properties: {
        quotationScope: { type: "string", enum: ["PRIMARY", "ADDITIONAL"], default: "PRIMARY" },
        items: { type: "array", minItems: 1, maxItems: 50, items: { type: "object" } },
        validityHours: { type: "integer", minimum: 1, maximum: 720 },
        notes: { type: "string" },
        warrantyTerms: { type: "string" },
      },
    },
    ReviseQuotationRequest: {
      type: "object",
      additionalProperties: false,
      required: ["revisionReason", "items"],
      properties: {
        revisionReason: { type: "string", minLength: 5, maxLength: 500 },
        items: { type: "array", minItems: 1, maxItems: 50, items: { type: "object" } },
        validityHours: { type: "integer", minimum: 1, maximum: 720 },
        notes: { type: "string" },
        warrantyTerms: { type: "string" },
      },
    },
    CompletionRequestBody: {
      type: "object",
      additionalProperties: false,
      required: ["summary", "evidencePhotoIds"],
      properties: {
        summary: { type: "string", minLength: 10, maxLength: 1000 },
        workNotes: { type: "string", maxLength: 2000 },
        quotationId: { type: "string", format: "uuid" },
        evidencePhotoIds: {
          type: "array",
          minItems: 1,
          maxItems: 10,
          items: { type: "string", format: "uuid" },
        },
        expectedStatus: { type: "string" },
      },
    },
    RequestSettlementRequest: {
      type: "object",
      additionalProperties: false,
      properties: {
        amountPaise: { type: "integer", minimum: 1, maximum: 100000000 },
        payoutMethod: { type: "string", enum: ["UPI", "BANK_TRANSFER_REF"], default: "UPI" },
        payoutUpiId: { type: "string", minLength: 3, maxLength: 100 },
        idempotencyKey: { type: "string", minLength: 8, maxLength: 100 },
      },
    },
    RegisterDeviceRequest: {
      type: "object",
      additionalProperties: false,
      required: ["platform", "deviceToken"],
      properties: {
        platform: { type: "string", enum: ["ANDROID", "IOS", "WEB"] },
        deviceToken: { type: "string", minLength: 16, maxLength: 512 },
        deviceInstallationId: { type: "string", minLength: 4, maxLength: 120 },
        previousDeviceToken: { type: "string", minLength: 16, maxLength: 512 },
        appRoleContext: { type: "string", enum: ["CUSTOMER", "PROVIDER"] },
      },
    },
  };
}

export function buildOpenApiSpec(app: Express) {
  const routes = extractExpressRoutes(app);
  const paths: Record<string, Record<string, unknown>> = {};

  for (const route of routes) {
    const key = `${route.method} ${route.openApiPath}`;
    const inferred = inferPersonaAndTag(route.openApiPath);
    const meta = EXACT_OPERATION_META[key] ?? {};
    const persona = meta.persona ?? inferred.persona;
    const tag = meta.tag ?? inferred.tag;
    const methodLower = route.method.toLowerCase();

    if (!paths[route.openApiPath]) {
      paths[route.openApiPath] = {};
    }

    const parameters: unknown[] = [...extractPathParameters(route.openApiPath)];
    if (meta.queryParams) {
      for (const qp of meta.queryParams) {
        parameters.push({
          name: qp.name,
          in: "query",
          required: false,
          schema: {
            type: qp.type,
            ...(qp.enum ? { enum: qp.enum } : {}),
          },
          description: qp.description,
        });
      }
    }
    if (meta.idempotent) {
      parameters.push({
        name: "Idempotency-Key",
        in: "header",
        required: false,
        schema: { type: "string", minLength: 8, maxLength: 100 },
        description: "Client-supplied idempotency key (also supported in JSON body as idempotencyKey).",
      });
    }

    const successCode = meta.successStatus ?? "200";
    const successSchema = meta.responseSchema
      ? {
          allOf: [
            { $ref: "#/components/schemas/ApiSuccessEnvelope" },
            {
              type: "object",
              properties: {
                data: { $ref: `#/components/schemas/${meta.responseSchema}` },
              },
            },
          ],
        }
      : { $ref: "#/components/schemas/ApiSuccessEnvelope" };

    const operation: Record<string, unknown> = {
      tags: [tag],
      summary: meta.summary ?? defaultSummaryForRoute(route),
      operationId: `${methodLower}_${route.openApiPath.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "")}`,
      security: buildSecurityRequirement(persona, inferred.requiresAuth, route.openApiPath),
      "x-persona": persona,
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(meta.idempotent ? { "x-idempotent": true } : {}),
      ...(meta.paginated ? { "x-paginated": true } : {}),
      ...(meta.requiresVerifiedProvider ? { "x-requires-verified-provider": true } : {}),
      ...(meta.uploadWorkflow ? { "x-upload-workflow": "TWO_STEP_INTENT_AND_CONFIRM" } : {}),
      ...(meta.stateTransition ? { "x-state-transition": meta.stateTransition } : {}),
      ...(meta.requiredPermission ? { "x-required-permission": meta.requiredPermission } : {}),
      ...(meta.requestSchema && ["POST", "PUT", "PATCH"].includes(route.method)
        ? {
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: { $ref: `#/components/schemas/${meta.requestSchema}` },
                },
              },
            },
          }
        : {}),
      responses: {
        [successCode]: {
          description: "Operation succeeded",
          content: {
            "application/json": {
              schema: successSchema,
            },
          },
        },
        "400": { $ref: "#/components/responses/ValidationOrBadRequestError" },
        ...(inferred.requiresAuth
          ? {
              "401": { $ref: "#/components/responses/UnauthorizedError" },
              "403": { $ref: "#/components/responses/ForbiddenError" },
            }
          : {}),
        "404": { $ref: "#/components/responses/NotFoundError" },
        "409": { $ref: "#/components/responses/ConflictError" },
        "429": { $ref: "#/components/responses/RateLimitedError" },
        "500": { $ref: "#/components/responses/InternalError" },
      },
    };

    paths[route.openApiPath][methodLower] = operation;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "KaamConnect Platform REST API",
      version: "1.0.0",
      description:
        "KaamConnect Modular Monolith API contract covering Public Discovery, Shared Identity & Dual-Persona Mobile App (Customer + Partner), Protected Admin Dashboard Operations, Payments/Settlements, Hybrid Quotations, Notifications, and Webhooks.",
    },
    servers: [
      { url: "http://localhost:5000", description: "Local development server" },
      { url: "https://api-staging.kaamconnect.example", description: "Staging placeholder" },
      { url: "https://api.kaamconnect.example", description: "Production placeholder (TLS required)" },
    ],
    tags: [
      { name: "Health", description: "Liveness and readiness probes" },
      { name: "Discovery", description: "Active CityHubs, service areas, categories, and hybrid service catalogue" },
      { name: "Auth & Shared Identity", description: "Unified User OTP/password sessions, RTR rotation, persona context & switching" },
      { name: "Customer", description: "Customer profile, addresses, bookings, quotations, payments, refunds, complaints, integrity & inbox" },
      { name: "Partner", description: "Partner onboarding, KYC documents, availability, dispatch readiness, jobs, quotations, earnings & settlements" },
      { name: "Devices", description: "Encrypted push device registration and revocation" },
      { name: "Admin", description: "Protected Admin Web Dashboard operations & sanitized diagnostics (AAL2/AAL3 MFA + RBAC/PBAC)" },
      { name: "Webhooks", description: "HMAC-signed payment gateway event ingestion" },
    ],
    components: {
      securitySchemes: {
        CustomerOrPartnerBearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description:
            "Short-lived user access JWT (15m TTL, iss=kaamconnect-auth-service, aud=kaamconnect-api) tied to User.tokenVersion.",
        },
        AdminBearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description:
            "Isolated Admin AAL2/AAL3 access JWT (<=10m TTL, iss=kaamconnect-admin-auth, aud=kaamconnect-admin-api) paired with AdminSession and CSRF controls.",
        },
        RefreshTokenCookie: {
          type: "apiKey",
          in: "cookie",
          name: "__Host-kaamconnect_rt",
          description: "Web browser HttpOnly SameSite=Lax rotated refresh token cookie.",
        },
        MobileRefreshTokenHeader: {
          type: "apiKey",
          in: "header",
          name: "X-Refresh-Token",
          description:
            "Native mobile SecureStore transport header sent to /auth/refresh and /logout; issued via X-Mobile-Refresh-Token response header only when X-Client-Platform: mobile and no browser Origin header is present.",
        },
        WebhookSignatureAuth: {
          type: "apiKey",
          in: "header",
          name: "x-razorpay-signature",
          description: "HMAC signature verified over raw request body.",
        },
      },
      responses: {
        ValidationOrBadRequestError: {
          description: "Malformed JSON, invalid UUID, or Zod schema validation error",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorResponse" } } },
        },
        UnauthorizedError: {
          description: "Missing, expired, invalid, or revoked session/token",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorResponse" } } },
        },
        ForbiddenError: {
          description: "Missing profile persona, unverified provider, suspended/inactive account, ownership failure, or missing admin permission",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorResponse" } } },
        },
        NotFoundError: {
          description: "Resource not found or hidden from unauthorized caller",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorResponse" } } },
        },
        ConflictError: {
          description: "Invalid state transition, duplicate idempotency key mismatch, or expired quotation",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorResponse" } } },
        },
        RateLimitedError: {
          description: "IP, OTP cooldown, or 24-hour OTP limit exceeded",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorResponse" } } },
        },
        InternalError: {
          description: "Sanitized internal server error",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorResponse" } } },
        },
      },
      schemas: resolveSchemaComponents(),
    },
    paths,
  };
}
