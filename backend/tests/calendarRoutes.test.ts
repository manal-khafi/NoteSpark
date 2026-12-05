import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { TEST_RATE_LIMIT_HEADER } from "../src/middlewares/rateLimitMiddleware";
import { canChangeTaskDueDate, canEditTask } from "../src/policies/accessPolicies";
import { loadWorkspaceAccess } from "../src/services/accessService";
import { addDays, resourceOf, utcToday } from "../src/services/taskService";
import { call, createFixtures } from "./memberTestUtils";
import type { TestUser } from "./memberTestUtils";

// The calendar: range validation and limits, visibility of tasks and notes, filters, the
// permissions sent with each event, per-day counts, and moving a task through the existing
// PATCH. Runs against the development database with unique users; afterAll deletes only what
// this file created. Email is mocked.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("calendar-test");
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

type TaskEvent = {
  type: "task";
  id: number;
  title: string;
  date: string;
  status: string;
  isOverdue: boolean;
  assignee: { id: number; name: string; deactivated: boolean } | null;
  sourceNote: { id: number; title: string } | null;
  noteHidden: boolean;
  canEdit: boolean;
  canChangeDate: boolean;
};
type NoteEvent = {
  type: "note";
  id: number;
  title: string;
  date: string;
  noteType: string;
  visibility: string;
  team: { id: number; name: string } | null;
  author: { id: number; name: string };
  isPinned: boolean;
  tags: { id: number; name: string }[];
  canEdit: boolean;
};
type Calendar = {
  events: (TaskEvent | NoteEvent)[];
  counts: Record<string, { tasks: number; notes: number; total: number }>;
  truncated: boolean;
};

// A fixed month far from today, so no other test data can land in it.
const FROM = "2031-03-01";
const TO = "2031-03-31";
const day = (n: number) => `2031-03-${String(n).padStart(2, "0")}`;
const at = (d: string) => new Date(`${d}T00:00:00.000Z`);

// A team workspace: the owner (admin, in team A), an author and a mate in team A, a member
// outside the team (loner), and a stranger.
async function setup() {
  const admin = await fx.makeUser("admin", { firstName: "Ada" });
  const author = await fx.makeUser("author", { firstName: "Ana" });
  const mate = await fx.makeUser("mate", { firstName: "Mo" });
  const loner = await fx.makeUser("loner", { firstName: "Lou" });
  const stranger = await fx.makeUser("stranger");
  const ws = await fx.makeWorkspace(admin.id);
  for (const u of [author, mate, loner]) await fx.addMember(ws.id, u.id);
  const teamA = await prisma.team.create({ data: { workspaceId: ws.id, name: `Alpha ${fx.tag}` } });
  await prisma.teamMember.createMany({
    data: [admin, author, mate].map((u) => ({ teamId: teamA.id, userId: u.id, role: "member" as const })),
  });
  const base = `/api/workspaces/${ws.id}`;
  const note = (data: { userId: number; title: string; date: string; team?: boolean; type?: "lecture" | "general"; archived?: boolean; pinned?: boolean }) =>
    prisma.note.create({
      data: {
        workspaceId: ws.id,
        userId: data.userId,
        title: data.title,
        rawContent: "",
        noteDate: at(data.date),
        noteType: data.type ?? "general",
        isArchived: data.archived ?? false,
        isPinned: data.pinned ?? false,
        ...(data.team ? { visibility: "team" as const, teamId: teamA.id } : {}),
      },
    });
  const teamNote = await note({ userId: author.id, title: "Team lecture", date: day(3), team: true, type: "lecture", pinned: true });
  const privateNote = await note({ userId: author.id, title: "Private diary HIDDENTITLE", date: day(4) });
  const archived = await note({ userId: author.id, title: "Old archived", date: day(5), archived: true });
  const outside = await note({ userId: author.id, title: "April note", date: "2031-04-01" });
  return { admin, author, mate, loner, stranger, ws, teamA, base, teamNote, privateNote, archived, outside };
}

