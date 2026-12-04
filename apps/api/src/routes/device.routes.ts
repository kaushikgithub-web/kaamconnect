import { Router } from "express";
import rateLimit from "express-rate-limit";
import { authenticate, requireActiveAccount } from "../middleware/auth.middleware";
import { notificationController } from "../controllers/notification.controller";
import { sendError } from "../utils/response";

export const deviceRouter = Router();

const isTest = process.env.NODE_ENV === "test";

const deviceRegistrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 1000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    sendError(
      res,
      "TOO_MANY_REQUESTS",
      "Too many push device registration attempts. Please try again later.",
      429
    );
  },
});

deviceRouter.use(authenticate, requireActiveAccount);

deviceRouter.post("/register", deviceRegistrationLimiter, (req, res, next) =>
  notificationController.registerDevice(req, res, next)
);

deviceRouter.get("/", (req, res, next) =>
  notificationController.listDevices(req, res, next)
);

deviceRouter.delete("/:deviceId", (req, res, next) =>
  notificationController.revokeDevice(req, res, next)
);

