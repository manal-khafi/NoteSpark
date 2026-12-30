import "dotenv/config";
import { productionConfigProblems } from "./config/productionChecks";
import { parseTwoFactorKey } from "./config/twoFactorKey";

// A production server refuses to start with unsafe or missing settings (see DEPLOYMENT.md).
// Checked before anything else loads; the messages name the variables, never their values.
function checkProductionSettings(): void {
  if (process.env.NODE_ENV !== "production") return;
  const problems = productionConfigProblems(process.env);
  if (!problems.length) return;
  console.error("The API will not start in production with these settings:");
  for (const problem of problems) console.error(`- ${problem}`);
  process.exit(1);
}

// One line about the optional features, without any value.
async function reportFeatures(): Promise<void> {
  const { envConfig } = await import("./config/envConfig");
  const { diagnoseAiService } = await import("./services/aiService");
  const { twoFactorKeyWarning } = await import("./services/twoFactorService");
  const keyWarning = await twoFactorKeyWarning().catch(() => null);
  if (keyWarning) console.warn(`WARNING: ${keyWarning}`);
  const ai = await diagnoseAiService().catch(() => null);
  const aiText = !ai || !ai.configured
    ? "not configured"
    : !ai.reachable
      ? "not reachable"
      : `reachable, token ${ai.authOk === true ? "accepted" : ai.authOk === false ? "REJECTED" : "not checked"}, mode ${ai.mode}`;
  console.log(
    `Features: Google sign-in ${envConfig.googleClientId ? "on" : "off"}; email ${envConfig.email.provider}; ` +
      `AI service ${aiText}; trust proxy ${envConfig.trustProxy}; proxy secret ${envConfig.proxySecret ? "on" : "off"}; two-factor ${envConfig.twoFactorKey ? "on" : "off"}; IP debug ${envConfig.ipDebug ? "ON" : "off"}.`,
  );
}

async function main() {
  checkProductionSettings();
  // A malformed key stops the server here; the message never contains it.
  parseTwoFactorKey(process.env.TWO_FACTOR_KEY);
  const { app } = await import("./app");
  const { prisma } = await import("./lib/prismaClient");
  const { createShutdown } = await import("./utils/shutdown");
  const { scheduleNotificationCleanup } = await import("./services/notificationService");
  const { scheduleAuditCleanup } = await import("./services/auditService");
  const { scheduleLeftoverCleanup } = await import("./services/accountDeletionService");
  const { scheduleResetReminders } = await import("./services/twoFactorResetService");
  const { scheduleDueSoonReminders } = await import("./services/taskService");

  const timers = [
    // Deletes read notifications older than 90 days, now and then every 24 hours.
    scheduleNotificationCleanup(),
    // Deletes audit log entries older than 365 days, now and then every 24 hours.
    scheduleAuditCleanup(),
    // Reminds assignees of open tasks due today or tomorrow, now and then every hour.
    scheduleDueSoonReminders(),
    // Deletes what deleted accounts left behind once nobody can read it, now and then every 24 hours.
    scheduleLeftoverCleanup(),
    // Reminds people of a running two-factor reset, now and then every hour.
    scheduleResetReminders(),
  ];

  const port = Number(process.env.PORT) || 4000;
  const server = app.listen(port, () => {
    console.log(`API listening on port ${port}`);
    void reportFeatures();
  });

  const shutdown = createShutdown({ server, timers, disconnect: () => prisma.$disconnect(), exit: (code) => process.exit(code) });
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "The API could not start.");
  process.exit(1);
});
