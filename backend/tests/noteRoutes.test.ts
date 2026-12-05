import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { TEST_RATE_LIMIT_HEADER } from "../src/middlewares/rateLimitMiddleware";
import { canChangeNoteVisibility } from "../src/policies/accessPolicies";
import type { WorkspaceAccess } from "../src/types/accessTypes";
import { call, createFixtures } from "./memberTestUtils";
import type { TestUser } from "./memberTestUtils";

// Notes: CRUD, visibility for every role, the list with its filters and pagination, tags,
// conflicts, team deletion and the audit log. Runs against the development database with unique
// users; afterAll deletes only what this file created (their workspaces take the notes).
// The Prisma client is replaced by one that counts queries, for the N+1 check.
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

const fx = createFixtures("note-test");
const NOTE_NOT_FOUND = { message: "Note not found." };
const FORBIDDEN = { message: "You don’t have permission to do this." };

afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

type Body = Record<string, unknown>;

// A team workspace: the owner (admin), a lead, the author and a mate in team A, a member outside
// any team, a stranger; team B (only the lead is in it); and another workspace with its own team.
async function setup() {
  const admin = await fx.makeUser("admin", { firstName: "Ada" });
  const lead = await fx.makeUser("lead", { firstName: "Lea" });
  const author = await fx.makeUser("author", { firstName: "Ana" });
  const mate = await fx.makeUser("mate", { firstName: "Mo" });
  const loner = await fx.makeUser("loner", { firstName: "Lou" });
  const stranger = await fx.makeUser("stranger");
  const ws = await fx.makeWorkspace(admin.id);
  for (const u of [lead, author, mate, loner]) await fx.addMember(ws.id, u.id);
  const teamA = await prisma.team.create({ data: { workspaceId: ws.id, name: `Alpha ${fx.tag}` } });
  const teamB = await prisma.team.create({ data: { workspaceId: ws.id, name: `Beta ${fx.tag}` } });
  await prisma.teamMember.createMany({
    data: [
      { teamId: teamA.id, userId: lead.id, role: "lead" },
      { teamId: teamA.id, userId: author.id, role: "member" },
      { teamId: teamA.id, userId: mate.id, role: "member" },
      { teamId: teamB.id, userId: lead.id, role: "lead" },
    ],
  });
  const otherWs = await fx.makeWorkspace(stranger.id);
  const otherTeam = await prisma.team.create({ data: { workspaceId: otherWs.id, name: `Other ${fx.tag}` } });
  const base = `/api/workspaces/${ws.id}`;
  return { admin, lead, author, mate, loner, stranger, ws, teamA, teamB, otherTeam, base };
}

async function create(user: TestUser, base: string, body: Body = {}) {
  const res = await call(user).post(`${base}/notes`, { title: "A note", ...body });
  expect(res.status).toBe(201);
  return res.body.note as {
    id: number;
    title: string;
    updatedAt: string;
    bullets: { id: number; content: string; position: number }[];
    takeaways: { id: number; content: string; position: number }[];
  };
}

const ids = (res: request.Response) => (res.body.notes as { id: number }[]).map((n) => n.id);

describe("auth and membership", () => {
  it("need a session and a membership (404 for strangers)", async () => {
    const { stranger, base } = await setup();
    expect((await request(app).get(`${base}/notes`)).status).toBe(401);
    expect((await request(app).post(`${base}/notes`).send({ title: "x" })).status).toBe(401);
    const res = await call(stranger).get(`${base}/notes`);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ message: "Workspace not found." });
    expect((await call(stranger).post(`${base}/notes`, { title: "x" })).status).toBe(404);
  });
});

