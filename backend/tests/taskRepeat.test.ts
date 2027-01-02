import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prismaClient";
import { exportAccount } from "../src/services/accountExportService";
import { addDays, sendDueSoonReminders, utcToday } from "../src/services/taskService";
import { nextRepeatDate } from "../src/utils/taskRepeat";
import { call, createFixtures } from "./memberTestUtils";

// Repeating tasks: the next date, what the next task gets, reopening, and no duplicates.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));
vi.mock("../src/services/identityService", () => ({ confirmIdentity: vi.fn() }));

const fx = createFixtures("repeat-test");
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

const DAY = utcToday();

async function setup() {
  const [owner, mate, reader] = await Promise.all(["Ada", "Mo", "Ria"].map((n) => fx.makeUser(n.toLowerCase(), { firstName: n })));
  const ws = await fx.makeWorkspace(owner.id);
  for (const user of [mate, reader]) await fx.addMember(ws.id, user.id);
  const team = await prisma.team.create({ data: { workspaceId: ws.id, name: "Team" } });
  await prisma.teamMember.createMany({ data: [owner, mate, reader].map((u) => ({ teamId: team.id, userId: u.id })) });
  const note = await prisma.note.create({
    data: { workspaceId: ws.id, userId: owner.id, teamId: team.id, visibility: "team", title: "Plan", rawContent: "-" },
  });
  const root = `/api/workspaces/${ws.id}/tasks`;
  const make = async (extra: object = {}) => {
    const body = { title: "Water", dueDate: DAY, repeat: "weekly", assignedToId: mate.id, noteId: note.id, ...extra };
    const res = await call(owner).post(root, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.task as { id: number; repeat: string | null };
  };
  const url = (id: number, action = "") => `${root}/${id}${action}`;
  const count = () => prisma.task.count({ where: { workspaceId: ws.id } });
  const row = (id: number) => prisma.task.findUnique({ where: { id }, include: { subtasks: { orderBy: { id: "asc" } } } });
  return { owner, mate, reader, ws, note, root, make, url, count, row };
}

describe("the next date", () => {
  const chain = (due: string, day: number, times: number) =>
    Array.from({ length: times }, () => (due = nextRepeatDate(due, "monthly", day, "2000-01-01")!));

  it("daily and weekly, over months, years, leap days and clock changes", () => {
    const next = (due: string, repeat: "daily" | "weekly") => nextRepeatDate(due, repeat, null, due);
    expect(next("2026-12-31", "daily")).toBe("2027-01-01");
    expect(next("2028-02-28", "daily")).toBe("2028-02-29");
    expect(next("2027-02-28", "daily")).toBe("2027-03-01");
    expect(next("2028-02-22", "weekly")).toBe("2028-02-29");
    expect(next("2026-03-28", "daily")).toBe("2026-03-29");
    expect(next("2026-10-24", "daily")).toBe("2026-10-25");
  });

  it("monthly: the last day of shorter months, then the asked-for day again", () => {
    expect(chain("2027-01-31", 31, 5)).toEqual(["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30"]);
    // A leap year, and 2100, which isn't one.
    expect(chain("2028-01-31", 31, 2)).toEqual(["2028-02-29", "2028-03-31"]);
    expect(chain("2028-01-30", 30, 2)).toEqual(["2028-02-29", "2028-03-30"]);
    expect(chain("2100-01-29", 29, 2)).toEqual(["2100-02-28", "2100-03-29"]);
    expect(chain("2026-11-30", 31, 2)).toEqual(["2026-12-31", "2027-01-31"]);
    // The 29th of February each month, and the year after.
    expect(chain("2028-02-29", 29, 12).at(-1)).toBe("2029-02-28");
    expect(chain("2027-01-15", 15, 1)).toEqual(["2027-02-15"]);
  });

  it("finished late: the first date that is today or later; finished early: the schedule stays", () => {
    expect(nextRepeatDate("2027-01-01", "daily", null, "2027-01-20")).toBe("2027-01-20");
    expect(nextRepeatDate("2027-01-04", "weekly", null, "2027-01-20")).toBe("2027-01-25");
    expect(nextRepeatDate("2027-01-04", "weekly", null, "2027-01-25")).toBe("2027-01-25");
    expect(nextRepeatDate("2026-10-31", "monthly", 31, "2027-02-10")).toBe("2027-02-28");
    expect(nextRepeatDate("2026-10-31", "monthly", 31, "2027-03-01")).toBe("2027-03-31");
    expect(nextRepeatDate("2000-01-31", "monthly", 31, "2028-02-29")).toBe("2028-02-29");
    expect(nextRepeatDate("2027-01-31", "monthly", 31, "2027-01-02")).toBe("2027-02-28");
    expect(nextRepeatDate("2027-01-10", "daily", null, "2027-01-02")).toBe("2027-01-11");
  });

  it("always the first possible date, compared with trying every one", () => {
    for (let i = 0; i < 400; i += 1) {
      const due = addDays("2027-01-25", i);
      for (const late of [0, 1, 27, 28, 31, 62, 400]) {
        const today = addDays(due, late);
        const day = 31;
        let tried = nextRepeatDate(due, "monthly", day, due)!;
        while (tried < today) tried = nextRepeatDate(tried, "monthly", day, tried)!;
        expect(nextRepeatDate(due, "monthly", day, today)).toBe(tried);
      }
    }
  });

  it("stops at the last year a due date can have", () => {
    expect(nextRepeatDate("2100-12-31", "daily", null, "2100-12-31")).toBeNull();
  });
});

describe("completing", () => {
  it("creates one next task with everything but the comments and the ticks, and hands the repeat over", async () => {
    const s = await setup();
    const task = await s.make({ description: "Gently", priority: "high" });
    for (const title of ["one", "two"]) await call(s.owner).post(s.url(task.id, "/subtasks"), { title });
    const first = (await s.row(task.id))!.subtasks[0];
    await call(s.owner).patch(s.url(task.id, `/subtasks/${first.id}`), { done: true });
    await prisma.comment.create({ data: { taskId: task.id, authorId: s.owner.id, body: "Hi" } });
    await prisma.notification.deleteMany({ where: { userId: s.mate.id } });
    await call(s.mate).patch(s.url(task.id), { column: "doing" });

    const done = await call(s.owner).patch(s.url(task.id), { column: "done" });
    expect(done.body.task).toMatchObject({ status: "completed", repeat: null });
    expect(done.body.series).toMatchObject({
      event: "created",
      task: {
        title: "Water", description: "Gently", priority: "high", column: "todo", repeat: "weekly", dueDate: addDays(DAY, 7),
        subtasks: { done: 0, total: 2 }, assignee: { id: s.mate.id }, creator: { id: s.owner.id }, sourceNote: { id: s.note.id },
      },
    });
    const next = done.body.series.task;
    expect(next.checklist.map((item: { title: string }) => item.title)).toEqual(["one", "two"]);
    expect(await prisma.comment.count({ where: { taskId: next.id } })).toBe(0);
    expect(await s.count()).toBe(2);
    // The old checklist keeps its tick; nobody is told they were assigned the next one.
    expect((await s.row(task.id))!.subtasks.map((item) => item.done)).toEqual([true, false]);
    expect(await prisma.notification.count({ where: { taskId: next.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { workspaceId: s.ws.id, entityId: next.id, action: "TASK_CREATED" } })).toBe(1);
  });

  it("two people at once, many times: one next task each time", async () => {
    const s = await setup();
    for (let i = 0; i < 8; i += 1) {
      const task = await s.make({ title: `Race ${i}` });
      const replies = await Promise.all([
        call(s.owner).post(s.url(task.id, "/complete")),
        call(s.mate).post(s.url(task.id, "/complete")),
        call(s.mate).patch(s.url(task.id), { column: "done" }),
      ]);
      expect(replies.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(replies.filter((r) => r.body.series?.event === "created")).toHaveLength(1);
      expect(await prisma.task.count({ where: { workspaceId: s.ws.id, title: `Race ${i}` } })).toBe(2);
    }
    // And the database refuses a second one.
    const any = await prisma.task.findFirstOrThrow({ where: { workspaceId: s.ws.id, repeatedFromId: { not: null } } });
    const { id: _id, ...copy } = any;
    await expect(prisma.task.create({ data: copy })).rejects.toThrow();
  });

  it("completing and reopening at once leaves one open repeating task", async () => {
    const s = await setup();
    for (let i = 0; i < 6; i += 1) {
      const task = await s.make({ title: `Mix ${i}` });
      await Promise.all([call(s.owner).post(s.url(task.id, "/complete")), call(s.mate).post(s.url(task.id, "/reopen")), call(s.mate).post(s.url(task.id, "/complete"))]);
      const all = await prisma.task.findMany({ where: { workspaceId: s.ws.id, title: `Mix ${i}` } });
      expect(all.filter((t) => t.repeat)).toHaveLength(1);
      expect(all.filter((t) => t.status === "open")).toHaveLength(1);
    }
  });

  it("late: skips the missed dates, by the caller's own date", async () => {
    const s = await setup();
    const daily = await s.make({ repeat: "daily", dueDate: addDays(DAY, -9) });
    const res = await call(s.owner).post(`${s.url(daily.id, "/complete")}?today=${addDays(DAY, 1)}`);
    expect(res.body.series.task.dueDate).toBe(addDays(DAY, 1));
    const weekly = await s.make({ dueDate: addDays(DAY, -10) });
    expect((await call(s.owner).post(s.url(weekly.id, "/complete"))).body.series.task.dueDate).toBe(addDays(DAY, 4));
    const other = await s.make();
    expect((await call(s.owner).post(`${s.url(other.id, "/complete")}?today=${addDays(DAY, 5)}`)).status).toBe(400);
    expect((await s.row(other.id))!.status).toBe("open");
  });

  it("keeps the 31st through February, also when something else is edited", async () => {
    const s = await setup();
    const task = await s.make({ repeat: "monthly", dueDate: "2028-01-31" });
    const feb = (await call(s.owner).post(s.url(task.id, "/complete"))).body.series.task;
    expect(feb.dueDate).toBe("2028-02-29");
    await call(s.mate).patch(s.url(feb.id), { title: "Renamed", dueDate: "2028-02-29" });
    const march = (await call(s.owner).post(s.url(feb.id, "/complete"))).body.series.task;
    expect(march).toMatchObject({ title: "Renamed", dueDate: "2028-03-31" });
    // A new due date is the new schedule.
    await call(s.mate).patch(s.url(march.id), { dueDate: "2028-04-10" });
    expect((await call(s.owner).post(s.url(march.id, "/complete"))).body.series.task.dueDate).toBe("2028-05-10");
  });

  it("people who are gone: the assignee is left out, and the creator is who completed it", async () => {
    const s = await setup();
    const a = await s.make();
    await prisma.user.update({ where: { id: s.mate.id }, data: { isActive: false } });
    expect((await call(s.owner).post(s.url(a.id, "/complete"))).body.series.task).toMatchObject({ assignee: null, creator: { id: s.owner.id } });
    await prisma.user.update({ where: { id: s.mate.id }, data: { isActive: true } });
    const b = await s.make();
    await prisma.workspaceMember.deleteMany({ where: { workspaceId: s.ws.id, userId: s.owner.id } });
    expect((await call(s.mate).post(s.url(b.id, "/complete"))).body.series.task).toMatchObject({ assignee: { id: s.mate.id }, creator: { id: s.mate.id } });
  });

  it("a task that doesn't repeat creates nothing, and the next one gets its usual reminder", async () => {
    const s = await setup();
    const once = await s.make({ repeat: null });
    expect((await call(s.owner).post(s.url(once.id, "/complete"))).body.series).toBeNull();
    expect(await s.count()).toBe(1);
    const daily = await s.make({ repeat: "daily" });
    const next = (await call(s.owner).post(s.url(daily.id, "/complete"))).body.series.task;
    await sendDueSoonReminders(new Date(), [s.mate.id]);
    expect(await prisma.notification.count({ where: { taskId: next.id, title: "TASK_DUE_SOON" } })).toBe(1);
  });
});

describe("reopening", () => {
  it("removes an untouched next task and gives the repeat back, with its day of the month", async () => {
    const s = await setup();
    const task = await s.make({ repeat: "monthly", dueDate: "2028-01-31" });
    const feb = (await call(s.owner).post(s.url(task.id, "/complete"))).body.series.task;
    const march = (await call(s.owner).post(s.url(feb.id, "/complete"))).body.series.task;
    const back = await call(s.mate).post(s.url(feb.id, "/reopen"));
    expect(back.body).toMatchObject({ task: { repeat: "monthly", status: "open" }, series: { event: "removed", task: { id: march.id, dueDate: "2028-03-31" } } });
    expect(await s.row(march.id)).toBeNull();
    expect((await call(s.owner).post(s.url(feb.id, "/complete"))).body.series.task.dueDate).toBe("2028-03-31");
    expect(await s.count()).toBe(3);
  });

  it("keeps a next task with any work on it: a subtask, an edit, a comment, a move", async () => {
    const s = await setup();
    const first = async (id: number) => (await s.row(id))!.subtasks[0].id;
    const touches: [string, (id: number) => Promise<unknown>][] = [
      ["tick", async (id) => call(s.mate).patch(s.url(id, `/subtasks/${await first(id)}`), { done: true })],
      ["tick and untick", async (id) => {
        const sub = s.url(id, `/subtasks/${await first(id)}`);
        await call(s.mate).patch(sub, { done: true });
        return call(s.mate).patch(sub, { done: false });
      }],
      ["add", (id) => call(s.mate).post(s.url(id, "/subtasks"), { title: "new" })],
      ["rename", async (id) => call(s.mate).patch(s.url(id, `/subtasks/${await first(id)}`), { title: "other" })],
      ["delete", async (id) => call(s.mate).delete(s.url(id, `/subtasks/${await first(id)}`))],
      ["title", (id) => call(s.mate).patch(s.url(id), { title: "Mine" })],
      ["date", (id) => call(s.mate).patch(s.url(id), { dueDate: addDays(DAY, 9) })],
      ["doing", (id) => call(s.mate).patch(s.url(id), { column: "doing" })],
      ["comment", (id) => prisma.comment.create({ data: { taskId: id, authorId: s.mate.id, body: "Started" } })],
      ["complete", (id) => call(s.mate).post(s.url(id, "/complete"))],
    ];
    for (const [name, touch] of touches) {
      const task = await s.make();
      await call(s.owner).post(s.url(task.id, "/subtasks"), { title: "item" });
      const next = (await call(s.owner).post(s.url(task.id, "/complete"))).body.series.task;
      await touch(next.id);
      const back = await call(s.owner).post(s.url(task.id, "/reopen"));
      expect(back.body.series, name).toMatchObject({ event: "kept", task: { id: next.id } });
      expect(back.body.task.repeat, name).toBeNull();
      expect(await s.row(next.id), name).not.toBeNull();
      // Completing the reopened one again makes no second next task.
      expect((await call(s.owner).post(s.url(task.id, "/complete"))).body.series, name).toBeNull();
      await prisma.task.deleteMany({ where: { workspaceId: s.ws.id } });
    }
  });

  it("a subtask ticked at the same moment is never lost", async () => {
    const s = await setup();
    for (let i = 0; i < 8; i += 1) {
      const task = await s.make();
      await call(s.owner).post(s.url(task.id, "/subtasks"), { title: "item" });
      const next = (await call(s.owner).post(s.url(task.id, "/complete"))).body.series.task;
      const [tick, back] = await Promise.all([
        call(s.mate).patch(s.url(next.id, `/subtasks/${next.checklist[0].id}`), { done: true }),
        call(s.owner).post(s.url(task.id, "/reopen")),
      ]);
      // Either the tick was first and the task stays, or it was gone and the tick is refused.
      expect([tick.status, back.body.series.event]).toEqual(tick.status === 200 ? [200, "kept"] : [404, "removed"]);
    }
  });

  it("can repeat again after both stayed, and a deleted next task ends the series", async () => {
    const s = await setup();
    const task = await s.make();
    const next = (await call(s.owner).post(s.url(task.id, "/complete"))).body.series.task;
    await call(s.mate).patch(s.url(next.id), { title: "Mine" });
    await call(s.owner).post(s.url(task.id, "/reopen"));
    expect((await call(s.owner).patch(s.url(task.id), { repeat: "daily" })).body.task.repeat).toBe("daily");
    const again = await call(s.owner).post(s.url(task.id, "/complete"));
    expect(again.body.series.task.repeat).toBe("daily");
    expect((await call(s.owner).delete(s.url(again.body.series.task.id))).status).toBe(204);
    const back = await call(s.owner).post(s.url(task.id, "/reopen"));
    expect(back.body).toMatchObject({ series: null, task: { repeat: null } });
  });
});

describe("rules and data", () => {
  it("needs a date, a known value and the right to edit", async () => {
    const s = await setup();
    expect((await call(s.owner).post(s.root, { title: "x", repeat: "daily" })).status).toBe(400);
    expect((await call(s.owner).post(s.root, { title: "x", repeat: "yearly", dueDate: DAY })).status).toBe(400);
    for (const field of ["repeatDay", "repeatedFromId", "repeatUntouched"]) {
      expect((await call(s.owner).post(s.root, { title: "x", dueDate: DAY, [field]: 1 })).status).toBe(400);
    }
    const task = await s.make();
    expect((await call(s.reader).patch(s.url(task.id), { repeat: null })).body.code).toBe("TASK_EDIT_FORBIDDEN");
    expect((await call(s.mate).patch(s.url(task.id), { dueDate: null })).body.code).toBe("TASK_REPEAT_NEEDS_DATE");
    expect((await call(s.mate).patch(s.url(task.id), { dueDate: null, repeat: null })).body.task).toMatchObject({ repeat: null, dueDate: null });
    await call(s.mate).patch(s.url(task.id), { dueDate: DAY });
    await call(s.mate).post(s.url(task.id, "/complete"));
    expect((await call(s.mate).patch(s.url(task.id), { repeat: "daily" })).body.code).toBe("TASK_REPEAT_COMPLETED");
  });

  it("stopping leaves a normal task; lists, calendar and account data show the repeat", async () => {
    const s = await setup();
    const task = await s.make({ repeat: "monthly", dueDate: "2027-03-31" });
    const list = await call(s.reader).get(`${s.root}?status=open`);
    expect(list.body.tasks[0].repeat).toBe("monthly");
    const calendar = await call(s.owner).get(`/api/workspaces/${s.ws.id}/calendar?from=2027-03-01&to=2027-03-31`);
    expect(calendar.body.events.find((e: { type: string }) => e.type === "task").repeat).toBe("monthly");
    let text = "";
    for await (const piece of exportAccount(s.owner.id)) text += piece;
    expect(JSON.parse(text).tasks[0]).toMatchObject({ repeat: "monthly", repeatDay: 31 });
    await call(s.mate).patch(s.url(task.id), { repeat: null });
    expect(await s.row(task.id)).toMatchObject({ repeat: null, repeatDay: null });
    expect((await call(s.owner).post(s.url(task.id, "/complete"))).body.series).toBeNull();
  });
});
