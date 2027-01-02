import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prismaClient";
import { exportAccount } from "../src/services/accountExportService";
import { addDays, dayDate, sendDueSoonReminders, utcToday } from "../src/services/taskService";
import { call, createFixtures, type TestUser } from "./memberTestUtils";

// Priorities: optional, set by the people who can edit the task, and used for filters and order.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("priority-test");
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

const DAY = utcToday();
const on = (days: number) => dayDate(addDays(DAY, days));

async function setup() {
  const [owner, mate, admin] = await Promise.all(["Ada", "Mo", "Ann"].map((n) => fx.makeUser(n.toLowerCase(), { firstName: n })));
  const ws = await fx.makeWorkspace(owner.id);
  await fx.addMember(ws.id, mate.id);
  await fx.addMember(ws.id, admin.id, "admin");
  const team = await prisma.team.create({ data: { workspaceId: ws.id, name: "Team" } });
  await prisma.teamMember.createMany({ data: [owner, mate, admin].map((u) => ({ teamId: team.id, userId: u.id })) });
  const note = await prisma.note.create({
    data: { workspaceId: ws.id, userId: owner.id, teamId: team.id, visibility: "team", title: "Plan", rawContent: "-" },
  });
  const make = (title: string, extra: object = {}) =>
    prisma.task.create({ data: { workspaceId: ws.id, createdById: owner.id, assignedToId: mate.id, noteId: note.id, title, ...extra } });
  const root = `/api/workspaces/${ws.id}`;
  return { owner, mate, admin, ws, note, make, root, base: `${root}/tasks` };
}
type Item = { id: number; title: string; priority: string | null };
const titles = (tasks: { title: string }[]) => tasks.map((t) => t.title);

