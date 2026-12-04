import {
  NotificationAudienceRole,
  NotificationCategory,
  NotificationChannel,
  NotificationPriority,
  Prisma,
} from "@prisma/client";
import { AppError } from "../../types";

export interface NotificationTemplateDefinition {
  templateKey: string;
  version: number;
  language: string;
  eventType: string;
  category: NotificationCategory;
  audienceRole: NotificationAudienceRole;
  priority: NotificationPriority;
  requiredAdminPermission: string | null;
  isMandatory: boolean;
  defaultChannels: NotificationChannel[];
  allowedVariables: readonly string[];
  titleTemplate: string;
  bodyTemplate: string;
  emailSubjectTemplate: string;
  emailBodyTemplate: string;
  smsTemplate: string;
  pushTitleTemplate: string;
  pushBodyTemplate: string;
}

export interface RenderedNotificationContent {
  templateKey: string;
  templateVersion: number;
  language: string;
  eventType: string;
  category: NotificationCategory;
  audienceRole: NotificationAudienceRole;
  priority: NotificationPriority;
  requiredAdminPermission: string | null;
  isMandatory: boolean;
  defaultChannels: NotificationChannel[];
  title: string;
  body: string;
  emailSubject: string;
  emailBodyHtml: string;
  smsBody: string;
  pushTitle: string;
  pushBody: string;
  deepLink: string | null;
  actionUrl: string | null;
  sanitizedVariables: Record<string, string>;
}

const SENSITIVE_KEY_PATTERN =
  /(password|passcode|otp|secret|rawtoken|refreshtoken|accesstoken|invitationtoken|devicetoken|apikey|privatekey|cvv|cardnumber|bankaccount|aadhaar|pan\b|totp)/i;

const SENSITIVE_VALUE_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/i,
  /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/i,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, // JWT-shaped token
];

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function sanitizePlainText(input: string, maxLength?: number): string {
  // Strip C0/C1 control characters except newlines/tabs, normalize excessive whitespace
  const cleaned = input
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "")
    .replace(/[<>]/g, "")
    .trim();
  if (typeof maxLength === "number" && cleaned.length > maxLength) {
    return `${cleaned.slice(0, Math.max(0, maxLength - 3))}...`;
  }
  return cleaned;
}

export function validateSafeRelativeDeepLink(rawLink: string | null | undefined): string | null {
  if (rawLink === undefined || rawLink === null) {
    return null;
  }
  const trimmed = rawLink.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.length > 255) {
    throw new AppError("Deep link exceeds maximum length of 255 characters", 400, "INVALID_DEEP_LINK");
  }
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    throw new AppError(
      "Notification deepLink must be a safe application-relative path starting with /",
      400,
      "INVALID_DEEP_LINK"
    );
  }
  if (
    /^(javascript|data|vbscript|http|https|file):/i.test(trimmed) ||
    /[\r\n\0]/.test(trimmed)
  ) {
    throw new AppError("Unsafe protocol or control character in deepLink", 400, "INVALID_DEEP_LINK");
  }
  return trimmed;
}

export function assertNoSensitiveNotificationContent(
  variables: Record<string, unknown> | undefined
): void {
  if (!variables) return;
  for (const [key, val] of Object.entries(variables)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      throw new AppError(
        `Sensitive field "${key}" is forbidden inside notification payloads`,
        400,
        "SENSITIVE_NOTIFICATION_PAYLOAD"
      );
    }
    if (val !== null && val !== undefined) {
      const str = String(val);
      for (const pattern of SENSITIVE_VALUE_PATTERNS) {
        if (pattern.test(str)) {
          throw new AppError(
            `Sensitive credential or token pattern is forbidden in notification variable "${key}"`,
            400,
            "SENSITIVE_NOTIFICATION_PAYLOAD"
          );
        }
      }
    }
  }
}

function interpolateTemplate(
  template: string,
  allowedVariables: ReadonlySet<string>,
  values: Record<string, string>,
  mode: "plain" | "html"
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    if (!allowedVariables.has(key)) {
      return "";
    }
    const raw = values[key] ?? "";
    return mode === "html" ? escapeHtml(raw) : sanitizePlainText(raw);
  });
}

function def(
  partial: Omit<NotificationTemplateDefinition, "version" | "language"> & {
    version?: number;
    language?: string;
  }
): NotificationTemplateDefinition {
  return {
    version: partial.version ?? 1,
    language: partial.language ?? "en",
    ...partial,
  };
}

