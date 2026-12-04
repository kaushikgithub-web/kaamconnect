import { Request, Response, NextFunction } from "express";
import { paymentWebhookService } from "../services/payment-lifecycle.service";
import { sendSuccess } from "../utils/response";

export class PaymentWebhookController {
  public async handlePaymentWebhook(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const rawBody =
        (req as Request & { rawBody?: Buffer }).rawBody ?? JSON.stringify(req.body ?? {});

      const result = await paymentWebhookService.processWebhook(
        req.params.provider,
        rawBody,
        req.headers as Record<string, string | string[] | undefined>
      );

      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  }
}

export const paymentWebhookController = new PaymentWebhookController();
