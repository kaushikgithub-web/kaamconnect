import { env } from "../../config/env";
import { AppError } from "../../types";
import { PaymentGatewayAdapter } from "./payment-gateway.interface";
import { mockPaymentGatewayAdapter } from "./mock-payment-gateway.adapter";

export * from "./payment-gateway.interface";
export * from "./mock-payment-gateway.adapter";

/**
 * Resolves the configured PaymentGatewayAdapter.
 * Fails closed in production if mock gateway is configured or live Razorpay integration is requested.
 */
export function getPaymentGatewayAdapter(providerOverride?: string): PaymentGatewayAdapter {
  const isProd = process.env.NODE_ENV === "production" || env.NODE_ENV === "production";
  const configured = (
    providerOverride ||
    process.env.PAYMENT_GATEWAY_PROVIDER ||
    env.PAYMENT_GATEWAY_PROVIDER
  )
    .trim()
    .toLowerCase();

  if (isProd && (configured === "mock" || !configured)) {
    throw new Error(
      "[SecurityFatal] MockPaymentGatewayAdapter is strictly forbidden in production. Configure a live payment gateway adapter."
    );
  }

  switch (configured) {
    case "mock":
      return mockPaymentGatewayAdapter;
    case "razorpay":
      throw new AppError(
        "Razorpay live adapter is not enabled in Batch 2D-H; deferred to dedicated production gateway batch.",
        501,
        "GATEWAY_ADAPTER_NOT_IMPLEMENTED"
      );
    default:
      throw new AppError(
        `Unsupported payment gateway provider: ${configured}`,
        400,
        "UNSUPPORTED_GATEWAY_PROVIDER"
      );
  }
}
