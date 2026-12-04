import { app } from "./app";
import { env } from "./config/env";
import { logger } from "./config/logger";
import { notificationWorkerService } from "./services/notifications";
import { quotationExpirySchedulerService } from "./services/quotation-expiry-scheduler.service";

const server = app.listen(env.PORT, () => {
  logger.info(
    {
      port: env.PORT,
      env: env.NODE_ENV,
      prefix: env.API_PREFIX,
      frontendUrl: env.FRONTEND_URL,
    },
    `🚀 KaamConnect API server listening on http://localhost:${env.PORT}`
  );
  logger.info(
    `⚡ Health checks: http://localhost:${env.PORT}/health and http://localhost:${env.PORT}${env.API_PREFIX}/health`
  );
  notificationWorkerService.startBackgroundLoop();
  quotationExpirySchedulerService.startBackgroundLoop();
});

// -------------------------------------------------------------
// Graceful Server Shutdown Handlers
// -------------------------------------------------------------

let isShuttingDown = false;

async function gracefulShutdown(signal: string): Promise<void> {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  logger.info(`[Shutdown] Received ${signal}. Starting graceful termination...`);

  // Force shutdown after timeout if connections or drain hang
  const forceTimer = setTimeout(() => {
    logger.error("[Shutdown] Forceful termination triggered after 10s timeout.");
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  try {
    const [workerDrain, expiryDrain] = await Promise.all([
      notificationWorkerService.stopBackgroundLoop(5_000),
      quotationExpirySchedulerService.stopBackgroundLoop(5_000),
    ]);
    logger.info(
      { workerDrain, expiryDrain },
      "[Shutdown] Background worker and expiry scheduler drain completed."
    );
  } catch (err) {
    logger.error({ err }, "[Shutdown] Error draining background workers");
  }

  server.close((err) => {
    clearTimeout(forceTimer);
    if (err) {
      logger.error({ err }, "[Shutdown] Error during server termination");
      process.exit(1);
    }
    logger.info("[Shutdown] All connections successfully terminated. Server stopped.");
    process.exit(0);
  });
}

process.on("SIGTERM", () => {
  void gracefulShutdown("SIGTERM");
});
process.on("SIGINT", () => {
  void gracefulShutdown("SIGINT");
});

process.on("unhandledRejection", (reason: unknown) => {
  logger.fatal({ reason }, "[Fatal] Unhandled Promise Rejection detected.");
});

process.on("uncaughtException", (error: Error) => {
  logger.fatal({ error }, "[Fatal] Uncaught Exception detected. Shutting down.");
  void gracefulShutdown("uncaughtException");
});

export default server;
