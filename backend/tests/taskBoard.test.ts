import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prismaClient";
import { exportAccount } from "../src/services/accountExportService";
import { sendDueSoonReminders, utcToday } from "../src/services/taskService";
import { TASK_COLUMNS, type TaskColumn } from "../src/types/taskTypes";
import { call, createFixtures, type TestUser } from "./memberTestUtils";

// The board: every move between To do, Doing and Done, who can move, the order and pages of each
// column, and that Doing still counts as open everywhere.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("board-test");
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

async function setup() {
  const [owner, mate, reader] = await Promise.all(["Ada", "Mo", "Rae"].map((n) => fx.makeUser(n.toLowerCase(), { firstName: n })));
  const ws = await fx.makeWorkspace(owner.id);
  for (const u of [mate, reader]) await fx.addMember(ws.id, u.id);
  const team = await prisma.team.create({ data: { workspaceId: ws.id, name: "Team" } });
  await prisma.teamMember.createMany({ data: [owner, mate, reader].map((u) => ({ teamId: team.id, userId: u.id })) });
  const note = await prisma.note.create({
    data: { workspaceId: ws.id, userId: owner.id, teamId: team.id, visibility: "team", title: "Plan", rawContent: "-" },
  });
  return { owner, mate, reader, ws, note, base: `/api/workspaces/${ws.id}/tasks` };
}
const EARLIER = new Date("2026-01-02T03:04:05.000Z");
const stateOf: Record<TaskColumn, object> = {
  todo: {},
  doing: { startedAt: EARLIER },
  done: { status: "completed", completedAt: EARLIER },
};
type Scene = Awaited<ReturnType<typeof setup>>;
const make = (s: Scene, column: TaskColumn, extra: object = {}) =>
  prisma.task.create({
    data: {
      workspaceId: s.ws.id,
      createdById: s.owner.id,
      assignedToId: s.mate.id,
      title: "Task",
      ...stateOf[column],
      ...(column === "done" ? { completedById: s.owner.id } : {}),
      ...extra,
    },
  });
const row = (id: number) => prisma.task.findUniqueOrThrow({ where: { id } });
const recent = (date: Date | null) => date !== null && Math.abs(Date.now() - date.getTime()) < 60_000;

async function expectColumn(id: number, column: TaskColumn, by: number) {
  const task = await row(id);
  expect(task.status).toBe(column === "done" ? "completed" : "open");
  expect(column === "doing" ? recent(task.startedAt) : task.startedAt === null).toBe(true);
  expect(column === "done" ? recent(task.completedAt) : task.completedAt === null).toBe(true);
  expect(task.completedById).toBe(column === "done" ? by : null);
}

describe("moves", () => {
  const moves = TASK_COLUMNS.flatMap((from) => TASK_COLUMNS.filter((to) => to !== from).map((to) => [from, to] as const));
  it.each(moves)("%s to %s", async (from, to) => {
    const s = await setup();
    const task = await make(s, from);
    const res = await call(s.mate).patch(`${s.base}/${task.id}`, { column: to });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.task).toMatchObject({ column: to, status: to === "done" ? "completed" : "open" });
    await expectColumn(task.id, to, s.mate.id);
  });

  it.each(TASK_COLUMNS)("%s to itself changes neither date", async (column) => {
    const s = await setup();
    const task = await make(s, column);
    expect((await call(s.mate).patch(`${s.base}/${task.id}`, { column })).status).toBe(200);
    const after = await row(task.id);
    expect([after.startedAt, after.completedAt, after.completedById]).toEqual([task.startedAt, task.completedAt, task.completedById]);
  });

  it("the checkbox: completing clears the start, reopening goes to To do, never back to Doing", async () => {
    const s = await setup();
    for (const from of ["todo", "doing"] as const) {
      const task = await make(s, from);
      const done = await call(s.mate).post(`${s.base}/${task.id}/complete`);
      expect(done.body.task.column).toBe("done");
      await expectColumn(task.id, "done", s.mate.id);
      const reopened = await call(s.mate).post(`${s.base}/${task.id}/reopen`);
      expect(reopened.body.task.column).toBe("todo");
      await expectColumn(task.id, "todo", s.mate.id);
    }
    // Reopening a task that is already open leaves it in Doing.
    const doing = await make(s, "doing");
    expect((await call(s.mate).post(`${s.base}/${doing.id}/reopen`)).body.task.column).toBe("doing");
    expect((await row(doing.id)).startedAt).toEqual(EARLIER);
  });

  it("back and forth gives a new start each time, and other edits keep it", async () => {
    const s = await setup();
    const task = await make(s, "doing");
    await call(s.owner).patch(`${s.base}/${task.id}`, { title: "Renamed", dueDate: "2027-01-05", assignedToId: null });
    expect((await row(task.id)).startedAt).toEqual(EARLIER);
    for (const column of ["todo", "doing", "done", "doing"] as const) {
      await call(s.owner).patch(`${s.base}/${task.id}`, { column });
      await expectColumn(task.id, column, s.owner.id);
    }
  });

  it("a completed task is in Done even with a start date", async () => {
    const s = await setup();
    const task = await make(s, "done", { startedAt: EARLIER });
    expect((await call(s.owner).get(`${s.base}/${task.id}`)).body.task.column).toBe("done");
    expect((await call(s.owner).get(`${s.base}?column=doing`)).body.total).toBe(0);
  });

  it("refuses an unknown column, a start date, and column with status", async () => {
    const s = await setup();
    const task = await make(s, "todo");
    for (const body of [{ column: "later" }, { startedAt: new Date() }, { column: "done", status: "open" }]) {
      expect((await call(s.owner).patch(`${s.base}/${task.id}`, body)).status).toBe(400);
    }
    expect((await call(s.owner).get(`${s.base}?column=later`)).status).toBe(400);
  });
});