describe("create", () => {
  it("creates with defaults, trimmed plain text, and the session's author and workspace", async () => {
    const { author, ws, base } = await setup();
    const res = await call(author).post(`${base}/notes`, {
      title: "  <b>Weekly</b>\n  sync  ",
      rawContent: "  <script>alert(1)</script>\nline two  ",
      bullets: ["  first ", { content: "second" }],
      takeaways: ["only one"],
    });
    expect(res.status).toBe(201);
    const note = res.body.note;
    expect(note).toMatchObject({
      title: "<b>Weekly</b> sync",
      rawContent: "<script>alert(1)</script>\nline two",
      noteType: "general",
      visibility: "private",
      team: null,
      isPinned: false,
      isArchived: false,
      author: { id: author.id, name: "Ana Tester" },
      tags: [],
      permissions: { edit: true, delete: true, changeVisibility: true },
    });
    expect(note.bullets.map((b: { content: string; position: number }) => [b.content, b.position])).toEqual([
      ["first", 0],
      ["second", 1],
    ]);
    expect(note.takeaways).toHaveLength(1);
    const row = await prisma.note.findUniqueOrThrow({ where: { id: note.id } });
    expect(row).toMatchObject({ userId: author.id, workspaceId: ws.id });
  });

  it("refuses authorId, workspaceId and timestamps from the client", async () => {
    const { author, admin, base } = await setup();
    for (const extra of [
      { authorId: admin.id },
      { userId: admin.id },
      { workspaceId: 1 },
      { createdAt: "2020-01-01T00:00:00.000Z" },
      { updatedAt: "2020-01-01T00:00:00.000Z" },
      { id: 5 },
    ]) {
      const res = await call(author).post(`${base}/notes`, { title: "x", ...extra });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Invalid request.");
    }
    const note = await create(author, base);
    for (const extra of [{ authorId: admin.id }, { workspaceId: 1 }, { createdAt: "2020-01-01T00:00:00.000Z" }]) {
      expect((await call(author).patch(`${base}/notes/${note.id}`, { title: "y", ...extra })).status).toBe(400);
    }
    expect(await prisma.note.count({ where: { userId: admin.id } })).toBe(0);
  });

  it("validates fields and limits", async () => {
    const { author, base } = await setup();
    const bad = async (body: Body, message: string) => {
      const res = await call(author).post(`${base}/notes`, { title: "ok", ...body });
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect(res.body.message).toBe(message);
    };
    await bad({ title: "" }, "Use a title between 1 and 200 characters.");
    await bad({ title: "   " }, "Use a title between 1 and 200 characters.");
    await bad({ title: "x".repeat(201) }, "Use a title between 1 and 200 characters.");
    await bad({ title: "a\u0000b" }, "Use a title between 1 and 200 characters.");
    await bad({ rawContent: "x".repeat(100_001) }, "Your notes can be up to 100,000 characters.");
    await bad({ bullets: Array.from({ length: 201 }, () => "b") }, "A note can have up to 200 bullet points.");
    await bad({ takeaways: Array.from({ length: 51 }, () => "t") }, "A note can have up to 50 key takeaways.");
    await bad({ bullets: ["x".repeat(1001)] }, "Each item can be up to 1,000 characters.");
    await bad({ bullets: ["  "] }, "Each item can be up to 1,000 characters.");
    await bad({ noteType: "essay" }, "Choose a note type.");
    await bad({ visibility: "public" }, "Choose private or team.");
    await bad({ visibility: "team" }, "Choose a team to share this note with.");
    await bad({ visibility: "private", teamId: 1 }, "A private note has no team.");
    await bad({ bullets: [{ id: 1, content: "x" }] }, "Unknown item.");
    // The limits themselves are fine.
    const big = await call(author).post(`${base}/notes`, {
      title: "y".repeat(200),
      rawContent: "z".repeat(100_000),
      bullets: Array.from({ length: 200 }, (_, i) => `b${i}`),
      takeaways: Array.from({ length: 50 }, (_, i) => `t${i}`),
      noteType: "lecture",
    });
    expect(big.status).toBe(201);
    expect(big.body.note.bullets).toHaveLength(200);
  });
});

