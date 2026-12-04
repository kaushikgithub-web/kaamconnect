import crypto from "crypto";
import { Currency } from "@prisma/client";
import { env } from "../../config/env";
import { AppError } from "../../types";
import {
  CreateGatewayOrderInput,
  CreateGatewayOrderResult,
  GatewayNormalizedEventType,
  GatewayPaymentSnapshot,
  InitiateGatewayRefundInput,
  InitiateGatewayRefundResult,
  NormalizedGatewayWebhookEvent,
  PaymentGatewayAdapter,
  VerifyWebhookSignatureInput,
  WebhookSignatureVerificationResult,
} from "./payment-gateway.interface";

const ALLOWED_EVENT_TYPES = new Set<GatewayNormalizedEventType>([
  "payment.authorized",
  "payment.captured",
  "payment.failed",
  "payment.cancelled",
  "refund.processed",
  "refund.failed",
]);

function getHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | null {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      if (Array.isArray(v)) return v[0] ?? null;
      return v ?? null;
    }
  }
  return null;
}

function getWebhookSecret(): string {
  return process.env.PAYMENT_WEBHOOK_SECRET || env.PAYMENT_WEBHOOK_SECRET;
}

/**
 * Helper for test suites and local development to sign mock webhook payloads.
 */
export function signMockWebhookPayload(rawPayload: Buffer | string, secret?: string): string {
  const key = secret || getWebhookSecret();
  return crypto
    .createHmac("sha256", key)
    .update(typeof rawPayload === "string" ? Buffer.from(rawPayload, "utf8") : rawPayload)
    .digest("hex");
}

/**
 * NON-PRODUCTION Development & Disposable Integration Test Payment Gateway Adapter.
 * Never moves real money. Blocked in production by getPaymentGatewayAdapter().
 */
export class MockPaymentGatewayAdapter implements PaymentGatewayAdapter {
  public readonly name = "MOCK";
  public readonly isMock = true;

  public async createOrder(input: CreateGatewayOrderInput): Promise<CreateGatewayOrderResult> {
    const hash = crypto
      .createHash("sha256")
      .update(`${input.paymentReference}:${input.attemptNumber}:${input.idempotencyKey}`)
      .digest("hex")
      .slice(0, 16);

    return {
      gatewayProvider: this.name,
      gatewayOrderId: `mock_ord_${hash}`,
      status: "PENDING",
      isMock: true,
      sanitizedMetadata: {
        simulationOnly: true,
        paymentReference: input.paymentReference,
        attemptNumber: input.attemptNumber,
        currency: input.currency,
        amountPaise: input.amountPaise,
      },
    };
  }

  public async fetchPaymentStatus(
    gatewayOrderId: string,
    gatewayTransactionId?: string | null
  ): Promise<GatewayPaymentSnapshot> {
    return {
      gatewayProvider: this.name,
      gatewayOrderId,
      gatewayTransactionId: gatewayTransactionId ?? null,
      status: "UNKNOWN",
      amountPaise: null,
      currency: null,
      isMock: true,
    };
  }

  public async initiateRefund(
    input: InitiateGatewayRefundInput
  ): Promise<InitiateGatewayRefundResult> {
    if (input.simulateFailure) {
      return {
        success: false,
        gatewayRefundId: null,
        status: "FAILED",
        errorCode: "MOCK_GATEWAY_REFUND_DECLINED",
        errorMessage: "Simulated gateway refund failure for retry verification (no real money moved).",
        isMock: true,
        sanitizedMetadata: {
          simulationOnly: true,
          refundReference: input.refundReference,
          simulatedFailure: true,
        },
      };
    }

    const hash = crypto
      .createHash("sha256")
      .update(`${input.refundReference}:${input.idempotencyKey}:${Date.now()}`)
      .digest("hex")
      .slice(0, 16);

    return {
      success: true,
      gatewayRefundId: `mock_rfnd_${hash}`,
      status: "PROCESSED",
      isMock: true,
      sanitizedMetadata: {
        simulationOnly: true,
        refundReference: input.refundReference,
        currency: input.currency,
        amountPaise: input.amountPaise,
      },
    };
  }

