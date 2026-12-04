import { SmsProvider, SendOtpPayload, SendOtpResult } from "./sms.interface";
import { OtpPurpose } from "@prisma/client";

interface SentRecord {
  phone: string;
  otp: string;
  purpose: OtpPurpose;
  sentAt: Date;
}

export class MockSmsProvider implements SmsProvider {
  public readonly name = "mock";
  private sentRecords: SentRecord[] = [];

  constructor() {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "[SecurityFatal] MockSmsProvider cannot be initialized in a production environment. A compliant telecom SMS provider (e.g. Fast2SMS / MSG91 / Twilio) must be configured."
      );
    }
  }

  async sendOtp(payload: SendOtpPayload): Promise<SendOtpResult> {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "[SecurityFatal] MockSmsProvider cannot send OTPs in production."
      );
    }

    const record: SentRecord = {
      phone: payload.phone.replace(/\D/g, ""),
      otp: payload.otp,
      purpose: payload.purpose,
      sentAt: new Date(),
    };

    // Keep up to 100 recent test records
    this.sentRecords.push(record);
    if (this.sentRecords.length > 100) {
      this.sentRecords.shift();
    }

    // NOTE: Plaintext OTP is intentionally NOT logged to console, Pino, or any
    // output stream. Test code may inspect the in-memory sentRecords via
    // getLatestOtp(), which is guarded against production use.

    return {
      success: true,
      messageId: `mock-sms-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
    };
  }

  /**
   * Test-only utility to inspect the most recently dispatched OTP for a phone number.
   * Throws in production environment.
   */
  getLatestOtp(phone: string, purpose?: OtpPurpose): string | null {
    if (process.env.NODE_ENV === "production") {
      throw new Error("[SecurityFatal] Test OTP inspection is prohibited in production.");
    }
    const cleanPhone = phone.replace(/\D/g, "");
    const matching = this.sentRecords
      .filter((r) => r.phone === cleanPhone && (!purpose || r.purpose === purpose))
      .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime());

    return matching.length > 0 ? matching[0].otp : null;
  }

  /**
   * Test-only utility to clear history.
   */
  clearSentRecords(): void {
    if (process.env.NODE_ENV === "production") {
      throw new Error("[SecurityFatal] clearSentRecords is prohibited in production.");
    }
    this.sentRecords = [];
  }
}

export const mockSmsProvider = new MockSmsProvider();
