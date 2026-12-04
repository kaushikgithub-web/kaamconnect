import { AdminRole } from "@prisma/client";

export interface SendAdminInvitationPayload {
  email: string;
  fullName: string;
  assignedRole: AdminRole;
  department: string;
  invitationToken: string;
  invitationUrl: string;
  expiresAt: Date;
  idempotencyKey?: string;
}

export interface SendEmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

export interface EmailProvider {
  name: string;
  sendAdminInvitation(payload: SendAdminInvitationPayload): Promise<SendEmailResult>;
}
