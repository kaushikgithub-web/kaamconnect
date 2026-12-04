import { env } from "../../config/env";
import { SmsProvider } from "./sms.interface";
import { mockSmsProvider } from "./mock.provider";

export * from "./sms.interface";
export * from "./mock.provider";

export function getSmsProvider(): SmsProvider {
  const isProd = process.env.NODE_ENV === "production" || env.NODE_ENV === "production";
  const provider = process.env.SMS_PROVIDER || env.SMS_PROVIDER;

  if (isProd && (provider === "mock" || !provider)) {
    throw new Error(
      "[SecurityFatal] MockSmsProvider is strictly forbidden in production. Set SMS_PROVIDER to a compliant telecom gateway."
    );
  }

  switch (provider) {
    case "mock":
    default:
      return mockSmsProvider;
  }
}
