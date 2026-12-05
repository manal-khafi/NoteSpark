import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { TEST_RATE_LIMIT_HEADER } from "../src/middlewares/rateLimitMiddleware";
import { canReadTask } from "../src/policies/accessPolicies";
import { loadWorkspaceAccess } from "../src/services/accessService";
import {
  addDays,
  getTaskCountsForUser,
  listTasksForRange,
  resourceOf,
  sendDueSoonReminders,
  utcToday,
} from "../src/services/taskService";
import { OPEN_TASK_LIMIT } from "../src/types/taskTypes";
import { call, createFixtures } from "./memberTestUtils";
import type { TestUser } from "./memberTestUtils";

// Tasks: CRUD, read rules, the permission table, assignees, list filters and pagination,
// lifecycle (note deleted, member removed, team deleted, deactivated), notifications, the
// due-soon job, the audit log, the notes taskStatus filter, and the calendar helpers.
// Runs against the development database with unique users; afterAll deletes only what this
// file created. Notifications and the audit log run for real; email is mocked.
const queries = vi.hoisted(() => ({ count: 0 }));

// Prisma sends query events asynchronously, a little after each query: wait until none has
// arrived for 100 ms, so a count covers exactly one request (under a busy parallel run too).
async function settle() {
  for (let last = -1; last !== queries.count; ) {
    last = queries.count;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
vi.mock("../src/lib/prismaClient", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const client = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
  client.$on("query", () => {
    queries.count += 1;
  });
  return { prisma: client };
});
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("task-test");
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

type Body = Record<string, unknown>;
type Task = {
  id: number;
  title: string;
  status: string;
  dueDate: string | null;
  isOverdue: boolean;
  isDueToday: boolean;
  assignee: { id: number; name: string; deactivated: boolean } | null;
  creator: { id: number; name: string; deactivated: boolean };
  sourceNote: { id: number; title: string; visibility: string } | null;
  noteHidden: boolean;
  takeawayId: number | null;
  completedAt: string | null;
  description?: string | null;
  completedBy?: { id: number } | null;
  permissions: { edit: boolean; changeDueDate: boolean; changeStatus: boolean; assign: boolean; delete: boolean };
};

const TODAY = utcToday();
const YESTERDAY = addDays(TODAY, -1);
const TOMORROW = addDays(TODAY, 1);

// A team workspace: the owner (admin, in team A), a second admin in no team, the author, the
// lead and a mate in team A, a member in no team (loner), a deactivated member, and a stranger.
async function setup() {
  const admin = await fx.makeUser("admin", { firstName: "Ada" });
  const admin2 = await fx.makeUser("admin2", { firstName: "Abe" });
  const author = await fx.makeUser("author", { firstName: "Ana" });
  const lead = await fx.makeUser("lead", { firstName: "Lea" });
  const mate = await fx.makeUser("mate", { firstName: "Mo" });
  const loner = await fx.makeUser("loner", { firstName: "Lou" });
  const ghost = await fx.makeUser("ghost", { firstName: "Gus" });
  const stranger = await fx.makeUser("stranger");
  const ws = await fx.makeWorkspace(admin.id);
  await fx.addMember(ws.id, admin2.id, "admin");
  for (const u of [author, lead, mate, loner, ghost]) await fx.addMember(ws.id, u.id);
  const teamA = await prisma.team.create({ data: { workspaceId: ws.id, name: `Alpha ${fx.tag}` } });
  await prisma.teamMember.createMany({
    data: [
      { teamId: teamA.id, userId: admin.id, role: "member" },
      { teamId: teamA.id, userId: author.id, role: "member" },
      { teamId: teamA.id, userId: lead.id, role: "lead" },
      { teamId: teamA.id, userId: mate.id, role: "member" },
    ],
  });
  await prisma.user.update({ where: { id: ghost.id }, data: { isActive: false, deactivatedAt: new Date() } });
  const base = `/api/workspaces/${ws.id}`;
  const teamNote = await prisma.note.create({
    data: { workspaceId: ws.id, userId: author.id, teamId: teamA.id, visibility: "team", title: "Team plan TOPSECRETTEAM", rawContent: "-" },
  });
  const privateNote = await prisma.note.create({
    data: { workspaceId: ws.id, userId: author.id, title: "Private diary HIDDENTITLE", rawContent: "secret content" },
  });
  const takeaway = await prisma.takeaway.create({ data: { noteId: teamNote.id, content: "Ship it", position: 0 } });
  const privateTakeaway = await prisma.takeaway.create({ data: { noteId: privateNote.id, content: "x", position: 0 } });
  return { admin, admin2, author, lead, mate, loner, ghost, stranger, ws, teamA, base, teamNote, privateNote, takeaway, privateTakeaway };
}

async function create(user: TestUser, base: string, body: Body = {}) {
  const res = await call(user).post(`${base}/tasks`, { title: "A task", ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.task as Task;
}
const get = (user: TestUser, base: string, id: number) => call(user).get(`${base}/tasks/${id}`);
const patch = (user: TestUser, base: string, id: number, body: Body) => call(user).patch(`${base}/tasks/${id}`, body);
const list = async (user: TestUser, base: string, query = "") => {
  const res = await call(user).get(`${base}/tasks${query ? `?${query}` : ""}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as { tasks: Task[]; nextCursor: string | null; counts: Record<string, number> };
};
const ids = (tasks: { id: number }[]) => tasks.map((t) => t.id);
const notificationsOf = (userId: number, taskId: number) =>
  prisma.notification.findMany({ where: { userId, taskId }, select: { title: true, message: true } });

describe("create", () => {
  it("creates with the session's creator and workspace, plain text and a date-only due date", async () => {
    const { author, ws, base, teamNote, takeaway } = await setup();
    const res = await call(author).post(`${base}/tasks`, {
      title: "  <b>Call</b>\n the client  ",
      description: "  <script>x</script>  ",
      dueDate: "2026-03-18",
      noteId: teamNote.id,
      takeawayId: takeaway.id,
    });
    expect(res.status).toBe(201);
    expect(res.body.task).toMatchObject({
      title: "<b>Call</b> the client",
      description: "<script>x</script>",
      dueDate: "2026-03-18",
      status: "open",
      assignee: null,
      creator: { id: author.id, name: "Ana Tester", deactivated: false },
      sourceNote: { id: teamNote.id, title: teamNote.title, visibility: "team" },
      noteHidden: false,
      takeawayId: takeaway.id,
      completedAt: null,
    });
    const row = await prisma.task.findUniqueOrThrow({ where: { id: res.body.task.id } });
    expect(row).toMatchObject({ workspaceId: ws.id, createdById: author.id });
    const [{ type }] = await prisma.$queryRaw<{ type: string }[]>`SELECT pg_typeof(due_date)::text AS type FROM tasks WHERE id = ${row.id}`;
    expect(type).toBe("date");
  });

  it("refuses createdById, workspaceId, status and timestamps, and validates every field", async () => {
    const { author, admin, base, teamNote, takeaway } = await setup();
    for (const extra of [
      { createdById: admin.id },
      { workspaceId: 1 },
      { status: "completed" },
      { completedAt: "2026-01-01T00:00:00.000Z" },
      { createdAt: "2026-01-01T00:00:00.000Z" },
      { completedById: admin.id },
    ]) {
      expect((await call(author).post(`${base}/tasks`, { title: "x", ...extra })).status).toBe(400);
    }
    for (const body of [
      { title: "" },
      { title: "   " },
      { title: "x".repeat(201) },
      { title: "x", description: "d".repeat(5001) },
      { title: "x", dueDate: "2026-02-30" },
      { title: "x", dueDate: "2026-03-18T10:00:00Z" },
      { title: "x", dueDate: "18/03/2026" },
      { title: "x", takeawayId: takeaway.id },
      { title: "x\u0000" },
    ]) {
      expect((await call(author).post(`${base}/tasks`, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await call(author).post(`${base}/tasks`, { title: "x".repeat(200), description: "d".repeat(5000) })).status).toBe(201);
    const other = await prisma.note.create({ data: { workspaceId: teamNote.workspaceId, userId: author.id, title: "o", rawContent: "" } });
    const wrong = await call(author).post(`${base}/tasks`, { title: "x", noteId: other.id, takeawayId: takeaway.id });
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe("TAKEAWAY_NOT_IN_NOTE");
  });

  it("needs read access to the source note (404 otherwise)", async () => {
    const { admin, loner, author, base, teamNote, privateNote } = await setup();
    expect((await call(admin).post(`${base}/tasks`, { title: "x", noteId: privateNote.id })).body).toEqual({ message: "Note not found." });
    expect((await call(loner).post(`${base}/tasks`, { title: "x", noteId: teamNote.id })).status).toBe(404);
    expect((await call(author).post(`${base}/tasks`, { title: "x", noteId: 2147483647 })).status).toBe(404);
    expect((await call(loner).post(`${base}/tasks`, { title: "Standalone" })).status).toBe(201);
  });

  it(`stops at ${OPEN_TASK_LIMIT} open tasks per person per workspace (completed ones don't count)`, async () => {
    const { author, ws, base } = await setup();
    await prisma.task.createMany({
      data: Array.from({ length: OPEN_TASK_LIMIT }, (_, i) => ({ workspaceId: ws.id, createdById: author.id, title: `t${i}` })),
    });
    const res = await call(author).post(`${base}/tasks`, { title: "One more" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("TASK_LIMIT_REACHED");
    const one = await prisma.task.findFirstOrThrow({ where: { workspaceId: ws.id, createdById: author.id } });
    await prisma.task.update({ where: { id: one.id }, data: { status: "completed" } });
    expect((await call(author).post(`${base}/tasks`, { title: "Now fine" })).status).toBe(201);
  }, 30_000);
});

describe("read rules", () => {
  it("creator, assignee and note readers read a task; others get 404", async () => {
    const { admin, admin2, author, lead, mate, loner, stranger, base, teamNote } = await setup();
    const task = await create(author, base, { noteId: teamNote.id, assignedToId: mate.id });
    for (const u of [admin, admin2, author, lead, mate]) expect((await get(u, base, task.id)).status).toBe(200);
    expect((await get(loner, base, task.id)).body).toEqual({ message: "Task not found." });
    expect((await get(stranger, base, task.id)).status).toBe(404);
    expect((await get(author, base, 2147483647)).body).toEqual({ message: "Task not found." });
    expect((await call(author).get(`${base}/tasks/abc`)).status).toBe(404);
  });

  it("an assignee who can't read the private note sees the task but nothing of the note", async () => {
    const { admin, author, mate, loner, base, privateNote, privateTakeaway } = await setup();
    const task = await create(author, base, { noteId: privateNote.id, takeawayId: privateTakeaway.id, assignedToId: mate.id });
    const seen = await get(mate, base, task.id);
    expect(seen.status).toBe(200);
    expect(seen.body.task).toMatchObject({ sourceNote: null, noteHidden: true, takeawayId: null });
    const everything = JSON.stringify([seen.body, await list(mate, base), (await call(mate).get("/api/notifications")).body]);
    expect(everything).not.toContain("HIDDENTITLE");
    expect(everything).not.toContain("secret content");
    expect(everything).not.toContain(`"noteId":${privateNote.id}`);
    // The author sees the note; admins and others don't see the task at all.
    expect((await get(author, base, task.id)).body.task.sourceNote).toMatchObject({ id: privateNote.id });
    expect((await get(admin, base, task.id)).status).toBe(404);
    expect((await get(loner, base, task.id)).status).toBe(404);
    // Filtering by the hidden note finds nothing, and its task list is 404.
    expect((await list(mate, base, `noteId=${privateNote.id}`)).tasks).toEqual([]);
    expect((await call(mate).get(`${base}/notes/${privateNote.id}/tasks`)).status).toBe(404);
  });

  it("a standalone task is readable by its creator and assignee only", async () => {
    const { admin, author, mate, lead, base } = await setup();
    const task = await create(mate, base, { assignedToId: author.id });
    expect((await get(author, base, task.id)).status).toBe(200);
    expect((await get(mate, base, task.id)).body.task).toMatchObject({ sourceNote: null, noteHidden: false });
    expect((await get(admin, base, task.id)).status).toBe(404);
    expect((await get(lead, base, task.id)).status).toBe(404);
    expect(ids((await list(admin, base, "status=all")).tasks)).not.toContain(task.id);
  });

  it("readableTasksWhere agrees with canReadTask for every member", async () => {
    const { admin, admin2, author, lead, mate, loner, ws, base, teamNote, privateNote } = await setup();
    await create(author, base, { noteId: teamNote.id, assignedToId: loner.id });
    await create(author, base, { noteId: privateNote.id, assignedToId: mate.id });
    await create(mate, base, { assignedToId: lead.id });
    await create(loner, base);
    await create(admin, base, { noteId: teamNote.id });
    const rows = await prisma.task.findMany({
      where: { workspaceId: ws.id },
      select: {
        id: true, workspaceId: true, createdById: true, assignedToId: true, status: true,
        note: { select: { id: true, title: true, visibility: true, userId: true, workspaceId: true, teamId: true } },
      },
    });
    for (const user of [admin, admin2, author, lead, mate, loner]) {
      const access = (await loadWorkspaceAccess(user.id, ws.id))!;
      const expected = rows.filter((row) => canReadTask(access, resourceOf(row))).map((row) => row.id).sort();
      expect(ids((await list(user, base, "status=all&limit=50")).tasks).sort()).toEqual(expected);
    }
  });

  it("GET /notes/:noteId/tasks: a readable note's tasks that the caller can read", async () => {
    const { author, mate, loner, base, teamNote } = await setup();
    const a = await create(author, base, { noteId: teamNote.id, assignedToId: loner.id });
    const b = await create(mate, base, { noteId: teamNote.id });
    expect(ids((await call(mate).get(`${base}/notes/${teamNote.id}/tasks`)).body.tasks).sort()).toEqual([a.id, b.id].sort());
    // loner is the assignee of a but can't read the note: 404 for the note's list.
    expect((await call(loner).get(`${base}/notes/${teamNote.id}/tasks`)).status).toBe(404);
    expect((await call(mate).get(`${base}/notes/abc/tasks`)).status).toBe(404);
  });
});

describe("permission table", () => {
  // A team-note task created by the author, assigned to the mate.
  async function teamTask() {
    const ctx = await setup();
    const task = await create(ctx.author, ctx.base, { noteId: ctx.teamNote.id, assignedToId: ctx.mate.id });
    return { ...ctx, task };
  }

  it("edit (title, description, due date): creator and assignee; admins and the team lead get 403", async () => {
    const { admin, author, lead, mate, base, task } = await teamTask();
    expect((await patch(author, base, task.id, { title: "By creator" })).status).toBe(200);
    expect((await patch(mate, base, task.id, { description: "By assignee", dueDate: TOMORROW })).status).toBe(200);
    for (const u of [admin, lead]) {
      const res = await patch(u, base, task.id, { title: "No" });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("TASK_EDIT_FORBIDDEN");
    }
  });

  it("status: creator and assignee; completedAt and completedById set and cleared by the server", async () => {
    const { admin, author, lead, mate, base, task } = await teamTask();
    for (const u of [admin, lead]) {
      const res = await call(u).post(`${base}/tasks/${task.id}/complete`, {});
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("TASK_STATUS_FORBIDDEN");
    }
    const done = await call(mate).post(`${base}/tasks/${task.id}/complete`, {});
    expect(done.body.task).toMatchObject({ status: "completed", completedBy: { id: mate.id } });
    expect(done.body.task.completedAt).toBeTruthy();
    const reopened = await call(author).post(`${base}/tasks/${task.id}/reopen`, {});
    expect(reopened.body.task).toMatchObject({ status: "open", completedAt: null, completedBy: null });
    expect((await patch(author, base, task.id, { status: "completed" })).body.task.status).toBe("completed");
  });

  it("reassign and unassign: creator and admins; never the assignee or the team lead", async () => {
    const { admin, admin2, author, lead, mate, loner, base, task } = await teamTask();
    for (const body of [{ assignedToId: null }, { assignedToId: loner.id }, { assignedToId: lead.id }]) {
      const res = await patch(mate, base, task.id, body);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("TASK_ASSIGN_FORBIDDEN");
    }
    expect((await patch(lead, base, task.id, { assignedToId: lead.id })).body.code).toBe("TASK_ASSIGN_FORBIDDEN");
    // Sending the current assignee changes nothing and is fine.
    expect((await patch(mate, base, task.id, { assignedToId: mate.id, title: "Same person" })).status).toBe(200);
    expect((await patch(author, base, task.id, { assignedToId: loner.id })).body.task.assignee.id).toBe(loner.id);
    expect((await patch(admin, base, task.id, { assignedToId: null })).body.task.assignee).toBeNull();
    expect((await patch(admin2, base, task.id, { assignedToId: mate.id })).body.task.assignee.id).toBe(mate.id);
  });

  it("delete: creator, and admins who can read the note; not the assignee", async () => {
    const { admin, admin2, author, lead, mate, base, teamNote, privateNote } = await setup();
    const t1 = await create(author, base, { noteId: teamNote.id, assignedToId: mate.id });
    for (const u of [mate, lead]) {
      const res = await call(u).delete(`${base}/tasks/${t1.id}`);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("TASK_DELETE_FORBIDDEN");
    }
    expect((await call(admin2).delete(`${base}/tasks/${t1.id}`)).status).toBe(204);
    const t2 = await create(author, base, { noteId: teamNote.id });
    expect((await call(author).delete(`${base}/tasks/${t2.id}`)).status).toBe(204);
    expect((await get(author, base, t2.id)).status).toBe(404);
    // A private note's task and a standalone task: admins can't even see them.
    const t3 = await create(author, base, { noteId: privateNote.id, assignedToId: mate.id });
    expect((await call(admin).delete(`${base}/tasks/${t3.id}`)).status).toBe(404);
    expect((await call(mate).delete(`${base}/tasks/${t3.id}`)).status).toBe(403);
    // An admin assigned a standalone task can edit, complete and reassign it, but not delete it.
    const t4 = await create(mate, base, { assignedToId: admin.id });
    expect((await patch(admin, base, t4.id, { title: "Edited" })).status).toBe(200);
    expect((await get(admin, base, t4.id)).body.task.permissions).toEqual({ edit: true, changeDueDate: true, changeStatus: true, assign: true, delete: false });
    expect((await call(admin).delete(`${base}/tasks/${t4.id}`)).status).toBe(403);
  });

  it("permissions in the response follow the table", async () => {
    const { admin, author, mate, base, task } = await teamTask();
    expect((await get(author, base, task.id)).body.task.permissions).toEqual({ edit: true, changeDueDate: true, changeStatus: true, assign: true, delete: true });
    expect((await get(mate, base, task.id)).body.task.permissions).toEqual({ edit: true, changeDueDate: true, changeStatus: true, assign: false, delete: false });
    expect((await get(admin, base, task.id)).body.task.permissions).toEqual({ edit: false, changeDueDate: false, changeStatus: false, assign: true, delete: true });
  });

  it("a takeaway can only be linked by someone who sees the note, and only one of that note", async () => {
    const { author, mate, loner, base, teamNote, privateNote, takeaway, privateTakeaway } = await setup();
    const task = await create(author, base, { noteId: privateNote.id, assignedToId: mate.id });
    expect((await patch(mate, base, task.id, { takeawayId: privateTakeaway.id })).body.code).toBe("TAKEAWAY_NOT_IN_NOTE");
    expect((await patch(author, base, task.id, { takeawayId: takeaway.id })).body.code).toBe("TAKEAWAY_NOT_IN_NOTE");
    expect((await patch(author, base, task.id, { takeawayId: privateTakeaway.id })).body.task.takeawayId).toBe(privateTakeaway.id);
    const standalone = await create(loner, base);
    expect((await patch(loner, base, standalone.id, { takeawayId: takeaway.id })).status).toBe(400);
    expect((await patch(author, base, task.id, {})).status).toBe(400);
    expect((await patch(author, base, task.id, { createdById: loner.id })).status).toBe(400);
    void teamNote;
  });
});

describe("assignees", () => {
  it("must be an active member of the workspace; a private-note task can go to anyone there", async () => {
    const { author, ghost, stranger, mate, base, privateNote } = await setup();
    const deactivated = await call(author).post(`${base}/tasks`, { title: "x", assignedToId: ghost.id });
    expect(deactivated.status).toBe(400);
    expect(deactivated.body.code).toBe("MEMBER_DEACTIVATED");
    expect((await call(author).post(`${base}/tasks`, { title: "x", assignedToId: stranger.id })).body).toEqual({
      message: "Choose a member of this workspace.",
    });
    expect((await call(author).post(`${base}/tasks`, { title: "x", assignedToId: 2147483647 })).status).toBe(400);
    expect((await call(author).post(`${base}/tasks`, { title: "x", noteId: privateNote.id, assignedToId: mate.id })).status).toBe(201);
  });

  it("in a Personal workspace, only its owner", async () => {
    const { author, mate } = await setup();
    const personal = `/api/workspaces/${author.personalId}`;
    const mine = await create(author, personal, { assignedToId: author.id });
    expect(mine.assignee?.id).toBe(author.id);
    const other = await call(author).post(`${personal}/tasks`, { title: "x", assignedToId: mate.id });
    expect(other.body).toEqual({ message: "In your Personal space, tasks can only be assigned to you." });
    expect((await patch(author, personal, mine.id, { assignedToId: mate.id })).status).toBe(400);
    expect((await call(mate).get(`${personal}/tasks/${mine.id}`)).status).toBe(404);
  });

  it("a deactivated assignee keeps their tasks, shown as deactivated", async () => {
    const { author, mate, base } = await setup();
    const task = await create(author, base, { assignedToId: mate.id });
    await prisma.user.update({ where: { id: mate.id }, data: { isActive: false } });
    const seen = (await get(author, base, task.id)).body.task as Task;
    expect(seen.assignee).toMatchObject({ id: mate.id, deactivated: true });
    expect(ids((await list(author, base, `assignee=${mate.id}`)).tasks)).toEqual([task.id]);
  });
});

describe("list", () => {
  async function many() {
    const ctx = await setup();
    const { author, mate, loner, base, teamNote, takeaway } = ctx;
    const t = {
      overdue: await create(author, base, { title: "Réunion budget", dueDate: YESTERDAY, assignedToId: mate.id, noteId: teamNote.id }),
      today: await create(author, base, { title: "Call plumber", dueDate: TODAY, assignedToId: author.id }),
      tomorrow: await create(author, base, { title: "Send reunion notes", dueDate: TOMORROW, noteId: teamNote.id, takeawayId: takeaway.id }),
      noDate: await create(author, base, { title: "Someday idea" }),
      byMate: await create(mate, base, { title: "Mate's own", dueDate: TOMORROW, assignedToId: author.id }),
      done: await create(author, base, { title: "Finished", dueDate: YESTERDAY }),
      lonerOnly: await create(loner, base, { title: "Loner task" }),
    };
    await call(author).post(`${base}/tasks/${t.done.id}/complete`, {});
    return { ...ctx, t };
  }

  it("filters by status, assignee, creator, note, takeaway, dates, overdue and today, with counts", async () => {
    const { author, mate, base, teamNote, takeaway, t } = await many();
    const q = async (query: string) => ids((await list(author, base, query)).tasks).sort((a, b) => a - b);
    const sorted = (...tasks: Task[]) => ids(tasks).sort((a, b) => a - b);
    const all = await list(author, base, "status=all");
    expect(all.tasks.map((x) => x.id).sort((a, b) => a - b)).toEqual(sorted(t.overdue, t.today, t.tomorrow, t.noDate, t.byMate, t.done));
    expect(all.counts).toEqual({ open: 5, overdue: 1, dueToday: 1, completed: 1 });
    expect(await q("")).toEqual(sorted(t.overdue, t.today, t.tomorrow, t.noDate, t.byMate));
    expect(await q("status=completed")).toEqual(sorted(t.done));
    expect(await q("assignee=me")).toEqual(sorted(t.today, t.byMate));
    expect(await q("assignee=unassigned")).toEqual(sorted(t.tomorrow, t.noDate));
    expect(await q(`assignee=${mate.id}`)).toEqual(sorted(t.overdue));
    expect(await q("creator=me")).toEqual(sorted(t.overdue, t.today, t.tomorrow, t.noDate));
    expect(await q(`creator=${mate.id}`)).toEqual(sorted(t.byMate));
    expect(await q(`noteId=${teamNote.id}`)).toEqual(sorted(t.overdue, t.tomorrow));
    expect(await q(`takeawayId=${takeaway.id}`)).toEqual(sorted(t.tomorrow));
    expect(await q(`dueFrom=${TODAY}&dueTo=${TOMORROW}`)).toEqual(sorted(t.today, t.tomorrow, t.byMate));
    expect(await q("overdue=true")).toEqual(sorted(t.overdue));
    expect(await q("dueToday=true")).toEqual(sorted(t.today));
    expect(await q("hasDueDate=false")).toEqual(sorted(t.noDate));
    expect(await q("overdue=true&status=all")).toEqual(sorted(t.overdue));
    // Counts follow the other filters.
    expect((await list(author, base, "assignee=me")).counts).toEqual({ open: 2, overdue: 0, dueToday: 1, completed: 0 });
    // The flags.
    const byId = new Map(all.tasks.map((x) => [x.id, x]));
    expect(byId.get(t.overdue.id)).toMatchObject({ isOverdue: true, isDueToday: false });
    expect(byId.get(t.today.id)).toMatchObject({ isOverdue: false, isDueToday: true });
    expect(byId.get(t.done.id)).toMatchObject({ isOverdue: false });
    // The caller's own "today".
    expect((await list(author, base, `today=${TOMORROW}&dueToday=true`)).tasks.map((x) => x.id).sort()).toEqual(sorted(t.tomorrow, t.byMate));
    expect((await call(author).get(`${base}/tasks?today=2001-01-01`)).status).toBe(400);
  });

  it("searches titles ignoring case and accents, with wildcards as plain text", async () => {
    const { author, base, t } = await many();
    expect(ids((await list(author, base, "q=reunion")).tasks).sort()).toEqual(ids([t.overdue, t.tomorrow]).sort());
    expect(ids((await list(author, base, `q=${encodeURIComponent("RÉUNION budget")}`)).tasks)).toEqual([t.overdue.id]);
    expect((await list(author, base, "q=%25%25")).tasks).toEqual([]);
    expect((await call(author).get(`${base}/tasks?q=a`)).status).toBe(400);
    expect((await call(author).get(`${base}/tasks?q=${"x".repeat(101)}`)).status).toBe(400);
    expect((await call(author).get(`${base}/tasks?bogus=1`)).status).toBe(400);
  });

  it("sorts by due date with empty dates last (both ways), and pages without gaps", async () => {
    const { author, base, t } = await many();
    const asc = ids((await list(author, base, "status=all&limit=50")).tasks);
    expect(asc).toEqual([t.overdue.id, t.done.id, t.today.id, t.tomorrow.id, t.byMate.id, t.noDate.id]);
    const desc = ids((await list(author, base, "status=all&order=desc&limit=50")).tasks);
    expect(desc).toEqual([t.byMate.id, t.tomorrow.id, t.today.id, t.done.id, t.overdue.id, t.noDate.id]);
    for (const sort of ["dueDate", "createdAt", "title", "completedAt"]) {
      for (const order of ["asc", "desc"]) {
        const full = ids((await list(author, base, `status=all&sort=${sort}&order=${order}&limit=50`)).tasks);
        const seen: number[] = [];
        let cursor: string | null = null;
        do {
          const page = await list(author, base, `status=all&sort=${sort}&order=${order}&limit=2${cursor ? `&cursor=${cursor}` : ""}`);
          seen.push(...ids(page.tasks));
          cursor = page.nextCursor;
        } while (cursor);
        expect(seen, `${sort} ${order}`).toEqual(full);
      }
    }
    expect(ids((await list(author, base, "status=all&sort=title&limit=50")).tasks)[0]).toBe(t.today.id); // "Call plumber"
    expect(ids((await list(author, base, "status=all&sort=completedAt&limit=50")).tasks)[0]).toBe(t.done.id);
    const first = await list(author, base, "limit=1");
    expect((await call(author).get(`${base}/tasks?sort=title&cursor=${first.nextCursor}`)).status).toBe(400);
  }, 30_000);

  it("uses the same number of queries for 3 tasks and 30 (no N+1)", async () => {
    const { author, mate, base, teamNote } = await setup();
    const count = async () => {
      await settle();
      queries.count = 0;
      const res = await call(author).get(`${base}/tasks?limit=50&q=work`);
      expect(res.status).toBe(200);
      await settle();
      return { queries: queries.count, tasks: res.body.tasks.length };
    };
    const add = async (n: number) => {
      for (let i = 0; i < n; i += 1) await create(author, base, { title: `work ${i}`, noteId: teamNote.id, assignedToId: mate.id, dueDate: TOMORROW });
    };
    await add(3);
    const small = await count();
    await add(27);
    const big = await count();
    expect([small.tasks, big.tasks]).toEqual([3, 30]);
    expect(big.queries).toBe(small.queries);
  }, 30_000);
});

describe("lifecycle", () => {
  it("a deleted note leaves its tasks without a note (and a deleted takeaway, without a takeaway)", async () => {
    const { author, mate, base, teamNote, takeaway } = await setup();
    const task = await create(author, base, { noteId: teamNote.id, takeawayId: takeaway.id, assignedToId: mate.id });
    expect((await call(author).delete(`${base}/notes/${teamNote.id}`)).status).toBe(204);
    const after = (await get(mate, base, task.id)).body.task as Task;
    expect(after).toMatchObject({ sourceNote: null, noteHidden: false, takeawayId: null, assignee: { id: mate.id } });
    expect(await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ noteId: null, takeawayId: null });
  });

  it("a removed member's assigned tasks become unassigned; tasks they created stay", async () => {
    const { admin, author, mate, base } = await setup();
    const assigned = await create(author, base, { assignedToId: mate.id, dueDate: TODAY });
    const theirs = await create(mate, base, { title: "Mate created" });
    await sendDueSoonReminders(new Date(), [mate.id]);
    expect((await notificationsOf(mate.id, assigned.id)).map((n) => n.title).sort()).toEqual(["TASK_ASSIGNED", "TASK_DUE_SOON"]);
    expect((await call(admin).delete(`${base}/members/${mate.id}`)).status).toBe(204);
    expect((await get(author, base, assigned.id)).body.task.assignee).toBeNull();
    expect(await notificationsOf(mate.id, assigned.id)).toEqual([]);
    expect(await prisma.task.findUniqueOrThrow({ where: { id: theirs.id } })).toMatchObject({ createdById: mate.id, status: "open" });
  });

  it("deleting a team makes its notes private; tasks keep their assignees", async () => {
    const { admin, author, mate, base, teamNote, teamA } = await setup();
    const task = await create(author, base, { noteId: teamNote.id, assignedToId: mate.id });
    expect((await call(admin).delete(`${base}/teams/${teamA.id}`)).status).toBe(200);
    const seen = (await get(mate, base, task.id)).body.task as Task;
    expect(seen).toMatchObject({ assignee: { id: mate.id }, sourceNote: null, noteHidden: true });
    expect((await get(author, base, task.id)).body.task.sourceNote.visibility).toBe("private");
    expect((await get(admin, base, task.id)).status).toBe(404);
  });
});

describe("notifications", () => {
  it("TASK_ASSIGNED: once to the new assignee, never to oneself, gone when reassigned away or completed", async () => {
    const { author, mate, loner, base } = await setup();
    const self = await create(author, base, { assignedToId: author.id });
    expect(await notificationsOf(author.id, self.id)).toEqual([]);
    const task = await create(author, base, { title: "Plan with someone@example.com https://x.y", assignedToId: mate.id });
    const [sent] = await notificationsOf(mate.id, task.id);
    expect(sent.title).toBe("TASK_ASSIGNED");
    const payload = JSON.parse(sent.message);
    expect(payload).toMatchObject({ taskId: task.id, assignerName: "Ana Tester" });
    expect(payload.taskTitle).not.toMatch(/@|https?:/);
    expect(await notificationsOf(mate.id, task.id)).toHaveLength(1);
    await patch(author, base, task.id, { assignedToId: loner.id });
    expect(await notificationsOf(mate.id, task.id)).toEqual([]);
    expect((await notificationsOf(loner.id, task.id)).map((n) => n.title)).toEqual(["TASK_ASSIGNED"]);
    await call(loner).post(`${base}/tasks/${task.id}/complete`, {});
    expect(await notificationsOf(loner.id, task.id)).toEqual([]);
    // Editing the title doesn't notify again.
    const t2 = await create(author, base, { assignedToId: mate.id });
    await patch(author, base, t2.id, { title: "Renamed" });
    expect(await notificationsOf(mate.id, t2.id)).toHaveLength(1);
  });

  it("TASK_DUE_SOON: once per due date, again after the date changes, none for completed or deactivated", async () => {
    const { author, mate, ghost, loner, base, ws } = await setup();
    const today = await create(author, base, { assignedToId: mate.id, dueDate: TODAY });
    const tomorrow = await create(author, base, { assignedToId: mate.id, dueDate: TOMORROW });
    const later = await create(author, base, { assignedToId: mate.id, dueDate: addDays(TODAY, 3) });
    const done = await create(author, base, { assignedToId: loner.id, dueDate: TODAY });
    await call(author).post(`${base}/tasks/${done.id}/complete`, {});
    const ghostTask = await prisma.task.create({
      data: { workspaceId: ws.id, createdById: author.id, assignedToId: ghost.id, title: "g", dueDate: new Date(`${TODAY}T00:00:00Z`) },
    });
    const users = [mate.id, loner.id, ghost.id];
    expect(await sendDueSoonReminders(new Date(), users)).toBe(2);
    expect(await sendDueSoonReminders(new Date(), users)).toBe(0);
    const dueSoon = async (taskId: number, userId: number) =>
      (await notificationsOf(userId, taskId)).filter((n) => n.title === "TASK_DUE_SOON");
    expect(await dueSoon(today.id, mate.id)).toHaveLength(1);
    expect(JSON.parse((await dueSoon(today.id, mate.id))[0].message)).toMatchObject({ taskId: today.id, dueDate: TODAY });
    expect(await dueSoon(tomorrow.id, mate.id)).toHaveLength(1);
    expect(await dueSoon(later.id, mate.id)).toHaveLength(0);
    expect(await dueSoon(done.id, loner.id)).toHaveLength(0);
    expect(await dueSoon(ghostTask.id, ghost.id)).toHaveLength(0);
    // A new due date: one more reminder; the same date again: none.
    await patch(author, base, today.id, { dueDate: TOMORROW });
    expect(await sendDueSoonReminders(new Date(), users)).toBe(1);
    await patch(author, base, today.id, { dueDate: TOMORROW });
    expect(await sendDueSoonReminders(new Date(), users)).toBe(0);
    // Completing removes the reminders.
    await call(mate).post(`${base}/tasks/${tomorrow.id}/complete`, {});
    expect(await notificationsOf(mate.id, tomorrow.id)).toEqual([]);
  });
});

describe("audit log", () => {
  it("records team-note tasks only: created, assigned, completed, deleted; never private or standalone", async () => {
    const { admin, author, mate, loner, base, ws, teamNote, privateNote } = await setup();
    const before = await prisma.auditLog.count({ where: { workspaceId: ws.id } });
    const priv = await create(author, base, { noteId: privateNote.id, assignedToId: mate.id, description: "PRIVATE DESC" });
    await patch(author, base, priv.id, { assignedToId: loner.id });
    await call(loner).post(`${base}/tasks/${priv.id}/complete`, {});
    await call(author).delete(`${base}/tasks/${priv.id}`);
    const alone = await create(author, base, { assignedToId: mate.id });
    await call(mate).post(`${base}/tasks/${alone.id}/complete`, {});
    expect(await prisma.auditLog.count({ where: { workspaceId: ws.id } })).toBe(before);

    const team = await create(author, base, { noteId: teamNote.id, title: "Team task", description: "TEAM DESC" });
    await patch(author, base, team.id, { assignedToId: mate.id });
    await call(mate).post(`${base}/tasks/${team.id}/complete`, {});
    await call(mate).post(`${base}/tasks/${team.id}/reopen`, {});
    await call(admin).delete(`${base}/tasks/${team.id}`);
    const rows = await prisma.auditLog.findMany({ where: { workspaceId: ws.id, entityType: "task" }, orderBy: { id: "asc" } });
    expect(rows.map((r) => r.action)).toEqual(["TASK_CREATED", "TASK_ASSIGNED", "TASK_COMPLETED", "TASK_DELETED"]);
    expect(rows[0].metadata).toMatchObject({ taskId: team.id, taskTitle: "Team task", noteId: teamNote.id });
    expect(JSON.stringify(rows)).not.toMatch(/DESC/);
    const log = await call(admin).get(`${base}/audit-logs?action=tasks`);
    expect(log.status).toBe(200);
    expect(log.body.entries).toHaveLength(4);
  });
});

describe("notes list taskStatus filter", () => {
  it("uses only tasks the caller can read, inside the notes visibility rule", async () => {
    const { admin, author, mate, base, teamNote, privateNote } = await setup();
    const empty = await prisma.note.create({ data: { workspaceId: teamNote.workspaceId, userId: author.id, title: "No tasks", rawContent: "" } });
    const mateNote = await prisma.note.create({ data: { workspaceId: teamNote.workspaceId, userId: mate.id, title: "Mate private", rawContent: "" } });
    await create(author, base, { noteId: teamNote.id });
    const done = await create(author, base, { noteId: privateNote.id });
    await call(author).post(`${base}/tasks/${done.id}/complete`, {});
    // A task on mate's private note, assigned to the author: the author reads the task, not the note.
    await create(mate, base, { noteId: mateNote.id, assignedToId: author.id });
    const notes = async (u: TestUser, status: string) =>
      ((await call(u).get(`${base}/notes?taskStatus=${status}&limit=50`)).body.notes as { id: number }[]).map((n) => n.id).sort();
    expect(await notes(author, "open")).toEqual([teamNote.id]);
    expect(await notes(author, "completed")).toEqual([privateNote.id]);
    expect(await notes(author, "none")).toEqual([empty.id]);
    expect(await notes(admin, "open")).toEqual([teamNote.id]);
    expect(await notes(admin, "completed")).toEqual([]);
    expect(await notes(mate, "open")).toEqual([mateNote.id, teamNote.id].sort());
    expect((await call(author).get(`${base}/notes?taskStatus=maybe`)).status).toBe(400);
  });
});

describe("calendar and dashboard helpers", () => {
  it("listTasksForRange and getTaskCountsForUser apply the read rules", async () => {
    const { admin, author, mate, ws, base, teamNote, privateNote } = await setup();
    const team = await create(author, base, { noteId: teamNote.id, assignedToId: mate.id, dueDate: TODAY });
    const priv = await create(author, base, { noteId: privateNote.id, assignedToId: mate.id, dueDate: TOMORROW });
    await create(author, base, { dueDate: addDays(TODAY, 10) });
    const adminAccess = (await loadWorkspaceAccess(admin.id, ws.id))!;
    const mateAccess = (await loadWorkspaceAccess(mate.id, ws.id))!;
    expect(ids(await listTasksForRange(mateAccess, mate.id, TODAY, TOMORROW))).toEqual([team.id, priv.id]);
    expect(ids(await listTasksForRange(adminAccess, admin.id, TODAY, TOMORROW, { scope: "readable" }))).toEqual([team.id]);
    expect(ids(await listTasksForRange(adminAccess, admin.id, TODAY, TOMORROW))).toEqual([]);
    const hidden = (await listTasksForRange(mateAccess, mate.id, TODAY, TOMORROW))[1];
    expect(hidden).toMatchObject({ sourceNote: null, noteHidden: true });
    expect(await getTaskCountsForUser(mateAccess, mate.id)).toEqual({ open: 2, overdue: 0, dueToday: 1, completed: 0 });
    expect(await getTaskCountsForUser(adminAccess, mate.id)).toEqual({ open: 1, overdue: 0, dueToday: 1, completed: 0 });
  });
});

describe("rate limits and logs", () => {
  it("120 reads and 60 writes a minute per user", async () => {
    const { author, mate, base } = await setup();
    const read = (u: TestUser) => request(app).get(`${base}/tasks/abc`).set("Cookie", u.cookie).set(TEST_RATE_LIMIT_HEADER, "on");
    for (let i = 0; i < 120; i += 1) expect((await read(author)).status).toBe(404);
    expect((await read(author)).status).toBe(429);
    expect((await read(mate)).status).toBe(404);
    const write = (u: TestUser) =>
      request(app).post(`${base}/tasks`).set("Cookie", u.cookie).set(TEST_RATE_LIMIT_HEADER, "on").send({ title: "" });
    for (let i = 0; i < 60; i += 1) expect((await write(author)).status).toBe(400);
    expect((await write(author)).status).toBe(429);
  }, 30_000);

  it("never prints task titles, descriptions or names", async () => {
    const { author, mate, base } = await setup();
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    try {
      const task = await create(author, base, { title: "Zanzibar plan", description: "Quixotic", assignedToId: mate.id, dueDate: TODAY });
      await patch(author, base, task.id, { title: "Zanzibar again" });
      await call(mate).post(`${base}/tasks/${task.id}/complete`, {});
      await call(author).get(`${base}/tasks?q=zanzibar`);
      await sendDueSoonReminders(new Date(), [mate.id]);
      const printed = spies.flatMap((spy) => spy.mock.calls.flat().map(String)).join(" ");
      expect(printed).not.toMatch(/Zanzibar|Quixotic|Mo Tester|Ana Tester/);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
