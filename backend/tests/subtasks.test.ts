import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prismaClient";
import { deleteAccount } from "../src/services/accountDeletionService";
import { exportAccount } from "../src/services/accountExportService";
import { SUBTASKS_MAX, type SubtaskItem } from "../src/types/taskTypes";
import { addDays, dayDate, utcToday } from "../src/services/taskService";
import { call, createFixtures } from "./memberTestUtils";

// The checklist of a task: who sees and changes it, its limits, and what happens with the task.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));
vi.mock("../src/services/identityService", () => ({ confirmIdentity: vi.fn() }));

const fx = createFixtures("subtask-test");
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

const DAY = utcToday();

async function setup() {
  const [owner, mate, admin, outsider] = await Promise.all(["Ada", "Mo", "Ann", "Out"].map((n) => fx.makeUser(n.toLowerCase(), { firstName: n })));
  const ws = await fx.makeWorkspace(owner.id);
  await fx.addMember(ws.id, mate.id);
  await fx.addMember(ws.id, admin.id, "admin");
  await fx.addMember(ws.id, outsider.id);
  const team = await prisma.team.create({ data: { workspaceId: ws.id, name: "Team" } });
  await prisma.teamMember.createMany({ data: [owner, mate].map((u) => ({ teamId: team.id, userId: u.id })) });
  const note = await prisma.note.create({
    data: { workspaceId: ws.id, userId: owner.id, teamId: team.id, visibility: "team", title: "Plan", rawContent: "-" },
  });
  const root = `/api/workspaces/${ws.id}`;
  const make = async (titles: string[] = [], extra: object = {}) => {
    const task = await prisma.task.create({
      data: {
        workspaceId: ws.id,
        createdById: owner.id,
        assignedToId: mate.id,
        noteId: note.id,
        title: "Task",
        subtasks: { create: titles.map((title) => ({ title })) },
        ...extra,
      },
      include: { subtasks: { orderBy: { id: "asc" } } },
    });
    return { id: task.id, url: `${root}/tasks/${task.id}`, items: task.subtasks };
  };
  return { owner, mate, admin, outsider, ws, note, root, make };
}
const short = (list: SubtaskItem[]) => list.map((item) => `${item.done ? "x" : "-"} ${item.title}`);

