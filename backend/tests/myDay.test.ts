import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prismaClient";
import { getMyDay } from "../src/services/myDayService";
import { addDays, dayDate, sendDueSoonReminders, utcToday } from "../src/services/taskService";
import { call, createFixtures } from "./memberTestUtils";

// My day: the caller's tasks and reminders of all their workspaces, and nobody else's.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("my-day-test");
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

const DAY = utcToday();
const due = (n: number) => ({ dueDate: dayDate(addDays(DAY, n)) });
const doing = { startedAt: new Date() };

async function setup() {
  const [me, boss] = await Promise.all([fx.makeUser("me", { firstName: "Me" }), fx.makeUser("boss", { firstName: "Boss" })]);
  const [one, two] = [await fx.makeWorkspace(boss.id), await fx.makeWorkspace(boss.id)];
  for (const ws of [one, two]) await fx.addMember(ws.id, me.id);
  const make = (workspaceId: number, title: string, extra: object = {}) =>
    prisma.task.create({ data: { workspaceId, createdById: boss.id, assignedToId: me.id, title, ...extra } });
  const day = async (query = "") => (await call(me).get(`/api/my-day${query}`)).body;
  return { me, boss, one, two, make, day };
}
const titles = (page: { tasks: { title: string }[] }) => page.tasks.map((t) => t.title);

