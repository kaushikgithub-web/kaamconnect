import crypto from "crypto";
import {
  BookingStatus,
  Currency,
  PaymentStatus,
  Prisma,
  RefundStatus,
  RefundType,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { executeFinancialIdempotentOperation } from "../utils/financial-idempotency";
import { paiseToDecimalString } from "../utils/money";
import { AdminActorContext, PaginationQuery } from "./admin-directory.service";
import { RequestMeta } from "./admin-auth.service";
import { appendAdminAuditLog } from "./admin-audit.service";
import { financialLedgerService } from "./financial-ledger.service";
import { getPaymentGatewayAdapter } from "./payment-gateway";
import { notificationPublisherService } from "./notifications";

export const REFUND_TRANSITION_MATRIX: Record<RefundStatus, ReadonlySet<RefundStatus>> = {
  [RefundStatus.NOT_APPLICABLE]: new Set([]),
  [RefundStatus.REQUESTED]: new Set([
    RefundStatus.APPROVED,
    RefundStatus.REJECTED,
    RefundStatus.CANCELLED,
  ]),
  [RefundStatus.PENDING]: new Set([
    RefundStatus.APPROVED,
    RefundStatus.REJECTED,
    RefundStatus.CANCELLED,
  ]),
  [RefundStatus.APPROVED]: new Set([
    RefundStatus.PROCESSING,
    RefundStatus.REJECTED,
    RefundStatus.CANCELLED,
  ]),
  [RefundStatus.PROCESSING]: new Set([
    RefundStatus.PROCESSED,
    RefundStatus.FAILED,
  ]),
  [RefundStatus.FAILED]: new Set([
    RefundStatus.PROCESSING,
    RefundStatus.REJECTED,
    RefundStatus.CANCELLED,
  ]),
  [RefundStatus.PROCESSED]: new Set([]),
  [RefundStatus.REJECTED]: new Set([]),
  [RefundStatus.CANCELLED]: new Set([]),
};

export function assertRefundTransitionAllowed(
  fromStatus: RefundStatus,
  toStatus: RefundStatus
): void {
  const allowed = REFUND_TRANSITION_MATRIX[fromStatus];
  if (!allowed || !allowed.has(toStatus)) {
    throw new AppError(
      `Invalid refund state transition from ${fromStatus} to ${toStatus}.`,
      409,
      "INVALID_REFUND_TRANSITION",
      true,
      { fromStatus, toStatus }
    );
  }
}

const REFUNDABLE_PAYMENT_STATUSES = new Set<PaymentStatus>([
  PaymentStatus.CAPTURED,
  PaymentStatus.PAID,
  PaymentStatus.PARTIALLY_REFUNDED,
]);

const COMMITTED_REFUND_STATUSES: RefundStatus[] = [
  RefundStatus.REQUESTED,
  RefundStatus.PENDING,
  RefundStatus.APPROVED,
  RefundStatus.PROCESSING,
  RefundStatus.PROCESSED,
  RefundStatus.FAILED,
];

function generateRefundReference(): string {
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `RFD-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

export class RefundService {
  /**
   * Customer or admin submits an idempotent refund request against a captured payment.
   * Does not approve or execute the refund; approval and execution remain separate gated actions.
   */
  public async createRefundRequest(params: {
    actorUserId: string;
    actorRole: "CUSTOMER" | "ADMIN";
    adminActor?: AdminActorContext;
    meta?: RequestMeta;
    paymentId: string;
    amountPaise?: number;
    refundType: RefundType;
    reason: string;
    idempotencyKey: string;
    complaintId?: string;
    cancellationId?: string;
  }) {
    if (params.actorRole === "ADMIN") {
      if (!params.adminActor) {
        throw new AppError("Admin actor context is required.", 403, "FORBIDDEN");
      }
      assertAdminPermission(params.adminActor, AdminPermission.REFUNDS_APPROVE);
    }

    return prisma.$transaction(async (tx) => {
      return executeFinancialIdempotentOperation(tx, {
        scope: `REFUND_CREATE_${params.actorRole}`,
        actorUserId: params.actorUserId,
        idempotencyKey: params.idempotencyKey,
        requestPayloadForHash: {
          paymentId: params.paymentId,
          amountPaise: params.amountPaise ?? null,
          refundType: params.refundType,
          reason: params.reason,
          complaintId: params.complaintId ?? null,
          cancellationId: params.cancellationId ?? null,
        },
        resourceType: "REFUND",
        successStatusCode: 201,
        run: async () => {
          const paymentMeta = await tx.payment.findUnique({
            where: { id: params.paymentId },
            select: {
              id: true,
              bookingId: true,
              customerId: true,
              booking: { select: { providerId: true } },
            },
          });
          if (!paymentMeta) {
            throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
          }

          if (params.actorRole === "CUSTOMER" && paymentMeta.customerId !== params.actorUserId) {
            throw new AppError("Access denied to request a refund for this payment.", 403, "FORBIDDEN");
          }

          // Canonical lock order: ProviderProfile -> Booking -> Payment
          if (paymentMeta.booking.providerId) {
            await tx.$queryRaw`
              SELECT "id" FROM public."provider_profiles" WHERE "id" = ${paymentMeta.booking.providerId}::uuid FOR UPDATE
            `;
          }
          const lockedBookings = await tx.$queryRaw<
            Array<{ id: string; status: BookingStatus; providerId: string | null }>
          >`
            SELECT "id", "status", "providerId"
            FROM public."bookings"
            WHERE "id" = ${paymentMeta.bookingId}::uuid
            FOR UPDATE
          `;
          const booking = lockedBookings[0];

          const lockedPayments = await tx.$queryRaw<
            Array<{
              id: string;
              bookingId: string;
              customerId: string;
              status: PaymentStatus;
              amountPaise: number;
              capturedAmountPaise: number;
              refundedAmountPaise: number;
              currency: Currency;
            }>
          >`
            SELECT "id", "bookingId", "customerId", "status", "amountPaise", "capturedAmountPaise",
                   "refundedAmountPaise", "currency"
            FROM public."payments"
            WHERE "id" = ${params.paymentId}::uuid
            FOR UPDATE
          `;
          const payment = lockedPayments[0];

          if (!REFUNDABLE_PAYMENT_STATUSES.has(payment.status) || payment.capturedAmountPaise <= 0) {
            throw new AppError(
              `Refunds require a captured payment (current status: ${payment.status}).`,
              409,
              "PAYMENT_NOT_REFUNDABLE"
            );
          }

          if (params.complaintId) {
            const complaint = await tx.complaint.findUnique({
              where: { id: params.complaintId },
              select: { id: true, bookingId: true },
            });
            if (!complaint || complaint.bookingId !== payment.bookingId) {
              throw new AppError(
                "Complaint does not belong to the payment's booking.",
                400,
                "INVALID_COMPLAINT_REFERENCE"
              );
            }
          }

          if (params.cancellationId) {
            const cancellation = await tx.bookingCancellation.findUnique({
              where: { id: params.cancellationId },
              select: { id: true, bookingId: true },
            });
            if (!cancellation || cancellation.bookingId !== payment.bookingId) {
              throw new AppError(
                "Cancellation record does not belong to the payment's booking.",
                400,
                "INVALID_CANCELLATION_REFERENCE"
              );
            }
          }

          const existingRefunds = await tx.refund.findMany({
            where: {
              paymentId: payment.id,
              status: { in: COMMITTED_REFUND_STATUSES },
            },
            select: { amountPaise: true },
          });

          const committedPaise = existingRefunds.reduce((sum, r) => sum + r.amountPaise, 0);
          const remainingRefundablePaise = payment.capturedAmountPaise - committedPaise;

          const requestedAmountPaise =
            params.refundType === RefundType.FULL && params.amountPaise === undefined
              ? remainingRefundablePaise
              : params.amountPaise ?? 0;

          if (!Number.isInteger(requestedAmountPaise) || requestedAmountPaise <= 0) {
            throw new AppError(
              "Refund amountPaise must be a positive integer.",
              400,
              "INVALID_REFUND_AMOUNT"
            );
          }

          if (requestedAmountPaise > remainingRefundablePaise) {
            throw new AppError(
              `Requested refund (${requestedAmountPaise} paise) exceeds remaining refundable balance (${remainingRefundablePaise} paise).`,
              409,
              "INSUFFICIENT_REFUNDABLE_BALANCE"
            );
          }

          const refund = await tx.refund.create({
            data: {
              refundReference: generateRefundReference(),
              paymentId: payment.id,
              bookingId: payment.bookingId,
              amount: paiseToDecimalString(requestedAmountPaise),
              amountPaise: requestedAmountPaise,
              currency: payment.currency,
              refundType: params.refundType,
              reason: params.reason,
              status: RefundStatus.REQUESTED,
              complaintId: params.complaintId ?? null,
              cancellationId: params.cancellationId ?? null,
              requestedByUserId: params.actorUserId,
              requestedByRole: params.actorRole,
              idempotencyKey: params.idempotencyKey,
            },
          });

          // Place hold on any unreserved provider earnings while refund is pending review
          if (booking?.providerId) {
            await financialLedgerService.onDisputeOpened(
              tx,
              payment.bookingId,
              refund.refundReference
            );
          }

          const refBookingInfo = await tx.booking.findUnique({
            where: { id: payment.bookingId },
            select: { customerId: true, bookingReference: true },
          });
          if (refBookingInfo) {
            await notificationPublisherService.publishInTx(tx, {
              recipientUserId: refBookingInfo.customerId,
              templateKey: "REFUND_REQUESTED",
              bookingId: payment.bookingId,
              idempotencyKey: `refund:${refund.id}:requested:customer`,
              deepLink: `/bookings/${payment.bookingId}/refunds/${refund.id}`,
              variables: {
                bookingCode: refBookingInfo.bookingReference,
                amountInr: paiseToDecimalString(requestedAmountPaise),
              },
            });
          }

          if (params.actorRole === "ADMIN" && params.adminActor && params.meta) {
            await appendAdminAuditLog(
              {
                adminUserId: params.adminActor.userId,
                actorRole: params.adminActor.role,
                actionType: "ADMIN_REFUND_REQUESTED",
                targetEntityType: "REFUND",
                targetEntityId: refund.id,
                description: `Created refund request ${refund.refundReference} for payment ${payment.id}`,
                ipAddress: params.meta.ipAddress,
                userAgent: params.meta.userAgent,
                diffSnapshot: {
                  after: {
                    status: refund.status,
                    amountPaise: refund.amountPaise,
                    refundType: refund.refundType,
                  },
                },
                metadata: { paymentId: payment.id, reason: params.reason },
              },
              tx
            );
          }

          return {
            resourceId: refund.id,
            body: refund,
          };
        },
      });
    });
  }

  public async listCustomerRefunds(
    customerUserId: string,
    query: PaginationQuery & {
      status?: RefundStatus;
      bookingId?: string;
    }
  ) {
    const where: Prisma.RefundWhereInput = {
      payment: { customerId: customerUserId },
      ...(query.status ? { status: query.status } : {}),
      ...(query.bookingId ? { bookingId: query.bookingId } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.refund.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          refundReference: true,
          paymentId: true,
          bookingId: true,
          amount: true,
          amountPaise: true,
          currency: true,
          refundType: true,
          reason: true,
          status: true,
          complaintId: true,
          cancellationId: true,
          rejectionReason: true,
          processedAt: true,
          failedAt: true,
          createdAt: true,
          updatedAt: true,
          booking: { select: { id: true, bookingReference: true, status: true } },
          payment: { select: { id: true, paymentReference: true, paymentMethod: true } },
        },
      }),
      prisma.refund.count({ where }),
    ]);

    return {
      items: items.map((r) => ({
        ...r,
        amount: r.amount.toFixed(2),
      })),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  public async getCustomerRefund(customerUserId: string, refundId: string) {
    const refund = await prisma.refund.findFirst({
      where: {
        id: refundId,
        payment: { customerId: customerUserId },
      },
      select: {
        id: true,
        refundReference: true,
        paymentId: true,
        bookingId: true,
        amount: true,
        amountPaise: true,
        currency: true,
        refundType: true,
        reason: true,
        status: true,
        complaintId: true,
        cancellationId: true,
        rejectionReason: true,
        approvedAt: true,
        rejectedAt: true,
        processedAt: true,
        failedAt: true,
        createdAt: true,
        updatedAt: true,
        booking: { select: { id: true, bookingReference: true, status: true } },
        payment: { select: { id: true, paymentReference: true, paymentMethod: true } },
      },
    });

    if (!refund) {
      throw new AppError("Refund not found.", 404, "REFUND_NOT_FOUND");
    }

    return {
      ...refund,
      amount: refund.amount.toFixed(2),
    };
  }

  public async listAdminRefunds(
    actor: AdminActorContext,
    query: PaginationQuery & {
      status?: RefundStatus;
      bookingId?: string;
      paymentId?: string;
    }
  ) {
    assertAdminPermission(actor, AdminPermission.REFUNDS_READ);

    const where: Prisma.RefundWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.bookingId ? { bookingId: query.bookingId } : {}),
      ...(query.paymentId ? { paymentId: query.paymentId } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.refund.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          booking: { select: { id: true, bookingReference: true, status: true } },
          payment: { select: { id: true, paymentReference: true, capturedAmountPaise: true } },
        },
      }),
      prisma.refund.count({ where }),
    ]);

    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  public async getAdminRefund(actor: AdminActorContext, refundId: string) {
    assertAdminPermission(actor, AdminPermission.REFUNDS_READ);

    const refund = await prisma.refund.findUnique({
      where: { id: refundId },
      include: {
        booking: { select: { id: true, bookingReference: true, status: true, paymentStatus: true } },
        payment: {
          select: {
            id: true,
            paymentReference: true,
            amountPaise: true,
            capturedAmountPaise: true,
            refundedAmountPaise: true,
            status: true,
          },
        },
      },
    });
    if (!refund) {
      throw new AppError("Refund not found.", 404, "REFUND_NOT_FOUND");
    }
    return refund;
  }

  public async approveRefund(
    actor: AdminActorContext,
    refundId: string,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.REFUNDS_APPROVE);

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          refundReference: string;
          bookingId: string;
          status: RefundStatus;
          amountPaise: number;
        }>
      >`
        SELECT "id", "refundReference", "bookingId", "status", "amountPaise"
        FROM public."refunds"
        WHERE "id" = ${refundId}::uuid
        FOR UPDATE
      `;
      if (!locked || locked.length === 0) {
        throw new AppError("Refund not found.", 404, "REFUND_NOT_FOUND");
      }

      const refund = locked[0];
      if (
        refund.status !== RefundStatus.REQUESTED &&
        refund.status !== RefundStatus.PENDING
      ) {
        assertRefundTransitionAllowed(refund.status, RefundStatus.APPROVED);
      }

      const updated = await tx.refund.update({
        where: { id: refundId },
        data: {
          status: RefundStatus.APPROVED,
          approvedByAdminId: actor.userId,
          approvedAt: new Date(),
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_REFUND_APPROVED",
          targetEntityType: "REFUND",
          targetEntityId: refundId,
          description: `Approved refund ${refund.refundReference} (${refund.amountPaise} paise)`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { status: refund.status },
            after: { status: RefundStatus.APPROVED },
          },
          metadata: { reason },
        },
        tx
      );

      const appRefBooking = await tx.booking.findUnique({
        where: { id: refund.bookingId },
        select: { customerId: true, bookingReference: true },
      });
      if (appRefBooking) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: appRefBooking.customerId,
          templateKey: "REFUND_APPROVED",
          bookingId: refund.bookingId,
          idempotencyKey: `refund:${refundId}:approved:customer`,
          deepLink: `/bookings/${refund.bookingId}/refunds/${refundId}`,
          variables: {
            bookingCode: appRefBooking.bookingReference,
            amountInr: paiseToDecimalString(refund.amountPaise),
          },
        });
      }

      return updated;
    });
  }

  public async rejectRefund(
    actor: AdminActorContext,
    refundId: string,
    reason: string,
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.REFUNDS_APPROVE);

    return prisma.$transaction(async (tx) => {
      const refundMeta = await tx.refund.findUnique({
        where: { id: refundId },
        select: { id: true, bookingId: true, booking: { select: { providerId: true } } },
      });
      if (!refundMeta) {
        throw new AppError("Refund not found.", 404, "REFUND_NOT_FOUND");
      }

      // Canonical lock order: ProviderProfile -> Booking -> Refund
      if (refundMeta.booking.providerId) {
        await tx.$queryRaw`
          SELECT "id" FROM public."provider_profiles" WHERE "id" = ${refundMeta.booking.providerId}::uuid FOR UPDATE
        `;
      }
      await tx.$queryRaw`
        SELECT "id" FROM public."bookings" WHERE "id" = ${refundMeta.bookingId}::uuid FOR UPDATE
      `;
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          refundReference: string;
          bookingId: string;
          status: RefundStatus;
          amountPaise: number;
        }>
      >`
        SELECT "id", "refundReference", "bookingId", "status", "amountPaise"
        FROM public."refunds"
        WHERE "id" = ${refundId}::uuid
        FOR UPDATE
      `;

      const refund = locked[0];
      assertRefundTransitionAllowed(refund.status, RefundStatus.REJECTED);

      const updated = await tx.refund.update({
        where: { id: refundId },
        data: {
          status: RefundStatus.REJECTED,
          rejectedByAdminId: actor.userId,
          rejectedAt: new Date(),
          rejectionReason: reason,
        },
      });

      await financialLedgerService.onDisputeResolved(tx, refund.bookingId);

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_REFUND_REJECTED",
          targetEntityType: "REFUND",
          targetEntityId: refundId,
          description: `Rejected refund ${refund.refundReference}`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            before: { status: refund.status },
            after: { status: RefundStatus.REJECTED },
          },
          metadata: { reason },
        },
        tx
      );

      const rejRefBooking = await tx.booking.findUnique({
        where: { id: refund.bookingId },
        select: { customerId: true, bookingReference: true },
      });
      if (rejRefBooking) {
        await notificationPublisherService.publishInTx(tx, {
          recipientUserId: rejRefBooking.customerId,
          templateKey: "REFUND_REJECTED",
          bookingId: refund.bookingId,
          idempotencyKey: `refund:${refundId}:rejected:customer`,
          deepLink: `/bookings/${refund.bookingId}/refunds/${refundId}`,
          variables: {
            bookingCode: rejRefBooking.bookingReference,
            reason,
          },
        });
      }

      return updated;
    });
  }

  /**
   * Executes an APPROVED (or retries a FAILED) refund atomically.
   * Requires REFUNDS_EXECUTE (separate from REFUNDS_APPROVE).
   * Rolls back completely if audit logging or ledger posting fails.
   */
  public async executeRefund(
    actor: AdminActorContext,
    refundId: string,
    input: { reason?: string; simulateFailure?: boolean },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.REFUNDS_EXECUTE);
    const adapter = getPaymentGatewayAdapter();
    const allowSimulatedFailure =
      Boolean(input.simulateFailure) &&
      adapter.isMock &&
      process.env.NODE_ENV !== "production";

    return prisma.$transaction(async (tx) => {
      const refundMeta = await tx.refund.findUnique({
        where: { id: refundId },
        select: {
          id: true,
          paymentId: true,
          bookingId: true,
          booking: { select: { providerId: true } },
        },
      });
      if (!refundMeta) {
        throw new AppError("Refund not found.", 404, "REFUND_NOT_FOUND");
      }

      // Canonical lock order: ProviderProfile -> Booking -> Payment -> Refund
      if (refundMeta.booking.providerId) {
        await tx.$queryRaw`
          SELECT "id" FROM public."provider_profiles" WHERE "id" = ${refundMeta.booking.providerId}::uuid FOR UPDATE
        `;
      }
      await tx.$queryRaw`
        SELECT "id" FROM public."bookings" WHERE "id" = ${refundMeta.bookingId}::uuid FOR UPDATE
      `;
      const lockedPayments = await tx.$queryRaw<
        Array<{
          id: string;
          bookingId: string;
          status: PaymentStatus;
          capturedAmountPaise: number;
          refundedAmountPaise: number;
          gatewayTransactionId: string | null;
        }>
      >`
        SELECT "id", "bookingId", "status", "capturedAmountPaise", "refundedAmountPaise", "gatewayTransactionId"
        FROM public."payments"
        WHERE "id" = ${refundMeta.paymentId}::uuid
        FOR UPDATE
      `;
      const payment = lockedPayments[0];

      const lockedRefunds = await tx.$queryRaw<
        Array<{
          id: string;
          refundReference: string;
          status: RefundStatus;
          amountPaise: number;
          currency: Currency;
          cancellationId: string | null;
          idempotencyKey: string;
          retryCount: number;
        }>
      >`
        SELECT "id", "refundReference", "status", "amountPaise", "currency", "cancellationId",
               "idempotencyKey", "retryCount"
        FROM public."refunds"
        WHERE "id" = ${refundId}::uuid
        FOR UPDATE
      `;
      const refund = lockedRefunds[0];

      if (refund.status === RefundStatus.PROCESSED) {
        throw new AppError("Refund has already been processed.", 409, "REFUND_ALREADY_PROCESSED");
      }
      if (refund.status !== RefundStatus.APPROVED && refund.status !== RefundStatus.FAILED) {
        throw new AppError(
          `Refund must be APPROVED or FAILED before execution (current: ${refund.status}).`,
          409,
          "REFUND_NOT_APPROVED"
        );
      }

      if (!payment.gatewayTransactionId) {
        throw new AppError(
          "Original payment lacks a captured gateway transaction reference.",
          409,
          "MISSING_GATEWAY_TRANSACTION"
        );
      }

      if (payment.refundedAmountPaise + refund.amountPaise > payment.capturedAmountPaise) {
        throw new AppError(
          "Executing this refund would exceed the payment's captured amount.",
          409,
          "REFUND_EXCEEDS_CAPTURED_AMOUNT"
        );
      }

      const isRetry = refund.status === RefundStatus.FAILED;
      assertRefundTransitionAllowed(refund.status, RefundStatus.PROCESSING);

      const gatewayResult = await adapter.initiateRefund({
        refundReference: refund.refundReference,
        paymentId: payment.id,
        gatewayTransactionId: payment.gatewayTransactionId,
        amountPaise: refund.amountPaise,
        currency: refund.currency,
        idempotencyKey: refund.idempotencyKey,
        simulateFailure: allowSimulatedFailure,
      });

      const now = new Date();
      if (!gatewayResult.success) {
        const failedRefund = await tx.refund.update({
          where: { id: refund.id },
          data: {
            status: RefundStatus.FAILED,
            executedByAdminId: actor.userId,
            failedAt: now,
            failureReason: gatewayResult.errorMessage ?? "Gateway refund execution failed.",
            retryCount: isRetry ? refund.retryCount + 1 : refund.retryCount,
            gatewayResponse: gatewayResult.sanitizedMetadata as Prisma.InputJsonValue,
          },
        });

        await appendAdminAuditLog(
          {
            adminUserId: actor.userId,
            actorRole: actor.role,
            actionType: "ADMIN_REFUND_EXECUTION_FAILED",
            targetEntityType: "REFUND",
            targetEntityId: refund.id,
            description: `Refund execution failed for ${refund.refundReference}`,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            diffSnapshot: {
              before: { status: refund.status },
              after: { status: RefundStatus.FAILED },
            },
            metadata: {
              errorCode: gatewayResult.errorCode,
              reason: input.reason ?? gatewayResult.errorMessage,
            },
          },
          tx
        );

        const failRefBooking = await tx.booking.findUnique({
          where: { id: payment.bookingId },
          select: { customerId: true, bookingReference: true },
        });
        if (failRefBooking) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: failRefBooking.customerId,
            templateKey: "REFUND_FAILED",
            bookingId: payment.bookingId,
            idempotencyKey: `refund:${refund.id}:failed:${failedRefund.retryCount}:customer`,
            deepLink: `/bookings/${payment.bookingId}/refunds/${refund.id}`,
            variables: {
              bookingCode: failRefBooking.bookingReference,
              amountInr: paiseToDecimalString(refund.amountPaise),
            },
          });
          await notificationPublisherService.publishForAdminsInTx(tx, {
            templateKey: "ADMIN_REFUND_FAILED",
            requiredAdminPermission: "REFUNDS_EXECUTE",
            bookingId: payment.bookingId,
            idempotencyKey: `refund:${refund.id}:failed:${failedRefund.retryCount}:admin`,
            deepLink: `/admin/refunds/${refund.id}`,
            variables: {
              bookingCode: failRefBooking.bookingReference,
              amountInr: paiseToDecimalString(refund.amountPaise),
              reason: input.reason ?? gatewayResult.errorMessage ?? "Gateway refund error",
            },
          });
        }

        return failedRefund;
      }

      const newRefundedTotal = payment.refundedAmountPaise + refund.amountPaise;
      const isFullRefund = newRefundedTotal === payment.capturedAmountPaise;
      const nextPaymentStatus = isFullRefund
        ? PaymentStatus.REFUNDED
        : PaymentStatus.PARTIALLY_REFUNDED;

      const processedRefund = await tx.refund.update({
        where: { id: refund.id },
        data: {
          status: RefundStatus.PROCESSED,
          executedByAdminId: actor.userId,
          gatewayRefundId: gatewayResult.gatewayRefundId,
          processedAt: now,
          failedAt: null,
          failureReason: null,
          retryCount: isRetry ? refund.retryCount + 1 : refund.retryCount,
          gatewayResponse: gatewayResult.sanitizedMetadata as Prisma.InputJsonValue,
        },
      });

      await tx.payment.update({
        where: { id: payment.id },
        data: {
          refundedAmountPaise: newRefundedTotal,
          status: nextPaymentStatus,
        },
      });

        const allBookingPayments = await tx.payment.findMany({
          where: { bookingId: payment.bookingId, capturedAmountPaise: { gt: 0 } },
          select: { capturedAmountPaise: true, refundedAmountPaise: true },
        });
        const bookingTotalCaptured = allBookingPayments.reduce(
          (sum, p) => sum + p.capturedAmountPaise,
          0
        );
        const bookingTotalRefunded = allBookingPayments.reduce(
          (sum, p) => sum + p.refundedAmountPaise,
          0
        );

        if (bookingTotalCaptured > 0 && bookingTotalRefunded >= bookingTotalCaptured) {
          await tx.booking.updateMany({
            where: { id: payment.bookingId },
            data: { paymentStatus: PaymentStatus.REFUNDED },
          });
        } else if (bookingTotalRefunded > 0) {
          await tx.booking.updateMany({
            where: { id: payment.bookingId },
            data: { paymentStatus: PaymentStatus.PARTIALLY_REFUNDED },
          });
        }

        if (refund.cancellationId) {
          await tx.bookingCancellation.update({
            where: { id: refund.cancellationId },
            data: { refundStatus: RefundStatus.PROCESSED },
          });
        }

        await financialLedgerService.postRefundReversal(tx, {
          refundId: refund.id,
          actorUserId: actor.userId,
        });

        await financialLedgerService.onDisputeResolved(tx, payment.bookingId);

        await appendAdminAuditLog(
          {
            adminUserId: actor.userId,
            actorRole: actor.role,
            actionType: "ADMIN_REFUND_EXECUTED",
            targetEntityType: "REFUND",
            targetEntityId: refund.id,
            description: `Executed refund ${refund.refundReference} (${refund.amountPaise} paise)`,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            diffSnapshot: {
              before: { status: refund.status, paymentRefundedPaise: payment.refundedAmountPaise },
              after: { status: RefundStatus.PROCESSED, paymentRefundedPaise: newRefundedTotal },
            },
            metadata: {
              gatewayRefundId: gatewayResult.gatewayRefundId,
              reason: input.reason ?? "Approved refund execution",
              simulationOnly: gatewayResult.isMock,
            },
          },
          tx
        );

        const execRefBooking = await tx.booking.findUnique({
          where: { id: payment.bookingId },
          select: { customerId: true, bookingReference: true },
        });
        if (execRefBooking) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: execRefBooking.customerId,
            templateKey: "REFUND_PROCESSED",
            bookingId: payment.bookingId,
            idempotencyKey: `refund:${refund.id}:processed:customer`,
            deepLink: `/bookings/${payment.bookingId}/refunds/${refund.id}`,
            variables: {
              bookingCode: execRefBooking.bookingReference,
              amountInr: paiseToDecimalString(refund.amountPaise),
              refundRef: gatewayResult.gatewayRefundId ?? refund.refundReference,
            },
          });
        }

        return processedRefund;
      });
  }
}

export const refundService = new RefundService();
