import { Router } from "express";
import { paymentWebhookController } from "../controllers/payment-webhook.controller";

export const webhookRouter = Router();

// Gateway payment webhooks authenticate strictly via cryptographic signature over raw body
webhookRouter.post("/payments/:provider", (req, res, next) =>
  paymentWebhookController.handlePaymentWebhook(req, res, next)
);