describe("sections", () => {
  it("covers every workspace, each task once, by due date", async () => {
    const s = await setup();
    await s.make(s.one.id, "late", due(-1));
    await s.make(s.two.id, "later", { ...due(-5), ...doing });
    await s.make(s.two.id, "today", { ...due(0), ...doing });
    await s.make(s.one.id, "started, no date", doing);
    await s.make(s.two.id, "started, dated", { ...doing, ...due(3) });
    await s.make(s.one.id, "tomorrow", due(1));
    await s.make(s.one.id, "no date");
    await s.make(s.one.id, "done", { ...due(-1), status: "completed", completedAt: new Date() });
    const body = await s.day();
    expect(titles(body.overdue)).toEqual(["later", "late"]);
    expect(titles(body.today)).toEqual(["today"]);
    expect(titles(body.doing)).toEqual(["started, dated", "started, no date"]);
    expect([body.overdue.total, body.today.total, body.doing.total]).toEqual([2, 1, 2]);
    expect(body.date).toBe(DAY);
    // The same due date: by priority, in the whole section and across its pages.
    await s.make(s.one.id, "low", { ...due(0), priority: "low" });
    await s.make(s.two.id, "high", { ...due(0), priority: "high" });
    const sorted = await s.day();
    expect(titles(sorted.today)).toEqual(["high", "low", "today"]);
    expect(sorted.today.tasks[0].priority).toBe("high");
    expect(body.overdue.tasks[0]).toMatchObject({
      column: "doing",
      isOverdue: true,
      workspace: { id: s.two.id, personal: false },
      permissions: { changeStatus: true },
    });
  });

  it("only my tasks: mine or created by me for nobody, not other people's", async () => {
    const s = await setup();
    await s.make(s.one.id, "someone else's", { assignedToId: s.boss.id, ...due(0) });
    await s.make(s.one.id, "unassigned, not mine", { assignedToId: null, ...due(0) });
    await s.make(s.one.id, "I gave it away", { createdById: s.me.id, assignedToId: s.boss.id, ...due(0) });
    await s.make(s.one.id, "I kept it", { createdById: s.me.id, assignedToId: null, ...due(0) });
    expect(titles((await s.day()).today)).toEqual(["I kept it"]);
    expect(titles((await call(s.boss).get("/api/my-day")).body.today).sort()).toEqual(["I gave it away", "someone else's", "unassigned, not mine"]);
  });

  it("nothing from a workspace I am no longer in", async () => {
    const s = await setup();
    await s.make(s.one.id, "here", due(0));
    await s.make(s.two.id, "left", due(1));
    await s.make(s.two.id, "left too", due(0));
    await sendDueSoonReminders(new Date(), [s.me.id]);
    expect((await s.day()).reminders).toHaveLength(3);
    // The row only (as in a race with the removal, which also unassigns): the page still hides it.
    await prisma.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId: s.two.id, userId: s.me.id } } });
    const body = await s.day();
    expect(titles(body.today)).toEqual(["here"]);
    expect(body.reminders.map((r: { task: { title: string } }) => r.task.title)).toEqual(["here"]);
    expect(JSON.stringify(body)).not.toContain("left");
  });

  it("hides a note I can't read, and shows one I can", async () => {
    const s = await setup();
    const note = (extra: object) =>
      prisma.note.create({ data: { workspaceId: s.one.id, userId: s.boss.id, title: "Secret plan", rawContent: "-", ...extra } });
    await s.make(s.one.id, "hidden", { ...due(0), noteId: (await note({})).id });
    const hidden = (await s.day()).today.tasks[0];
    expect(hidden).toMatchObject({ sourceNote: null, noteHidden: true });
    expect(JSON.stringify(hidden)).not.toContain("Secret");
    const team = await prisma.team.create({ data: { workspaceId: s.one.id, name: "T", members: { create: [{ userId: s.me.id }] } } });
    await s.make(s.one.id, "shown", { ...due(0), noteId: (await note({ teamId: team.id, visibility: "team" })).id });
    expect((await s.day()).today.tasks[1]).toMatchObject({ noteHidden: false, sourceNote: { title: "Secret plan" } });
  });

  it("loads more of one section, with nothing twice, also after completing a shown task", async () => {
    const s = await setup();
    const all = [];
    for (let i = 0; i < 45; i++) all.push(await s.make(i % 2 ? s.one.id : s.two.id, `t${i}`, { ...doing, ...(i < 22 ? due(i % 3 + 1) : {}) }));
    const first = (await s.day()).doing;
    expect([first.tasks.length, first.total]).toEqual([20, 45]);
    const last = first.tasks[19];
    await call(s.me).post(`/api/workspaces/${last.workspace.id}/tasks/${last.id}/complete`);
    const second = await s.day(`/doing?cursor=${first.nextCursor}`);
    const third = await s.day(`/doing?cursor=${second.nextCursor}`);
    expect([second.tasks.length, second.total, third.tasks.length, third.nextCursor]).toEqual([20, 44, 5, null]);
    const ids = [first, second, third].flatMap((p) => p.tasks.map((t: { id: number }) => t.id));
    expect(new Set(ids)).toEqual(new Set(all.map((t) => t.id)));
    expect(ids).toHaveLength(45);
  });
});

