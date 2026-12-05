import "dotenv/config";

async function main() {
  const { app } = await import("./app");
  // Deletes read notifications older than 90 days, now and then every 24 hours.
  const { scheduleNotificationCleanup } = await import("./services/notificationService");
  scheduleNotificationCleanup();
  // Deletes audit log entries older than 365 days, now and then every 24 hours.
  const { scheduleAuditCleanup } = await import("./services/auditService");
  scheduleAuditCleanup();
  // Reminds assignees of open tasks due today or tomorrow, now and then every hour.
  const { scheduleDueSoonReminders } = await import("./services/taskService");
  scheduleDueSoonReminders();
  const port = Number(process.env.PORT) || 4000;
  app.listen(port, () => console.log(`API on http://localhost:${port}`));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "The API could not start.");
  process.exit(1);
});
