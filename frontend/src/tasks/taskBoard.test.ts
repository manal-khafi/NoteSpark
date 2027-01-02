import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { placeTask } from "./boardOrder.ts";
import { withSeries } from "./series.ts";
import { TASK_COLUMN_LABELS, TASK_PRIORITY_LABELS, TASK_REPEAT_LABELS, TASK_REPEAT_OPTIONS, type SeriesChange, type TaskItem, type TaskPriority } from "../types/taskTypes.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const task = (id: number, dueDate: string | null, completedAt: string | null = null, priority: TaskPriority | null = null) => ({ id, dueDate, completedAt, priority });

test("a card lands where the server would put it", () => {
  for (const column of ["todo", "doing"] as const) {
    const tasks = [task(5, "2026-01-01"), task(2, "2026-03-01"), task(1, null), task(9, null)];
    const ids = (dueDate: string | null) => placeTask(column, tasks, task(4, dueDate)).map((t) => t.id);
    assert.deepEqual(ids("2026-02-01"), [5, 4, 2, 1, 9]);
    assert.deepEqual(ids("2026-03-01"), [5, 2, 4, 1, 9]);
    assert.deepEqual(ids(null), [5, 2, 1, 4, 9]);
  }
  const done = [task(3, null, "2026-05-02T00:00:00.000Z"), task(8, "2026-01-01", "2026-05-01T00:00:00.000Z")];
  assert.deepEqual(placeTask("done", done, task(1, null, "2026-06-01T00:00:00.000Z")).map((t) => t.id), [1, 3, 8]);
  assert.deepEqual(placeTask("done", done, done[1]).map((t) => t.id), [3, 8]);
});

test("the same due date goes by priority; the date comes first, and Done ignores it", () => {
  const on = (id: number, dueDate: string | null, priority: TaskPriority | null) => task(id, dueDate, null, priority);
  for (const column of ["todo", "doing"] as const)
    for (const day of ["2026-03-01", null]) {
      const tasks = [on(1, day, null), on(2, day, "low"), on(3, day, "high"), on(4, day, "high")];
      assert.deepEqual(placeTask(column, tasks, on(5, day, "medium")).map((t) => t.id), [3, 4, 5, 2, 1]);
      assert.equal(placeTask(column, tasks, on(9, "2026-02-01", null))[0].id, 9);
    }
  const done = [task(1, null, "2026-05-02T00:00:00.000Z")];
  assert.deepEqual(placeTask("done", done, task(2, null, "2026-05-01T00:00:00.000Z", "high")).map((t) => t.id), [1, 2]);
});

test("every board text is in English, French and Arabic", () => {
  const keys = [read("./TaskBoard.tsx"), read("./Checklist.tsx")].flatMap((file) => [...file.matchAll(/tr\("((?:[^"\\]|\\.)+)"/g)].map((m) => m[1]));
  assert.ok(keys.length >= 8, String(keys.length));
  const en = JSON.parse(read("../locales/en.json"));
  for (const lang of ["fr", "ar"]) {
    const catalog = JSON.parse(read(`../locales/${lang}.json`));
    for (const key of [...keys, ...Object.values(TASK_COLUMN_LABELS), ...Object.values(TASK_PRIORITY_LABELS), "Priority", "No priority", "Any priority", "High priority task due soon", "Subtasks: {done} of {total} done", "Subtasks deleted with it: {p0}", "That subtask was just deleted. The checklist is up to date now.", "Use between 1 and 200 characters for a subtask.", "List", "Board", "View", "Column"]) {
      assert.equal(en[key], key, `en: ${key}`);
      assert.ok(catalog[key] && catalog[key] !== key, `${lang}: ${key}`);
      assert.deepEqual(catalog[key].match(/\{\w+\}/g)?.sort(), key.match(/\{\w+\}/g)?.sort(), `${lang}: ${key}`);
    }
  }
});

test("a list after completing or reopening a repeating task", () => {
  const list = [1, 2, 3].map((id) => ({ id }) as TaskItem);
  const ids = (changed: number, series: object | null) => withSeries(list, changed, series as SeriesChange | null).map((t) => t.id);
  assert.deepEqual(ids(2, { event: "created", task: { id: 9 } }), [1, 2, 9, 3]);
  // Already there (the list was loaded again meanwhile): once.
  assert.deepEqual(ids(1, { event: "created", task: { id: 3 } }), [1, 3, 2]);
  assert.deepEqual(ids(7, { event: "created", task: { id: 9 } }), [1, 2, 3, 9]);
  assert.deepEqual(ids(1, { event: "removed", task: { id: 2 } }), [1, 3]);
  assert.deepEqual(ids(1, { event: "kept", task: { id: 2 } }), [1, 2, 3]);
  assert.deepEqual(ids(1, null), [1, 2, 3]);
});

test("every repeat word is translated", () => {
  const own = [...read("./taskUi.tsx").matchAll(/"((?:Next task created|The next task|Completing this task|Choose a due date|In shorter|It repeats|Does not repeat)[^"]*)"/g)].map((m) => m[1]);
  assert.equal(own.length, 8);
  for (const language of ["en", "fr", "ar"]) {
    const words = JSON.parse(read(`../locales/${language}.json`));
    for (const key of [...Object.values(TASK_REPEAT_LABELS), ...Object.values(TASK_REPEAT_OPTIONS), ...own]) assert.ok(words[key], `${language}: ${key}`);
  }
});
