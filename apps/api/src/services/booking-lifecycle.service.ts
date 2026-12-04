import { BookingStatus, Prisma } from "@prisma/client";
import { AppError } from "../types";

export type LifecycleActorType = "PROVIDER" | "CUSTOMER" | "ADMIN";

export type BookingLifecycleAction =
  | "PROVIDER_ACCEPT"
  | "PROVIDER_REJECT"
  | "PROVIDER_TRAVEL"
  | "PROVIDER_RECORD_INSPECTION"
  | "PROVIDER_SUBMIT_QUOTATION"
  | "CUSTOMER_APPROVE_QUOTATION"
  | "CUSTOMER_REJECT_QUOTATION"
  | "PROVIDER_START_WORK"
  | "PROVIDER_PROGRESS"
  | "PROVIDER_REQUEST_COMPLETION"
  | "CUSTOMER_CONFIRM_COMPLETION"
  | "CUSTOMER_CANCEL"
  | "PROVIDER_CANCEL"
  | "ADMIN_CANCEL"
  | "ADMIN_REOPEN_BOOKING";

export interface TransitionRule {
  action: BookingLifecycleAction;
  allowedFromStatuses: ReadonlySet<BookingStatus>;
  toStatus: BookingStatus;
  allowedActors: ReadonlySet<LifecycleActorType>;
  reversible: boolean;
  generatesNotification: boolean;
  description: string;
}