describe("today's date", () => {
  it("follows the caller's own date, a day either side of the server's", async () => {
    const s = await setup();
    await s.make(s.one.id, "due", due(0));
    expect(titles((await s.day(`?today=${addDays(DAY, 1)}`)).overdue)).toEqual(["due"]);
    expect(titles((await s.day(`?today=${DAY}`)).today)).toEqual(["due"]);
    const before = await s.day(`?today=${addDays(DAY, -1)}`);
    expect([before.overdue.total, before.today.total]).toEqual([0, 0]);
  });

  it("refuses bad and extreme values", async () => {
    const s = await setup();
    const bad = [
      addDays(DAY, 2), addDays(DAY, -2), "1999-12-31", "2101-01-01", "0000-01-01", "9999-12-31", "99999-01-01", "+275760-09-13", "-000001-01-01",
      "2026-02-30", "2026-13-01", "2026-00-10", "2026-1-1", `${DAY}T00:00:00Z`, ` ${DAY}`, "", "today", "NaN", "null", "0", "1e9", "٢٠٢٦-٠١-٠١",
      "2026-01-01'; DROP TABLE tasks;--", "\u0000", "9".repeat(5000),
    ];
    for (const value of bad) {
      for (const path of ["", "/doing"]) {
        const res = await call(s.me).get(`/api/my-day${path}?today=${encodeURIComponent(value)}${path ? "&cursor=x" : ""}`);
        expect([value.slice(0, 30), res.status, res.body.message]).toEqual([value.slice(0, 30), 400, "Invalid today date."]);
      }
    }
    for (const query of [`?today=${DAY}&today=${DAY}`, `?today[]=${DAY}`, `?today[gt]=${DAY}`, "?userId=1"]) {
      expect((await call(s.me).get(`/api/my-day${query}`)).status, query).toBe(400);
    }
  });

  it("refuses bad cursors and sections", async () => {
    const s = await setup();
    const cursor = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const base = { s: "dueDate", o: "asc", v: DAY, id: 1 };
    for (const c of [{ ...base, v: "2026-01-01T00:00:00Z" }, { ...base, v: "9999-12-31" }, { ...base, id: 1e12 }, { ...base, id: -1 }, { ...base, s: "title" }, {}]) {
      expect((await call(s.me).get(`/api/my-day/doing?cursor=${cursor(c)}`)).status, JSON.stringify(c)).toBe(400);
    }
    expect((await call(s.me).get("/api/my-day/doing")).status).toBe(400);
    expect((await call(s.me).get(`/api/my-day/later?cursor=${cursor(base)}`)).status).toBe(404);
  });
});

describe("reminders", () => {
  it("shows recent ones that are still true, and marks nothing as read", async () => {
    const s = await setup();
    const task = await s.make(s.one.id, "tomorrow", due(1));
    const moved = await s.make(s.two.id, "moved", due(1));
    const finished = await s.make(s.two.id, "finished", due(1));
    await sendDueSoonReminders(new Date(), [s.me.id]);
    expect((await s.day()).reminders).toHaveLength(3);
    await call(s.boss).patch(`/api/workspaces/${s.two.id}/tasks/${moved.id}`, { dueDate: addDays(DAY, 9) });
    await call(s.me).post(`/api/workspaces/${s.two.id}/tasks/${finished.id}/complete`);
    const { reminders } = await s.day();
    expect(reminders).toEqual([expect.objectContaining({ isRead: false, task: expect.objectContaining({ id: task.id, title: "tomorrow" }) })]);
    expect(await prisma.notification.count({ where: { userId: s.me.id, isRead: true } })).toBe(0);
    expect((await call(s.boss).get("/api/my-day")).body.reminders).toEqual([]);
    // Eight days later it isn't recent any more.
    const later = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    expect((await getMyDay(s.me.id, undefined, later)).reminders).toEqual([]);
  });

  it("each task once, the ten latest, and only due-soon reminders", async () => {
    const s = await setup();
    const row = (taskId: number, title: string, minutes: number) => ({
      userId: s.me.id, taskId, title, message: JSON.stringify({ taskId, dueDate: addDays(DAY, 1) }), createdAt: new Date(Date.now() - minutes * 60_000),
    });
    const tasks = [];
    for (let i = 0; i < 12; i++) tasks.push(await s.make(s.one.id, `r${i}`, due(1)));
    await prisma.notification.createMany({ data: [...tasks.map((t, i) => row(t.id, "TASK_DUE_SOON", 30 - i)), row(tasks[11].id, "TASK_DUE_SOON", 1), row(tasks[0].id, "TASK_ASSIGNED", 0)] });
    const names = (await s.day()).reminders.map((r: { task: { title: string } }) => r.task.title);
    expect(names).toEqual(["r11", "r10", "r9", "r8", "r7", "r6", "r5", "r4", "r3", "r2"]);
  });
});

it("needs a login", async () => {
  const { default: request } = await import("supertest");
  const { app } = await import("../src/app");
  expect((await request(app).get("/api/my-day")).status).toBe(401);
});