describe("who can move", () => {
  it("the creator and the assignee; readers can't, and others don't see the task", async () => {
    const s = await setup();
    const task = await make(s, "todo", { noteId: s.note.id });
    const outsider = await fx.makeUser("out");
    const move = (u: TestUser) => call(u).patch(`${s.base}/${task.id}`, { column: "doing" });
    expect((await move(s.reader)).body.code).toBe("TASK_STATUS_FORBIDDEN");
    expect((await call(s.reader).get(`${s.base}?column=todo`)).body.tasks[0].permissions.changeStatus).toBe(false);
    expect((await move(outsider)).status).toBe(404);
    expect((await row(task.id)).startedAt).toBeNull();
    expect((await move(s.mate)).status).toBe(200);
    const lone = await make(s, "todo");
    expect((await call(s.reader).get(`${s.base}?column=todo`)).body.tasks.map((t: { id: number }) => t.id)).not.toContain(lone.id);
  });

  it("only completing is recorded, and it removes the task's reminders", async () => {
    const s = await setup();
    const task = await make(s, "todo", { noteId: s.note.id, dueDate: new Date(`${utcToday()}T00:00:00Z`) });
    for (const column of ["doing", "todo", "doing"]) await call(s.owner).patch(`${s.base}/${task.id}`, { column });
    expect(await prisma.auditLog.count({ where: { workspaceId: s.ws.id } })).toBe(0);
    // Doing still gets its reminder; Done doesn't.
    const done = await make(s, "done", { dueDate: new Date(`${utcToday()}T00:00:00Z`) });
    expect(await sendDueSoonReminders(new Date(), [s.mate.id])).toBe(1);
    expect(await prisma.notification.count({ where: { taskId: task.id } })).toBe(1);
    expect(await prisma.notification.count({ where: { taskId: done.id } })).toBe(0);
    await call(s.owner).patch(`${s.base}/${task.id}`, { column: "done" });
    expect(await prisma.notification.count({ where: { taskId: task.id } })).toBe(0);
    expect((await prisma.auditLog.findMany({ where: { workspaceId: s.ws.id } })).map((a) => a.action)).toEqual(["TASK_COMPLETED"]);
  });
});

describe("columns", () => {
  const all = async (u: TestUser, url: string) => {
    const ids: number[] = [];
    let cursor: string | null = null;
    do {
      const page: { tasks: { id: number }[]; nextCursor: string | null } = (await call(u).get(`${url}&limit=2${cursor ? `&cursor=${cursor}` : ""}`)).body;
      ids.push(...page.tasks.map((t) => t.id));
      cursor = page.nextCursor;
    } while (cursor);
    return ids;
  };

  it.each(["todo", "doing"] as const)("%s: earliest due date first, then no date, oldest first, across pages", async (column) => {
    const s = await setup();
    const on = (day: string) => ({ dueDate: new Date(`${day}T00:00:00Z`) });
    const none1 = await make(s, column);
    const late = await make(s, column, on("2027-05-01"));
    const none2 = await make(s, column);
    const early = await make(s, column, on("2026-01-01"));
    const sameDay = await make(s, column, on("2027-05-01"));
    for (const other of TASK_COLUMNS.filter((c) => c !== column)) await make(s, other);
    expect(await all(s.owner, `${s.base}?column=${column}&sort=dueDate`)).toEqual([early.id, late.id, sameDay.id, none1.id, none2.id]);
    expect((await call(s.owner).get(`${s.base}?column=${column}&limit=2`)).body.total).toBe(5);
  });

  it("done: most recently completed first", async () => {
    const s = await setup();
    const at = (day: number) => ({ completedAt: new Date(Date.UTC(2026, 5, day)) });
    const [old, newest, middle] = [await make(s, "done", at(1)), await make(s, "done", at(20)), await make(s, "done", at(10))];
    await make(s, "todo");
    expect(await all(s.owner, `${s.base}?column=done&sort=completedAt`)).toEqual([newest.id, middle.id, old.id]);
  });

  it("the filters apply, and the total follows them", async () => {
    const s = await setup();
    await make(s, "doing", { assignedToId: null });
    const overdue = await make(s, "doing", { dueDate: new Date("2026-01-01T00:00:00Z") });
    const mine = (await call(s.mate).get(`${s.base}?column=doing&assignee=me&overdue=true`)).body;
    expect([mine.total, mine.tasks[0].id]).toEqual([1, overdue.id]);
    // Without a column nothing is new: the list has no total, and Doing is open.
    const list = (await call(s.owner).get(`${s.base}`)).body;
    expect(list.total).toBeUndefined();
    expect(list.counts).toMatchObject({ open: 2, overdue: 1 });
  });

  it("the calendar and the export say which column", async () => {
    const s = await setup();
    const task = await make(s, "doing", { dueDate: new Date("2027-02-03T00:00:00Z") });
    const calendar = (await call(s.owner).get(`/api/workspaces/${s.ws.id}/calendar?from=2027-02-01&to=2027-02-28`)).body;
    expect(calendar.events).toEqual([expect.objectContaining({ id: task.id, status: "open", column: "doing" })]);
    let text = "";
    for await (const piece of exportAccount(s.owner.id)) text += piece;
    expect(JSON.parse(text).tasks[0]).toMatchObject({ status: "open", column: "doing", startedAt: EARLIER.toISOString() });
  });
});
