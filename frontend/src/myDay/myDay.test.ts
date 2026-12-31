import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nothingLeft, withMore, withoutTask } from "./dayState.ts";
import type { MyDay, MyDayTask } from "../types/myDayTypes.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const task = (id: number) => ({ id }) as MyDayTask;
const page = (ids: number[], total = ids.length, nextCursor: string | null = null) => ({ tasks: ids.map(task), total, nextCursor });
const day = (): MyDay => ({
  date: "2026-01-02",
  overdue: page([1]),
  today: page([]),
  doing: page([2, 3], 5, "c"),
  reminders: [{ id: 9, isRead: false, createdAt: "", task: task(1) }],
});

test("a completed task leaves its section, its total and the reminders", () => {
  const next = withoutTask(day(), 1);
  assert.deepEqual([next.overdue.tasks, next.overdue.total, next.reminders], [[], 0, []]);
  assert.deepEqual(next.doing, day().doing);
  assert.equal(withoutTask(day(), 77).doing.total, 5);
  assert.equal(nothingLeft(next), false);
  assert.equal(nothingLeft({ ...next, doing: page([]) }), true);
});

test("the next page repeats no task", () => {
  const next = withMore(day(), "doing", page([3, 4, 5], 5));
  assert.deepEqual([next.doing.tasks.map((t) => t.id), next.doing.nextCursor, next.doing.total], [[2, 3, 4, 5], null, 5]);
});

test("every text of the page is in English, French and Arabic", () => {
  const source = read("./MyDayPage.tsx");
  const keys = [...source.matchAll(/tr\("((?:[^"\\]|\\.)+)"/g), ...source.matchAll(/(?:title|empty): "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(keys.length >= 18, String(keys.length));
  const en = JSON.parse(read("../locales/en.json"));
  for (const lang of ["fr", "ar"]) {
    const catalog = JSON.parse(read(`../locales/${lang}.json`));
    for (const key of keys) {
      assert.equal(en[key], key, `en: ${key}`);
      assert.ok(catalog[key] && catalog[key] !== key, `${lang}: ${key}`);
      assert.deepEqual(catalog[key].match(/\{\w+\}/g), key.match(/\{\w+\}/g), `${lang}: ${key}`);
    }
  }
});
