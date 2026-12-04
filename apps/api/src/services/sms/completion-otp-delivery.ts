import { env } from "../../config/env";

export interface SendCompletionOtpPayload {
  bookingId: string;
  challengeId: string;
  phone: string;
  otp: string;
}

export interface SendCompletionOtpResult {
  success: boolean;
  messageId?: string;
}

interface SentCompletionOtpRecord {
  bookingId: string;
  challengeId: string;
  phone: string;
  otp: string;
  sentAt: Date;
}

export interface CompletionOtpDeliveryProvider {
  readonly name: string;
  sendCompletionOtp(payload: SendCompletionOtpPayload): Promise<SendCompletionOtpResult>;
}

class MockCompletionOtpDeliveryProvider implements CompletionOtpDeliveryProvider {
  public readonly name = "mock";
  private records: SentCompletionOtpRecord[] = [];

  private assertNotProduction(): void {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "[SecurityFatal] MockCompletionOtpDeliveryProvider is strictly forbidden in production."
      );
    }
  }

  async sendCompletionOtp(payload: SendCompletionOtpPayload): Promise<SendCompletionOtpResult> {
    this.assertNotProduction();

    this.records.push({
      bookingId: payload.bookingId,
      challengeId: payload.challengeId,
      phone: payload.phone.replace(/\D/g, ""),
      otp: payload.otp,
      sentAt: new Date(),
    });

    if (this.records.length > 100) {
      this.records.shift();
    }

    return {
      success: true,
      messageId: `mock-completion-otp-${Date.now()}`,
    };
  }

  /**
   * Test-only helper to inspect the latest completion OTP sent for a booking.
   * Throws unconditionally in production.
   */
  public getLatestOtpForBooking(bookingId: string): string | null {
    this.assertNotProduction();
    const matches = this.records
      .filter((r) => r.bookingId === bookingId)
      .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime());
    return matches.length > 0 ? matches[0].otp : null;
  }

  public clear(): void {
    this.assertNotProduction();
    this.records = [];
  }
}

export const mockCompletionOtpDeliveryProvider = new MockCompletionOtpDeliveryProvider();

export function getCompletionOtpDeliveryProvider(): CompletionOtpDeliveryProvider {
  const isProd = process.env.NODE_ENV === "production" || env.NODE_ENV === "production";
  const provider = process.env.SMS_PROVIDER || env.SMS_PROVIDER;

  if (isProd && (provider === "mock" || !provider)) {
    throw new Error(
      "[SecurityFatal] Mock completion OTP delivery adapter is forbidden in production."
    );
  }

  // Only mock adapter is implemented in this batch; live SMS gateway integration is out of scope.
  if (provider !== "mock") {
    throw new Error(
      `[ConfigurationError] SMS_PROVIDER=${provider} gateway integration is not enabled in this batch.`
    );
  }

  return mockCompletionOtpDeliveryProvider;
}
