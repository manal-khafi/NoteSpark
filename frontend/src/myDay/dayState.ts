import { MY_DAY_SECTIONS, type MyDay, type MyDayPage, type MyDaySection } from "../types/myDayTypes.ts";

// A completed task leaves its section and the reminders at once.
export function withoutTask(day: MyDay, taskId: number): MyDay {
  const next = { ...day, reminders: day.reminders.filter((r) => r.task.id !== taskId) };
  for (const section of MY_DAY_SECTIONS) {
    const page = day[section];
    const tasks = page.tasks.filter((t) => t.id !== taskId);
    if (tasks.length !== page.tasks.length) next[section] = { ...page, tasks, total: Math.max(0, page.total - 1) };
  }
  return next;
}

// The next page after the ones shown, without repeating a task.
export function withMore(day: MyDay, section: MyDaySection, page: MyDayPage): MyDay {
  const known = new Set(day[section].tasks.map((t) => t.id));
  return { ...day, [section]: { ...page, tasks: [...day[section].tasks, ...page.tasks.filter((t) => !known.has(t.id))] } };
}

export const nothingLeft = (day: MyDay) => MY_DAY_SECTIONS.every((section) => day[section].total === 0);
