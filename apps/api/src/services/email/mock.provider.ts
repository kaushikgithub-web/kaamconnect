import crypto from "crypto";
import { EmailProvider, SendAdminInvitationPayload, SendEmailResult } from "./email.interface";

export interface MockSentInvitation extends SendAdminInvitationPayload {
  messageId: string;
  sentAt: Date;
}

export class MockEmailProvider implements EmailProvider {
  public readonly name = "mock";
  private readonly sentInvitations: MockSentInvitation[] = [];

  async sendAdminInvitation(payload: SendAdminInvitationPayload): Promise<SendEmailResult> {
    const messageId = `mock-email-${crypto.randomUUID()}`;
    this.sentInvitations.push({
      ...payload,
      messageId,
      sentAt: new Date(),
    });

    return {
      success: true,
      messageId,
    };
  }

  public getSentInvitations(): MockSentInvitation[] {
    return [...this.sentInvitations];
  }

  public getLatestForEmail(email: string): MockSentInvitation | undefined {
    const normalized = email.trim().toLowerCase();
    for (let i = this.sentInvitations.length - 1; i >= 0; i--) {
      if (this.sentInvitations[i].email.trim().toLowerCase() === normalized) {
        return this.sentInvitations[i];
      }
    }
    return undefined;
  }

  public clear(): void {
    this.sentInvitations.length = 0;
  }
}

export const mockEmailProvider = new MockEmailProvider();
