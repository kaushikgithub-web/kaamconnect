import { Router } from "express";
import { healthRouter } from "./health.routes";
import { authRouter } from "./auth.routes";
import { customerRouter } from "./customer.routes";
import { providerRouter } from "./provider.routes";
import { neonRouter } from "./neon.routes";
import { adminRouter } from "./admin.routes";
import { webhookRouter } from "./webhook.routes";
import { deviceRouter } from "./device.routes";
import { discoveryRouter } from "./discovery.routes";

export const v1Router = Router();

// Version 1 API Routes
v1Router.use("/health", healthRouter);
v1Router.use("/auth", authRouter);
v1Router.use("/customers", customerRouter);
v1Router.use("/providers", providerRouter);
v1Router.use("/devices", deviceRouter);
v1Router.use("/neon", neonRouter);
v1Router.use("/admin", adminRouter);
v1Router.use("/webhooks", webhookRouter);
v1Router.use("/", discoveryRouter);