describe("visibility", () => {
  it("a private note is readable only by its author (404 for everyone else, admins included)", async () => {
    const { admin, lead, author, mate, loner, base } = await setup();
    const note = await create(author, base);
    expect((await call(author).get(`${base}/notes/${note.id}`)).status).toBe(200);
    for (const other of [admin, lead, mate, loner]) {
      const res = await call(other).get(`${base}/notes/${note.id}`);
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject(NOTE_NOT_FOUND);
      expect(ids(await call(other).get(`${base}/notes`))).not.toContain(note.id);
      expect((await call(other).patch(`${base}/notes/${note.id}`, { title: "x" })).status).toBe(404);
      expect((await call(other).delete(`${base}/notes/${note.id}`)).status).toBe(404);
    }
  });

  it("a team note is readable by its author, its team and admins; 404 for other members", async () => {
    const { admin, lead, author, mate, loner, teamA, base } = await setup();
    const note = await create(author, base, { visibility: "team", teamId: teamA.id });
    for (const reader of [author, mate, lead, admin]) {
      const res = await call(reader).get(`${base}/notes/${note.id}`);
      expect(res.status).toBe(200);
      expect(res.body.note.team).toEqual({ id: teamA.id, name: teamA.name });
      expect(ids(await call(reader).get(`${base}/notes`))).toContain(note.id);
    }
    expect((await call(loner).get(`${base}/notes/${note.id}`)).body).toMatchObject(NOTE_NOT_FOUND);
    expect(ids(await call(loner).get(`${base}/notes`))).not.toContain(note.id);
  });

  it("sharing: only with a team of this workspace the author is in", async () => {
    const { author, loner, teamA, teamB, otherTeam, base } = await setup();
    const notInB = await call(author).post(`${base}/notes`, { title: "x", visibility: "team", teamId: teamB.id });
    expect(notInB.status).toBe(403);
    expect(notInB.body.code).toBe("NOT_IN_TEAM");
    const foreign = await call(author).post(`${base}/notes`, { title: "x", visibility: "team", teamId: otherTeam.id });
    expect(foreign.status).toBe(404);
    expect(foreign.body).toMatchObject({ message: "Team not found." });
    expect((await call(author).post(`${base}/notes`, { title: "x", visibility: "team", teamId: 2147483000 })).status).toBe(404);
    expect((await call(loner).post(`${base}/notes`, { title: "x", visibility: "team", teamId: teamA.id })).status).toBe(403);

    const note = await create(author, base);
    const move = await call(author).patch(`${base}/notes/${note.id}`, { visibility: "team", teamId: teamB.id });
    expect(move.status).toBe(403);
    expect(move.body.code).toBe("NOT_IN_TEAM");
    expect((await prisma.note.findUniqueOrThrow({ where: { id: note.id } })).visibility).toBe("private");
    const shared = await call(author).patch(`${base}/notes/${note.id}`, { visibility: "team", teamId: teamA.id });
    expect(shared.status).toBe(200);
    expect(shared.body.note).toMatchObject({ visibility: "team", team: { id: teamA.id } });
    expect((await call(author).patch(`${base}/notes/${note.id}`, { teamId: teamA.id })).status).toBe(400);
    expect((await call(author).patch(`${base}/notes/${note.id}`, { visibility: "team" })).status).toBe(400);
  });

  it("making a note private again: the author only", async () => {
    const { admin, author, mate, teamA, base } = await setup();
    const note = await create(author, base, { visibility: "team", teamId: teamA.id });
    const byAdmin = await call(admin).patch(`${base}/notes/${note.id}`, { visibility: "private" });
    expect(byAdmin.status).toBe(403);
    expect(byAdmin.body.code).toBe("ONLY_AUTHOR_VISIBILITY");
    const byAuthor = await call(author).patch(`${base}/notes/${note.id}`, { visibility: "private", teamId: null });
    expect(byAuthor.status).toBe(200);
    expect(byAuthor.body.note).toMatchObject({ visibility: "private", team: null });
    expect((await call(mate).get(`${base}/notes/${note.id}`)).status).toBe(404);
    expect((await call(admin).get(`${base}/notes/${note.id}`)).status).toBe(404);
  });

  it("Personal workspace: notes are always private", async () => {
    const { author, teamA } = await setup();
    const base = `/api/workspaces/${author.personalId}`;
    const res = await call(author).post(`${base}/notes`, { title: "x", visibility: "team", teamId: teamA.id });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("PERSONAL_NOTES_PRIVATE");
    const note = await create(author, base, { rawContent: "mine" });
    expect((await call(author).patch(`${base}/notes/${note.id}`, { visibility: "team", teamId: teamA.id })).body.code).toBe(
      "PERSONAL_NOTES_PRIVATE",
    );
    const list = await call(author).get(`${base}/notes`);
    expect(ids(list)).toEqual([note.id]);
    expect((await call(author).patch(`${base}/notes/${note.id}`, { isPinned: true })).status).toBe(200);
  });
});

