import "dotenv/config";
import { productionConfigProblems } from "./config/productionChecks";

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
  let ai = "not configured";
  if (process.env.AI_SERVICE_URL?.trim()) {
    try {
      const headers: Record<string, string> = envConfig.aiService.token ? { Authorization: `Bearer ${envConfig.aiService.token}` } : {};
      const response = await fetch(`${envConfig.aiService.url}/health`, { headers, signal: AbortSignal.timeout(3_000) });
      ai = response.ok ? "reachable" : "not reachable";
    } catch {
      ai = "not reachable";
    }
  }
  console.log(
    `Features: Google sign-in ${envConfig.googleClientId ? "on" : "off"}; email ${envConfig.email.provider}; ` +
      `AI service ${ai}; trust proxy ${envConfig.trustProxy}; IP debug ${envConfig.ipDebug ? "ON" : "off"}.`,
  );
}

async function main() {
  checkProductionSettings();
  const { app } = await import("./app");
  const { prisma } = await import("./lib/prismaClient");
  const { createShutdown } = await import("./utils/shutdown");
  const { scheduleNotificationCleanup } = await import("./services/notificationService");
  const { scheduleAuditCleanup } = await import("./services/auditService");
  const { scheduleDueSoonReminders } = await import("./services/taskService");

  const timers = [
    // Deletes read notifications older than 90 days, now and then every 24 hours.
    scheduleNotificationCleanup(),
    // Deletes audit log entries older than 365 days, now and then every 24 hours.
    scheduleAuditCleanup(),
    // Reminds assignees of open tasks due today or tomorrow, now and then every hour.
    scheduleDueSoonReminders(),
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