export const BOOKING_TRANSITION_MATRIX: Record<BookingLifecycleAction, TransitionRule> = {
  PROVIDER_ACCEPT: {
    action: "PROVIDER_ACCEPT",
    allowedFromStatuses: new Set([BookingStatus.PROVIDER_ASSIGNED]),
    toStatus: BookingStatus.PROVIDER_ACCEPTED,
    allowedActors: new Set(["PROVIDER"]),
    reversible: false,
    generatesNotification: true,
    description: "Assigned provider accepts the booking assignment.",
  },
  PROVIDER_REJECT: {
    action: "PROVIDER_REJECT",
    allowedFromStatuses: new Set([BookingStatus.PROVIDER_ASSIGNED]),
    toStatus: BookingStatus.PROVIDER_REJECTED,
    allowedActors: new Set(["PROVIDER"]),
    reversible: false,
    generatesNotification: true,
    description: "Assigned provider rejects the booking assignment with a reason.",
  },
  PROVIDER_TRAVEL: {
    action: "PROVIDER_TRAVEL",
    allowedFromStatuses: new Set([
      BookingStatus.PROVIDER_ACCEPTED,
      BookingStatus.QUOTATION_APPROVED,
    ]),
    toStatus: BookingStatus.ON_THE_WAY,
    allowedActors: new Set(["PROVIDER"]),
    reversible: false,
    generatesNotification: true,
    description: "Provider marks themselves as travelling / on the way.",
  },
  PROVIDER_RECORD_INSPECTION: {
    action: "PROVIDER_RECORD_INSPECTION",
    allowedFromStatuses: new Set([
      BookingStatus.PROVIDER_ACCEPTED,
      BookingStatus.ON_THE_WAY,
    ]),
    toStatus: BookingStatus.QUOTATION_PENDING,
    allowedActors: new Set(["PROVIDER"]),
    reversible: false,
    generatesNotification: true,
    description: "Provider records on-site inspection outcome prior to submitting an itemised quotation.",
  },
  PROVIDER_SUBMIT_QUOTATION: {
    action: "PROVIDER_SUBMIT_QUOTATION",
    allowedFromStatuses: new Set([
      BookingStatus.QUOTATION_PENDING,
      BookingStatus.QUOTATION_SUBMITTED,
    ]),
    toStatus: BookingStatus.QUOTATION_SUBMITTED,
    allowedActors: new Set(["PROVIDER"]),
    reversible: false,
    generatesNotification: true,
    description: "Provider submits or revises the primary itemised quotation for customer review.",
  },
  CUSTOMER_APPROVE_QUOTATION: {
    action: "CUSTOMER_APPROVE_QUOTATION",
    allowedFromStatuses: new Set([BookingStatus.QUOTATION_SUBMITTED]),
    toStatus: BookingStatus.QUOTATION_APPROVED,
    allowedActors: new Set(["CUSTOMER"]),
    reversible: false,
    generatesNotification: true,
    description: "Customer approves exact primary quotation version and total.",
  },
  CUSTOMER_REJECT_QUOTATION: {
    action: "CUSTOMER_REJECT_QUOTATION",
    allowedFromStatuses: new Set([BookingStatus.QUOTATION_SUBMITTED]),
    toStatus: BookingStatus.QUOTATION_PENDING,
    allowedActors: new Set(["CUSTOMER"]),
    reversible: false,
    generatesNotification: true,
    description: "Customer rejects submitted quotation; awaits revision or cancellation.",
  },
  PROVIDER_START_WORK: {
    action: "PROVIDER_START_WORK",
    allowedFromStatuses: new Set([
      BookingStatus.PROVIDER_ACCEPTED,
      BookingStatus.ON_THE_WAY,
      BookingStatus.QUOTATION_APPROVED,
    ]),
    toStatus: BookingStatus.WORK_STARTED,
    allowedActors: new Set(["PROVIDER"]),
    reversible: false,
    generatesNotification: true,
    description: "Provider starts work on the booking.",
  },
  PROVIDER_PROGRESS: {
    action: "PROVIDER_PROGRESS",
    allowedFromStatuses: new Set([BookingStatus.WORK_STARTED]),
    toStatus: BookingStatus.WORK_STARTED,
    allowedActors: new Set(["PROVIDER"]),
    reversible: false,
    generatesNotification: false,
    description: "Provider records an in-progress work update.",
  },
  PROVIDER_REQUEST_COMPLETION: {
    action: "PROVIDER_REQUEST_COMPLETION",
    allowedFromStatuses: new Set([BookingStatus.WORK_STARTED]),
    toStatus: BookingStatus.COMPLETION_REQUESTED,
    allowedActors: new Set(["PROVIDER"]),
    reversible: false,
    generatesNotification: true,
    description: "Provider submits completion evidence and requests customer OTP confirmation.",
  },
  CUSTOMER_CONFIRM_COMPLETION: {
    action: "CUSTOMER_CONFIRM_COMPLETION",
    allowedFromStatuses: new Set([BookingStatus.COMPLETION_REQUESTED]),
    toStatus: BookingStatus.WORK_COMPLETED,
    allowedActors: new Set(["CUSTOMER"]),
    reversible: false,
    generatesNotification: true,
    description: "Customer confirms completion via valid single-use OTP.",
  },
  CUSTOMER_CANCEL: {
    action: "CUSTOMER_CANCEL",
    allowedFromStatuses: new Set([
      BookingStatus.REQUESTED,
      BookingStatus.UNDER_REVIEW,
      BookingStatus.PROVIDER_ASSIGNMENT_PENDING,
      BookingStatus.PROVIDER_ASSIGNED,
      BookingStatus.PROVIDER_ACCEPTED,
      BookingStatus.PROVIDER_REJECTED,
      BookingStatus.ON_THE_WAY,
      BookingStatus.QUOTATION_PENDING,
      BookingStatus.QUOTATION_SUBMITTED,
      BookingStatus.QUOTATION_APPROVED,
    ]),
    toStatus: BookingStatus.CANCELLED,
    allowedActors: new Set(["CUSTOMER"]),
    reversible: false,
    generatesNotification: true,
    description: "Customer cancels booking prior to work start.",
  },
  PROVIDER_CANCEL: {
    action: "PROVIDER_CANCEL",
    allowedFromStatuses: new Set([
      BookingStatus.PROVIDER_ACCEPTED,
      BookingStatus.ON_THE_WAY,
      BookingStatus.QUOTATION_PENDING,
      BookingStatus.QUOTATION_SUBMITTED,
    ]),
    toStatus: BookingStatus.CANCELLED,
    allowedActors: new Set(["PROVIDER"]),
    reversible: false,
    generatesNotification: true,
    description: "Assigned provider cancels accepted booking prior to work start with structured reason.",
  },
  ADMIN_CANCEL: {
    action: "ADMIN_CANCEL",
    allowedFromStatuses: new Set([
      BookingStatus.REQUESTED,
      BookingStatus.UNDER_REVIEW,
      BookingStatus.PROVIDER_ASSIGNMENT_PENDING,
      BookingStatus.PROVIDER_ASSIGNED,
      BookingStatus.PROVIDER_ACCEPTED,
      BookingStatus.PROVIDER_REJECTED,
      BookingStatus.ON_THE_WAY,
      BookingStatus.QUOTATION_PENDING,
      BookingStatus.QUOTATION_SUBMITTED,
      BookingStatus.QUOTATION_APPROVED,
    ]),
    toStatus: BookingStatus.CANCELLED,
    allowedActors: new Set(["ADMIN"]),
    reversible: false,
    generatesNotification: true,
    description: "Administrator cancels booking prior to work start.",
  },
  ADMIN_REOPEN_BOOKING: {
    action: "ADMIN_REOPEN_BOOKING",
    allowedFromStatuses: new Set([
      BookingStatus.WORK_COMPLETED,
      BookingStatus.CUSTOMER_CONFIRMED,
    ]),
    toStatus: BookingStatus.PROVIDER_ASSIGNMENT_PENDING,
    allowedActors: new Set(["ADMIN"]),
    reversible: false,
    generatesNotification: true,
    description: "Administrator reopens a completed booking for corrective work via an active complaint.",
  },
};