describe("edit and delete follow canEditNote / canDeleteNote", () => {
  it("team note: author and admins edit and delete; lead and team members 403; others 404", async () => {
    const { admin, lead, author, mate, loner, teamA, base } = await setup();
    const note = await create(author, base, { visibility: "team", teamId: teamA.id });
    expect((await call(author).patch(`${base}/notes/${note.id}`, { title: "by author" })).status).toBe(200);
    expect((await call(admin).patch(`${base}/notes/${note.id}`, { title: "by admin" })).status).toBe(200);
    for (const reader of [lead, mate]) {
      const res = await call(reader).patch(`${base}/notes/${note.id}`, { title: "nope" });
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject(FORBIDDEN);
      expect((await call(reader).patch(`${base}/notes/${note.id}`, { isPinned: true })).status).toBe(403);
      expect((await call(reader).patch(`${base}/notes/${note.id}`, { isArchived: true })).status).toBe(403);
      expect((await call(reader).delete(`${base}/notes/${note.id}`)).status).toBe(403);
    }
    expect((await call(loner).patch(`${base}/notes/${note.id}`, { title: "nope" })).status).toBe(404);
    expect((await call(loner).delete(`${base}/notes/${note.id}`)).status).toBe(404);
    // Pinning and archiving: editors (the author; admins for team notes).
    const pinned = await call(admin).patch(`${base}/notes/${note.id}`, { isPinned: true, isArchived: true });
    expect(pinned.body.note).toMatchObject({ isPinned: true, isArchived: true });
    expect((await call(admin).delete(`${base}/notes/${note.id}`)).status).toBe(204);
    expect((await call(author).get(`${base}/notes/${note.id}`)).status).toBe(404);

    const mine = await create(author, base);
    expect((await call(author).delete(`${base}/notes/${mine.id}`)).status).toBe(204);
  });

  it("permissions in the answer mirror the policies", async () => {
    const { admin, mate, author, teamA, base } = await setup();
    const note = await create(author, base, { visibility: "team", teamId: teamA.id });
    const of = async (u: TestUser) => (await call(u).get(`${base}/notes/${note.id}`)).body.note.permissions;
    expect(await of(author)).toEqual({ edit: true, delete: true, changeVisibility: true });
    expect(await of(admin)).toEqual({ edit: true, delete: true, changeVisibility: false });
    expect(await of(mate)).toEqual({ edit: false, delete: false, changeVisibility: false });
  });

  it("a deleted note takes its bullets, takeaways and tag links with it", async () => {
    const { author, base } = await setup();
    const note = await create(author, base, { bullets: ["a"], takeaways: ["b"] });
    await call(author).post(`${base}/notes/${note.id}/tags`, { name: "gone" });
    expect((await call(author).delete(`${base}/notes/${note.id}`)).status).toBe(204);
    expect(await prisma.noteBullet.count({ where: { noteId: note.id } })).toBe(0);
    expect(await prisma.takeaway.count({ where: { noteId: note.id } })).toBe(0);
    expect(await prisma.noteTag.count({ where: { noteId: note.id } })).toBe(0);
    expect((await call(author).delete(`${base}/notes/${note.id}`)).status).toBe(404);
    expect((await call(author).get(`${base}/notes/abc`)).body).toMatchObject(NOTE_NOT_FOUND);
  });
});

describe("bullets and takeaways", () => {
  it("replace the whole list in order, keeping the ids of items sent back", async () => {
    const { author, base } = await setup();
    const note = await create(author, base, { bullets: ["one", "two", "three"], takeaways: ["t1"] });
    const [one, two, three] = note.bullets;
    const res = await call(author).patch(`${base}/notes/${note.id}`, {
      bullets: [{ id: three.id, content: "three" }, "new", { id: one.id, content: "one (edited)" }],
    });
    expect(res.status).toBe(200);
    const bullets = res.body.note.bullets as { id: number; content: string; position: number }[];
    expect(bullets.map((b) => [b.content, b.position])).toEqual([
      ["three", 0],
      ["new", 1],
      ["one (edited)", 2],
    ]);
    expect(bullets[0].id).toBe(three.id);
    expect(bullets[2].id).toBe(one.id);
    expect(await prisma.noteBullet.count({ where: { id: two.id } })).toBe(0);
    // Takeaways untouched when not sent.
    expect(res.body.note.takeaways.map((t: { id: number }) => t.id)).toEqual([note.takeaways[0].id]);
    // Empty list clears it.
    expect((await call(author).patch(`${base}/notes/${note.id}`, { takeaways: [] })).body.note.takeaways).toEqual([]);
  });

  it("refuse ids of another note's items and repeated ids", async () => {
    const { author, base } = await setup();
    const a = await create(author, base, { bullets: ["a"] });
    const b = await create(author, base, { bullets: ["b"] });
    const foreign = await call(author).patch(`${base}/notes/${a.id}`, { bullets: [{ id: b.bullets[0].id, content: "x" }] });
    expect(foreign.status).toBe(400);
    expect(foreign.body.code).toBe("ITEM_NOT_FOUND");
    const twice = await call(author).patch(`${base}/notes/${a.id}`, {
      bullets: [
        { id: a.bullets[0].id, content: "x" },
        { id: a.bullets[0].id, content: "y" },
      ],
    });
    expect(twice.status).toBe(400);
    expect((await prisma.noteBullet.findUniqueOrThrow({ where: { id: b.bullets[0].id } })).content).toBe("b");
  });
});

