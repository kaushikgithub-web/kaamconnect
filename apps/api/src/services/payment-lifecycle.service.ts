import crypto from "crypto";
import {
  BookingStatus,
  Currency,
  LedgerAccountType,
  LedgerEntryDirection,
  LedgerEventType,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  WebhookProcessingStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { executeFinancialIdempotentOperation } from "../utils/financial-idempotency";
import { paiseToDecimalString } from "../utils/money";
import { financialLedgerService } from "./financial-ledger.service";
import { getPaymentGatewayAdapter } from "./payment-gateway";
import { notificationPublisherService } from "./notifications";

export const PAYMENT_TRANSITION_MATRIX: Record<PaymentStatus, ReadonlySet<PaymentStatus>> = {
  [PaymentStatus.CREATED]: new Set([
    PaymentStatus.PENDING,
    PaymentStatus.AUTHORIZED,
    PaymentStatus.CAPTURED,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELLED,
  ]),
  [PaymentStatus.PENDING]: new Set([
    PaymentStatus.AUTHORIZED,
    PaymentStatus.CAPTURED,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELLED,
  ]),
  [PaymentStatus.AUTHORIZED]: new Set([
    PaymentStatus.CAPTURED,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELLED,
  ]),
  [PaymentStatus.CAPTURED]: new Set([
    PaymentStatus.PARTIALLY_REFUNDED,
    PaymentStatus.REFUNDED,
  ]),
  [PaymentStatus.PAID]: new Set([
    PaymentStatus.PARTIALLY_REFUNDED,
    PaymentStatus.REFUNDED,
  ]),
  [PaymentStatus.PARTIALLY_REFUNDED]: new Set([
    PaymentStatus.PARTIALLY_REFUNDED,
    PaymentStatus.REFUNDED,
  ]),
  [PaymentStatus.FAILED]: new Set([PaymentStatus.PENDING]),
  [PaymentStatus.CANCELLED]: new Set([]),
  [PaymentStatus.REFUNDED]: new Set([]),
  [PaymentStatus.CASH_ON_DELIVERY]: new Set([
    PaymentStatus.CAPTURED,
    PaymentStatus.PAID,
    PaymentStatus.CANCELLED,
  ]),
};

export function assertPaymentTransitionAllowed(
  fromStatus: PaymentStatus,
  toStatus: PaymentStatus
): void {
  const allowed = PAYMENT_TRANSITION_MATRIX[fromStatus];
  if (!allowed || !allowed.has(toStatus)) {
    throw new AppError(
      `Invalid payment state transition from ${fromStatus} to ${toStatus}.`,
      409,
      "INVALID_PAYMENT_TRANSITION",
      true,
      { fromStatus, toStatus }
    );
  }
}

const NON_PAYABLE_BOOKING_STATUSES = new Set<BookingStatus>([
  BookingStatus.CANCELLED,
  BookingStatus.REFUNDED,
  BookingStatus.PAID,
  BookingStatus.SETTLED,
  BookingStatus.PROVIDER_REJECTED,
  BookingStatus.DISPUTED,
]);

const ACTIVE_PRECAPTURE_PAYMENT_STATUSES: PaymentStatus[] = [
  PaymentStatus.CREATED,
  PaymentStatus.PENDING,
  PaymentStatus.AUTHORIZED,
];

function sanitizePaymentForCustomer(payment: {
  id: string;
  paymentReference: string;
  bookingId: string;
  quotationId: string | null;
  amount: Prisma.Decimal;
  amountPaise: number;
  capturedAmountPaise: number;
  refundedAmountPaise: number;
  currency: Currency;
  paymentMethod: PaymentMethod;
  status: PaymentStatus;
  gatewayProvider: string | null;
  gatewayOrderId: string | null;
  gatewayTransactionId: string | null;
  attemptCount: number;
  authorizedAt: Date | null;
  capturedAt: Date | null;
  paidAt: Date | null;
  failedAt: Date | null;
  cancelledAt: Date | null;
  failureCode: string | null;
  failureReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  transactions?: Array<{
    id: string;
    attemptNumber: number;
    transactionType: string;
    status: PaymentStatus;
    amountPaise: number;
    currency: Currency;
    gatewayProvider: string;
    gatewayOrderId: string | null;
    gatewayTransactionId: string | null;
    errorCode: string | null;
    errorMessage: string | null;
    createdAt: Date;
  }>;
}) {
  return {
    id: payment.id,
    paymentReference: payment.paymentReference,
    bookingId: payment.bookingId,
    quotationId: payment.quotationId,
    amount: payment.amount.toFixed(2),
    amountPaise: payment.amountPaise,
    capturedAmountPaise: payment.capturedAmountPaise,
    refundedAmountPaise: payment.refundedAmountPaise,
    currency: payment.currency,
    paymentMethod: payment.paymentMethod,
    status: payment.status,
    gatewayProvider: payment.gatewayProvider,
    gatewayOrderId: payment.gatewayOrderId,
    gatewayTransactionId: payment.gatewayTransactionId,
    attemptCount: payment.attemptCount,
    authorizedAt: payment.authorizedAt,
    capturedAt: payment.capturedAt,
    paidAt: payment.paidAt,
    failedAt: payment.failedAt,
    cancelledAt: payment.cancelledAt,
    failureCode: payment.failureCode,
    failureReason: payment.failureReason,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
    ...(payment.transactions ? { transactions: payment.transactions } : {}),
  };
}

function generatePaymentReference(): string {
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `PAY-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

export class CustomerPaymentService {
  public async listCustomerPayments(
    customerUserId: string,
    query: { page: number; limit: number; status?: PaymentStatus }
  ) {
    const where: Prisma.PaymentWhereInput = {
      customerId: customerUserId,
      ...(query.status ? { status: query.status } : {}),
    };

    const [payments, total] = await Promise.all([
      prisma.payment.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.payment.count({ where }),
    ]);

    return {
      items: payments.map(sanitizePaymentForCustomer),
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  public async getBookingPayments(customerUserId: string, bookingId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        bookingReference: true,
        customerId: true,
        status: true,
        paymentStatus: true,
        currency: true,
        totalAmount: true,
        totalAmountPaise: true,
      },
    });

    if (!booking) {
      throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    }
    if (booking.customerId !== customerUserId) {
      throw new AppError("Access denied to this booking's payment details.", 403, "FORBIDDEN");
    }

    const payments = await prisma.payment.findMany({
      where: { bookingId, customerId: customerUserId },
      orderBy: { createdAt: "desc" },
      include: {
        transactions: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            attemptNumber: true,
            transactionType: true,
            status: true,
            amountPaise: true,
            currency: true,
            gatewayProvider: true,
            gatewayOrderId: true,
            gatewayTransactionId: true,
            errorCode: true,
            errorMessage: true,
            createdAt: true,
          },
        },
      },
    });

    return {
      booking: {
        id: booking.id,
        bookingReference: booking.bookingReference,
        status: booking.status,
        paymentStatus: booking.paymentStatus,
        currency: booking.currency,
        totalAmount: booking.totalAmount.toFixed(2),
      },
      payments: payments.map(sanitizePaymentForCustomer),
    };
  }

  public async getPaymentById(customerUserId: string, paymentId: string) {
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        transactions: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            attemptNumber: true,
            transactionType: true,
            status: true,
            amountPaise: true,
            currency: true,
            gatewayProvider: true,
            gatewayOrderId: true,
            gatewayTransactionId: true,
            errorCode: true,
            errorMessage: true,
            createdAt: true,
          },
        },
      },
    });

    if (!payment) {
      throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
    }
    if (payment.customerId !== customerUserId) {
      throw new AppError("Access denied to this payment record.", 403, "FORBIDDEN");
    }

    return sanitizePaymentForCustomer(payment);
  }

  public async createPaymentOrder(
    customerUserId: string,
    bookingId: string,
    input: {
      paymentMethod: Exclude<PaymentMethod, "CASH_ON_DELIVERY">;
      idempotencyKey: string;
    }
  ) {
    const adapter = getPaymentGatewayAdapter();

    return prisma.$transaction(async (tx) => {
      return executeFinancialIdempotentOperation(tx, {
        scope: "CUSTOMER_PAYMENT_CREATE",
        actorUserId: customerUserId,
        idempotencyKey: input.idempotencyKey,
        requestPayloadForHash: {
          bookingId,
          paymentMethod: input.paymentMethod,
        },
        resourceType: "PAYMENT",
        successStatusCode: 201,
        run: async () => {
          const lockedBookings = await tx.$queryRaw<
            Array<{
              id: string;
              customerId: string;
              status: BookingStatus;
              paymentStatus: PaymentStatus;
            }>
          >`
            SELECT "id", "customerId", "status", "paymentStatus"
            FROM public."bookings"
            WHERE "id" = ${bookingId}::uuid
            FOR UPDATE
          `;

          if (!lockedBookings || lockedBookings.length === 0) {
            throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
          }

          const lockedBooking = lockedBookings[0];
          if (lockedBooking.customerId !== customerUserId) {
            throw new AppError("Access denied to pay for this booking.", 403, "FORBIDDEN");
          }

          if (NON_PAYABLE_BOOKING_STATUSES.has(lockedBooking.status)) {
            throw new AppError(
              `Booking in status ${lockedBooking.status} cannot accept a new payment.`,
              409,
              "BOOKING_NOT_PAYABLE"
            );
          }

          const snapshot = await financialLedgerService.resolveOrCaptureBookingFinancialSnapshot(
            tx,
            bookingId
          );

          const existingPayments = await tx.payment.findMany({
            where: { bookingId },
            select: {
              id: true,
              status: true,
              capturedAmountPaise: true,
              refundedAmountPaise: true,
            },
          });

          const activePending = existingPayments.find((p) =>
            ACTIVE_PRECAPTURE_PAYMENT_STATUSES.includes(p.status)
          );
          if (activePending) {
            throw new AppError(
              "An active pending payment already exists for this booking.",
              409,
              "ACTIVE_PAYMENT_EXISTS"
            );
          }

          const netCapturedPaise = existingPayments.reduce(
            (sum, p) => sum + Math.max(0, p.capturedAmountPaise - p.refundedAmountPaise),
            0
          );
          const remainingPayablePaise = snapshot.payableAmountPaise - netCapturedPaise;
          if (remainingPayablePaise <= 0) {
            throw new AppError(
              "Booking payable balance has already been captured.",
              409,
              "BOOKING_ALREADY_PAID"
            );
          }

          const priorCaptureEntries = existingPayments.some((p) => p.capturedAmountPaise > 0)
            ? await tx.financialLedgerEntry.findMany({
              where: {
                bookingId,
                eventType: LedgerEventType.PAYMENT_CAPTURE,
                accountType: {
                  in: [LedgerAccountType.PLATFORM_FEE, LedgerAccountType.TAX_PAYABLE],
                },
              },
              select: { accountType: true, direction: true, amountPaise: true },
            })
            : [];

          let alreadyPostedFee = 0;
          let alreadyPostedTax = 0;
          for (const e of priorCaptureEntries) {
            const signed = e.direction === LedgerEntryDirection.CREDIT ? e.amountPaise : -e.amountPaise;
            if (e.accountType === LedgerAccountType.PLATFORM_FEE) alreadyPostedFee += signed;
            else if (e.accountType === LedgerAccountType.TAX_PAYABLE) alreadyPostedTax += signed;
          }

          const remainingFeePaise = Math.max(0, snapshot.platformFeePaise - alreadyPostedFee);
          const remainingTaxPaise = Math.max(0, snapshot.taxAmountPaise - alreadyPostedTax);
          const isIncrementalPayment = existingPayments.some((p) => p.capturedAmountPaise > 0);
          const effectiveSnapshot = isIncrementalPayment
              ? {
                ...snapshot,
                platformFeePaise:
                  remainingFeePaise + remainingTaxPaise <= remainingPayablePaise
                    ? remainingFeePaise
                    : 0,
                taxAmountPaise:
                  remainingFeePaise + remainingTaxPaise <= remainingPayablePaise
                    ? remainingTaxPaise
                    : 0,
                payableAmountPaise: remainingPayablePaise,
              }
              : snapshot;

          const paymentId = crypto.randomUUID();
          const paymentReference = generatePaymentReference();
          const gatewayOrder = await adapter.createOrder({
            paymentReference,
            bookingId,
            amountPaise: remainingPayablePaise,
            currency: snapshot.currency,
            idempotencyKey: input.idempotencyKey,
            attemptNumber: 1,
          });

          const created = await tx.payment.create({
            data: {
              id: paymentId,
              paymentReference,
              bookingId,
              customerId: customerUserId,
              quotationId: snapshot.quotationId,
              amount: paiseToDecimalString(remainingPayablePaise),
              amountPaise: remainingPayablePaise,
              capturedAmountPaise: 0,
              refundedAmountPaise: 0,
              currency: snapshot.currency,
              paymentMethod: input.paymentMethod,
              status: PaymentStatus.PENDING,
              gatewayProvider: gatewayOrder.gatewayProvider,
              gatewayOrderId: gatewayOrder.gatewayOrderId,
              idempotencyKey: input.idempotencyKey,
              financialSnapshot: effectiveSnapshot as unknown as Prisma.InputJsonValue,
              gatewayResponse: gatewayOrder.sanitizedMetadata as Prisma.InputJsonValue,
              attemptCount: 1,
            },
          });

          await tx.paymentTransaction.create({
            data: {
              paymentId: created.id,
              attemptNumber: 1,
              transactionType: "ORDER_CREATE",
              status: PaymentStatus.PENDING,
              amountPaise: created.amountPaise,
              currency: created.currency,
              gatewayProvider: gatewayOrder.gatewayProvider,
              gatewayOrderId: gatewayOrder.gatewayOrderId,
              sanitizedPayload: gatewayOrder.sanitizedMetadata as Prisma.InputJsonValue,
            },
          });

          const fullPayment = await tx.payment.findUniqueOrThrow({
            where: { id: created.id },
            include: {
              transactions: {
                orderBy: { createdAt: "asc" },
                select: {
                  id: true,
                  attemptNumber: true,
                  transactionType: true,
                  status: true,
                  amountPaise: true,
                  currency: true,
                  gatewayProvider: true,
                  gatewayOrderId: true,
                  gatewayTransactionId: true,
                  errorCode: true,
                  errorMessage: true,
                  createdAt: true,
                },
              },
            },
          });

          return {
            resourceId: created.id,
            body: sanitizePaymentForCustomer(fullPayment),
          };
        },
      });
    });
  }

  public async retryPaymentOrder(
    customerUserId: string,
    paymentId: string,
    input: { idempotencyKey: string }
  ) {
    const adapter = getPaymentGatewayAdapter();

    return prisma.$transaction(async (tx) => {
      return executeFinancialIdempotentOperation(tx, {
        scope: "CUSTOMER_PAYMENT_RETRY",
        actorUserId: customerUserId,
        idempotencyKey: input.idempotencyKey,
        requestPayloadForHash: { paymentId },
        resourceType: "PAYMENT",
        successStatusCode: 200,
        run: async () => {
          const lockedPayments = await tx.$queryRaw<
            Array<{
              id: string;
              bookingId: string;
              customerId: string;
              paymentReference: string;
              status: PaymentStatus;
              amountPaise: number;
              currency: Currency;
              attemptCount: number;
            }>
          >`
            SELECT "id", "bookingId", "customerId", "paymentReference", "status", "amountPaise", "currency", "attemptCount"
            FROM public."payments"
            WHERE "id" = ${paymentId}::uuid
            FOR UPDATE
          `;

          if (!lockedPayments || lockedPayments.length === 0) {
            throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
          }

          const lockedPayment = lockedPayments[0];
          if (lockedPayment.customerId !== customerUserId) {
            throw new AppError("Access denied to retry this payment.", 403, "FORBIDDEN");
          }

          const lockedBookings = await tx.$queryRaw<
            Array<{ id: string; status: BookingStatus; paymentStatus: PaymentStatus }>
          >`
            SELECT "id", "status", "paymentStatus"
            FROM public."bookings"
            WHERE "id" = ${lockedPayment.bookingId}::uuid
            FOR UPDATE
          `;

          const booking = lockedBookings[0];
          if (!booking || NON_PAYABLE_BOOKING_STATUSES.has(booking.status)) {
            throw new AppError("Booking is no longer payable.", 409, "BOOKING_NOT_PAYABLE");
          }
          if (booking.paymentStatus === PaymentStatus.PAID) {
            throw new AppError("Booking is already paid.", 409, "BOOKING_ALREADY_PAID");
          }

          if (lockedPayment.status !== PaymentStatus.FAILED) {
            throw new AppError(
              `Only FAILED payments can be retried (current status: ${lockedPayment.status}).`,
              409,
              "INVALID_PAYMENT_STATE_FOR_RETRY"
            );
          }

          assertPaymentTransitionAllowed(lockedPayment.status, PaymentStatus.PENDING);

          const nextAttempt = lockedPayment.attemptCount + 1;
          const gatewayOrder = await adapter.createOrder({
            paymentReference: lockedPayment.paymentReference,
            bookingId: lockedPayment.bookingId,
            amountPaise: lockedPayment.amountPaise,
            currency: lockedPayment.currency,
            idempotencyKey: input.idempotencyKey,
            attemptNumber: nextAttempt,
          });

          const updated = await tx.payment.update({
            where: { id: lockedPayment.id },
            data: {
              status: PaymentStatus.PENDING,
              gatewayProvider: gatewayOrder.gatewayProvider,
              gatewayOrderId: gatewayOrder.gatewayOrderId,
              gatewayTransactionId: null,
              attemptCount: nextAttempt,
              failedAt: null,
              failureCode: null,
              failureReason: null,
              gatewayResponse: gatewayOrder.sanitizedMetadata as Prisma.InputJsonValue,
            },
          });

          await tx.booking.update({
            where: { id: booking.id },
            data: { paymentStatus: PaymentStatus.PENDING },
          });

          await tx.paymentTransaction.create({
            data: {
              paymentId: updated.id,
              attemptNumber: nextAttempt,
              transactionType: "RETRY_ORDER",
              status: PaymentStatus.PENDING,
              amountPaise: updated.amountPaise,
              currency: updated.currency,
              gatewayProvider: gatewayOrder.gatewayProvider,
              gatewayOrderId: gatewayOrder.gatewayOrderId,
              sanitizedPayload: gatewayOrder.sanitizedMetadata as Prisma.InputJsonValue,
            },
          });

          const fullPayment = await tx.payment.findUniqueOrThrow({
            where: { id: updated.id },
            include: {
              transactions: {
                orderBy: { createdAt: "asc" },
                select: {
                  id: true,
                  attemptNumber: true,
                  transactionType: true,
                  status: true,
                  amountPaise: true,
                  currency: true,
                  gatewayProvider: true,
                  gatewayOrderId: true,
                  gatewayTransactionId: true,
                  errorCode: true,
                  errorMessage: true,
                  createdAt: true,
                },
              },
            },
          });

          return {
            resourceId: updated.id,
            body: sanitizePaymentForCustomer(fullPayment),
          };
        },
      });
    });
  }
}

export class PaymentWebhookService {
  /**
   * Server-authoritative gateway webhook processor:
   * - Verifies HMAC cryptographic signature over raw request bytes first.
   * - Persists gateway event uniqueness (gatewayProvider, eventId) with advisory lock.
   * - Safely handles duplicate deliveries and out-of-order events.
   * - Atomically captures payment and posts immutable double-entry ledger records.
   */
  public async processWebhook(
    providerParam: string,
    rawBody: Buffer | string,
    headers: Record<string, string | string[] | undefined>
  ) {
    const adapter = getPaymentGatewayAdapter(providerParam);

    const verification = adapter.verifyWebhookSignature({ rawBody, headers });
    if (!verification.valid) {
      throw new AppError(
        verification.reason || "Invalid webhook signature.",
        401,
        "INVALID_WEBHOOK_SIGNATURE"
      );
    }

    const event = adapter.parseWebhookEvent(rawBody, headers);
    const payloadHash = crypto
      .createHash("sha256")
      .update(typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody)
      .digest("hex");

    return prisma.$transaction(async (tx) => {
      const lockKey = `webhook:${event.gatewayProvider}:${event.eventId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

      const existingEvent = await tx.paymentGatewayEvent.findUnique({
        where: {
          gatewayProvider_eventId: {
            gatewayProvider: event.gatewayProvider,
            eventId: event.eventId,
          },
        },
      });

      if (existingEvent) {
        return {
          accepted: true,
          duplicate: true,
          eventId: event.eventId,
          processingStatus: WebhookProcessingStatus.DUPLICATE,
        };
      }

      // Locate matching Payment (read-only first so we can lock Booking -> Payment in canonical order)
      let matchedPaymentMeta: { id: string; bookingId: string } | null = null;

      if (event.gatewayOrderId || event.gatewayTransactionId) {
        const paymentMetaRows = await tx.$queryRaw<Array<{ id: string; bookingId: string }>>`
          SELECT "id", "bookingId"
          FROM public."payments"
          WHERE (${event.gatewayOrderId}::varchar IS NOT NULL AND "gatewayOrderId" = ${event.gatewayOrderId}::varchar)
             OR (${event.gatewayTransactionId}::varchar IS NOT NULL AND "gatewayTransactionId" = ${event.gatewayTransactionId}::varchar)
          LIMIT 1
        `;
        matchedPaymentMeta = paymentMetaRows[0] ?? null;
      }

      if (!matchedPaymentMeta) {
        await tx.paymentGatewayEvent.create({
          data: {
            gatewayProvider: event.gatewayProvider,
            eventId: event.eventId,
            eventType: event.eventType,
            gatewayOrderId: event.gatewayOrderId,
            gatewayTransactionId: event.gatewayTransactionId,
            amountPaise: event.amountPaise,
            currency: event.currency,
            signatureVerified: true,
            processingStatus: WebhookProcessingStatus.FAILED,
            payloadHash,
            sanitizedPayload: event.sanitizedPayload as Prisma.InputJsonValue,
            errorMessage: "No matching payment record found for gateway reference.",
            processedAt: new Date(),
          },
        });

        return {
          accepted: true,
          duplicate: false,
          eventId: event.eventId,
          processingStatus: WebhookProcessingStatus.FAILED,
        };
      }

      // Canonical lock order: Booking -> Payment (matches CustomerPaymentService & RefundService)
      const lockedBookings = await tx.$queryRaw<
        Array<{ id: string; status: BookingStatus; paymentStatus: PaymentStatus }>
      >`
        SELECT "id", "status", "paymentStatus"
        FROM public."bookings"
        WHERE "id" = ${matchedPaymentMeta.bookingId}::uuid
        FOR UPDATE
      `;
      const booking = lockedBookings[0];

      const lockedPayments = await tx.$queryRaw<
        Array<{
          id: string;
          bookingId: string;
          status: PaymentStatus;
          amountPaise: number;
          capturedAmountPaise: number;
          currency: Currency;
          attemptCount: number;
          gatewayOrderId: string | null;
          gatewayTransactionId: string | null;
        }>
      >`
        SELECT "id", "bookingId", "status", "amountPaise", "capturedAmountPaise", "currency",
               "attemptCount", "gatewayOrderId", "gatewayTransactionId"
        FROM public."payments"
        WHERE "id" = ${matchedPaymentMeta.id}::uuid
        FOR UPDATE
      `;
      const targetPayment = lockedPayments[0];

      let processingStatus: WebhookProcessingStatus = WebhookProcessingStatus.PROCESSED;
      let errorMessage: string | null = null;

      const isAlreadyCapturedOrLater =
        targetPayment.status === PaymentStatus.CAPTURED ||
        targetPayment.status === PaymentStatus.PAID ||
        targetPayment.status === PaymentStatus.PARTIALLY_REFUNDED ||
        targetPayment.status === PaymentStatus.REFUNDED;

      const isTerminallyClosedPreCapture =
        targetPayment.status === PaymentStatus.FAILED ||
        targetPayment.status === PaymentStatus.CANCELLED;

      if (event.eventType === "payment.authorized") {
        if (isAlreadyCapturedOrLater || isTerminallyClosedPreCapture) {
          processingStatus = WebhookProcessingStatus.IGNORED_OUT_OF_ORDER;
          errorMessage = `Ignored authorization event while payment is in status ${targetPayment.status}.`;
        } else if (targetPayment.status !== PaymentStatus.AUTHORIZED) {
          assertPaymentTransitionAllowed(targetPayment.status, PaymentStatus.AUTHORIZED);
          await tx.payment.update({
            where: { id: targetPayment.id },
            data: {
              status: PaymentStatus.AUTHORIZED,
              authorizedAt: event.occurredAt,
              gatewayTransactionId: event.gatewayTransactionId ?? targetPayment.gatewayTransactionId,
              gatewayResponse: event.sanitizedPayload as Prisma.InputJsonValue,
            },
          });
          await tx.paymentTransaction.create({
            data: {
              paymentId: targetPayment.id,
              attemptNumber: targetPayment.attemptCount,
              transactionType: "AUTHORIZE",
              status: PaymentStatus.AUTHORIZED,
              amountPaise: targetPayment.amountPaise,
              currency: targetPayment.currency,
              gatewayProvider: event.gatewayProvider,
              gatewayOrderId: targetPayment.gatewayOrderId,
              gatewayTransactionId: event.gatewayTransactionId,
              sanitizedPayload: event.sanitizedPayload as Prisma.InputJsonValue,
            },
          });
        }
      } else if (event.eventType === "payment.captured") {
        if (isAlreadyCapturedOrLater) {
          processingStatus = WebhookProcessingStatus.IGNORED_OUT_OF_ORDER;
          errorMessage = `Payment ${targetPayment.id} is already in status ${targetPayment.status}.`;
        } else if (isTerminallyClosedPreCapture) {
          processingStatus = WebhookProcessingStatus.IGNORED_OUT_OF_ORDER;
          errorMessage = `Failed or cancelled payment (${targetPayment.status}) cannot be captured.`;
        } else if (
          (event.amountPaise !== null && event.amountPaise !== targetPayment.amountPaise) ||
          (event.currency !== null && event.currency !== targetPayment.currency)
        ) {
          processingStatus = WebhookProcessingStatus.FAILED;
          errorMessage = `Captured amount/currency mismatch (expected ${targetPayment.amountPaise} ${targetPayment.currency}, got ${event.amountPaise} ${event.currency}).`;
        } else if (!event.gatewayTransactionId) {
          processingStatus = WebhookProcessingStatus.FAILED;
          errorMessage = "Capture webhook missing gatewayTransactionId.";
        } else {
          // Guard against conflicting concurrent captures exceeding booking payable balance
          const snapshot = await financialLedgerService.resolveOrCaptureBookingFinancialSnapshot(
            tx,
            targetPayment.bookingId
          );
          const otherCaptured = await tx.payment.findMany({
            where: {
              bookingId: targetPayment.bookingId,
              id: { not: targetPayment.id },
              capturedAmountPaise: { gt: 0 },
            },
            select: { capturedAmountPaise: true, refundedAmountPaise: true },
          });
          const otherNetCaptured = otherCaptured.reduce(
            (sum, p) => sum + Math.max(0, p.capturedAmountPaise - p.refundedAmountPaise),
            0
          );

          if (otherNetCaptured + targetPayment.amountPaise > snapshot.payableAmountPaise) {
            processingStatus = WebhookProcessingStatus.FAILED;
            errorMessage = "Conflicting capture would exceed booking payable amount.";
          } else {
            assertPaymentTransitionAllowed(targetPayment.status, PaymentStatus.CAPTURED);
            await tx.payment.update({
              where: { id: targetPayment.id },
              data: {
                status: PaymentStatus.CAPTURED,
                capturedAmountPaise: targetPayment.amountPaise,
                capturedAt: event.occurredAt,
                paidAt: event.occurredAt,
                gatewayTransactionId: event.gatewayTransactionId,
                gatewayResponse: event.sanitizedPayload as Prisma.InputJsonValue,
              },
            });

            await tx.paymentTransaction.create({
              data: {
                paymentId: targetPayment.id,
                attemptNumber: targetPayment.attemptCount,
                transactionType: "CAPTURE",
                status: PaymentStatus.CAPTURED,
                amountPaise: targetPayment.amountPaise,
                currency: targetPayment.currency,
                gatewayProvider: event.gatewayProvider,
                gatewayOrderId: targetPayment.gatewayOrderId,
                gatewayTransactionId: event.gatewayTransactionId,
                sanitizedPayload: event.sanitizedPayload as Prisma.InputJsonValue,
              },
            });

            if (booking) {
              await tx.booking.update({
                where: { id: booking.id },
                data: {
                  paymentStatus: PaymentStatus.PAID,
                  ...(booking.status === BookingStatus.PAYMENT_PENDING
                    ? { status: BookingStatus.PAID }
                    : {}),
                },
              });
            }

            await financialLedgerService.onPaymentCaptured(tx, targetPayment.id);

            const capBookingInfo = await tx.booking.findUnique({
              where: { id: targetPayment.bookingId },
              select: { customerId: true, bookingReference: true },
            });
            if (capBookingInfo) {
              await notificationPublisherService.publishInTx(tx, {
                recipientUserId: capBookingInfo.customerId,
                templateKey: "PAYMENT_CAPTURED",
                bookingId: targetPayment.bookingId,
                idempotencyKey: `payment:${targetPayment.id}:captured:customer`,
                deepLink: `/bookings/${targetPayment.bookingId}/payments/${targetPayment.id}`,
                variables: {
                  bookingCode: capBookingInfo.bookingReference,
                  amountInr: paiseToDecimalString(targetPayment.amountPaise),
                  paymentRef: targetPayment.gatewayTransactionId ?? event.gatewayTransactionId ?? targetPayment.id,
                },
              });
            }
          }
        }
      } else if (event.eventType === "payment.failed" || event.eventType === "payment.cancelled") {
        const nextStatus =
          event.eventType === "payment.failed" ? PaymentStatus.FAILED : PaymentStatus.CANCELLED;
        if (isAlreadyCapturedOrLater || targetPayment.status === nextStatus) {
          processingStatus = WebhookProcessingStatus.IGNORED_OUT_OF_ORDER;
          errorMessage = `Ignored ${event.eventType} while payment is in status ${targetPayment.status}.`;
        } else {
          assertPaymentTransitionAllowed(targetPayment.status, nextStatus);
          await tx.payment.update({
            where: { id: targetPayment.id },
            data: {
              status: nextStatus,
              ...(nextStatus === PaymentStatus.FAILED
                ? {
                  failedAt: event.occurredAt,
                  failureCode: event.failureCode ?? "GATEWAY_PAYMENT_FAILED",
                  failureReason: event.failureReason ?? "Payment failed at gateway.",
                }
                : { cancelledAt: event.occurredAt }),
              gatewayResponse: event.sanitizedPayload as Prisma.InputJsonValue,
            },
          });

          await tx.paymentTransaction.create({
            data: {
              paymentId: targetPayment.id,
              attemptNumber: targetPayment.attemptCount,
              transactionType: nextStatus === PaymentStatus.FAILED ? "FAIL" : "CANCEL",
              status: nextStatus,
              amountPaise: targetPayment.amountPaise,
              currency: targetPayment.currency,
              gatewayProvider: event.gatewayProvider,
              gatewayOrderId: targetPayment.gatewayOrderId,
              gatewayTransactionId: event.gatewayTransactionId,
              errorCode: event.failureCode,
              errorMessage: event.failureReason,
              sanitizedPayload: event.sanitizedPayload as Prisma.InputJsonValue,
            },
          });

          if (booking && booking.paymentStatus === PaymentStatus.PENDING && nextStatus === PaymentStatus.FAILED) {
            await tx.booking.update({
              where: { id: booking.id },
              data: { paymentStatus: PaymentStatus.FAILED },
            });
          }

          if (nextStatus === PaymentStatus.FAILED) {
            const failBookingInfo = await tx.booking.findUnique({
              where: { id: targetPayment.bookingId },
              select: { customerId: true, bookingReference: true },
            });
            if (failBookingInfo) {
              await notificationPublisherService.publishInTx(tx, {
                recipientUserId: failBookingInfo.customerId,
                templateKey: "PAYMENT_FAILED",
                bookingId: targetPayment.bookingId,
                idempotencyKey: `payment:${targetPayment.id}:failed:${targetPayment.attemptCount}:customer`,
                deepLink: `/bookings/${targetPayment.bookingId}/payments/${targetPayment.id}`,
                variables: {
                  bookingCode: failBookingInfo.bookingReference,
                  amountInr: paiseToDecimalString(targetPayment.amountPaise),
                  failureReason: event.failureReason ?? "Payment declined at gateway",
                },
              });
              await notificationPublisherService.publishForAdminsInTx(tx, {
                templateKey: "ADMIN_PAYMENT_WEBHOOK_FAILED",
                requiredAdminPermission: "PAYMENTS_READ",
                bookingId: targetPayment.bookingId,
                idempotencyKey: `payment:${targetPayment.id}:failed:${targetPayment.attemptCount}:admin`,
                deepLink: `/admin/payments/${targetPayment.id}`,
                variables: {
                  bookingCode: failBookingInfo.bookingReference,
                  amountInr: paiseToDecimalString(targetPayment.amountPaise),
                  failureReason: event.failureReason ?? "Payment declined at gateway",
                },
              });
            }
          }
        }
      } else {
        // refund.processed / refund.failed webhook synchronization
        processingStatus = WebhookProcessingStatus.PROCESSED;
      }

      await tx.paymentGatewayEvent.create({
        data: {
          gatewayProvider: event.gatewayProvider,
          eventId: event.eventId,
          eventType: event.eventType,
          paymentId: targetPayment.id,
          gatewayOrderId: event.gatewayOrderId,
          gatewayTransactionId: event.gatewayTransactionId,
          amountPaise: event.amountPaise,
          currency: event.currency,
          signatureVerified: true,
          processingStatus,
          payloadHash,
          sanitizedPayload: event.sanitizedPayload as Prisma.InputJsonValue,
          errorMessage,
          processedAt: new Date(),
        },
      });

      return {
        accepted: true,
        duplicate: false,
        eventId: event.eventId,
        paymentId: targetPayment.id,
        processingStatus,
      };
    });
  }
}

export const customerPaymentService = new CustomerPaymentService();
export const paymentWebhookService = new PaymentWebhookService();
