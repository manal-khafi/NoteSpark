import type { TaskItem } from "./taskTypes";

// "My day", from /api/my-day: my tasks of all my workspaces. See backend/MY_DAY.md.
export const MY_DAY_SECTIONS = ["overdue", "today", "doing"] as const;
export type MyDaySection = (typeof MY_DAY_SECTIONS)[number];
export type MyDayTask = TaskItem & { workspace: { id: number; name: string; personal: boolean } };
export type MyDayPage = { tasks: MyDayTask[]; nextCursor: string | null; total: number };
export type MyDayReminder = { id: number; isRead: boolean; createdAt: string; task: MyDayTask };
export type MyDay = Record<MyDaySection, MyDayPage> & { date: string; reminders: MyDayReminder[] };