describe("conflicts", () => {
  it("a stale expectedUpdatedAt gives 409 NOTE_CONFLICT and saves nothing", async () => {
    const { admin, author, teamA, base } = await setup();
    const note = await create(author, base, { visibility: "team", teamId: teamA.id, bullets: ["a"] });
    const first = await call(author).patch(`${base}/notes/${note.id}`, { title: "Mine", expectedUpdatedAt: note.updatedAt });
    expect(first.status).toBe(200);
    const stale = await call(admin).patch(`${base}/notes/${note.id}`, { title: "Theirs", expectedUpdatedAt: note.updatedAt });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("NOTE_CONFLICT");
    expect(stale.body.updatedAt).toBe(first.body.note.updatedAt);
    expect((await prisma.note.findUniqueOrThrow({ where: { id: note.id } })).title).toBe("Mine");
    // Changing only bullets also moves updatedAt, so it is caught too.
    const bulletsOnly = await call(author).patch(`${base}/notes/${note.id}`, {
      bullets: ["b"],
      expectedUpdatedAt: first.body.note.updatedAt,
    });
    expect(bulletsOnly.status).toBe(200);
    expect(bulletsOnly.body.note.updatedAt).not.toBe(first.body.note.updatedAt);
    const again = await call(admin).patch(`${base}/notes/${note.id}`, { title: "x", expectedUpdatedAt: first.body.note.updatedAt });
    expect(again.status).toBe(409);
    expect((await call(admin).patch(`${base}/notes/${note.id}`, { title: "x", expectedUpdatedAt: "nope" })).status).toBe(400);
    expect((await call(author).patch(`${base}/notes/${note.id}`, { expectedUpdatedAt: note.updatedAt })).body.message).toBe(
      "Nothing to change.",
    );
  });
});