  public verifyWebhookSignature(
    input: VerifyWebhookSignatureInput
  ): WebhookSignatureVerificationResult {
    const signature = getHeaderValue(input.headers, "x-webhook-signature");
    if (!signature || !/^[a-f0-9]{64}$/i.test(signature.trim())) {
      return { valid: false, reason: "Missing or malformed webhook signature header." };
    }

    const expectedHex = signMockWebhookPayload(input.rawBody);
    const providedBuf = Buffer.from(signature.trim().toLowerCase(), "utf8");
    const expectedBuf = Buffer.from(expectedHex.toLowerCase(), "utf8");

    if (providedBuf.length !== expectedBuf.length) {
      return { valid: false, reason: "Webhook signature mismatch." };
    }

    const matches = crypto.timingSafeEqual(providedBuf, expectedBuf);
    return matches ? { valid: true } : { valid: false, reason: "Webhook signature mismatch." };
  }

  public parseWebhookEvent(
    rawBody: Buffer | string,
    _headers: Record<string, string | string[] | undefined>
  ): NormalizedGatewayWebhookEvent {
    let parsed: Record<string, unknown>;
    try {
      const text = typeof rawBody === "string" ? rawBody : rawBody.toString("utf8");
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new AppError("Malformed webhook JSON payload.", 400, "INVALID_WEBHOOK_PAYLOAD");
    }

    const eventId = typeof parsed.eventId === "string" ? parsed.eventId.trim() : "";
    const eventTypeRaw = typeof parsed.eventType === "string" ? parsed.eventType.trim() : "";

    if (!eventId || eventId.length > 120) {
      throw new AppError("Webhook eventId is required (1..120 chars).", 400, "INVALID_WEBHOOK_EVENT");
    }

    if (!ALLOWED_EVENT_TYPES.has(eventTypeRaw as GatewayNormalizedEventType)) {
      throw new AppError(
        `Unsupported webhook eventType: ${eventTypeRaw}`,
        400,
        "UNSUPPORTED_WEBHOOK_EVENT"
      );
    }

    const gatewayOrderId =
      typeof parsed.gatewayOrderId === "string" && parsed.gatewayOrderId.trim()
        ? parsed.gatewayOrderId.trim()
        : null;
    const gatewayTransactionId =
      typeof parsed.gatewayTransactionId === "string" && parsed.gatewayTransactionId.trim()
        ? parsed.gatewayTransactionId.trim()
        : null;
    const gatewayRefundId =
      typeof parsed.gatewayRefundId === "string" && parsed.gatewayRefundId.trim()
        ? parsed.gatewayRefundId.trim()
        : null;

    let amountPaise: number | null = null;
    if (parsed.amountPaise !== undefined && parsed.amountPaise !== null) {
      if (
        typeof parsed.amountPaise !== "number" ||
        !Number.isInteger(parsed.amountPaise) ||
        parsed.amountPaise <= 0
      ) {
        throw new AppError("Webhook amountPaise must be a positive integer.", 400, "INVALID_WEBHOOK_EVENT");
      }
      amountPaise = parsed.amountPaise;
    }

    let currency: Currency | null = null;
    if (parsed.currency !== undefined && parsed.currency !== null) {
      if (parsed.currency !== Currency.INR) {
        throw new AppError(
          `Unsupported currency in webhook event: ${String(parsed.currency)}`,
          400,
          "UNSUPPORTED_CURRENCY"
        );
      }
      currency = Currency.INR;
    }

    const failureCode =
      typeof parsed.failureCode === "string" ? parsed.failureCode.slice(0, 80) : null;
    const failureReason =
      typeof parsed.failureReason === "string" ? parsed.failureReason.slice(0, 500) : null;

    const occurredAt =
      typeof parsed.occurredAt === "string" && !Number.isNaN(Date.parse(parsed.occurredAt))
        ? new Date(parsed.occurredAt)
        : new Date();

    // Whitelist sanitized payload fields — never store raw secrets, card/bank numbers, etc.
    const sanitizedPayload: Record<string, unknown> = {
      simulationOnly: true,
      eventId,
      eventType: eventTypeRaw,
      gatewayOrderId,
      gatewayTransactionId,
      gatewayRefundId,
      amountPaise,
      currency,
      failureCode,
      failureReason,
      occurredAt: occurredAt.toISOString(),
    };

    return {
      gatewayProvider: this.name,
      eventId,
      eventType: eventTypeRaw as GatewayNormalizedEventType,
      gatewayOrderId,
      gatewayTransactionId,
      gatewayRefundId,
      amountPaise,
      currency,
      failureCode,
      failureReason,
      occurredAt,
      sanitizedPayload,
    };
  }
}

export const mockPaymentGatewayAdapter = new MockPaymentGatewayAdapter();
