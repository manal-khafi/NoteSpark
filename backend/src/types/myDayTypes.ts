import type { TaskListItem } from "./taskTypes";

// "My day": the caller's tasks of all their workspaces (backend/MY_DAY.md).
export const MY_DAY_SECTIONS = ["overdue", "today", "doing"] as const;
export type MyDaySection = (typeof MY_DAY_SECTIONS)[number];

export const MY_DAY_PAGE = 20;
export const MY_DAY_REMINDERS = 10;
export const MY_DAY_REMINDER_DAYS = 7;

export type MyDayTask = TaskListItem & { workspace: { id: number; name: string; personal: boolean } };
export type MyDayPage = { tasks: MyDayTask[]; nextCursor: string | null; total: number };
export type MyDayReminder = { id: number; isRead: boolean; createdAt: Date; task: MyDayTask };
export type MyDay = Record<MyDaySection, MyDayPage> & { date: string; reminders: MyDayReminder[] };