export const BUILTIN_NOTIFICATION_TEMPLATES: readonly NotificationTemplateDefinition[] = [
  // ---------------- CUSTOMER BOOKINGS ----------------
  def({
    templateKey: "BOOKING_CREATED",
    eventType: "BOOKING_CREATED",
    category: NotificationCategory.BOOKING,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "serviceName", "city"],
    titleTemplate: "Booking {{bookingCode}} created",
    bodyTemplate:
      "Your booking {{bookingCode}} for {{serviceName}} in {{city}} is received and being matched.",
    emailSubjectTemplate: "KaamConnect Booking {{bookingCode}} Received",
    emailBodyTemplate:
      "<p>Your booking <strong>{{bookingCode}}</strong> for {{serviceName}} in {{city}} has been created.</p>",
    smsTemplate: "KaamConnect: Booking {{bookingCode}} ({{serviceName}}) received. Track updates in app.",
    pushTitleTemplate: "Booking {{bookingCode}} Created",
    pushBodyTemplate: "{{serviceName}} booking in {{city}} received.",
  }),
  def({
    templateKey: "BOOKING_CREATED",
    language: "hi",
    eventType: "BOOKING_CREATED",
    category: NotificationCategory.BOOKING,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "serviceName", "city"],
    titleTemplate: "बुकिंग {{bookingCode}} बन गई है",
    bodyTemplate: "{{city}} में {{serviceName}} के लिए आपकी बुकिंग {{bookingCode}} प्राप्त हो गई है।",
    emailSubjectTemplate: "KaamConnect बुकिंग {{bookingCode}} प्राप्त हुई",
    emailBodyTemplate:
      "<p>{{city}} में {{serviceName}} के लिए आपकी बुकिंग <strong>{{bookingCode}}</strong> प्राप्त हो गई है।</p>",
    smsTemplate: "KaamConnect: बुकिंग {{bookingCode}} ({{serviceName}}) प्राप्त हुई। ऐप में अपडेट देखें।",
    pushTitleTemplate: "बुकिंग {{bookingCode}} बन गई",
    pushBodyTemplate: "{{serviceName}} बुकिंग प्राप्त हो गई है।",
  }),
  def({
    templateKey: "BOOKING_PROVIDER_ASSIGNED",
    eventType: "BOOKING_PROVIDER_ASSIGNED",
    category: NotificationCategory.BOOKING,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "providerName", "serviceName"],
    titleTemplate: "Partner assigned to {{bookingCode}}",
    bodyTemplate: "{{providerName}} has been assigned to your {{serviceName}} booking {{bookingCode}}.",
    emailSubjectTemplate: "Partner Assigned for Booking {{bookingCode}}",
    emailBodyTemplate:
      "<p>{{providerName}} is assigned to your booking <strong>{{bookingCode}}</strong> ({{serviceName}}).</p>",
    smsTemplate: "KaamConnect: {{providerName}} assigned to booking {{bookingCode}}.",
    pushTitleTemplate: "Partner Assigned: {{bookingCode}}",
    pushBodyTemplate: "{{providerName}} will handle {{serviceName}}.",
  }),
  def({
    templateKey: "BOOKING_PROVIDER_ACCEPTED",
    eventType: "BOOKING_PROVIDER_ACCEPTED",
    category: NotificationCategory.BOOKING,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "providerName"],
    titleTemplate: "Partner accepted {{bookingCode}}",
    bodyTemplate: "{{providerName}} confirmed your booking {{bookingCode}}.",
    emailSubjectTemplate: "Booking {{bookingCode}} Confirmed by Partner",
    emailBodyTemplate: "<p>{{providerName}} accepted booking <strong>{{bookingCode}}</strong>.</p>",
    smsTemplate: "KaamConnect: {{providerName}} confirmed booking {{bookingCode}}.",
    pushTitleTemplate: "Booking Confirmed",
    pushBodyTemplate: "{{providerName}} accepted booking {{bookingCode}}.",
  }),
  def({
    templateKey: "BOOKING_PROVIDER_EN_ROUTE",
    eventType: "BOOKING_PROVIDER_EN_ROUTE",
    category: NotificationCategory.BOOKING,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "providerName"],
    titleTemplate: "Partner is on the way",
    bodyTemplate: "{{providerName}} is en route for booking {{bookingCode}}.",
    emailSubjectTemplate: "Partner En Route for {{bookingCode}}",
    emailBodyTemplate: "<p>{{providerName}} is on the way for booking <strong>{{bookingCode}}</strong>.</p>",
    smsTemplate: "KaamConnect: {{providerName}} is on the way for {{bookingCode}}.",
    pushTitleTemplate: "Partner On The Way",
    pushBodyTemplate: "{{providerName}} is heading to you for {{bookingCode}}.",
  }),
  def({
    templateKey: "BOOKING_WORK_STARTED",
    eventType: "BOOKING_WORK_STARTED",
    category: NotificationCategory.BOOKING,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "serviceName"],
    titleTemplate: "Work started on {{bookingCode}}",
    bodyTemplate: "Work has started on your {{serviceName}} booking {{bookingCode}}.",
    emailSubjectTemplate: "Work Started for Booking {{bookingCode}}",
    emailBodyTemplate: "<p>Work started on booking <strong>{{bookingCode}}</strong> ({{serviceName}}).</p>",
    smsTemplate: "KaamConnect: Work started for booking {{bookingCode}}.",
    pushTitleTemplate: "Work Started",
    pushBodyTemplate: "Work has begun on {{bookingCode}}.",
  }),
  def({
    templateKey: "BOOKING_COMPLETION_REQUESTED",
    eventType: "BOOKING_COMPLETION_REQUESTED",
    category: NotificationCategory.BOOKING,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "serviceName"],
    titleTemplate: "Confirm completion for {{bookingCode}}",
    bodyTemplate:
      "Partner requested completion for {{bookingCode}} ({{serviceName}}). Verify and confirm completion in the app.",
    emailSubjectTemplate: "Action Required: Confirm Completion for {{bookingCode}}",
    emailBodyTemplate:
      "<p>Your partner marked booking <strong>{{bookingCode}}</strong> complete. Please confirm completion inside the app.</p>",
    smsTemplate: "KaamConnect: Please confirm completion of booking {{bookingCode}} in the app.",
    pushTitleTemplate: "Completion Confirmation Needed",
    pushBodyTemplate: "Confirm service completion for {{bookingCode}}.",
  }),
  def({
    templateKey: "BOOKING_COMPLETED_CONFIRMED",
    eventType: "BOOKING_COMPLETED_CONFIRMED",
    category: NotificationCategory.BOOKING,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
    allowedVariables: ["bookingCode", "serviceName"],
    titleTemplate: "Booking {{bookingCode}} completed",
    bodyTemplate: "Thank you for confirming completion of booking {{bookingCode}} ({{serviceName}}).",
    emailSubjectTemplate: "Booking {{bookingCode}} Completed",
    emailBodyTemplate:
      "<p>Your booking <strong>{{bookingCode}}</strong> for {{serviceName}} is now completed.</p>",
    smsTemplate: "KaamConnect: Booking {{bookingCode}} completed. Thank you!",
    pushTitleTemplate: "Booking Completed",
    pushBodyTemplate: "Booking {{bookingCode}} is marked completed.",
  }),
  def({
    templateKey: "BOOKING_CANCELLED",
    eventType: "BOOKING_CANCELLED",
    category: NotificationCategory.BOOKING,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "reason"],
    titleTemplate: "Booking {{bookingCode}} cancelled",
    bodyTemplate: "Booking {{bookingCode}} was cancelled. Reason: {{reason}}.",
    emailSubjectTemplate: "Booking {{bookingCode}} Cancelled",
    emailBodyTemplate: "<p>Booking <strong>{{bookingCode}}</strong> has been cancelled ({{reason}}).</p>",
    smsTemplate: "KaamConnect: Booking {{bookingCode}} cancelled.",
    pushTitleTemplate: "Booking Cancelled",
    pushBodyTemplate: "Booking {{bookingCode}} was cancelled.",
  }),

  // ---------------- CUSTOMER QUOTATIONS ----------------
  def({
    templateKey: "QUOTATION_INSPECTION_RECORDED",
    eventType: "QUOTATION_INSPECTION_RECORDED",
    category: NotificationCategory.QUOTATION,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "serviceName"],
    titleTemplate: "Inspection completed for {{bookingCode}}",
    bodyTemplate: "Your inspection for {{serviceName}} ({{bookingCode}}) is recorded. Quotation will follow shortly.",
    emailSubjectTemplate: "Inspection Recorded for {{bookingCode}}",
    emailBodyTemplate: "<p>Inspection for booking <strong>{{bookingCode}}</strong> has been recorded.</p>",
    smsTemplate: "KaamConnect: Inspection completed for booking {{bookingCode}}.",
    pushTitleTemplate: "Inspection Completed",
    pushBodyTemplate: "Inspection recorded for {{bookingCode}}.",
  }),
  def({
    templateKey: "QUOTATION_SUBMITTED",
    eventType: "QUOTATION_SUBMITTED",
    category: NotificationCategory.QUOTATION,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "quotationVersion", "totalAmountInr"],
    titleTemplate: "Quotation v{{quotationVersion}} ready for {{bookingCode}}",
    bodyTemplate: "A quotation of INR {{totalAmountInr}} (v{{quotationVersion}}) is ready for review on {{bookingCode}}.",
    emailSubjectTemplate: "Quotation v{{quotationVersion}} Ready for Booking {{bookingCode}}",
    emailBodyTemplate:
      "<p>Quotation v{{quotationVersion}} of <strong>INR {{totalAmountInr}}</strong> is ready for booking <strong>{{bookingCode}}</strong>.</p>",
    smsTemplate: "KaamConnect: Quotation of INR {{totalAmountInr}} ready for booking {{bookingCode}}.",
    pushTitleTemplate: "Quotation Ready: INR {{totalAmountInr}}",
    pushBodyTemplate: "Review quotation v{{quotationVersion}} for {{bookingCode}}.",
  }),
  def({
    templateKey: "QUOTATION_REVISED",
    eventType: "QUOTATION_REVISED",
    category: NotificationCategory.QUOTATION,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "quotationVersion", "totalAmountInr"],
    titleTemplate: "Revised quotation v{{quotationVersion}} for {{bookingCode}}",
    bodyTemplate: "Partner submitted revised quotation v{{quotationVersion}} for INR {{totalAmountInr}} on {{bookingCode}}.",
    emailSubjectTemplate: "Revised Quotation v{{quotationVersion}} for {{bookingCode}}",
    emailBodyTemplate:
      "<p>Revised quotation v{{quotationVersion}} (<strong>INR {{totalAmountInr}}</strong>) submitted for {{bookingCode}}.</p>",
    smsTemplate: "KaamConnect: Revised quotation v{{quotationVersion}} (INR {{totalAmountInr}}) for {{bookingCode}}.",
    pushTitleTemplate: "Revised Quotation: INR {{totalAmountInr}}",
    pushBodyTemplate: "Review quotation v{{quotationVersion}} for {{bookingCode}}.",
  }),
  def({
    templateKey: "QUOTATION_APPROVED",
    eventType: "QUOTATION_APPROVED",
    category: NotificationCategory.QUOTATION,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP],
    allowedVariables: ["bookingCode", "quotationVersion", "totalAmountInr"],
    titleTemplate: "Quotation v{{quotationVersion}} approved",
    bodyTemplate: "You approved quotation v{{quotationVersion}} (INR {{totalAmountInr}}) for booking {{bookingCode}}.",
    emailSubjectTemplate: "Quotation Approved for {{bookingCode}}",
    emailBodyTemplate: "<p>Quotation v{{quotationVersion}} (INR {{totalAmountInr}}) approved for {{bookingCode}}.</p>",
    smsTemplate: "KaamConnect: Quotation v{{quotationVersion}} approved for {{bookingCode}}.",
    pushTitleTemplate: "Quotation Approved",
    pushBodyTemplate: "Approved INR {{totalAmountInr}} for {{bookingCode}}.",
  }),
  def({
    templateKey: "QUOTATION_REJECTED",
    eventType: "QUOTATION_REJECTED",
    category: NotificationCategory.QUOTATION,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP],
    allowedVariables: ["bookingCode", "quotationVersion"],
    titleTemplate: "Quotation v{{quotationVersion}} rejected",
    bodyTemplate: "Quotation v{{quotationVersion}} for booking {{bookingCode}} was marked rejected.",
    emailSubjectTemplate: "Quotation Rejected for {{bookingCode}}",
    emailBodyTemplate: "<p>Quotation v{{quotationVersion}} rejected for booking {{bookingCode}}.</p>",
    smsTemplate: "KaamConnect: Quotation v{{quotationVersion}} rejected for {{bookingCode}}.",
    pushTitleTemplate: "Quotation Rejected",
    pushBodyTemplate: "Quotation v{{quotationVersion}} rejected for {{bookingCode}}.",
  }),
  def({
    templateKey: "QUOTATION_CLARIFICATION_REQUESTED",
    eventType: "QUOTATION_CLARIFICATION_REQUESTED",
    category: NotificationCategory.QUOTATION,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP],
    allowedVariables: ["bookingCode", "quotationVersion"],
    titleTemplate: "Clarification requested on {{bookingCode}}",
    bodyTemplate: "Your clarification request on quotation v{{quotationVersion}} for {{bookingCode}} has been sent.",
    emailSubjectTemplate: "Clarification Requested for {{bookingCode}}",
    emailBodyTemplate: "<p>Clarification requested on quotation v{{quotationVersion}} for {{bookingCode}}.</p>",
    smsTemplate: "KaamConnect: Clarification requested for {{bookingCode}}.",
    pushTitleTemplate: "Clarification Sent",
    pushBodyTemplate: "Sent question on quotation v{{quotationVersion}}.",
  }),
  def({
    templateKey: "QUOTATION_EXPIRED",
    eventType: "QUOTATION_EXPIRED",
    category: NotificationCategory.QUOTATION,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "quotationVersion"],
    titleTemplate: "Quotation v{{quotationVersion}} expired",
    bodyTemplate: "Quotation v{{quotationVersion}} for booking {{bookingCode}} has expired.",
    emailSubjectTemplate: "Quotation Expired for {{bookingCode}}",
    emailBodyTemplate: "<p>Quotation v{{quotationVersion}} for booking <strong>{{bookingCode}}</strong> has expired.</p>",
    smsTemplate: "KaamConnect: Quotation v{{quotationVersion}} for booking {{bookingCode}} expired.",
    pushTitleTemplate: "Quotation Expired",
    pushBodyTemplate: "Quotation v{{quotationVersion}} for {{bookingCode}} expired.",
  }),

  // ---------------- CUSTOMER PAYMENTS & REFUNDS ----------------
  def({
    templateKey: "PAYMENT_CAPTURED",
    eventType: "PAYMENT_CAPTURED",
    category: NotificationCategory.PAYMENT,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "amountInr", "paymentRef"],
    titleTemplate: "Payment of INR {{amountInr}} confirmed",
    bodyTemplate: "Payment ({{paymentRef}}) of INR {{amountInr}} for booking {{bookingCode}} is confirmed.",
    emailSubjectTemplate: "Payment Receipt: INR {{amountInr}} for {{bookingCode}}",
    emailBodyTemplate:
      "<p>We received your payment of <strong>INR {{amountInr}}</strong> (Ref: {{paymentRef}}) for booking <strong>{{bookingCode}}</strong>.</p>",
    smsTemplate: "KaamConnect: Payment of INR {{amountInr}} confirmed for booking {{bookingCode}}.",
    pushTitleTemplate: "Payment Confirmed: INR {{amountInr}}",
    pushBodyTemplate: "Booking {{bookingCode}} payment confirmed.",
  }),
  def({
    templateKey: "PAYMENT_FAILED",
    eventType: "PAYMENT_FAILED",
    category: NotificationCategory.PAYMENT,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "amountInr", "failureReason"],
    titleTemplate: "Payment failed for {{bookingCode}}",
    bodyTemplate: "Payment of INR {{amountInr}} for booking {{bookingCode}} failed: {{failureReason}}.",
    emailSubjectTemplate: "Payment Failed for Booking {{bookingCode}}",
    emailBodyTemplate:
      "<p>Your payment attempt of <strong>INR {{amountInr}}</strong> for {{bookingCode}} failed ({{failureReason}}).</p>",
    smsTemplate: "KaamConnect: Payment of INR {{amountInr}} failed for {{bookingCode}}.",
    pushTitleTemplate: "Payment Failed",
    pushBodyTemplate: "Payment for {{bookingCode}} did not complete.",
  }),
  def({
    templateKey: "REFUND_REQUESTED",
    eventType: "REFUND_REQUESTED",
    category: NotificationCategory.REFUND,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP],
    allowedVariables: ["bookingCode", "amountInr"],
    titleTemplate: "Refund request submitted",
    bodyTemplate: "Refund request of INR {{amountInr}} for booking {{bookingCode}} has been submitted for review.",
    emailSubjectTemplate: "Refund Request Received for {{bookingCode}}",
    emailBodyTemplate: "<p>Refund request of <strong>INR {{amountInr}}</strong> received for {{bookingCode}}.</p>",
    smsTemplate: "KaamConnect: Refund request of INR {{amountInr}} submitted for {{bookingCode}}.",
    pushTitleTemplate: "Refund Request Submitted",
    pushBodyTemplate: "Request of INR {{amountInr}} for {{bookingCode}} received.",
  }),
  def({
    templateKey: "REFUND_APPROVED",
    eventType: "REFUND_APPROVED",
    category: NotificationCategory.REFUND,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "amountInr"],
    titleTemplate: "Refund of INR {{amountInr}} approved",
    bodyTemplate: "Your refund of INR {{amountInr}} for booking {{bookingCode}} is approved and queued for payout.",
    emailSubjectTemplate: "Refund Approved for Booking {{bookingCode}}",
    emailBodyTemplate: "<p>Your refund of <strong>INR {{amountInr}}</strong> for {{bookingCode}} is approved.</p>",
    smsTemplate: "KaamConnect: Refund of INR {{amountInr}} approved for {{bookingCode}}.",
    pushTitleTemplate: "Refund Approved",
    pushBodyTemplate: "INR {{amountInr}} refund approved for {{bookingCode}}.",
  }),
  def({
    templateKey: "REFUND_REJECTED",
    eventType: "REFUND_REJECTED",
    category: NotificationCategory.REFUND,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "reason"],
    titleTemplate: "Refund request rejected",
    bodyTemplate: "Your refund request for booking {{bookingCode}} was rejected. Reason: {{reason}}.",
    emailSubjectTemplate: "Refund Update for Booking {{bookingCode}}",
    emailBodyTemplate: "<p>Your refund request for <strong>{{bookingCode}}</strong> was declined: {{reason}}.</p>",
    smsTemplate: "KaamConnect: Refund request for {{bookingCode}} declined. Check app for details.",
    pushTitleTemplate: "Refund Request Rejected",
    pushBodyTemplate: "Refund update available for {{bookingCode}}.",
  }),
  def({
    templateKey: "REFUND_PROCESSED",
    eventType: "REFUND_PROCESSED",
    category: NotificationCategory.REFUND,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "amountInr", "refundRef"],
    titleTemplate: "Refund of INR {{amountInr}} processed",
    bodyTemplate: "Refund ({{refundRef}}) of INR {{amountInr}} for booking {{bookingCode}} has been processed.",
    emailSubjectTemplate: "Refund Processed: INR {{amountInr}} for {{bookingCode}}",
    emailBodyTemplate:
      "<p>Your refund of <strong>INR {{amountInr}}</strong> (Ref: {{refundRef}}) for {{bookingCode}} has been processed.</p>",
    smsTemplate: "KaamConnect: Refund of INR {{amountInr}} processed for {{bookingCode}}.",
    pushTitleTemplate: "Refund Processed: INR {{amountInr}}",
    pushBodyTemplate: "Refund processed for {{bookingCode}}.",
  }),
  def({
    templateKey: "REFUND_FAILED",
    eventType: "REFUND_FAILED",
    category: NotificationCategory.REFUND,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "amountInr"],
    titleTemplate: "Refund execution delayed for {{bookingCode}}",
    bodyTemplate: "We encountered an issue processing your INR {{amountInr}} refund for {{bookingCode}}. Our team is investigating.",
    emailSubjectTemplate: "Refund Status Alert for {{bookingCode}}",
    emailBodyTemplate: "<p>Refund execution of INR {{amountInr}} for {{bookingCode}} is under team review.</p>",
    smsTemplate: "KaamConnect: Refund for {{bookingCode}} needs retry; support is reviewing.",
    pushTitleTemplate: "Refund Delayed",
    pushBodyTemplate: "Support is reviewing your refund for {{bookingCode}}.",
  }),

  // ---------------- CUSTOMER COMPLAINTS ----------------
  def({
    templateKey: "COMPLAINT_OPENED",
    eventType: "COMPLAINT_OPENED",
    category: NotificationCategory.COMPLAINT,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
    allowedVariables: ["complaintCode", "bookingCode"],
    titleTemplate: "Complaint {{complaintCode}} opened",
    bodyTemplate: "Your complaint {{complaintCode}} regarding booking {{bookingCode}} has been logged.",
    emailSubjectTemplate: "Complaint {{complaintCode}} Logged",
    emailBodyTemplate: "<p>Complaint <strong>{{complaintCode}}</strong> for booking {{bookingCode}} is logged.</p>",
    smsTemplate: "KaamConnect: Complaint {{complaintCode}} opened for {{bookingCode}}.",
    pushTitleTemplate: "Complaint Opened",
    pushBodyTemplate: "Complaint {{complaintCode}} has been registered.",
  }),
  def({
    templateKey: "COMPLAINT_INFO_REQUESTED",
    eventType: "COMPLAINT_INFO_REQUESTED",
    category: NotificationCategory.COMPLAINT,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["complaintCode", "bookingCode"],
    titleTemplate: "Action needed on complaint {{complaintCode}}",
    bodyTemplate: "Support requested additional information on complaint {{complaintCode}} ({{bookingCode}}).",
    emailSubjectTemplate: "Action Needed: Complaint {{complaintCode}}",
    emailBodyTemplate: "<p>Support requested details for complaint <strong>{{complaintCode}}</strong>.</p>",
    smsTemplate: "KaamConnect: Support needs info for complaint {{complaintCode}}.",
    pushTitleTemplate: "Complaint Needs Info",
    pushBodyTemplate: "Reply to support request on {{complaintCode}}.",
  }),
  def({
    templateKey: "COMPLAINT_REOPEN_APPROVED",
    eventType: "COMPLAINT_REOPEN_APPROVED",
    category: NotificationCategory.COMPLAINT,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["complaintCode", "bookingCode"],
    titleTemplate: "Booking {{bookingCode}} reopened for rework",
    bodyTemplate: "Under complaint {{complaintCode}}, booking {{bookingCode}} has been reopened for corrective work.",
    emailSubjectTemplate: "Corrective Work Reopened: {{bookingCode}}",
    emailBodyTemplate: "<p>Booking <strong>{{bookingCode}}</strong> was reopened under complaint {{complaintCode}}.</p>",
    smsTemplate: "KaamConnect: Booking {{bookingCode}} reopened for corrective work.",
    pushTitleTemplate: "Rework Reopened",
    pushBodyTemplate: "Booking {{bookingCode}} reopened for corrective work.",
  }),
  def({
    templateKey: "COMPLAINT_RESOLVED",
    eventType: "COMPLAINT_RESOLVED",
    category: NotificationCategory.COMPLAINT,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL, NotificationChannel.PUSH],
    allowedVariables: ["complaintCode", "outcome"],
    titleTemplate: "Complaint {{complaintCode}} resolved",
    bodyTemplate: "Complaint {{complaintCode}} has been resolved with decision: {{outcome}}.",
    emailSubjectTemplate: "Complaint {{complaintCode}} Resolution Notice",
    emailBodyTemplate: "<p>Complaint <strong>{{complaintCode}}</strong> resolved: {{outcome}}.</p>",
    smsTemplate: "KaamConnect: Complaint {{complaintCode}} resolved ({{outcome}}).",
    pushTitleTemplate: "Complaint Resolved",
    pushBodyTemplate: "{{complaintCode}} outcome: {{outcome}}.",
  }),
  def({
    templateKey: "COMPLAINT_CLOSED",
    eventType: "COMPLAINT_CLOSED",
    category: NotificationCategory.COMPLAINT,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP],
    allowedVariables: ["complaintCode"],
    titleTemplate: "Complaint {{complaintCode}} closed",
    bodyTemplate: "Complaint {{complaintCode}} is now closed.",
    emailSubjectTemplate: "Complaint {{complaintCode}} Closed",
    emailBodyTemplate: "<p>Complaint <strong>{{complaintCode}}</strong> has been closed.</p>",
    smsTemplate: "KaamConnect: Complaint {{complaintCode}} closed.",
    pushTitleTemplate: "Complaint Closed",
    pushBodyTemplate: "Complaint {{complaintCode}} is closed.",
  }),

  // ---------------- PROVIDER / PARTNER EVENTS ----------------
  def({
    templateKey: "PROVIDER_JOB_ASSIGNED",
    eventType: "PROVIDER_JOB_ASSIGNED",
    category: NotificationCategory.BOOKING,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "serviceName", "city"],
    titleTemplate: "New job assigned: {{bookingCode}}",
    bodyTemplate: "You have a new {{serviceName}} assignment ({{bookingCode}}) in {{city}}. Accept or review promptly.",
    emailSubjectTemplate: "New Job Assignment: {{bookingCode}}",
    emailBodyTemplate: "<p>New job <strong>{{bookingCode}}</strong> ({{serviceName}}) in {{city}}.</p>",
    smsTemplate: "KaamConnect Partner: New job {{bookingCode}} ({{serviceName}}) assigned.",
    pushTitleTemplate: "New Job: {{bookingCode}}",
    pushBodyTemplate: "{{serviceName}} in {{city}}. Open app to accept.",
  }),
  def({
    templateKey: "PROVIDER_JOB_CANCELLED",
    eventType: "PROVIDER_JOB_CANCELLED",
    category: NotificationCategory.BOOKING,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "reason"],
    titleTemplate: "Job {{bookingCode}} cancelled",
    bodyTemplate: "Booking {{bookingCode}} was cancelled ({{reason}}).",
    emailSubjectTemplate: "Job Cancelled: {{bookingCode}}",
    emailBodyTemplate: "<p>Job <strong>{{bookingCode}}</strong> was cancelled: {{reason}}.</p>",
    smsTemplate: "KaamConnect Partner: Job {{bookingCode}} cancelled.",
    pushTitleTemplate: "Job Cancelled",
    pushBodyTemplate: "Booking {{bookingCode}} was cancelled.",
  }),
  def({
    templateKey: "PROVIDER_JOB_COMPLETED_CONFIRMED",
    eventType: "PROVIDER_JOB_COMPLETED_CONFIRMED",
    category: NotificationCategory.BOOKING,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "serviceName"],
    titleTemplate: "Customer confirmed {{bookingCode}}",
    bodyTemplate: "Customer confirmed completion of {{bookingCode}} ({{serviceName}}).",
    emailSubjectTemplate: "Job {{bookingCode}} Completion Confirmed",
    emailBodyTemplate: "<p>Customer confirmed completion of job <strong>{{bookingCode}}</strong>.</p>",
    smsTemplate: "KaamConnect Partner: Customer confirmed completion of {{bookingCode}}.",
    pushTitleTemplate: "Job Completed",
    pushBodyTemplate: "Customer confirmed {{bookingCode}}.",
  }),
  def({
    templateKey: "PROVIDER_QUOTATION_APPROVED",
    eventType: "PROVIDER_QUOTATION_APPROVED",
    category: NotificationCategory.QUOTATION,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "quotationVersion", "totalAmountInr"],
    titleTemplate: "Quotation approved for {{bookingCode}}",
    bodyTemplate: "Customer approved quotation v{{quotationVersion}} (INR {{totalAmountInr}}) for {{bookingCode}}.",
    emailSubjectTemplate: "Quotation Approved: {{bookingCode}}",
    emailBodyTemplate: "<p>Quotation v{{quotationVersion}} (INR {{totalAmountInr}}) approved for {{bookingCode}}.</p>",
    smsTemplate: "KaamConnect Partner: Quotation approved for {{bookingCode}}.",
    pushTitleTemplate: "Quotation Approved",
    pushBodyTemplate: "INR {{totalAmountInr}} approved on {{bookingCode}}.",
  }),
  def({
    templateKey: "PROVIDER_QUOTATION_REJECTED",
    eventType: "PROVIDER_QUOTATION_REJECTED",
    category: NotificationCategory.QUOTATION,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "quotationVersion"],
    titleTemplate: "Quotation rejected for {{bookingCode}}",
    bodyTemplate: "Customer rejected quotation v{{quotationVersion}} on {{bookingCode}}.",
    emailSubjectTemplate: "Quotation Rejected: {{bookingCode}}",
    emailBodyTemplate: "<p>Quotation v{{quotationVersion}} rejected on {{bookingCode}}.</p>",
    smsTemplate: "KaamConnect Partner: Quotation rejected on {{bookingCode}}.",
    pushTitleTemplate: "Quotation Rejected",
    pushBodyTemplate: "Quotation v{{quotationVersion}} declined on {{bookingCode}}.",
  }),
  def({
    templateKey: "PROVIDER_QUOTATION_CLARIFICATION_REQUESTED",
    eventType: "PROVIDER_QUOTATION_CLARIFICATION_REQUESTED",
    category: NotificationCategory.QUOTATION,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "quotationVersion"],
    titleTemplate: "Quotation clarification requested",
    bodyTemplate: "Customer asked for clarification on quotation v{{quotationVersion}} for {{bookingCode}}.",
    emailSubjectTemplate: "Quotation Clarification Needed: {{bookingCode}}",
    emailBodyTemplate: "<p>Customer requested clarification on quotation v{{quotationVersion}} for {{bookingCode}}.</p>",
    smsTemplate: "KaamConnect Partner: Customer requested quotation clarification for {{bookingCode}}.",
    pushTitleTemplate: "Clarification Requested",
    pushBodyTemplate: "Check customer question on {{bookingCode}}.",
  }),
  def({
    templateKey: "PROVIDER_QUOTATION_EXPIRED",
    eventType: "PROVIDER_QUOTATION_EXPIRED",
    category: NotificationCategory.QUOTATION,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "quotationVersion"],
    titleTemplate: "Quotation v{{quotationVersion}} expired",
    bodyTemplate: "Quotation v{{quotationVersion}} for booking {{bookingCode}} expired before approval.",
    emailSubjectTemplate: "Quotation Expired: {{bookingCode}}",
    emailBodyTemplate: "<p>Quotation v{{quotationVersion}} for booking <strong>{{bookingCode}}</strong> has expired.</p>",
    smsTemplate: "KaamConnect Partner: Quotation v{{quotationVersion}} expired for {{bookingCode}}.",
    pushTitleTemplate: "Quotation Expired",
    pushBodyTemplate: "Quotation v{{quotationVersion}} for {{bookingCode}} expired.",
  }),
  def({
    templateKey: "PROVIDER_EARNINGS_PAYABLE",
    eventType: "PROVIDER_EARNINGS_PAYABLE",
    category: NotificationCategory.SETTLEMENT,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "netPayoutInr"],
    titleTemplate: "Earnings INR {{netPayoutInr}} credited to payable balance",
    bodyTemplate: "Net earnings of INR {{netPayoutInr}} from booking {{bookingCode}} are now reflected in your ledger.",
    emailSubjectTemplate: "Earnings Credited: INR {{netPayoutInr}}",
    emailBodyTemplate: "<p>INR {{netPayoutInr}} net earnings posted for booking <strong>{{bookingCode}}</strong>.</p>",
    smsTemplate: "KaamConnect Partner: INR {{netPayoutInr}} earnings credited for {{bookingCode}}.",
    pushTitleTemplate: "Earnings Credited",
    pushBodyTemplate: "INR {{netPayoutInr}} posted from {{bookingCode}}.",
  }),
  def({
    templateKey: "PROVIDER_DISPUTE_HOLD_PLACED",
    eventType: "PROVIDER_DISPUTE_HOLD_PLACED",
    category: NotificationCategory.SETTLEMENT,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode", "reason"],
    titleTemplate: "Payout hold placed on {{bookingCode}}",
    bodyTemplate: "A dispute/integrity hold was placed on booking {{bookingCode}}: {{reason}}.",
    emailSubjectTemplate: "Payout Hold Placed: {{bookingCode}}",
    emailBodyTemplate: "<p>A payout hold was placed on booking <strong>{{bookingCode}}</strong> ({{reason}}).</p>",
    smsTemplate: "KaamConnect Partner: Payout hold placed on {{bookingCode}}.",
    pushTitleTemplate: "Payout Hold Placed",
    pushBodyTemplate: "Hold applied to {{bookingCode}} earnings.",
  }),
  def({
    templateKey: "PROVIDER_DISPUTE_HOLD_RELEASED",
    eventType: "PROVIDER_DISPUTE_HOLD_RELEASED",
    category: NotificationCategory.SETTLEMENT,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["bookingCode"],
    titleTemplate: "Payout hold released on {{bookingCode}}",
    bodyTemplate: "The hold on booking {{bookingCode}} has been released. Funds are eligible for settlement.",
    emailSubjectTemplate: "Payout Hold Released: {{bookingCode}}",
    emailBodyTemplate: "<p>Payout hold released for booking <strong>{{bookingCode}}</strong>.</p>",
    smsTemplate: "KaamConnect Partner: Payout hold released for {{bookingCode}}.",
    pushTitleTemplate: "Payout Hold Released",
    pushBodyTemplate: "Funds from {{bookingCode}} are unlocked.",
  }),
  def({
    templateKey: "PROVIDER_SETTLEMENT_REQUESTED",
    eventType: "PROVIDER_SETTLEMENT_REQUESTED",
    category: NotificationCategory.SETTLEMENT,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP],
    allowedVariables: ["settlementCode", "amountInr"],
    titleTemplate: "Settlement {{settlementCode}} requested",
    bodyTemplate: "Your settlement request {{settlementCode}} for INR {{amountInr}} is under review.",
    emailSubjectTemplate: "Settlement Request {{settlementCode}} Received",
    emailBodyTemplate: "<p>Settlement request <strong>{{settlementCode}}</strong> for INR {{amountInr}} submitted.</p>",
    smsTemplate: "KaamConnect Partner: Settlement {{settlementCode}} (INR {{amountInr}}) requested.",
    pushTitleTemplate: "Settlement Requested",
    pushBodyTemplate: "{{settlementCode}} for INR {{amountInr}} submitted.",
  }),
  def({
    templateKey: "PROVIDER_SETTLEMENT_APPROVED",
    eventType: "PROVIDER_SETTLEMENT_APPROVED",
    category: NotificationCategory.SETTLEMENT,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["settlementCode", "amountInr"],
    titleTemplate: "Settlement {{settlementCode}} approved",
    bodyTemplate: "Settlement {{settlementCode}} for INR {{amountInr}} is approved for payout transfer.",
    emailSubjectTemplate: "Settlement {{settlementCode}} Approved",
    emailBodyTemplate: "<p>Settlement <strong>{{settlementCode}}</strong> (INR {{amountInr}}) approved.</p>",
    smsTemplate: "KaamConnect Partner: Settlement {{settlementCode}} approved.",
    pushTitleTemplate: "Settlement Approved",
    pushBodyTemplate: "{{settlementCode}} (INR {{amountInr}}) approved.",
  }),
  def({
    templateKey: "PROVIDER_SETTLEMENT_PAID",
    eventType: "PROVIDER_SETTLEMENT_PAID",
    category: NotificationCategory.SETTLEMENT,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL, NotificationChannel.PUSH],
    allowedVariables: ["settlementCode", "amountInr", "transferRef"],
    titleTemplate: "Settlement {{settlementCode}} paid",
    bodyTemplate: "Settlement {{settlementCode}} of INR {{amountInr}} was paid (Ref: {{transferRef}}).",
    emailSubjectTemplate: "Settlement Paid: INR {{amountInr}} ({{settlementCode}})",
    emailBodyTemplate:
      "<p>Settlement <strong>{{settlementCode}}</strong> of <strong>INR {{amountInr}}</strong> has been paid (Ref: {{transferRef}}).</p>",
    smsTemplate: "KaamConnect Partner: INR {{amountInr}} settled ({{settlementCode}}). Ref: {{transferRef}}.",
    pushTitleTemplate: "Payout Sent: INR {{amountInr}}",
    pushBodyTemplate: "Settlement {{settlementCode}} marked paid.",
  }),
  def({
    templateKey: "PROVIDER_SETTLEMENT_REJECTED",
    eventType: "PROVIDER_SETTLEMENT_REJECTED",
    category: NotificationCategory.SETTLEMENT,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["settlementCode", "reason"],
    titleTemplate: "Settlement {{settlementCode}} rejected",
    bodyTemplate: "Settlement {{settlementCode}} was rejected ({{reason}}). Reserved funds remain available.",
    emailSubjectTemplate: "Settlement {{settlementCode}} Rejected",
    emailBodyTemplate: "<p>Settlement <strong>{{settlementCode}}</strong> rejected: {{reason}}.</p>",
    smsTemplate: "KaamConnect Partner: Settlement {{settlementCode}} rejected.",
    pushTitleTemplate: "Settlement Rejected",
    pushBodyTemplate: "{{settlementCode}} rejected: {{reason}}.",
  }),
  def({
    templateKey: "PROVIDER_SETTLEMENT_FAILED",
    eventType: "PROVIDER_SETTLEMENT_FAILED",
    category: NotificationCategory.SETTLEMENT,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["settlementCode", "reason"],
    titleTemplate: "Settlement {{settlementCode}} payout failed",
    bodyTemplate: "Payout for settlement {{settlementCode}} failed ({{reason}}). Funds returned to available balance.",
    emailSubjectTemplate: "Settlement {{settlementCode}} Failed",
    emailBodyTemplate: "<p>Settlement <strong>{{settlementCode}}</strong> failed ({{reason}}).</p>",
    smsTemplate: "KaamConnect Partner: Settlement {{settlementCode}} payout failed.",
    pushTitleTemplate: "Settlement Payout Failed",
    pushBodyTemplate: "{{settlementCode}} failed; balance restored.",
  }),
  def({
    templateKey: "PROVIDER_COMPLAINT_FILED",
    eventType: "PROVIDER_COMPLAINT_FILED",
    category: NotificationCategory.COMPLAINT,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["complaintCode", "bookingCode"],
    titleTemplate: "Complaint {{complaintCode}} raised on {{bookingCode}}",
    bodyTemplate: "A customer filed complaint {{complaintCode}} for booking {{bookingCode}}. Review in Partner Center.",
    emailSubjectTemplate: "Complaint Notice: {{complaintCode}}",
    emailBodyTemplate: "<p>Complaint <strong>{{complaintCode}}</strong> filed for booking {{bookingCode}}.</p>",
    smsTemplate: "KaamConnect Partner: Complaint {{complaintCode}} filed on {{bookingCode}}.",
    pushTitleTemplate: "Complaint Filed",
    pushBodyTemplate: "{{complaintCode}} filed for {{bookingCode}}.",
  }),
  def({
    templateKey: "PROVIDER_COMPLAINT_INFO_REQUESTED",
    eventType: "PROVIDER_COMPLAINT_INFO_REQUESTED",
    category: NotificationCategory.COMPLAINT,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["complaintCode", "bookingCode"],
    titleTemplate: "Response needed for complaint {{complaintCode}}",
    bodyTemplate: "Admin requested your response on complaint {{complaintCode}} ({{bookingCode}}).",
    emailSubjectTemplate: "Response Needed: Complaint {{complaintCode}}",
    emailBodyTemplate: "<p>Please submit your response for complaint <strong>{{complaintCode}}</strong>.</p>",
    smsTemplate: "KaamConnect Partner: Response requested on complaint {{complaintCode}}.",
    pushTitleTemplate: "Complaint Response Needed",
    pushBodyTemplate: "Respond to complaint {{complaintCode}}.",
  }),
  def({
    templateKey: "PROVIDER_COMPLAINT_RESOLVED",
    eventType: "PROVIDER_COMPLAINT_RESOLVED",
    category: NotificationCategory.COMPLAINT,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["complaintCode", "outcome"],
    titleTemplate: "Complaint {{complaintCode}} resolved",
    bodyTemplate: "Complaint {{complaintCode}} was resolved: {{outcome}}.",
    emailSubjectTemplate: "Complaint {{complaintCode}} Resolved",
    emailBodyTemplate: "<p>Complaint <strong>{{complaintCode}}</strong> outcome: {{outcome}}.</p>",
    smsTemplate: "KaamConnect Partner: Complaint {{complaintCode}} resolved.",
    pushTitleTemplate: "Complaint Resolved",
    pushBodyTemplate: "{{complaintCode}}: {{outcome}}.",
  }),
  def({
    templateKey: "PROVIDER_KYC_STAGE2_QUEUED",
    eventType: "PROVIDER_KYC_STAGE2_QUEUED",
    category: NotificationCategory.KYC,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["kycStatus"],
    titleTemplate: "KYC advanced to Stage 2 review",
    bodyTemplate: "Your KYC review has progressed to Stage 2 verification ({{kycStatus}}).",
    emailSubjectTemplate: "KYC Stage 2 Verification In Progress",
    emailBodyTemplate: "<p>Your KYC application moved to Stage 2 review.</p>",
    smsTemplate: "KaamConnect Partner: Your KYC progressed to Stage 2 review.",
    pushTitleTemplate: "KYC Stage 2 Review",
    pushBodyTemplate: "Your KYC passed initial screening.",
  }),
  def({
    templateKey: "PROVIDER_KYC_APPROVED",
    eventType: "PROVIDER_KYC_APPROVED",
    category: NotificationCategory.KYC,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL, NotificationChannel.PUSH],
    allowedVariables: ["partnerCode"],
    titleTemplate: "KYC approved! Account active",
    bodyTemplate: "Congratulations! Your KaamConnect Partner KYC ({{partnerCode}}) is approved.",
    emailSubjectTemplate: "Welcome to KaamConnect: KYC Approved",
    emailBodyTemplate: "<p>Your Partner KYC ({{partnerCode}}) has been approved.</p>",
    smsTemplate: "KaamConnect Partner: Your KYC is approved! You can now go live.",
    pushTitleTemplate: "KYC Approved",
    pushBodyTemplate: "Your Partner account is approved.",
  }),
  def({
    templateKey: "PROVIDER_KYC_REJECTED",
    eventType: "PROVIDER_KYC_REJECTED",
    category: NotificationCategory.KYC,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL, NotificationChannel.PUSH],
    allowedVariables: ["reason"],
    titleTemplate: "KYC review requires update",
    bodyTemplate: "Your KYC submission was not approved: {{reason}}.",
    emailSubjectTemplate: "KaamConnect Partner KYC Decision",
    emailBodyTemplate: "<p>Your KYC submission was rejected: {{reason}}.</p>",
    smsTemplate: "KaamConnect Partner: Your KYC needs attention. Open app for details.",
    pushTitleTemplate: "KYC Action Required",
    pushBodyTemplate: "KYC decision available in app.",
  }),
  def({
    templateKey: "PROVIDER_ACCOUNT_SUSPENDED",
    eventType: "PROVIDER_ACCOUNT_SUSPENDED",
    category: NotificationCategory.OPERATIONS,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.CRITICAL,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL, NotificationChannel.PUSH],
    allowedVariables: ["reason"],
    titleTemplate: "Partner account suspended",
    bodyTemplate: "Your partner account has been suspended: {{reason}}.",
    emailSubjectTemplate: "Important: KaamConnect Partner Account Suspended",
    emailBodyTemplate: "<p>Your partner account was suspended. Reason: {{reason}}.</p>",
    smsTemplate: "KaamConnect Partner: Your account was suspended. Open app for details.",
    pushTitleTemplate: "Account Suspended",
    pushBodyTemplate: "Account suspended: {{reason}}.",
  }),
  def({
    templateKey: "PROVIDER_ACCOUNT_REACTIVATED",
    eventType: "PROVIDER_ACCOUNT_REACTIVATED",
    category: NotificationCategory.OPERATIONS,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL, NotificationChannel.PUSH],
    allowedVariables: ["note"],
    titleTemplate: "Partner account reactivated",
    bodyTemplate: "Your partner account has been reactivated. {{note}}",
    emailSubjectTemplate: "KaamConnect Partner Account Reactivated",
    emailBodyTemplate: "<p>Your partner account is active again. {{note}}</p>",
    smsTemplate: "KaamConnect Partner: Your account has been reactivated.",
    pushTitleTemplate: "Account Reactivated",
    pushBodyTemplate: "Your partner account is active.",
  }),
  def({
    templateKey: "PROVIDER_INTEGRITY_RESPONSE_REQUESTED",
    eventType: "PROVIDER_INTEGRITY_RESPONSE_REQUESTED",
    category: NotificationCategory.INTEGRITY,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["caseCode", "bookingCode"],
    titleTemplate: "Response requested: Integrity case {{caseCode}}",
    bodyTemplate: "Marketplace Integrity requested your statement for case {{caseCode}} (booking {{bookingCode}}).",
    emailSubjectTemplate: "Action Required: Integrity Case {{caseCode}}",
    emailBodyTemplate: "<p>Please respond to integrity case <strong>{{caseCode}}</strong> in Partner Center.</p>",
    smsTemplate: "KaamConnect Partner: Response needed for integrity case {{caseCode}}.",
    pushTitleTemplate: "Integrity Case Response Needed",
    pushBodyTemplate: "Submit response for case {{caseCode}}.",
  }),
  def({
    templateKey: "PROVIDER_INTEGRITY_DECISION_ISSUED",
    eventType: "PROVIDER_INTEGRITY_DECISION_ISSUED",
    category: NotificationCategory.INTEGRITY,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL, NotificationChannel.PUSH],
    allowedVariables: ["caseCode", "action"],
    titleTemplate: "Integrity decision issued: {{caseCode}}",
    bodyTemplate: "A formal decision ({{action}}) has been issued for integrity case {{caseCode}}. Appeal rights are available in app.",
    emailSubjectTemplate: "Integrity Decision Notice: {{caseCode}}",
    emailBodyTemplate: "<p>Decision <strong>{{action}}</strong> issued for case <strong>{{caseCode}}</strong>.</p>",
    smsTemplate: "KaamConnect Partner: Decision issued on integrity case {{caseCode}}.",
    pushTitleTemplate: "Integrity Decision Issued",
    pushBodyTemplate: "Case {{caseCode}} decided: {{action}}.",
  }),
  def({
    templateKey: "PROVIDER_INTEGRITY_APPEAL_DECIDED",
    eventType: "PROVIDER_INTEGRITY_APPEAL_DECIDED",
    category: NotificationCategory.INTEGRITY,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL, NotificationChannel.PUSH],
    allowedVariables: ["caseCode", "appealOutcome"],
    titleTemplate: "Appeal decision: {{caseCode}}",
    bodyTemplate: "Your appeal for integrity case {{caseCode}} was decided: {{appealOutcome}}.",
    emailSubjectTemplate: "Appeal Decision for Integrity Case {{caseCode}}",
    emailBodyTemplate: "<p>Appeal outcome for case <strong>{{caseCode}}</strong>: {{appealOutcome}}.</p>",
    smsTemplate: "KaamConnect Partner: Appeal outcome for {{caseCode}}: {{appealOutcome}}.",
    pushTitleTemplate: "Appeal Decided",
    pushBodyTemplate: "Case {{caseCode}} appeal: {{appealOutcome}}.",
  }),
  def({
    templateKey: "PROVIDER_CONDUCT_POLICY_UPDATED",
    eventType: "PROVIDER_CONDUCT_POLICY_UPDATED",
    category: NotificationCategory.INTEGRITY,
    audienceRole: NotificationAudienceRole.PROVIDER,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
    allowedVariables: ["policyVersion", "policyTitle"],
    titleTemplate: "Conduct Policy v{{policyVersion}} published",
    bodyTemplate: "Please review and accept '{{policyTitle}}' (v{{policyVersion}}) in your Partner Center.",
    emailSubjectTemplate: "Updated Partner Conduct Policy v{{policyVersion}}",
    emailBodyTemplate: "<p>Conduct policy <strong>{{policyTitle}} (v{{policyVersion}})</strong> requires review.</p>",
    smsTemplate: "KaamConnect Partner: Conduct Policy v{{policyVersion}} updated. Please accept in app.",
    pushTitleTemplate: "Policy Update v{{policyVersion}}",
    pushBodyTemplate: "Accept {{policyTitle}} in Partner Center.",
  }),

  // ---------------- ADMIN OPERATIONAL & SECURITY EVENTS ----------------
  def({
    templateKey: "ADMIN_COMPLAINT_CREATED",
    eventType: "ADMIN_COMPLAINT_CREATED",
    category: NotificationCategory.COMPLAINT,
    audienceRole: NotificationAudienceRole.ADMIN,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: "COMPLAINTS_READ",
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP],
    allowedVariables: ["complaintCode", "bookingCode", "complaintCategory"],
    titleTemplate: "New complaint {{complaintCode}}",
    bodyTemplate: "Complaint {{complaintCode}} ({{complaintCategory}}) filed for booking {{bookingCode}}.",
    emailSubjectTemplate: "New Complaint: {{complaintCode}}",
    emailBodyTemplate: "<p>Complaint <strong>{{complaintCode}}</strong> filed on booking {{bookingCode}}.</p>",
    smsTemplate: "KaamConnect Admin: Complaint {{complaintCode}} opened.",
    pushTitleTemplate: "New Complaint {{complaintCode}}",
    pushBodyTemplate: "{{complaintCategory}} on {{bookingCode}}.",
  }),
  def({
    templateKey: "ADMIN_COMPLAINT_PROVIDER_RESPONDED",
    eventType: "ADMIN_COMPLAINT_PROVIDER_RESPONDED",
    category: NotificationCategory.COMPLAINT,
    audienceRole: NotificationAudienceRole.ADMIN,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: "COMPLAINTS_READ",
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP],
    allowedVariables: ["complaintCode", "bookingCode"],
    titleTemplate: "Partner responded on {{complaintCode}}",
    bodyTemplate: "Provider submitted a response for complaint {{complaintCode}} ({{bookingCode}}).",
    emailSubjectTemplate: "Provider Response: Complaint {{complaintCode}}",
    emailBodyTemplate: "<p>Provider responded on complaint <strong>{{complaintCode}}</strong>.</p>",
    smsTemplate: "KaamConnect Admin: Provider responded on {{complaintCode}}.",
    pushTitleTemplate: "Complaint Response",
    pushBodyTemplate: "Provider replied on {{complaintCode}}.",
  }),
  def({
    templateKey: "ADMIN_KYC_STAGE2_PENDING",
    eventType: "ADMIN_KYC_STAGE2_PENDING",
    category: NotificationCategory.KYC,
    audienceRole: NotificationAudienceRole.ADMIN,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: "KYC_DECIDE_STAGE2",
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP],
    allowedVariables: ["providerName", "providerId"],
    titleTemplate: "KYC Stage 2 review pending",
    bodyTemplate: "Partner {{providerName}} ({{providerId}}) requires Stage 2 KYC endorsement/decision.",
    emailSubjectTemplate: "KYC Stage 2 Pending: {{providerName}}",
    emailBodyTemplate: "<p>Partner {{providerName}} requires Stage 2 KYC action.</p>",
    smsTemplate: "KaamConnect Admin: Stage 2 KYC pending for {{providerName}}.",
    pushTitleTemplate: "KYC Stage 2 Pending",
    pushBodyTemplate: "{{providerName}} awaits Stage 2 KYC review.",
  }),
  def({
    templateKey: "ADMIN_INTEGRITY_REPORT_SUBMITTED",
    eventType: "ADMIN_INTEGRITY_REPORT_SUBMITTED",
    category: NotificationCategory.INTEGRITY,
    audienceRole: NotificationAudienceRole.ADMIN,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: "INTEGRITY_REPORTS_READ",
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP],
    allowedVariables: ["reportCode", "signalType"],
    titleTemplate: "Integrity report {{reportCode}} submitted",
    bodyTemplate: "New anti-bypass integrity report {{reportCode}} ({{signalType}}) needs triage.",
    emailSubjectTemplate: "Integrity Report: {{reportCode}}",
    emailBodyTemplate: "<p>New integrity report <strong>{{reportCode}}</strong> ({{signalType}}).</p>",
    smsTemplate: "KaamConnect Admin: Integrity report {{reportCode}} received.",
    pushTitleTemplate: "Integrity Report {{reportCode}}",
    pushBodyTemplate: "{{signalType}} awaiting triage.",
  }),
  def({
    templateKey: "ADMIN_SETTLEMENT_REQUESTED",
    eventType: "ADMIN_SETTLEMENT_REQUESTED",
    category: NotificationCategory.SETTLEMENT,
    audienceRole: NotificationAudienceRole.ADMIN,
    priority: NotificationPriority.NORMAL,
    requiredAdminPermission: "SETTLEMENTS_READ",
    isMandatory: false,
    defaultChannels: [NotificationChannel.IN_APP],
    allowedVariables: ["settlementCode", "amountInr"],
    titleTemplate: "Settlement request {{settlementCode}}",
    bodyTemplate: "Partner requested payout settlement {{settlementCode}} for INR {{amountInr}}.",
    emailSubjectTemplate: "Settlement Request: {{settlementCode}}",
    emailBodyTemplate: "<p>Settlement request <strong>{{settlementCode}}</strong> for INR {{amountInr}}.</p>",
    smsTemplate: "KaamConnect Admin: Settlement {{settlementCode}} requested.",
    pushTitleTemplate: "Settlement Request",
    pushBodyTemplate: "{{settlementCode}}: INR {{amountInr}}.",
  }),
  def({
    templateKey: "ADMIN_SETTLEMENT_FAILED",
    eventType: "ADMIN_SETTLEMENT_FAILED",
    category: NotificationCategory.SETTLEMENT,
    audienceRole: NotificationAudienceRole.ADMIN,
    priority: NotificationPriority.CRITICAL,
    requiredAdminPermission: "SETTLEMENTS_PROCESS",
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
    allowedVariables: ["settlementCode", "amountInr", "reason"],
    titleTemplate: "Settlement failure: {{settlementCode}}",
    bodyTemplate: "Settlement {{settlementCode}} (INR {{amountInr}}) marked FAILED: {{reason}}.",
    emailSubjectTemplate: "CRITICAL: Settlement Failure {{settlementCode}}",
    emailBodyTemplate: "<p>Settlement <strong>{{settlementCode}}</strong> failed: {{reason}}.</p>",
    smsTemplate: "KaamConnect Admin: Settlement {{settlementCode}} FAILED.",
    pushTitleTemplate: "Settlement Failed",
    pushBodyTemplate: "{{settlementCode}} failed.",
  }),
  def({
    templateKey: "ADMIN_REFUND_FAILED",
    eventType: "ADMIN_REFUND_FAILED",
    category: NotificationCategory.REFUND,
    audienceRole: NotificationAudienceRole.ADMIN,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: "REFUNDS_EXECUTE",
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
    allowedVariables: ["bookingCode", "amountInr", "reason"],
    titleTemplate: "Refund execution failed: {{bookingCode}}",
    bodyTemplate: "Refund of INR {{amountInr}} for booking {{bookingCode}} failed: {{reason}}.",
    emailSubjectTemplate: "ALERT: Refund Failed for {{bookingCode}}",
    emailBodyTemplate: "<p>Refund execution for <strong>{{bookingCode}}</strong> failed: {{reason}}.</p>",
    smsTemplate: "KaamConnect Admin: Refund failed for {{bookingCode}}.",
    pushTitleTemplate: "Refund Failed",
    pushBodyTemplate: "Booking {{bookingCode}} refund failed.",
  }),
  def({
    templateKey: "ADMIN_PAYMENT_WEBHOOK_FAILED",
    eventType: "ADMIN_PAYMENT_WEBHOOK_FAILED",
    category: NotificationCategory.PAYMENT,
    audienceRole: NotificationAudienceRole.ADMIN,
    priority: NotificationPriority.HIGH,
    requiredAdminPermission: "PAYMENTS_READ",
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP],
    allowedVariables: ["bookingCode", "amountInr", "failureReason"],
    titleTemplate: "Payment failure recorded: {{bookingCode}}",
    bodyTemplate: "Payment failure for {{bookingCode}} (INR {{amountInr}}): {{failureReason}}.",
    emailSubjectTemplate: "Payment Failure Alert: {{bookingCode}}",
    emailBodyTemplate: "<p>Payment failure for <strong>{{bookingCode}}</strong>: {{failureReason}}.</p>",
    smsTemplate: "KaamConnect Admin: Payment failure for {{bookingCode}}.",
    pushTitleTemplate: "Payment Failure",
    pushBodyTemplate: "{{bookingCode}} payment failed.",
  }),
  def({
    templateKey: "ADMIN_FINANCIAL_RECONCILIATION_DISCREPANCY",
    eventType: "ADMIN_FINANCIAL_RECONCILIATION_DISCREPANCY",
    category: NotificationCategory.PAYMENT,
    audienceRole: NotificationAudienceRole.ADMIN,
    priority: NotificationPriority.CRITICAL,
    requiredAdminPermission: "PAYMENTS_RECONCILE",
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
    allowedVariables: ["discrepancyCount", "summary"],
    titleTemplate: "Reconciliation discrepancy detected ({{discrepancyCount}})",
    bodyTemplate: "Financial reconciliation flagged {{discrepancyCount}} discrepancy item(s): {{summary}}.",
    emailSubjectTemplate: "CRITICAL: Financial Reconciliation Discrepancy ({{discrepancyCount}})",
    emailBodyTemplate: "<p>Reconciliation flagged <strong>{{discrepancyCount}}</strong> issues: {{summary}}.</p>",
    smsTemplate: "KaamConnect Admin: {{discrepancyCount}} reconciliation discrepancy item(s) detected.",
    pushTitleTemplate: "Reconciliation Discrepancy",
    pushBodyTemplate: "{{discrepancyCount}} item(s) require audit.",
  }),

  // ---------------- SECURITY / MANDATORY ----------------
  def({
    templateKey: "SECURITY_SESSION_ALERT",
    eventType: "SECURITY_SESSION_ALERT",
    category: NotificationCategory.SECURITY,
    audienceRole: NotificationAudienceRole.CUSTOMER,
    priority: NotificationPriority.CRITICAL,
    requiredAdminPermission: null,
    isMandatory: true,
    defaultChannels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
    allowedVariables: ["actionSummary"],
    titleTemplate: "Security notice on your account",
    bodyTemplate: "Security activity recorded: {{actionSummary}}.",
    emailSubjectTemplate: "KaamConnect Security Alert",
    emailBodyTemplate: "<p>Security notice: {{actionSummary}}.</p>",
    smsTemplate: "KaamConnect Security Alert: {{actionSummary}}.",
    pushTitleTemplate: "Security Alert",
    pushBodyTemplate: "{{actionSummary}}",
  }),
];