describe("list", () => {
  it("filters, tags ANY and ALL with visibility, sorting, pinned first and pagination", async () => {
    const { admin, author, mate, teamA, base } = await setup();
    const p1 = await create(author, base, { title: "Banana", noteType: "lecture" });
    const p2 = await create(author, base, { title: "apple", rawContent: "x".repeat(300) });
    const t1 = await create(author, base, { title: "Cherry", visibility: "team", teamId: teamA.id, noteType: "team_meeting" });
    const t2 = await create(mate, base, { title: "Date", visibility: "team", teamId: teamA.id });
    const archived = await create(author, base, { title: "Elder" });
    await call(author).patch(`${base}/notes/${archived.id}`, { isArchived: true });
    await call(author).patch(`${base}/notes/${p1.id}`, { isPinned: true });

    const list = async (user: TestUser, query = "") => call(user).get(`${base}/notes${query}`);
    // Default: active notes, pinned first, then most recently updated.
    const all = await list(author);
    expect(all.status).toBe(200);
    expect(ids(all)).toEqual([p1.id, t2.id, t1.id, p2.id]);
    const item = all.body.notes.find((n: { id: number }) => n.id === p2.id);
    expect(item.preview).toHaveLength(200);
    expect(item).toMatchObject({ bulletCount: 0, takeawayCount: 0, author: { id: author.id, name: "Ana Tester" }, tags: [] });
    expect(item.rawContent).toBeUndefined();
    expect(all.body.notes.find((n: { id: number }) => n.id === t2.id).team).toEqual({ id: teamA.id, name: teamA.name });

    expect(ids(await list(author, "?archived=true"))).toEqual([archived.id]);
    expect(ids(await list(author, "?archived=all"))).toHaveLength(5);
    expect(ids(await list(author, "?visibility=private"))).toEqual([p1.id, p2.id]);
    expect(ids(await list(author, "?visibility=team"))).toEqual([t2.id, t1.id]);
    expect(ids(await list(author, `?teamId=${teamA.id}`))).toEqual([t2.id, t1.id]);
    expect(ids(await list(author, "?noteType=lecture"))).toEqual([p1.id]);
    expect(ids(await list(author, "?pinned=true"))).toEqual([p1.id]);
    expect(ids(await list(author, "?pinned=false"))).toEqual([t2.id, t1.id, p2.id]);
    expect(ids(await list(author, "?authorId=me"))).toEqual([p1.id, t1.id, p2.id]);
    expect(ids(await list(author, `?authorId=${mate.id}`))).toEqual([t2.id]);
    expect(ids(await list(author, "?sort=title"))).toEqual([p1.id, p2.id, t1.id, t2.id]);
    expect(ids(await list(author, "?sort=title&order=desc"))).toEqual([p1.id, t2.id, t1.id, p2.id]);
    expect(ids(await list(author, "?sort=createdAt&order=asc"))).toEqual([p1.id, p2.id, t1.id, t2.id]);
    const future = new Date(Date.now() + 60_000).toISOString();
    expect(ids(await list(author, `?createdFrom=${encodeURIComponent(future)}`))).toEqual([]);
    expect(ids(await list(author, "?createdTo=2000-01-01"))).toEqual([]);
    expect(ids(await list(author, "?createdFrom=2000-01-01"))).toHaveLength(4);
    // Admin sees team notes and own notes only.
    expect(ids(await list(admin))).toEqual([t2.id, t1.id]);

    // Tags: the caller's own, ANY or ALL, always within what they can read.
    const a = (await call(author).post(`${base}/notes/${p2.id}/tags`, { name: "A" })).body.tag.id;
    const b = (await call(author).post(`${base}/notes/${t1.id}/tags`, { name: "B" })).body.tag.id;
    await request(app).put(`${base}/notes/${t1.id}/tags`).set("Cookie", author.cookie).send({ tagIds: [a, b] });
    await request(app).put(`${base}/notes/${t2.id}/tags`).set("Cookie", author.cookie).send({ tagIds: [b] });
    expect(ids(await list(author, `?tagId=${a}`))).toEqual([t1.id, p2.id]);
    expect(ids(await list(author, `?tagIds=${a},${b}`))).toEqual([t2.id, t1.id, p2.id]);
    expect(ids(await list(author, `?tagIds=${a},${b}&tagMatch=all`))).toEqual([t1.id]);
    // Mate's tag on a team note that later becomes private never brings it back.
    const m = (await call(mate).post(`${base}/notes/${t1.id}/tags`, { name: "M" })).body.tag.id;
    expect(ids(await list(mate, `?tagId=${m}`))).toEqual([t1.id]);
    await call(author).patch(`${base}/notes/${t1.id}`, { visibility: "private" });
    expect(ids(await list(mate, `?tagId=${m}`))).toEqual([]);
    expect(ids(await list(author, `?tagId=${m}`))).toEqual([]);

    // Bad queries.
    for (const q of ["?limit=51", "?limit=0", "?sort=size", "?archived=maybe", "?bogus=1", "?cursor=abc", "?tagMatch=some", "?authorId=x", "?createdFrom=yesterday"]) {
      expect((await list(author, q)).status, q).toBe(400);
    }
  });

  it("cursor pagination walks every note once, across the pinned boundary", async () => {
    const { author, base } = await setup();
    const made: number[] = [];
    for (let i = 0; i < 7; i += 1) made.push((await create(author, base, { title: `n${i}` })).id);
    for (const id of [made[1], made[4]]) await call(author).patch(`${base}/notes/${id}`, { isPinned: true });
    for (const query of ["sort=updatedAt", "sort=title", "sort=createdAt&order=asc"]) {
      const seen: number[] = [];
      let cursor: string | null = null;
      do {
        const res: request.Response = await call(author).get(
          `${base}/notes?limit=2&${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        );
        expect(res.status).toBe(200);
        seen.push(...ids(res));
        cursor = res.body.nextCursor;
      } while (cursor);
      expect(seen.slice(0, 2).sort()).toEqual([made[1], made[4]].sort());
      expect([...seen].sort()).toEqual([...made].sort());
    }
    // A cursor from another sort is refused.
    const first = await call(author).get(`${base}/notes?limit=2&sort=title`);
    expect((await call(author).get(`${base}/notes?limit=2&cursor=${first.body.nextCursor}`)).status).toBe(400);
  });

  it("uses the same number of queries for 3 notes and 30 (no N+1)", async () => {
    const { author, mate, teamA, base } = await setup();
    const count = async () => {
      await settle();
      queries.count = 0;
      const res = await call(author).get(`${base}/notes?limit=50`);
      expect(res.status).toBe(200);
      await settle();
      return { queries: queries.count, notes: res.body.notes.length };
    };
    for (let i = 0; i < 3; i += 1) {
      const n = await create(author, base, { visibility: "team", teamId: teamA.id, bullets: ["b"] });
      await call(author).post(`${base}/notes/${n.id}/tags`, { name: `t${i}` });
    }
    const small = await count();
    for (let i = 0; i < 27; i += 1) {
      const n = await create(i % 2 ? author : mate, base, { visibility: "team", teamId: teamA.id, takeaways: ["t"] });
      await call(author).post(`${base}/notes/${n.id}/tags`, { name: `t${i % 5}` });
    }
    const large = await count();
    expect(small.notes).toBe(3);
    expect(large.notes).toBe(30);
    expect(large.queries).toBe(small.queries);
  });
});

describe("tags on notes", () => {
  it("the list and the detail show only the caller's tags", async () => {
    const { admin, author, mate, teamA, base } = await setup();
    const note = await create(author, base, { visibility: "team", teamId: teamA.id });
    await call(author).post(`${base}/notes/${note.id}/tags`, { name: "Author tag" });
    await call(mate).post(`${base}/notes/${note.id}/tags`, { name: "Mate tag" });
    const names = (tags: { name: string }[]) => tags.map((t) => t.name);
    for (const [user, expected] of [
      [author, ["Author tag"]],
      [mate, ["Mate tag"]],
      [admin, []],
    ] as const) {
      expect(names((await call(user).get(`${base}/notes/${note.id}`)).body.note.tags)).toEqual(expected);
      const listed = (await call(user).get(`${base}/notes`)).body.notes.find((n: { id: number }) => n.id === note.id);
      expect(names(listed.tags)).toEqual(expected);
    }
    // Editing the note never touches anyone's tags.
    await call(author).patch(`${base}/notes/${note.id}`, { title: "Renamed", bullets: ["x"] });
    expect(await prisma.noteTag.count({ where: { noteId: note.id } })).toBe(2);
  });
});

describe("team deletion", () => {
  it("turns the team's notes private, readable by their authors only", async () => {
    const { admin, author, mate, lead, teamA, base } = await setup();
    const a = await create(author, base, { visibility: "team", teamId: teamA.id });
    const m = await create(mate, base, { visibility: "team", teamId: teamA.id });
    const res = await call(admin).delete(`${base}/teams/${teamA.id}`);
    expect(res.status).toBe(200);
    expect(res.body.notesMadePrivate).toBe(2);
    const own = await call(author).get(`${base}/notes/${a.id}`);
    expect(own.body.note).toMatchObject({ visibility: "private", team: null });
    for (const other of [admin, mate, lead]) expect((await call(other).get(`${base}/notes/${a.id}`)).status).toBe(404);
    expect((await call(mate).get(`${base}/notes/${m.id}`)).status).toBe(200);
    expect(ids(await call(admin).get(`${base}/notes`))).toEqual([]);
    // And sharing with the deleted team is a 404.
    expect((await call(author).patch(`${base}/notes/${a.id}`, { visibility: "team", teamId: teamA.id })).status).toBe(404);
  });
});

describe("duplicate", () => {
  it("makes a private copy for anyone who can read the note, without tags", async () => {
    const { author, mate, loner, teamA, base } = await setup();
    const note = await create(author, base, {
      visibility: "team",
      teamId: teamA.id,
      rawContent: "raw",
      bullets: ["b1", "b2"],
      takeaways: ["t1"],
    });
    await call(author).post(`${base}/notes/${note.id}/tags`, { name: "Tagged" });
    const copy = await call(mate).post(`${base}/notes/${note.id}/duplicate`, {});
    expect(copy.status).toBe(201);
    expect(copy.body.note).toMatchObject({
      title: "A note",
      visibility: "private",
      team: null,
      rawContent: "raw",
      author: { id: mate.id },
      tags: [],
      isPinned: false,
    });
    expect(copy.body.note.bullets.map((b: { content: string }) => b.content)).toEqual(["b1", "b2"]);
    expect((await call(author).get(`${base}/notes/${copy.body.note.id}`)).status).toBe(404);
    const titled = await call(mate).post(`${base}/notes/${note.id}/duplicate`, { title: "My copy" });
    expect(titled.body.note.title).toBe("My copy");
    expect((await call(loner).post(`${base}/notes/${note.id}/duplicate`, {})).status).toBe(404);
  });
});

describe("audit log", () => {
  it("records team note creation, visibility changes and deletion, never private notes or content", async () => {
    const { admin, author, teamA, ws, base } = await setup();
    const entries = async () =>
      prisma.auditLog.findMany({ where: { workspaceId: ws.id, action: { startsWith: "NOTE_" } }, orderBy: { id: "asc" } });

    const priv = await create(author, base, { title: "Secret", rawContent: "very private content" });
    await call(author).patch(`${base}/notes/${priv.id}`, { title: "Still secret", isPinned: true });
    await call(author).delete(`${base}/notes/${priv.id}`);
    expect(await entries()).toEqual([]);

    const team = await create(author, base, {
      title: "Plan for mail sara@example.com",
      rawContent: "TEAM-CONTENT",
      visibility: "team",
      teamId: teamA.id,
    });
    await call(author).patch(`${base}/notes/${team.id}`, { title: "Plan", rawContent: "EDITED-CONTENT", isPinned: true });
    await call(author).patch(`${base}/notes/${team.id}`, { visibility: "private" });
    await call(author).patch(`${base}/notes/${team.id}`, { visibility: "team", teamId: teamA.id });
    await call(admin).delete(`${base}/notes/${team.id}`);

    const log = await entries();
    expect(log.map((e) => e.action)).toEqual([
      "NOTE_CREATED",
      "NOTE_VISIBILITY_CHANGED",
      "NOTE_VISIBILITY_CHANGED",
      "NOTE_DELETED",
    ]);
    expect(log[0]).toMatchObject({ userId: author.id, entityType: "note", entityId: team.id });
    expect(log[0].metadata).toMatchObject({ noteId: team.id, noteTitle: "Plan for mail …", teamId: teamA.id, teamName: teamA.name });
    expect(log[1].metadata).toMatchObject({ fromVisibility: "team", toVisibility: "private", fromTeamId: teamA.id, teamId: null });
    expect(log[2].metadata).toMatchObject({ fromVisibility: "private", toVisibility: "team", teamId: teamA.id });
    expect(log[3]).toMatchObject({ userId: admin.id });
    const text = JSON.stringify(log.map((e) => e.metadata));
    expect(text).not.toMatch(/CONTENT|very private|Secret|rawContent|bullets/);
    // The admin's Activity list shows them.
    const activity = await call(admin).get(`${base}/audit-logs?action=notes`);
    expect(activity.body.entries).toHaveLength(4);
    // No notifications for notes.
    expect(await prisma.notification.count({ where: { userId: { in: [admin.id, author.id] } } })).toBe(0);
  });
});

describe("rate limits", () => {
  it("120 reads and 60 writes a minute per user", async () => {
    const { author, mate, base } = await setup();
    const read = (u: TestUser) => request(app).get(`${base}/notes/abc`).set("Cookie", u.cookie).set(TEST_RATE_LIMIT_HEADER, "on");
    for (let i = 0; i < 120; i += 1) expect((await read(author)).status).toBe(404);
    expect((await read(author)).status).toBe(429);
    expect((await read(mate)).status).toBe(404);
    const write = (u: TestUser) =>
      request(app).post(`${base}/notes`).set("Cookie", u.cookie).set(TEST_RATE_LIMIT_HEADER, "on").send({ title: "" });
    for (let i = 0; i < 60; i += 1) expect((await write(author)).status).toBe(400);
    expect((await write(author)).status).toBe(429);
  });
});

describe("policies", () => {
  it("canChangeNoteVisibility: the author only, in the note's workspace", () => {
    const access: WorkspaceAccess = { userId: 1, workspaceId: 10, type: "team", role: "admin", isOwner: true, teams: [] };
    const note = { id: 1, userId: 1, workspaceId: 10, teamId: 3, visibility: "team" as const };
    expect(canChangeNoteVisibility(access, note)).toBe(true);
    expect(canChangeNoteVisibility(access, { ...note, userId: 2 })).toBe(false);
    expect(canChangeNoteVisibility(access, { ...note, workspaceId: 11 })).toBe(false);
  });
});
