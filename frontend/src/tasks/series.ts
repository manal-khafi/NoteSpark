import type { NoteTask, SeriesChange, TaskItem } from "../types/taskTypes";

// A list of tasks after completing or reopening a repeating one: the next task comes right after
// the one that was completed, or goes. No React import, so `node --test` can load it.
export function withSeries<T extends TaskItem>(tasks: T[], changedId: number, series: SeriesChange | null | undefined): (T | NoteTask)[] {
  if (!series || series.event === "kept") return tasks;
  const others = tasks.filter((task) => task.id !== series.task.id);
  if (series.event === "removed") return others;
  const at = others.findIndex((task) => task.id === changedId);
  return at < 0 ? [...others, series.task] : [...others.slice(0, at + 1), series.task, ...others.slice(at + 1)];
}