describe("changing the checklist", () => {
  it("adds, ticks, renames and deletes, in the order added, and answers with the whole list", async () => {
    const s = await setup();
    const task = await s.make();
    for (const title of ["one", "two", "three"]) expect((await call(s.owner).post(`${task.url}/subtasks`, { title })).status).toBe(201);
    const [one, two] = (await call(s.mate).get(task.url)).body.task.checklist as SubtaskItem[];
    // The creator and the assignee, each another item: neither change is lost.
    await Promise.all([
      call(s.owner).patch(`${task.url}/subtasks/${one.id}`, { done: true }),
      call(s.mate).patch(`${task.url}/subtasks/${two.id}`, { title: "deux" }),
    ]);
    const { body } = await call(s.mate).patch(`${task.url}/subtasks/${two.id}`, { done: true });
    expect(short(body.checklist)).toEqual(["x one", "x deux", "- three"]);
    expect(Object.keys(body.checklist[0]).sort()).toEqual(["done", "id", "title"]);
    const removed = await call(s.owner).delete(`${task.url}/subtasks/${one.id}`);
    expect([removed.status, short(removed.body.checklist)]).toEqual([200, ["x deux", "- three"]]);
    expect((await call(s.owner).get(task.url)).body.task.subtasks).toEqual({ done: 1, total: 2 });
  });

  it("trims the text, keeps it as plain text, and refuses empty, too long or unknown input", async () => {
    const s = await setup();
    const task = await s.make(["old"]);
    const item = `${task.url}/subtasks/${task.items[0].id}`;
    const added = await call(s.owner).post(`${task.url}/subtasks`, { title: "  <b>Call</b>\n  Sara \t" });
    expect(added.body.checklist[1].title).toBe("<b>Call</b> Sara");
    expect((await call(s.owner).patch(item, { title: "  new " })).body.checklist[0].title).toBe("new");
    expect((await call(s.owner).post(`${task.url}/subtasks`, { title: "ع".repeat(200) })).status).toBe(201);
    for (const title of ["", "   ", "\n\t", "\u200B\u200F", "a\u0000", "x".repeat(201), null, 5, ["a"]]) {
      expect((await call(s.owner).post(`${task.url}/subtasks`, { title })).status, JSON.stringify(title)).toBe(400);
      expect((await call(s.owner).patch(item, { title })).status, JSON.stringify(title)).toBe(400);
    }
    for (const body of [{}, { done: "true" }, { done: null }, { title: "a", taskId: 1 }]) expect((await call(s.owner).patch(item, body)).status).toBe(400);
    expect((await call(s.owner).post(`${task.url}/subtasks`, { title: "a", done: true })).status).toBe(400);
    expect(await prisma.subtask.count({ where: { taskId: task.id } })).toBe(3);
  });

  it(`stops at ${SUBTASKS_MAX}, also when two are added at once`, async () => {
    const s = await setup();
    const task = await s.make(Array.from({ length: SUBTASKS_MAX - 1 }, (_, i) => `s${i}`));
    const results = await Promise.all([s.owner, s.mate].map((u) => call(u).post(`${task.url}/subtasks`, { title: "last" })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.code).toBe("SUBTASK_LIMIT_REACHED");
    expect(await prisma.subtask.count({ where: { taskId: task.id } })).toBe(SUBTASKS_MAX);
  });

  it("a subtask that was just deleted, or is another task's: 404 with its code, and nothing changes", async () => {
    const s = await setup();
    const [task, other] = [await s.make(["a", "b"]), await s.make(["other"])];
    await call(s.owner).delete(`${task.url}/subtasks/${task.items[0].id}`);
    for (const id of [task.items[0].id, other.items[0].id, "x", 0, "99999999999"]) {
      for (const res of [
        await call(s.mate).patch(`${task.url}/subtasks/${id}`, { done: true }),
        await call(s.mate).patch(`${task.url}/subtasks/${id}`, { title: "changed" }),
        await call(s.mate).delete(`${task.url}/subtasks/${id}`),
      ])
        expect([res.status, res.body.code], String(id)).toEqual([404, "SUBTASK_NOT_FOUND"]);
    }
    expect(short((await call(s.mate).get(task.url)).body.task.checklist)).toEqual(["- b"]);
    expect(short((await call(s.mate).get(other.url)).body.task.checklist)).toEqual(["- other"]);
  });
});

describe("permissions", () => {
  it("readers see it and can't change it; others don't find the task", async () => {
    const s = await setup();
    const task = await s.make(["a"]);
    const item = `${task.url}/subtasks/${task.items[0].id}`;
    const attempts = (u: typeof s.owner) => [
      () => call(u).post(`${task.url}/subtasks`, { title: "x" }),
      () => call(u).patch(item, { done: true }),
      () => call(u).delete(item),
    ];
    // An admin reads team notes, and so their tasks.
    expect(short((await call(s.admin).get(task.url)).body.task.checklist)).toEqual(["- a"]);
    for (const attempt of attempts(s.admin)) {
      const res = await attempt();
      expect([res.status, res.body.code]).toEqual([403, "TASK_EDIT_FORBIDDEN"]);
    }
    for (const attempt of attempts(s.outsider)) {
      const res = await attempt();
      expect([res.status, res.body.code]).toEqual([404, undefined]);
    }
    // Reassigned away: the former assignee still reads it through the team note, and no more.
    await call(s.owner).patch(task.url, { assignedToId: null });
    expect((await call(s.mate).patch(item, { done: true })).status).toBe(403);
    expect(short((await call(s.owner).get(task.url)).body.task.checklist)).toEqual(["- a"]);
  });
});

describe("with the task", () => {
  it("completing and reopening change no item, and the last tick doesn't complete the task", async () => {
    const s = await setup();
    const task = await s.make(["a", "b"]);
    await call(s.owner).patch(`${task.url}/subtasks/${task.items[0].id}`, { done: true });
    const done = (await call(s.mate).post(`${task.url}/complete`)).body.task;
    expect([done.status, short(done.checklist)]).toEqual(["completed", ["x a", "- b"]]);
    const open = (await call(s.mate).post(`${task.url}/reopen`)).body.task;
    expect([open.status, short(open.checklist)]).toEqual(["open", ["x a", "- b"]]);
    await call(s.mate).patch(`${task.url}/subtasks/${task.items[1].id}`, { done: true });
    expect((await call(s.owner).get(task.url)).body.task).toMatchObject({ status: "open", subtasks: { done: 2, total: 2 } });
  });

  it("goes with a deleted task, and stays when the note is deleted", async () => {
    const s = await setup();
    const [gone, kept] = [await s.make(["a"]), await s.make(["b"])];
    await call(s.owner).delete(gone.url);
    expect(await prisma.subtask.count({ where: { taskId: gone.id } })).toBe(0);
    await call(s.owner).delete(`${s.root}/notes/${s.note.id}`);
    expect(short((await call(s.owner).get(kept.url)).body.task.checklist)).toEqual(["- b"]);
  });

  it("nobody is notified, and nothing is in the activity log", async () => {
    const s = await setup();
    const task = await s.make(["a"]);
    await call(s.owner).post(`${task.url}/subtasks`, { title: "x" });
    await call(s.owner).patch(`${task.url}/subtasks/${task.items[0].id}`, { done: true });
    await call(s.owner).delete(`${task.url}/subtasks/${task.items[0].id}`);
    expect(await prisma.notification.count({ where: { taskId: task.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { workspaceId: s.ws.id, entityType: "task" } })).toBe(0);
  });
});

describe("elsewhere", () => {
  it("progress is in the list, the board, My day, the dashboard and the calendar; the note's tasks have the items", async () => {
    const s = await setup();
    const task = await s.make(["a", "b", "c"], { dueDate: dayDate(DAY) });
    await s.make([], { dueDate: dayDate(addDays(DAY, 1)) });
    await call(s.mate).patch(`${task.url}/subtasks/${task.items[2].id}`, { done: true });
    const get = async (url: string) => (await call(s.mate).get(url)).body;
    const progress = (list: { subtasks: object }[]) => list.map((t) => t.subtasks);
    const expected = [{ done: 1, total: 3 }, { done: 0, total: 0 }];
    const list = await get(`${s.root}/tasks`);
    expect(progress(list.tasks)).toEqual(expected);
    // Subtasks aren't tasks.
    expect(list.counts.open).toBe(2);
    expect(list.tasks[0].checklist).toBeUndefined();
    expect(progress((await get(`${s.root}/tasks?column=todo`)).tasks)).toEqual(expected);
    expect(progress((await get("/api/my-day")).today.tasks)).toEqual(expected.slice(0, 1));
    expect(progress((await get(`${s.root}/calendar?from=${DAY}&to=${addDays(DAY, 1)}&include=tasks`)).events)).toEqual(expected);
    const noteTasks = (await get(`${s.root}/notes/${s.note.id}/tasks`)).tasks;
    expect(progress(noteTasks)).toEqual(expected);
    expect(short(noteTasks[0].checklist)).toEqual(["- a", "- b", "x c"]);
  });

  it("the account data has it; deleting the account deletes it or keeps it with the task", async () => {
    const s = await setup();
    const shared = await s.make(["kept"]);
    const own = await s.make(["private"], { noteId: null, assignedToId: null });
    await call(s.owner).patch(`${shared.url}/subtasks/${shared.items[0].id}`, { done: true });
    let text = "";
    for await (const piece of exportAccount(s.owner.id)) text += piece;
    const exported = JSON.parse(text).tasks as { subtasks: object[] }[];
    expect(exported.map((t) => t.subtasks)).toEqual([
      [{ title: "kept", done: true, createdAt: expect.any(String) }],
      [{ title: "private", done: false, createdAt: expect.any(String) }],
    ]);
    await prisma.workspaceMember.updateMany({ where: { workspaceId: s.ws.id, userId: s.owner.id }, data: { isOwner: false } });
    await prisma.workspaceMember.updateMany({ where: { workspaceId: s.ws.id, userId: s.admin.id }, data: { isOwner: true } });
    await deleteAccount(s.owner.id, { confirm: "DELETE", password: "x" } as never);
    expect(await prisma.subtask.count({ where: { taskId: own.id } })).toBe(0);
    expect(short((await call(s.mate).get(shared.url)).body.task.checklist)).toEqual(["x kept"]);
  });
});
