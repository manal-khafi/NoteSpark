import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import {
  MY_DAY_PAGE,
  MY_DAY_REMINDERS,
  MY_DAY_REMINDER_DAYS,
  type MyDay,
  type MyDayPage,
  type MyDayReminder,
  type MyDaySection,
} from "../types/myDayTypes";
import { type NamedAccess, loadAllAccesses } from "./accessService";
import { dayDate, listMyTasksAcross, myTasksById, resolveToday } from "./taskService";

// "My day": the caller's overdue tasks, tasks due today, other tasks in Doing, and recent due-soon
// reminders, in every workspace they are a member of now. Which tasks are theirs is myTasksWhere
// (as on the dashboard), always inside readableTasksWhere. Read-only: nothing is marked as read.
// Nothing here logs titles or names. See backend/MY_DAY.md.

// Each open task is in one section only: overdue first, then due today, then Doing.
function sectionWhere(section: MyDaySection, today: string): Prisma.TaskWhereInput {
  const day = dayDate(today);
  if (section === "overdue") return { status: "open", dueDate: { lt: day } };
  if (section === "today") return { status: "open", dueDate: day };
  return { status: "open", startedAt: { not: null }, OR: [{ dueDate: null }, { dueDate: { gt: day } }] };
}

const readSection = (accesses: NamedAccess[], section: MyDaySection, today: string, cursor: string | null) =>
  listMyTasksAcross(accesses, sectionWhere(section, today), today, MY_DAY_PAGE, cursor);

// The latest reminder of each task, while it is still true: the task is open, still the caller's,
// and due on the date the reminder was about.
async function recentReminders(userId: number, accesses: NamedAccess[], today: string, now: Date): Promise<MyDayReminder[]> {
  const rows = await prisma.notification.findMany({
    where: {
      userId,
      title: "TASK_DUE_SOON",
      createdAt: { gte: new Date(now.getTime() - MY_DAY_REMINDER_DAYS * 24 * 60 * 60 * 1000) },
      task: { is: { status: "open", assignedToId: userId } },
    },
    orderBy: { id: "desc" },
    take: 200,
    select: { id: true, isRead: true, createdAt: true, taskId: true, message: true },
  });
  const tasks = await myTasksById(accesses, rows.map((row) => row.taskId!), today);
  const reminders: MyDayReminder[] = [];
  for (const row of rows) {
    const task = tasks.get(row.taskId!);
    if (!task || reminders.some((r) => r.task.id === task.id) || dueDateOf(row.message) !== task.dueDate) continue;
    reminders.push({ id: row.id, isRead: row.isRead, createdAt: row.createdAt, task });
    if (reminders.length === MY_DAY_REMINDERS) break;
  }
  return reminders;
}

function dueDateOf(message: string): unknown {
  try {
    return (JSON.parse(message) as { dueDate?: unknown } | null)?.dueDate;
  } catch {
    return undefined;
  }
}

export async function getMyDay(userId: number, clientToday?: string, now = new Date()): Promise<MyDay> {
  const today = resolveToday(clientToday, now);
  const accesses = await loadAllAccesses(userId);
  const [overdue, dueToday, doing, reminders] = await Promise.all([
    readSection(accesses, "overdue", today, null),
    readSection(accesses, "today", today, null),
    readSection(accesses, "doing", today, null),
    recentReminders(userId, accesses, today, now),
  ]);
  return { date: today, overdue, today: dueToday, doing, reminders };
}

export async function getMyDaySection(userId: number, section: MyDaySection, clientToday: string | undefined, cursor: string): Promise<MyDayPage> {
  const today = resolveToday(clientToday);
  return readSection(await loadAllAccesses(userId), section, today, cursor);
}