export function assertBookingTransitionAllowed(
  currentStatus: BookingStatus,
  action: BookingLifecycleAction,
  actorType: LifecycleActorType
): TransitionRule {
  const rule = BOOKING_TRANSITION_MATRIX[action];
  if (!rule) {
    throw new AppError("Unsupported booking lifecycle action.", 400, "UNSUPPORTED_LIFECYCLE_ACTION");
  }

  if (!rule.allowedActors.has(actorType)) {
    throw new AppError(
      `Actor type ${actorType} is not authorized to perform ${action}.`,
      403,
      "FORBIDDEN_LIFECYCLE_ACTOR"
    );
  }

  if (!rule.allowedFromStatuses.has(currentStatus)) {
    throw new AppError(
      `Cannot perform ${action} when booking is in status ${currentStatus}.`,
      409,
      "INVALID_BOOKING_TRANSITION",
      true,
      { currentStatus, action, allowedFromStatuses: Array.from(rule.allowedFromStatuses) }
    );
  }

  return rule;
}

export interface ExecuteTransitionParams {
  bookingId: string;
  action: BookingLifecycleAction;
  actorUserId: string;
  actorType: LifecycleActorType;
  expectedStatus?: BookingStatus;
  reasonNote?: string;
  metadata?: Prisma.InputJsonObject;
  bookingUpdateData?: Prisma.BookingUpdateInput;
}

/**
 * Centralized transactional booking lifecycle transition executor.
 * Locks the booking row with `FOR UPDATE`, validates the state machine,
 * updates the booking, and appends an immutable `BookingStatusHistory` entry.
 */
export async function executeBookingTransition(
  tx: Prisma.TransactionClient,
  params: ExecuteTransitionParams
) {
  const lockedRows = await tx.$queryRaw<
    Array<{
      id: string;
      status: BookingStatus;
      customerId: string;
      providerId: string | null;
      bookingReference: string;
    }>
  >`
    SELECT "id", "status", "customerId", "providerId", "bookingReference"
    FROM public."bookings"
    WHERE "id" = ${params.bookingId}::uuid
    FOR UPDATE
  `;

  if (!lockedRows || lockedRows.length === 0) {
    throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
  }

  const locked = lockedRows[0];

  if (params.expectedStatus && locked.status !== params.expectedStatus) {
    throw new AppError(
      `Stale booking status: expected ${params.expectedStatus}, found ${locked.status}.`,
      409,
      "STALE_BOOKING_STATUS"
    );
  }

  const rule = assertBookingTransitionAllowed(locked.status, params.action, params.actorType);

  const updatedBooking = await tx.booking.update({
    where: { id: params.bookingId },
    data: {
      status: rule.toStatus,
      ...(params.bookingUpdateData ?? {}),
    },
    select: {
      id: true,
      bookingReference: true,
      status: true,
      assignmentStatus: true,
      customerId: true,
      providerId: true,
      dispatchedAt: true,
      startedAt: true,
      completedAt: true,
      cancelledAt: true,
      isEndOtpVerified: true,
      updatedAt: true,
    },
  });

  const history = await tx.bookingStatusHistory.create({
    data: {
      bookingId: params.bookingId,
      actorUserId: params.actorUserId,
      fromStatus: locked.status,
      toStatus: rule.toStatus,
      reasonNote: params.reasonNote ?? null,
      metadata: {
        action: params.action,
        actorType: params.actorType,
        ...(params.metadata ?? {}),
      },
    },
    select: {
      id: true,
      bookingId: true,
      actorUserId: true,
      fromStatus: true,
      toStatus: true,
      reasonNote: true,
      metadata: true,
      createdAt: true,
    },
  });

  return {
    previousStatus: locked.status,
    rule,
    booking: updatedBooking,
    history,
  };
}