const BUILTIN_TEMPLATE_MAP = new Map<string, NotificationTemplateDefinition>();
for (const tpl of BUILTIN_NOTIFICATION_TEMPLATES) {
  BUILTIN_TEMPLATE_MAP.set(`${tpl.templateKey}:${tpl.version}:${tpl.language}`, tpl);
}

export function getBuiltinTemplate(
  templateKey: string,
  version = 1,
  language = "en"
): NotificationTemplateDefinition | undefined {
  const normalizedLang = (language || "en").trim().toLowerCase();
  return (
    BUILTIN_TEMPLATE_MAP.get(`${templateKey}:${version}:${normalizedLang}`) ||
    BUILTIN_TEMPLATE_MAP.get(`${templateKey}:${version}:en`) ||
    BUILTIN_TEMPLATE_MAP.get(`${templateKey}:1:${normalizedLang}`) ||
    BUILTIN_TEMPLATE_MAP.get(`${templateKey}:1:en`)
  );
}

export function resolveSupportedLanguage(preferredLanguage: string | null | undefined): string {
  const normalized = (preferredLanguage || "en").trim().toLowerCase();
  if (normalized === "hi" || normalized.startsWith("hi-")) {
    return "hi";
  }
  return "en";
}

export async function resolveAndRenderTemplate(
  tx: Prisma.TransactionClient | undefined,
  params: {
    templateKey: string;
    templateVersion?: number;
    language?: string;
    variables?: Record<string, string | number | boolean | null | undefined>;
    deepLink?: string | null;
    overridePriority?: NotificationPriority;
    overrideMandatory?: boolean;
  }
): Promise<RenderedNotificationContent> {
  const requestedLang = resolveSupportedLanguage(params.language);
  const version = params.templateVersion ?? 1;

  // Check database overrides first if tx provided (versioned templates)
  let dbTemplate: {
    templateKey: string;
    version: number;
    language: string;
    category: NotificationCategory;
    audienceRole: NotificationAudienceRole;
    allowedVariables: string[];
    titleTemplate: string;
    bodyTemplate: string;
    emailSubjectTemplate: string;
    emailBodyTemplate: string;
    smsTemplate: string;
    pushTitleTemplate: string;
    pushBodyTemplate: string;
  } | null = null;

  if (tx) {
    dbTemplate = await tx.notificationTemplate.findFirst({
      where: {
        templateKey: params.templateKey,
        version,
        language: requestedLang,
        isActive: true,
      },
    });
    if (!dbTemplate && requestedLang !== "en") {
      dbTemplate = await tx.notificationTemplate.findFirst({
        where: {
          templateKey: params.templateKey,
          version,
          language: "en",
          isActive: true,
        },
      });
    }
  }

  const builtin = getBuiltinTemplate(params.templateKey, version, requestedLang);
  if (!dbTemplate && !builtin) {
    throw new AppError(
      `Unknown notification template "${params.templateKey}" (v${version})`,
      400,
      "UNKNOWN_NOTIFICATION_TEMPLATE"
    );
  }

  const effectiveAllowed = new Set<string>(
    dbTemplate ? dbTemplate.allowedVariables : builtin!.allowedVariables
  );
  assertNoSensitiveNotificationContent(params.variables);

  const sanitizedVariables: Record<string, string> = {};
  if (params.variables) {
    for (const [key, val] of Object.entries(params.variables)) {
      if (!effectiveAllowed.has(key)) {
        throw new AppError(
          `Variable "${key}" is not in the allowlist for template "${params.templateKey}"`,
          400,
          "DISALLOWED_TEMPLATE_VARIABLE"
        );
      }
      sanitizedVariables[key] = sanitizePlainText(val === null || val === undefined ? "" : String(val), 250);
    }
  }

  const deepLink = validateSafeRelativeDeepLink(params.deepLink);
  const titleTpl = dbTemplate ? dbTemplate.titleTemplate : builtin!.titleTemplate;
  const bodyTpl = dbTemplate ? dbTemplate.bodyTemplate : builtin!.bodyTemplate;
  const emailSubjTpl = dbTemplate ? dbTemplate.emailSubjectTemplate : builtin!.emailSubjectTemplate;
  const emailBodyTpl = dbTemplate ? dbTemplate.emailBodyTemplate : builtin!.emailBodyTemplate;
  const smsTpl = dbTemplate ? dbTemplate.smsTemplate : builtin!.smsTemplate;
  const pushTitleTpl = dbTemplate ? dbTemplate.pushTitleTemplate : builtin!.pushTitleTemplate;
  const pushBodyTpl = dbTemplate ? dbTemplate.pushBodyTemplate : builtin!.pushBodyTemplate;

  return {
    templateKey: dbTemplate ? dbTemplate.templateKey : builtin!.templateKey,
    templateVersion: dbTemplate ? dbTemplate.version : builtin!.version,
    language: dbTemplate ? dbTemplate.language : builtin!.language,
    eventType: builtin ? builtin.eventType : dbTemplate!.templateKey,
    category: dbTemplate ? dbTemplate.category : builtin!.category,
    audienceRole: dbTemplate ? dbTemplate.audienceRole : builtin!.audienceRole,
    priority: params.overridePriority ?? builtin?.priority ?? NotificationPriority.NORMAL,
    requiredAdminPermission: builtin?.requiredAdminPermission ?? null,
    isMandatory: params.overrideMandatory ?? builtin?.isMandatory ?? false,
    defaultChannels: builtin?.defaultChannels ?? [NotificationChannel.IN_APP],
    title: sanitizePlainText(
      interpolateTemplate(titleTpl, effectiveAllowed, sanitizedVariables, "plain"),
      150
    ),
    body: sanitizePlainText(
      interpolateTemplate(bodyTpl, effectiveAllowed, sanitizedVariables, "plain"),
      2000
    ),
    emailSubject: sanitizePlainText(
      interpolateTemplate(emailSubjTpl, effectiveAllowed, sanitizedVariables, "plain"),
      200
    ),
    emailBodyHtml: interpolateTemplate(emailBodyTpl, effectiveAllowed, sanitizedVariables, "html"),
    smsBody: sanitizePlainText(
      interpolateTemplate(smsTpl, effectiveAllowed, sanitizedVariables, "plain"),
      320
    ),
    pushTitle: sanitizePlainText(
      interpolateTemplate(pushTitleTpl, effectiveAllowed, sanitizedVariables, "plain"),
      100
    ),
    pushBody: sanitizePlainText(
      interpolateTemplate(pushBodyTpl, effectiveAllowed, sanitizedVariables, "plain"),
      240
    ),
    deepLink,
    actionUrl: deepLink,
    sanitizedVariables,
  };
}