async function pages(user: TestUser, url: string, limit: number): Promise<string[]> {
  const seen: string[] = [];
  let cursor: string | null = null;
  do {
    const res = await call(user).get(`${url}&limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    seen.push(...titles(res.body.tasks));
    cursor = res.body.nextCursor;
  } while (cursor);
  return seen;
}

describe("setting a priority", () => {
  it("is optional, and can be set, changed and cleared", async () => {
    const s = await setup();
    const plain = await call(s.owner).post(s.base, { title: "plain" });
    expect([plain.status, plain.body.task.priority]).toEqual([201, null]);
    for (const priority of ["low", "medium", "high"]) {
      expect((await call(s.owner).post(s.base, { title: "t", priority })).body.task.priority).toBe(priority);
      expect((await call(s.owner).patch(`${s.base}/${plain.body.task.id}`, { priority })).body.task.priority).toBe(priority);
    }
    // Another edit keeps it; null clears it.
    expect((await call(s.owner).patch(`${s.base}/${plain.body.task.id}`, { title: "renamed" })).body.task.priority).toBe("high");
    expect((await call(s.owner).patch(`${s.base}/${plain.body.task.id}`, { priority: null })).body.task.priority).toBeNull();
    for (const priority of ["urgent", "", "HIGH", 1, ["high"]]) {
      expect((await call(s.owner).post(s.base, { title: "t", priority })).status, String(priority)).toBe(400);
      expect((await call(s.owner).patch(`${s.base}/${plain.body.task.id}`, { priority })).status, String(priority)).toBe(400);
    }
  });

  it("only by the creator and the assignee, and nobody is notified", async () => {
    const s = await setup();
    const task = await s.make("t");
    for (const user of [s.owner, s.mate]) {
      expect((await call(user).patch(`${s.base}/${task.id}`, { priority: "high" })).status).toBe(200);
    }
    const refused = await call(s.admin).patch(`${s.base}/${task.id}`, { priority: "low" });
    expect([refused.status, refused.body.code]).toEqual([403, "TASK_EDIT_FORBIDDEN"]);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).priority).toBe("high");
    expect(await prisma.notification.count({ where: { taskId: task.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { workspaceId: s.ws.id, entityType: "task" } })).toBe(0);
  });
});

describe("filter and order", () => {
  it("filters by one priority or by none, with the counts", async () => {
    const s = await setup();
    for (const priority of ["high", "high", "medium", "low", null]) await s.make(priority ?? "none", { priority });
    for (const [priority, count] of [["high", 2], ["medium", 1], ["low", 1], ["none", 1]] as const) {
      const { body } = await call(s.owner).get(`${s.base}?priority=${priority}`);
      expect(new Set(titles(body.tasks))).toEqual(new Set([priority]));
      expect([body.tasks.length, body.counts.open]).toEqual([count, count]);
      expect((await call(s.owner).get(`${s.base}?column=todo&priority=${priority}`)).body.total).toBe(count);
    }
    expect((await call(s.owner).get(`${s.base}?priority=urgent`)).status).toBe(400);
  });

  it("due date first, then priority, then oldest; by priority, then due date; the same on every page size", async () => {
    const s = await setup();
    const priorities = [null, "low", "medium", "high"] as const;
    for (const round of ["a", "b"])
      for (const day of [null, 1, 0])
        for (const priority of priorities) await s.make(`${day}-${priority}-${round}`, { priority, ...(day === null ? {} : { dueDate: on(day) }) });
    const [days, levels] = [[0, 1, null], ["high", "medium", "low", null]];
    const expected = {
      "sort=dueDate": days.flatMap((d) => levels.flatMap((p) => [`${d}-${p}-a`, `${d}-${p}-b`])),
      "sort=dueDate&order=desc": [1, 0, null].flatMap((d) => levels.flatMap((p) => [`${d}-${p}-b`, `${d}-${p}-a`])),
      "sort=priority": levels.flatMap((p) => days.flatMap((d) => [`${d}-${p}-a`, `${d}-${p}-b`])),
      "sort=priority&order=asc": ["low", "medium", "high", null].flatMap((p) => days.flatMap((d) => [`${d}-${p}-a`, `${d}-${p}-b`])),
    };
    for (const [query, order] of Object.entries(expected)) {
      for (const limit of [1, 5, 50]) expect(await pages(s.owner, `${s.base}?${query}`, limit), `${query} ${limit}`).toEqual(order);
    }
    expect(await pages(s.owner, `${s.base}?column=todo&sort=dueDate`, 7)).toEqual(expected["sort=dueDate"]);
    // The dashboard, the tasks of the note and the calendar.
    expect(titles((await call(s.mate).get(`${s.root}/notes/${s.note.id}/tasks`)).body.tasks)).toEqual(expected["sort=dueDate"]);
    const calendar = await call(s.owner).get(`${s.root}/calendar?from=${DAY}&to=${addDays(DAY, 1)}&include=tasks`);
    expect(titles(calendar.body.events)).toEqual(expected["sort=dueDate"].slice(0, 16));
    expect((calendar.body.events as Item[])[0].priority).toBe("high");
  }, 30_000);

  it("refuses a made-up cursor", async () => {
    const s = await setup();
    const cursor = (v: unknown, sort = "priority") => Buffer.from(JSON.stringify({ s: sort, o: "desc", v, id: 1 })).toString("base64url");
    for (const v of ["high", null, [], ["high"], ["urgent", null], ["high", "2026-02-31"], [1, null], ["high", null, null]])
      expect((await call(s.owner).get(`${s.base}?sort=priority&cursor=${cursor(v)}`)).status, JSON.stringify(v)).toBe(400);
    expect((await call(s.owner).get(`${s.base}?sort=priority&cursor=${cursor([null, null])}`)).status).toBe(200);
  });
});

describe("elsewhere", () => {
  it("moving and completing keep it, and Done stays by completion", async () => {
    const s = await setup();
    const [first, second] = [await s.make("first", { priority: "high" }), await s.make("second")];
    for (const task of [first, second])
      for (const column of ["doing", "todo", "done"]) {
        const { body } = await call(s.mate).patch(`${s.base}/${task.id}`, { column });
        expect([body.task.column, body.task.priority]).toEqual([column, task.priority]);
      }
    expect(titles((await call(s.owner).get(`${s.base}?column=done&sort=completedAt`)).body.tasks)).toEqual(["second", "first"]);
  });

  it("reminders carry it and keep their timing; changing it doesn't send another", async () => {
    const s = await setup();
    const tasks = [await s.make("high", { priority: "high", dueDate: on(0) }), await s.make("none", { dueDate: on(1) })];
    await s.make("later", { priority: "high", dueDate: on(2) });
    expect(await sendDueSoonReminders(new Date(), [s.mate.id])).toBe(2);
    const sent = await Promise.all(tasks.map((t) => prisma.notification.findFirstOrThrow({ where: { taskId: t.id, title: "TASK_DUE_SOON" } })));
    expect(sent.map((n) => JSON.parse(n.message).priority)).toEqual(["high", null]);
    await call(s.owner).patch(`${s.base}/${tasks[1].id}`, { priority: "high" });
    expect(await sendDueSoonReminders(new Date(), [s.mate.id])).toBe(0);
  });

  it("the account data has it", async () => {
    const s = await setup();
    await s.make("t", { priority: "medium" });
    let text = "";
    for await (const piece of exportAccount(s.owner.id)) text += piece;
    expect(JSON.parse(text).tasks[0]).toMatchObject({ title: "t", priority: "medium" });
  });
});