async function calendar(user: TestUser, base: string, query = "") {
  const res = await call(user).get(`${base}/calendar?from=${FROM}&to=${TO}${query ? `&${query}` : ""}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as Calendar;
}
const put = (user: TestUser, path: string, body: object) => request(app).put(path).set("Cookie", user.cookie).send(body);
const ids = (cal: Calendar, type: "task" | "note") =>
  cal.events.filter((e) => e.type === type).map((e) => e.id).sort((a, b) => a - b);
const sorted = (...list: number[]) => [...list].sort((a, b) => a - b);
async function task(user: TestUser, base: string, body: Record<string, unknown>) {
  const res = await call(user).post(`${base}/tasks`, { title: "A task", ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.task as { id: number };
}

describe("range", () => {
  it("validates the dates, the order and the 62-day limit", async () => {
    const { author, base } = await setup();
    const get = (q: string) => call(author).get(`${base}/calendar?${q}`);
    expect((await get("")).status).toBe(400);
    expect((await get(`from=${FROM}`)).status).toBe(400);
    expect((await get("from=2031-02-30&to=2031-03-01")).status).toBe(400);
    expect((await get("from=2031-03-10&to=2031-03-09")).body.message).toBe("from must be on or before to.");
    const tooLarge = await get("from=2031-01-01&to=2031-03-04");
    expect(tooLarge.status).toBe(400);
    expect(tooLarge.body.code).toBe("CALENDAR_RANGE_TOO_LARGE");
    expect((await get("from=2031-01-01&to=2031-03-03")).status).toBe(200); // 62 days
    expect((await get(`from=${FROM}&to=${FROM}`)).status).toBe(200);
    expect((await get(`from=${FROM}&to=${TO}&include=events`)).status).toBe(400);
    expect((await get(`from=${FROM}&to=${TO}&bogus=1`)).status).toBe(400);
    expect((await get(`from=${FROM}&to=${TO}&q=a`)).status).toBe(400);
    expect((await get(`from=${FROM}&to=${TO}&assignee=someone`)).status).toBe(400);
  });

  it("returns events in the range only, archived notes left out by default", async () => {
    const { author, base, teamNote, privateNote, archived, outside } = await setup();
    const inside = await task(author, base, { dueDate: day(10) });
    await task(author, base, { dueDate: "2031-04-01" });
    await task(author, base, { dueDate: "2031-02-28" });
    await task(author, base, {}); // no due date: never on the calendar
    const cal = await calendar(author, base);
    expect(ids(cal, "task")).toEqual([inside.id]);
    expect(ids(cal, "note")).toEqual(sorted(teamNote.id, privateNote.id));
    expect(ids(cal, "note")).not.toContain(outside.id);
    expect(ids(await calendar(author, base, "archived=all"), "note")).toContain(archived.id);
    expect(ids(await calendar(author, base, "archived=true"), "note")).toEqual([archived.id]);
    // Both ends included.
    const edges = await task(author, base, { dueDate: FROM });
    const last = await task(author, base, { dueDate: TO });
    expect(ids(await calendar(author, base), "task")).toEqual(sorted(inside.id, edges.id, last.id));
  });

  it("returns at most 1000 events, sorted by date, with truncated set", async () => {
    const { author, ws, base } = await setup();
    await prisma.task.createMany({
      data: Array.from({ length: 1001 }, (_, i) => ({
        workspaceId: ws.id,
        createdById: author.id,
        title: `bulk ${i}`,
        dueDate: at(day(1 + (i % 28))),
      })),
    });
    const cal = await calendar(author, base, "include=tasks");
    expect(cal.events).toHaveLength(1000);
    expect(cal.truncated).toBe(true);
    const dates = cal.events.map((e) => e.date);
    expect(dates).toEqual([...dates].sort());
    expect((await calendar(author, base, "include=notes")).truncated).toBe(false);
  }, 30_000);
});

describe("visibility", () => {
  it("another user's private note never appears (author, team member, outsider, admin)", async () => {
    const { admin, author, mate, loner, base, teamNote, privateNote } = await setup();
    expect(ids(await calendar(author, base), "note")).toEqual(sorted(teamNote.id, privateNote.id));
    expect(ids(await calendar(mate, base), "note")).toEqual([teamNote.id]);
    expect(ids(await calendar(admin, base), "note")).toEqual([teamNote.id]);
    expect(ids(await calendar(loner, base), "note")).toEqual([]);
    for (const u of [admin, mate, loner]) expect(JSON.stringify(await calendar(u, base))).not.toContain("HIDDENTITLE");
  });

  it("a stranger gets 404 for the workspace", async () => {
    const { stranger, base } = await setup();
    expect((await call(stranger).get(`${base}/calendar?from=${FROM}&to=${TO}`)).status).toBe(404);
  });

  it("tasks follow the task read rules; a hidden note's task shows without the note", async () => {
    const { admin, author, mate, loner, base, teamNote, privateNote } = await setup();
    const team = await task(author, base, { noteId: teamNote.id, dueDate: day(6) });
    const priv = await task(author, base, { noteId: privateNote.id, assignedToId: loner.id, dueDate: day(7) });
    const alone = await task(mate, base, { dueDate: day(8) });
    expect(ids(await calendar(author, base), "task")).toEqual(sorted(team.id, priv.id));
    expect(ids(await calendar(mate, base), "task")).toEqual(sorted(team.id, alone.id));
    expect(ids(await calendar(admin, base), "task")).toEqual([team.id]);
    const lonerCal = await calendar(loner, base);
    expect(ids(lonerCal, "task")).toEqual([priv.id]);
    expect(lonerCal.events[0]).toMatchObject({ sourceNote: null, noteHidden: true });
    expect(JSON.stringify(lonerCal)).not.toContain("HIDDENTITLE");
    expect(JSON.stringify(lonerCal)).not.toContain(`"noteId":${privateNote.id}`);
  });

  it("the tag filter uses only the caller's own tags", async () => {
    const { author, mate, base, teamNote } = await setup();
    const mine = await call(author).post(`${base}/tags`, { name: `Mine ${fx.tag}` });
    expect(mine.status).toBe(201);
    await put(author, `${base}/notes/${teamNote.id}/tags`, { tagIds: [mine.body.tag.id] });
    const withTag = await calendar(author, base, `tagIds=${mine.body.tag.id}`);
    expect(ids(withTag, "note")).toEqual([teamNote.id]);
    expect((withTag.events.find((e) => e.type === "note") as NoteEvent).tags.map((t) => t.id)).toEqual([mine.body.tag.id]);
    // Someone else's tag id matches nothing, and they never see the author's tags.
    expect(ids(await calendar(mate, base, `tagIds=${mine.body.tag.id}`), "note")).toEqual([]);
    expect((await calendar(mate, base)).events.every((e) => e.type !== "note" || e.tags.length === 0)).toBe(true);
  });
});

describe("filters", () => {
  it("note type, tags ANY and ALL, include, and title search with accents", async () => {
    const { author, base, teamNote, privateNote } = await setup();
    const reunion = await prisma.note.create({
      data: { workspaceId: teamNote.workspaceId, userId: author.id, title: "Réunion budget", rawContent: "", noteDate: at(day(9)) },
    });
    const t = await task(author, base, { title: "Préparer la réunion", dueDate: day(9) });
    expect(ids(await calendar(author, base, "noteType=lecture"), "note")).toEqual([teamNote.id]);
    const a = (await call(author).post(`${base}/tags`, { name: `A ${fx.tag}` })).body.tag.id;
    const b = (await call(author).post(`${base}/tags`, { name: `B ${fx.tag}` })).body.tag.id;
    await put(author, `${base}/notes/${teamNote.id}/tags`, { tagIds: [a, b] });
    await put(author, `${base}/notes/${privateNote.id}/tags`, { tagIds: [a] });
    expect(ids(await calendar(author, base, `tagIds=${a},${b}&tagMatch=any`), "note")).toEqual(sorted(teamNote.id, privateNote.id));
    expect(ids(await calendar(author, base, `tagIds=${a},${b}&tagMatch=all`), "note")).toEqual([teamNote.id]);
    const onlyTasks = await calendar(author, base, "include=tasks");
    expect(onlyTasks.events.every((e) => e.type === "task")).toBe(true);
    const onlyNotes = await calendar(author, base, "include=notes");
    expect(onlyNotes.events.every((e) => e.type === "note")).toBe(true);
    const search = await calendar(author, base, `q=${encodeURIComponent("REUNION")}`);
    expect(ids(search, "note")).toEqual([reunion.id]);
    expect(ids(search, "task")).toEqual([t.id]);
    expect((await calendar(author, base, "q=%25%25")).events).toEqual([]);
  });

  it("assignee (me, member, unassigned) and task status", async () => {
    const { author, mate, base } = await setup();
    const mine = await task(author, base, { assignedToId: author.id, dueDate: day(11) });
    const theirs = await task(author, base, { assignedToId: mate.id, dueDate: day(12) });
    const nobody = await task(author, base, { dueDate: day(13) });
    await call(author).post(`${base}/tasks/${nobody.id}/complete`, {});
    expect(ids(await calendar(author, base, "assignee=me"), "task")).toEqual([mine.id]);
    expect(ids(await calendar(author, base, `assignee=${mate.id}`), "task")).toEqual([theirs.id]);
    expect(ids(await calendar(author, base, "assignee=unassigned"), "task")).toEqual([nobody.id]);
    expect(ids(await calendar(author, base, "assignee=any"), "task")).toEqual(sorted(mine.id, theirs.id, nobody.id));
    expect(ids(await calendar(author, base, "taskStatus=open"), "task")).toEqual(sorted(mine.id, theirs.id));
    expect(ids(await calendar(author, base, "taskStatus=completed"), "task")).toEqual([nobody.id]);
  });
});

describe("events", () => {
  it("canEdit and canChangeDate match the task policies (creator, assignee, admin, outsider)", async () => {
    const { admin, author, mate, loner, ws, base, teamNote } = await setup();
    const created = await task(author, base, { noteId: teamNote.id, assignedToId: mate.id, dueDate: day(14) });
    const row = await prisma.task.findUniqueOrThrow({
      where: { id: created.id },
      select: {
        id: true, workspaceId: true, createdById: true, assignedToId: true, status: true,
        note: { select: { id: true, title: true, visibility: true, userId: true, workspaceId: true, teamId: true } },
      },
    });
    for (const user of [author, mate, admin, loner]) {
      const access = (await loadWorkspaceAccess(user.id, ws.id))!;
      const event = (await calendar(user, base)).events.find((e) => e.type === "task" && e.id === created.id) as TaskEvent | undefined;
      if (user === loner) {
        expect(event).toBeUndefined();
        continue;
      }
      expect(event?.canEdit).toBe(canEditTask(access, resourceOf(row)));
      expect(event?.canChangeDate).toBe(canChangeTaskDueDate(access, resourceOf(row)));
    }
    const forAuthor = (await calendar(author, base)).events.find((e) => e.id === created.id) as TaskEvent;
    expect(forAuthor).toMatchObject({ canEdit: true, canChangeDate: true, assignee: { id: mate.id, name: "Mo Tester" } });
    const forAdmin = (await calendar(admin, base)).events.find((e) => e.id === created.id) as TaskEvent;
    expect(forAdmin).toMatchObject({ canEdit: false, canChangeDate: false });
  });

  it("notes carry their fields and canEdit; per-day counts match the events", async () => {
    const { admin, author, base, teamNote } = await setup();
    await task(author, base, { dueDate: day(3) });
    await task(author, base, { dueDate: day(3) });
    const cal = await calendar(author, base);
    const note = cal.events.find((e) => e.type === "note" && e.id === teamNote.id) as NoteEvent;
    expect(note).toMatchObject({
      date: day(3),
      noteType: "lecture",
      visibility: "team",
      isPinned: true,
      author: { id: author.id, name: "Ana Tester" },
      canEdit: true,
    });
    expect(note.team?.name).toContain("Alpha");
    // Admins can edit team notes (canEditNote).
    expect(((await calendar(admin, base)).events.find((e) => e.id === teamNote.id) as NoteEvent).canEdit).toBe(true);
    expect(cal.counts[day(3)]).toEqual({ tasks: 2, notes: 1, total: 3 });
    const expected: Record<string, { tasks: number; notes: number; total: number }> = {};
    for (const e of cal.events) {
      const c = (expected[e.date] ??= { tasks: 0, notes: 0, total: 0 });
      if (e.type === "task") c.tasks += 1;
      else c.notes += 1;
      c.total += 1;
    }
    expect(cal.counts).toEqual(expected);
    // Overdue: an open task due before today.
    const late = await task(author, base, { dueDate: addDays(utcToday(), -1) });
    const yesterday = addDays(utcToday(), -1);
    const res = await call(author).get(`${base}/calendar?from=${yesterday}&to=${yesterday}`);
    expect(res.body.events.find((e: TaskEvent) => e.id === late.id)).toMatchObject({ isOverdue: true });
  });
});

describe("moving a task (PATCH /tasks/:taskId { dueDate })", () => {
  it("works for the creator and the assignee, changes only the due date, and is refused otherwise", async () => {
    const { admin, author, mate, loner, base, teamNote } = await setup();
    const created = await task(author, base, { title: "Movable", description: "Keep me", noteId: teamNote.id, assignedToId: mate.id, dueDate: day(15) });
    const before = await prisma.task.findUniqueOrThrow({ where: { id: created.id } });
    expect((await call(author).patch(`${base}/tasks/${created.id}`, { dueDate: day(16) })).body.task.dueDate).toBe(day(16));
    expect((await call(mate).patch(`${base}/tasks/${created.id}`, { dueDate: day(17) })).body.task.dueDate).toBe(day(17));
    const after = await prisma.task.findUniqueOrThrow({ where: { id: created.id } });
    expect({ ...after, dueDate: null, updatedAt: null, dueSoonNotifiedFor: null }).toEqual({
      ...before,
      dueDate: null,
      updatedAt: null,
      dueSoonNotifiedFor: null,
    });
    const refused = await call(admin).patch(`${base}/tasks/${created.id}`, { dueDate: day(18) });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("TASK_DUE_DATE_FORBIDDEN");
    expect((await call(loner).patch(`${base}/tasks/${created.id}`, { dueDate: day(18) })).status).toBe(404);
    expect(ids(await calendar(author, base), "task")).toEqual([created.id]);
    expect((await calendar(author, base)).events.find((e) => e.id === created.id)?.date).toBe(day(17));
  });
});

describe("creating from a day", () => {
  it("POST /notes accepts a noteDate and the note appears on that day", async () => {
    const { author, base } = await setup();
    const res = await call(author).post(`${base}/notes`, { title: "On the 20th", noteDate: day(20) });
    expect(res.status).toBe(201);
    expect(res.body.note.noteDate).toBe(day(20));
    expect((await calendar(author, base)).events.find((e) => e.id === res.body.note.id)?.date).toBe(day(20));
    expect((await call(author).post(`${base}/notes`, { title: "x", noteDate: "2031-02-30" })).status).toBe(400);
    expect((await call(author).post(`${base}/notes`, { title: "x", noteDate: "2031-03-20T10:00:00Z" })).status).toBe(400);
    const plain = await call(author).post(`${base}/notes`, { title: "Today" });
    expect(plain.body.note.noteDate).toBe(utcToday());
  });

  it("works in a Personal workspace", async () => {
    const { author } = await setup();
    const personal = `/api/workspaces/${author.personalId}`;
    const t = await task(author, personal, { dueDate: day(21), assignedToId: author.id });
    const n = await call(author).post(`${personal}/notes`, { title: "Mine", noteDate: day(21) });
    const cal = await calendar(author, personal);
    expect(sorted(...cal.events.map((e) => e.id))).toEqual(sorted(t.id, n.body.note.id));
  });
});

describe("rate limit and logs", () => {
  it("60 calendar reads a minute per user", async () => {
    const { author, mate, base } = await setup();
    const read = (u: TestUser) =>
      request(app).get(`${base}/calendar?from=x`).set("Cookie", u.cookie).set(TEST_RATE_LIMIT_HEADER, "on");
    for (let i = 0; i < 60; i += 1) expect((await read(author)).status).toBe(400);
    expect((await read(author)).status).toBe(429);
    expect((await read(mate)).status).toBe(400);
  });

  it("never prints titles and writes no audit entry", async () => {
    const { author, ws, base } = await setup();
    const auditBefore = await prisma.auditLog.count({ where: { workspaceId: ws.id } });
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    try {
      await calendar(author, base, "q=lecture");
      await calendar(author, base);
      const printed = spies.flatMap((spy) => spy.mock.calls.flat().map(String)).join(" ");
      expect(printed).not.toMatch(/Team lecture|HIDDENTITLE/);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(await prisma.auditLog.count({ where: { workspaceId: ws.id } })).toBe(auditBefore);
  });
});
