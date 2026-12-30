// For testing the 7-day two-factor reset by hand: pretends that this many days have passed for
// one account, then sends any reminder that is due. Local database only.
//   npx tsx scripts/skipResetDays.ts person@example.test 4
import "dotenv/config";
import { prisma } from "../src/lib/prismaClient";
import { resetStatus } from "../src/services/twoFactorResetState";
import { sendResetReminders } from "../src/services/twoFactorResetService";

async function main() {
  const { hostname } = new URL(process.env.DATABASE_URL ?? "");
  if (process.env.NODE_ENV === "production" || !["db", "localhost", "127.0.0.1"].includes(hostname)) {
    throw new Error("Only for the local database.");
  }
  const [email, days] = [process.argv[2]?.toLowerCase(), Number(process.argv[3])];
  if (!email || !(days > 0 && days <= 30)) throw new Error("Usage: npx tsx scripts/skipResetDays.ts <email> <days>");
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, twoFactorReset: true } });
  const row = user?.twoFactorReset;
  if (!user || !row) throw new Error("This account has no reset request.");
  const earlier = (date: Date | null) => date && new Date(date.getTime() - days * 24 * 60 * 60 * 1000);
  await prisma.twoFactorReset.update({
    where: { userId: user.id },
    data: {
      linkExpiresAt: earlier(row.linkExpiresAt),
      linksWindowStart: earlier(row.linksWindowStart),
      lastLinkSentAt: earlier(row.lastLinkSentAt),
      startedAt: earlier(row.startedAt),
      availableAt: earlier(row.availableAt),
      halfwayReminderSentAt: earlier(row.halfwayReminderSentAt),
      finalReminderSentAt: earlier(row.finalReminderSentAt),
    },
  });
  await sendResetReminders([user.id]);
  const now = await prisma.twoFactorReset.findUniqueOrThrow({ where: { userId: user.id } });
  const status = resetStatus(now);
  console.log(`Skipped ${days} day(s). Reset: ${status.state}${status.state === "none" ? "" : `, usable from ${status.availableAt.toISOString()}`}.`);
  console.log(`Reminders sent: halfway ${now.halfwayReminderSentAt ? "yes" : "no"}, last ${now.finalReminderSentAt ? "yes" : "no"}.`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Failed.");
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
