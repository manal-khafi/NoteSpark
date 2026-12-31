import type { TaskColumn, TaskItem } from "../types/taskTypes";

// The order inside a column, the same as the server's: To do and Doing by due date (tasks without
// one last), then oldest first; Done by most recently completed.
type Sortable = Pick<TaskItem, "id" | "dueDate" | "completedAt">;

export function compareTasks(column: TaskColumn, a: Sortable, b: Sortable): number {
  if (column === "done") {
    const [x, y] = [a.completedAt ?? "", b.completedAt ?? ""];
    return x === y ? b.id - a.id : x < y ? 1 : -1;
  }
  if (a.dueDate === b.dueDate) return a.id - b.id;
  if (a.dueDate === null || b.dueDate === null) return a.dueDate === null ? 1 : -1;
  return a.dueDate < b.dueDate ? -1 : 1;
}

// The column's tasks with this one in its place (and only once).
export const placeTask = <T extends Sortable>(column: TaskColumn, tasks: T[], task: T): T[] =>
  [...tasks.filter((t) => t.id !== task.id), task].sort((a, b) => compareTasks(column, a, b));
