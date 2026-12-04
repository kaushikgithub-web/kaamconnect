import { OtpPurpose } from "@prisma/client";

export interface SendOtpPayload {
  phone: string;
  otp: string;
  purpose: OtpPurpose;
}

export interface SendOtpResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

export interface SmsProvider {
  name: string;
  sendOtp(payload: SendOtpPayload): Promise<SendOtpResult>;
}
