import { env } from "../../config/env";
import { EmailProvider } from "./email.interface";
import { mockEmailProvider } from "./mock.provider";

export function getEmailProvider(): EmailProvider {
  switch (env.EMAIL_PROVIDER) {
    case "mock":
    default:
      return mockEmailProvider;
  }
}

export * from "./email.interface";
export { mockEmailProvider } from "./mock.provider";
