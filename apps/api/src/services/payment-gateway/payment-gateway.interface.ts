import { Currency } from "@prisma/client";

export interface CreateGatewayOrderInput {
  paymentReference: string;
  bookingId: string;
  amountPaise: number;
  currency: Currency;
  idempotencyKey: string;
  attemptNumber: number;
}

export interface CreateGatewayOrderResult {
  gatewayProvider: string;
  gatewayOrderId: string;
  status: "CREATED" | "PENDING";
  isMock: boolean;
  sanitizedMetadata: Record<string, unknown>;
}

export interface GatewayPaymentSnapshot {
  gatewayProvider: string;
  gatewayOrderId: string;
  gatewayTransactionId: string | null;
  status: "CREATED" | "PENDING" | "AUTHORIZED" | "CAPTURED" | "FAILED" | "CANCELLED" | "UNKNOWN";
  amountPaise: number | null;
  currency: Currency | null;
  isMock: boolean;
}

export interface InitiateGatewayRefundInput {
  refundReference: string;
  paymentId: string;
  gatewayTransactionId: string;
  amountPaise: number;
  currency: Currency;
  idempotencyKey: string;
  simulateFailure?: boolean;
}

export interface InitiateGatewayRefundResult {
  success: boolean;
  gatewayRefundId: string | null;
  status: "PROCESSED" | "FAILED";
  errorCode?: string;
  errorMessage?: string;
  isMock: boolean;
  sanitizedMetadata: Record<string, unknown>;
}

export type GatewayNormalizedEventType =
  | "payment.authorized"
  | "payment.captured"
  | "payment.failed"
  | "payment.cancelled"
  | "refund.processed"
  | "refund.failed";

export interface NormalizedGatewayWebhookEvent {
  gatewayProvider: string;
  eventId: string;
  eventType: GatewayNormalizedEventType;
  gatewayOrderId: string | null;
  gatewayTransactionId: string | null;
  gatewayRefundId: string | null;
  amountPaise: number | null;
  currency: Currency | null;
  failureCode: string | null;
  failureReason: string | null;
  occurredAt: Date;
  sanitizedPayload: Record<string, unknown>;
}

export interface VerifyWebhookSignatureInput {
  rawBody: Buffer | string;
  headers: Record<string, string | string[] | undefined>;
}

export interface WebhookSignatureVerificationResult {
  valid: boolean;
  reason?: string;
}

export interface PaymentGatewayAdapter {
  readonly name: string;
  readonly isMock: boolean;
  createOrder(input: CreateGatewayOrderInput): Promise<CreateGatewayOrderResult>;
  fetchPaymentStatus(
    gatewayOrderId: string,
    gatewayTransactionId?: string | null
  ): Promise<GatewayPaymentSnapshot>;
  initiateRefund(input: InitiateGatewayRefundInput): Promise<InitiateGatewayRefundResult>;
  verifyWebhookSignature(input: VerifyWebhookSignatureInput): WebhookSignatureVerificationResult;
  parseWebhookEvent(
    rawBody: Buffer | string,
    headers: Record<string, string | string[] | undefined>
  ): NormalizedGatewayWebhookEvent;
}
