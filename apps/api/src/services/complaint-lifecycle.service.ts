import {
  ComplaintStatus,
  ComplaintVisibility,
  Prisma,
} from "@prisma/client";
import { AppError } from "../types";

export type ComplaintActorType = "CUSTOMER" | "PROVIDER" | "ADMIN";

export const ACTIVE_COMPLAINT_STATUSES: ReadonlySet<ComplaintStatus> = new Set([
  ComplaintStatus.SUBMITTED,
  ComplaintStatus.UNDER_REVIEW,
  ComplaintStatus.AWAITING_PROVIDER_RESPONSE,
  ComplaintStatus.AWAITING_CUSTOMER_INFORMATION,
  ComplaintStatus.INVESTIGATING,
  ComplaintStatus.RESOLUTION_PROPOSED,
  ComplaintStatus.REOPEN_WORK_REQUESTED,
]);

export const TERMINAL_COMPLAINT_STATUSES: ReadonlySet<ComplaintStatus> = new Set([
  ComplaintStatus.RESOLVED,
  ComplaintStatus.REJECTED,
  ComplaintStatus.CLOSED,
]);

const ALLOWED_ADMIN_TRANSITIONS: Record<ComplaintStatus, ReadonlySet<ComplaintStatus>> = {
  [ComplaintStatus.SUBMITTED]: new Set([
    ComplaintStatus.UNDER_REVIEW,
    ComplaintStatus.AWAITING_PROVIDER_RESPONSE,
    ComplaintStatus.AWAITING_CUSTOMER_INFORMATION,
    ComplaintStatus.INVESTIGATING,
    ComplaintStatus.RESOLUTION_PROPOSED,
    ComplaintStatus.REOPEN_WORK_REQUESTED,
    ComplaintStatus.RESOLVED,
    ComplaintStatus.REJECTED,
    ComplaintStatus.CLOSED,
  ]),
  [ComplaintStatus.UNDER_REVIEW]: new Set([
    ComplaintStatus.AWAITING_PROVIDER_RESPONSE,
    ComplaintStatus.AWAITING_CUSTOMER_INFORMATION,
    ComplaintStatus.INVESTIGATING,
    ComplaintStatus.RESOLUTION_PROPOSED,
    ComplaintStatus.REOPEN_WORK_REQUESTED,
    ComplaintStatus.RESOLVED,
    ComplaintStatus.REJECTED,
    ComplaintStatus.CLOSED,
  ]),
  [ComplaintStatus.AWAITING_PROVIDER_RESPONSE]: new Set([
    ComplaintStatus.UNDER_REVIEW,
    ComplaintStatus.AWAITING_CUSTOMER_INFORMATION,
    ComplaintStatus.INVESTIGATING,
    ComplaintStatus.RESOLUTION_PROPOSED,
    ComplaintStatus.REOPEN_WORK_REQUESTED,
    ComplaintStatus.RESOLVED,
    ComplaintStatus.REJECTED,
    ComplaintStatus.CLOSED,
  ]),
  [ComplaintStatus.AWAITING_CUSTOMER_INFORMATION]: new Set([
    ComplaintStatus.UNDER_REVIEW,
    ComplaintStatus.AWAITING_PROVIDER_RESPONSE,
    ComplaintStatus.INVESTIGATING,
    ComplaintStatus.RESOLUTION_PROPOSED,
    ComplaintStatus.REOPEN_WORK_REQUESTED,
    ComplaintStatus.RESOLVED,
    ComplaintStatus.REJECTED,
    ComplaintStatus.CLOSED,
  ]),
  [ComplaintStatus.INVESTIGATING]: new Set([
    ComplaintStatus.AWAITING_PROVIDER_RESPONSE,
    ComplaintStatus.AWAITING_CUSTOMER_INFORMATION,
    ComplaintStatus.RESOLUTION_PROPOSED,
    ComplaintStatus.REOPEN_WORK_REQUESTED,
    ComplaintStatus.RESOLVED,
    ComplaintStatus.REJECTED,
    ComplaintStatus.CLOSED,
  ]),
  [ComplaintStatus.RESOLUTION_PROPOSED]: new Set([
    ComplaintStatus.INVESTIGATING,
    ComplaintStatus.REOPEN_WORK_REQUESTED,
    ComplaintStatus.RESOLVED,
    ComplaintStatus.REJECTED,
    ComplaintStatus.CLOSED,
  ]),
  [ComplaintStatus.REOPEN_WORK_REQUESTED]: new Set([
    ComplaintStatus.INVESTIGATING,
    ComplaintStatus.RESOLVED,
    ComplaintStatus.CLOSED,
  ]),
  [ComplaintStatus.RESOLVED]: new Set([ComplaintStatus.CLOSED]),
  [ComplaintStatus.REJECTED]: new Set([ComplaintStatus.CLOSED]),
  [ComplaintStatus.CLOSED]: new Set([]),
};

export function assertAdminComplaintTransition(
  currentStatus: ComplaintStatus,
  targetStatus: ComplaintStatus
): void {
  const allowed = ALLOWED_ADMIN_TRANSITIONS[currentStatus];
  if (!allowed || !allowed.has(targetStatus)) {
    throw new AppError(
      `Invalid complaint status transition from ${currentStatus} to ${targetStatus}.`,
      409,
      "INVALID_COMPLAINT_TRANSITION",
      true,
      { currentStatus, targetStatus }
    );
  }
}

export async function recordComplaintActivity(
  tx: Prisma.TransactionClient,
  params: {
    complaintId: string;
    actorUserId: string;
    actorType: ComplaintActorType;
    actionType: string;
    visibility: ComplaintVisibility;
    message: string;
    metadata?: Prisma.InputJsonObject;
  }
) {
  return tx.complaintActivity.create({
    data: {
      complaintId: params.complaintId,
      actorUserId: params.actorUserId,
      actorType: params.actorType,
      actionType: params.actionType,
      visibility: params.visibility,
      message: params.message,
      metadata: params.metadata ?? undefined,
    },
    select: {
      id: true,
      complaintId: true,
      actorType: true,
      actionType: true,
      visibility: true,
      message: true,
      metadata: true,
      createdAt: true,
    },
  });
}

export function getAllowedVisibilitiesForActor(
  actorType: ComplaintActorType
): ComplaintVisibility[] {
  if (actorType === "ADMIN") {
    return [
      ComplaintVisibility.PUBLIC_CASE,
      ComplaintVisibility.CUSTOMER_ONLY,
      ComplaintVisibility.PROVIDER_ONLY,
      ComplaintVisibility.ADMIN_ONLY,
    ];
  }
  if (actorType === "CUSTOMER") {
    return [ComplaintVisibility.PUBLIC_CASE, ComplaintVisibility.CUSTOMER_ONLY];
  }
  return [ComplaintVisibility.PUBLIC_CASE, ComplaintVisibility.PROVIDER_ONLY];
}
