import { afterAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { TEST_RATE_LIMIT_HEADER } from "../src/middlewares/rateLimitMiddleware";
import { exportAccount } from "../src/services/accountExportService";
import { COMMENTS_PER_ITEM, type CommentItem } from "../src/types/commentTypes";
import { PASSWORD, call, createFixtures, type TestUser } from "./memberTestUtils";

// Comments and mentions: who reads, writes, edits and deletes; what happens when an item changes
// hands; notifications; the sharing warning; the export and account deletion.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("comment-test");
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

// admin owns the workspace (in no team); author, lead and mate are in team A; loner in team B.
async function setup() {
  const [admin, author, lead, mate, loner, stranger] = await Promise.all(
    ["Ada", "Ana", "Lea", "Mo", "Lou", "Sam"].map((firstName) => fx.makeUser(firstName.toLowerCase(), { firstName })),
  );
  const ws = await fx.makeWorkspace(admin.id);
  for (const u of [author, lead, mate, loner]) await fx.addMember(ws.id, u.id);
  const teamA = await prisma.team.create({ data: { workspaceId: ws.id, name: "Alpha" } });
  const teamB = await prisma.team.create({ data: { workspaceId: ws.id, name: "Beta" } });
  await prisma.teamMember.createMany({
    data: [
      { teamId: teamA.id, userId: author.id, role: "member" },
      { teamId: teamB.id, userId: author.id, role: "member" },
      { teamId: teamA.id, userId: lead.id, role: "lead" },
      { teamId: teamA.id, userId: mate.id, role: "member" },
      { teamId: teamB.id, userId: loner.id, role: "member" },
    ],
  });
  const base = `/api/workspaces/${ws.id}`;
  const teamNote = await prisma.note.create({
    data: { workspaceId: ws.id, userId: author.id, teamId: teamA.id, visibility: "team", title: "Team plan", rawContent: "-" },
  });
  const privateNote = await prisma.note.create({ data: { workspaceId: ws.id, userId: author.id, title: "Diary", rawContent: "-" } });
  return { admin, author, lead, mate, loner, stranger, ws, teamA, teamB, base, teamNote, privateNote };
}
type Scene = Awaited<ReturnType<typeof setup>>;

const noteAt = (s: Scene, id = s.teamNote.id) => `${s.base}/notes/${id}`;
const taskAt = (s: Scene, id: number) => `${s.base}/tasks/${id}`;
async function add(user: TestUser, at: string, body = "Hello") {
  const res = await call(user).post(`${at}/comments`, { body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.comment as CommentItem;
}
const list = async (user: TestUser, at: string) => (await call(user).get(`${at}/comments`)).body as { comments: CommentItem[]; total: number };
const people = async (user: TestUser, at: string) =>
  ((await call(user).get(`${at}/mentionable`)).body.people as { id: number }[]).map((p) => p.id).sort();
const ids = (...users: TestUser[]) => users.map((u) => u.id).sort();
const makeTask = (s: Scene, createdById: number, extra: { noteId?: number; assignedToId?: number } = {}) =>
  prisma.task.create({ data: { workspaceId: s.ws.id, createdById, title: "Call the client", ...extra } });
const bell = async (user: TestUser) => {
  const res = await call(user).get("/api/notifications");
  const count = await call(user).get("/api/notifications/unread-count");
  const mentions = (res.body.notifications as { type: string; commentId: number; noteId: number | null; taskId: number | null; payload: Record<string, unknown> }[]).filter(
    (n) => n.type === "COMMENT_MENTION",
  );
  return { mentions, unread: count.body.count as number };
};
const exported = async (userId: number) => {
  let text = "";
  for await (const piece of exportAccount(userId)) text += piece;
  return { text, data: JSON.parse(text) };
};

describe("the database", () => {
  it("refuses a comment on both a note and a task, or on neither", async () => {
    const s = await setup();
    const task = await makeTask(s, s.author.id);
    const base = { authorId: s.author.id, body: "x" };
    await expect(prisma.comment.create({ data: base })).rejects.toThrow(/comments_one_parent/);
    await expect(prisma.comment.create({ data: { ...base, noteId: s.teamNote.id, taskId: task.id } })).rejects.toThrow(/comments_one_parent/);
    const onNote = await prisma.comment.create({ data: { ...base, noteId: s.teamNote.id } });
    await prisma.comment.create({ data: { ...base, taskId: task.id } });
    await expect(prisma.comment.update({ where: { id: onNote.id }, data: { noteId: null } })).rejects.toThrow(/comments_one_parent/);
  });
});

describe("who can do what", () => {
  it("lets only the people who can read a note read and write its comments", async () => {
    const s = await setup();
    const comment = await add(s.mate, noteAt(s));
    for (const user of [s.admin, s.author, s.lead, s.mate]) {
      expect((await list(user, noteAt(s))).comments.map((c) => c.id)).toEqual([comment.id]);
    }
    for (const user of [s.loner, s.stranger]) {
      for (const res of [
        await call(user).get(`${noteAt(s)}/comments`),
        await call(user).get(`${noteAt(s)}/mentionable`),
        await call(user).post(`${noteAt(s)}/comments`, { body: "x" }),
        await call(user).patch(`${noteAt(s)}/comments/${comment.id}`, { body: "x" }),
        await call(user).delete(`${noteAt(s)}/comments/${comment.id}`),
      ]) {
        expect(res.status).toBe(404);
        expect(JSON.stringify(res.body)).not.toContain("Hello");
      }
    }
    expect((await request(app).get(`${noteAt(s)}/comments`)).status).toBe(401);
  });

  it("keeps a private note's comments to its author, also from admins", async () => {
    const s = await setup();
    await add(s.author, noteAt(s, s.privateNote.id), "To myself");
    expect((await call(s.admin).get(`${noteAt(s, s.privateNote.id)}/comments`)).status).toBe(404);
    expect(await people(s.author, noteAt(s, s.privateNote.id))).toEqual([]);
  });

  it("only the author edits; the author, the note's author and admins delete", async () => {
    const s = await setup();
    const comment = await add(s.mate, noteAt(s));
    const path = `${noteAt(s)}/comments/${comment.id}`;
    for (const user of [s.admin, s.author, s.lead]) expect((await call(user).patch(path, { body: "changed" })).status).toBe(403);
    expect((await call(s.lead).delete(path)).status).toBe(403);
    const edited = await call(s.mate).patch(path, { body: "Better" });
    expect(edited.body.comment).toMatchObject({ body: "Better", editedAt: expect.any(String) });
    const flags = async (user: TestUser) => (await list(user, noteAt(s))).comments[0].permissions;
    expect(await flags(s.mate)).toEqual({ edit: true, delete: true });
    expect(await flags(s.author)).toEqual({ edit: false, delete: true });
    expect(await flags(s.admin)).toEqual({ edit: false, delete: true });
    expect(await flags(s.lead)).toEqual({ edit: false, delete: false });
    expect((await call(s.author).delete(path)).status).toBe(204);
    expect((await call(s.admin).delete(`${noteAt(s)}/comments/${(await add(s.mate, noteAt(s))).id}`)).status).toBe(204);
  });

  it("saving the same text doesn't mark a comment as edited", async () => {
    const s = await setup();
    const comment = await add(s.mate, noteAt(s));
    expect((await call(s.mate).patch(`${noteAt(s)}/comments/${comment.id}`, { body: " Hello " })).body.comment.editedAt).toBeNull();
  });

  it("finds a comment only through its own note or task", async () => {
    const s = await setup();
    const task = await makeTask(s, s.mate.id);
    const comment = await add(s.mate, noteAt(s));
    expect((await call(s.mate).delete(`${taskAt(s, task.id)}/comments/${comment.id}`)).status).toBe(404);
    expect((await call(s.mate).get(`${noteAt(s)}/comments?before=abc`)).status).toBe(400);
    expect((await call(s.mate).get(`/api/workspaces/${s.mate.personalId}/notes/${s.teamNote.id}/comments`)).status).toBe(404);
  });

  it("a task without a note: its creator and assignee only", async () => {
    const s = await setup();
    const task = await makeTask(s, s.author.id, { assignedToId: s.loner.id });
    const comment = await add(s.loner, taskAt(s, task.id));
    expect((await call(s.admin).get(`${taskAt(s, task.id)}/comments`)).status).toBe(404);
    expect((await call(s.author).delete(`${taskAt(s, task.id)}/comments/${comment.id}`)).status).toBe(204);
    // Unassigned: they lose the comments, their own included.
    await add(s.loner, taskAt(s, task.id));
    await prisma.task.update({ where: { id: task.id }, data: { assignedToId: null } });
    expect((await call(s.loner).get(`${taskAt(s, task.id)}/comments`)).status).toBe(404);
  });

  it("works in the Personal space, without mentions", async () => {
    const { author } = await setup();
    const note = await prisma.note.create({ data: { workspaceId: author.personalId, userId: author.id, title: "Mine", rawContent: "-" } });
    const at = `/api/workspaces/${author.personalId}/notes/${note.id}`;
    await add(author, at);
    expect(await people(author, at)).toEqual([]);
  });
});

describe("text", () => {
  it("stores and returns text unchanged, HTML included, and never changes the note", async () => {
    const s = await setup();
    const body = `<script>alert(1)</script> <img src=x onerror=alert(1)> [a](javascript:alert(1))\nمرحبا Ada, "ok"`;
    expect((await add(s.mate, noteAt(s), body)).body).toBe(body);
    expect((await prisma.note.findUniqueOrThrow({ where: { id: s.teamNote.id } })).updatedAt).toEqual(s.teamNote.updatedAt);
  });

  it("removes control characters and forced text direction, and limits the length", async () => {
    const s = await setup();
    expect((await add(s.mate, noteAt(s), "a\u0000b\u202ec\r\nd\te")).body).toBe("abc\nd\te");
    const post = (body: unknown) => call(s.mate).post(`${noteAt(s)}/comments`, body as object);
    expect((await post({ body: "😀".repeat(2000) })).status).toBe(201);
    for (const bad of [{ body: "x".repeat(2001) }, { body: " \u0000 " }, { body: 5 }, {}, { body: "x", authorId: 1 }]) {
      expect((await post(bad)).status).toBe(400);
    }
  });

  it("gives pages, oldest first, and stops at the limit", async () => {
    const s = await setup();
    await prisma.comment.createMany({
      data: Array.from({ length: COMMENTS_PER_ITEM - 1 }, (_, i) => ({ noteId: s.teamNote.id, authorId: s.mate.id, body: String(i) })),
    });
    const last = await add(s.mate, noteAt(s), "last");
    const first = (await call(s.mate).get(`${noteAt(s)}/comments`)).body;
    expect(first).toMatchObject({ total: COMMENTS_PER_ITEM });
    expect(first.comments).toHaveLength(50);
    expect(first.comments.at(-1).id).toBe(last.id);
    const earlier = (await call(s.mate).get(`${noteAt(s)}/comments?before=${first.earlierCursor}`)).body;
    expect(earlier.comments.at(-1).id).toBeLessThan(first.comments[0].id);
    const res = await call(s.mate).post(`${noteAt(s)}/comments`, { body: "one more" });
    expect([res.status, res.body.code]).toEqual([409, "COMMENT_LIMIT_REACHED"]);
  });

  it("allows 20 writes a minute per person", async () => {
    const s = await setup();
    const post = () => request(app).post(`${noteAt(s)}/comments`).set("Cookie", s.mate.cookie).set(TEST_RATE_LIMIT_HEADER, "on").send({ body: "x" });
    for (let i = 0; i < 20; i += 1) expect((await post()).status).toBe(201);
    expect((await post()).status).toBe(429);
  });
});

describe("mentions", () => {
  it("offers only active people who can see the note, never the caller", async () => {
    const s = await setup();
    expect(await people(s.mate, noteAt(s))).toEqual(ids(s.admin, s.author, s.lead));
    await prisma.user.update({ where: { id: s.lead.id }, data: { isActive: false } });
    expect(await people(s.mate, noteAt(s))).toEqual(ids(s.admin, s.author));
    const res = await call(s.mate).get(`${noteAt(s)}/mentionable`);
    expect(JSON.stringify(res.body)).not.toContain("@");
  });

  it("refuses anyone else with the same answer, and saves nothing", async () => {
    const s = await setup();
    for (const id of [s.loner.id, s.stranger.id, s.mate.id, 2_000_000_000]) {
      const res = await call(s.mate).post(`${noteAt(s)}/comments`, { body: `Hi <@${id}>` });
      expect(res.body).toEqual({ message: "You can only mention people who can see this.", code: "MENTION_NOT_ALLOWED" });
    }
    expect((await list(s.mate, noteAt(s))).total).toBe(0);
    const many = Array.from({ length: 11 }, (_, i) => `<@${i + 1}>`).join("");
    expect((await call(s.mate).post(`${noteAt(s)}/comments`, { body: many })).status).toBe(400);
  });

  it("notifies in the app, without the text, and only once per item while unread", async () => {
    const s = await setup();
    await add(s.mate, noteAt(s), `SECRETTEXT <@${s.lead.id}> <@${s.lead.id}>`);
    const second = await add(s.author, noteAt(s), `And <@${s.lead.id}>`);
    const { mentions, unread } = await bell(s.lead);
    expect(unread).toBe(1);
    expect(mentions).toHaveLength(1);
    expect(mentions[0]).toMatchObject({
      commentId: second.id,
      noteId: s.teamNote.id,
      taskId: null,
      payload: { itemTitle: "Team plan", actorName: "Ana Tester", workspaceId: s.ws.id },
    });
    expect(JSON.stringify(mentions)).not.toContain("SECRETTEXT");
    expect(second.mentions).toEqual([{ id: s.lead.id, name: "Lea Tester" }]);
    expect((await bell(s.author)).mentions).toEqual([]);
  });

  it("an edit notifies only the newly mentioned, and drops the ones taken out", async () => {
    const s = await setup();
    const comment = await add(s.mate, noteAt(s), `<@${s.lead.id}>`);
    await call(s.lead).post("/api/notifications/read-all");
    const path = `${noteAt(s)}/comments/${comment.id}`;
    await call(s.mate).patch(path, { body: `<@${s.lead.id}> <@${s.author.id}>` });
    expect((await bell(s.lead)).unread).toBe(0);
    expect((await bell(s.author)).unread).toBe(1);
    await call(s.mate).patch(path, { body: "never mind" });
    expect((await bell(s.author)).mentions).toEqual([]);
    expect(await prisma.commentMention.count({ where: { commentId: comment.id } })).toBe(0);
  });

  it("deleting the comment removes its notifications", async () => {
    const s = await setup();
    const comment = await add(s.mate, noteAt(s), `<@${s.lead.id}>`);
    await call(s.mate).delete(`${noteAt(s)}/comments/${comment.id}`);
    expect(await prisma.notification.count({ where: { userId: s.lead.id } })).toBe(0);
  });

  it("someone already mentioned can stay in an edit after losing access", async () => {
    const s = await setup();
    const comment = await add(s.mate, noteAt(s), `<@${s.lead.id}>`);
    await prisma.teamMember.deleteMany({ where: { userId: s.lead.id } });
    const path = `${noteAt(s)}/comments/${comment.id}`;
    expect((await call(s.mate).patch(path, { body: `Hi <@${s.lead.id}>` })).status).toBe(200);
  });

  it("on a task whose note is hidden, offers only the people already seen there", async () => {
    const s = await setup();
    const task = await makeTask(s, s.author.id, { noteId: s.teamNote.id, assignedToId: s.loner.id });
    expect(await people(s.author, taskAt(s, task.id))).toEqual(ids(s.admin, s.lead, s.mate, s.loner));
    expect(await people(s.loner, taskAt(s, task.id))).toEqual(ids(s.author));
    expect((await call(s.loner).post(`${taskAt(s, task.id)}/comments`, { body: `<@${s.lead.id}>` })).body.code).toBe("MENTION_NOT_ALLOWED");
    await add(s.lead, taskAt(s, task.id));
    expect(await people(s.loner, taskAt(s, task.id))).toEqual(ids(s.author, s.lead));
    await add(s.lead, taskAt(s, task.id), `<@${s.loner.id}>`);
    const { mentions } = await bell(s.loner);
    expect(mentions[0]).toMatchObject({ taskId: task.id, noteId: null });
    expect(JSON.stringify(mentions)).not.toContain("Team plan");
  });
});

describe("when the note or the people change", () => {
  it("made private: only the author keeps the comments, and mentions disappear until it is shared again", async () => {
    const s = await setup();
    await add(s.mate, noteAt(s), `<@${s.lead.id}>`);
    await call(s.author).patch(noteAt(s), { visibility: "private" });
    expect((await call(s.mate).get(`${noteAt(s)}/comments`)).status).toBe(404);
    expect((await call(s.admin).get(`${noteAt(s)}/comments`)).status).toBe(404);
    expect((await list(s.author, noteAt(s))).comments[0].permissions).toEqual({ edit: false, delete: true });
    expect(await bell(s.lead)).toEqual({ mentions: [], unread: 0 });
    await call(s.author).patch(noteAt(s), { visibility: "team", teamId: s.teamA.id, confirmComments: 1 });
    expect((await bell(s.lead)).unread).toBe(1);
  });

  it("sharing or moving a note with comments needs a confirmation, and saves nothing without it", async () => {
    const s = await setup();
    const at = noteAt(s, s.privateNote.id);
    const share = (teamId: number, extra = {}) => call(s.author).patch(at, { visibility: "team", teamId, title: "New title", ...extra });
    await add(s.author, at);
    // Comments on the note's tasks become visible with it: they count too.
    const task = await makeTask(s, s.author.id, { noteId: s.privateNote.id });
    await add(s.author, taskAt(s, task.id));
    const refused = await share(s.teamA.id);
    expect([refused.status, refused.body.code, refused.body.comments]).toEqual([409, "COMMENTS_WILL_BE_SHARED", 2]);
    expect(await prisma.note.findUniqueOrThrow({ where: { id: s.privateNote.id } })).toMatchObject({ title: "Diary", visibility: "private", teamId: null });
    // Another comment was added while the dialog was open.
    await add(s.author, at);
    expect((await share(s.teamA.id, { confirmComments: 2 })).body.comments).toBe(3);
    expect((await share(s.teamA.id, { confirmComments: 3 })).status).toBe(200);
    // Moving it to another team asks again; saving with the same team, or making it private, doesn't.
    expect((await share(s.teamB.id)).body.code).toBe("COMMENTS_WILL_BE_SHARED");
    expect((await share(s.teamA.id)).status).toBe(200);
    expect((await call(s.author).patch(at, { visibility: "private" })).status).toBe(200);
  });

  it("without comments, sharing asks nothing", async () => {
    const s = await setup();
    const res = await call(s.author).patch(noteAt(s, s.privateNote.id), { visibility: "team", teamId: s.teamA.id });
    expect(res.status).toBe(200);
  });

  it("a deleted note takes its comments; its task keeps its own", async () => {
    const s = await setup();
    const task = await makeTask(s, s.author.id, { noteId: s.teamNote.id });
    const onNote = await add(s.mate, noteAt(s));
    const onTask = await add(s.mate, taskAt(s, task.id));
    await call(s.author).delete(noteAt(s));
    expect(await prisma.comment.findMany({ where: { id: { in: [onNote.id, onTask.id] } }, select: { id: true } })).toEqual([{ id: onTask.id }]);
    await call(s.author).delete(taskAt(s, task.id));
    expect(await prisma.comment.count({ where: { id: onTask.id } })).toBe(0);
  });

  it("someone who leaves loses access; their comments stay with their name", async () => {
    const s = await setup();
    await add(s.lead, noteAt(s), `<@${s.mate.id}>`);
    const comment = await add(s.mate, noteAt(s));
    expect((await call(s.mate).post(`${s.base}/leave`)).status).toBe(204);
    expect((await call(s.mate).get(`${noteAt(s)}/comments`)).status).toBe(404);
    expect((await bell(s.mate)).mentions).toEqual([]);
    const left = (await list(s.lead, noteAt(s))).comments.find((c) => c.id === comment.id);
    expect(left?.author.name).toBe("Mo Tester");
    expect(await people(s.lead, noteAt(s))).toEqual(ids(s.admin, s.author));
  });

  it("a private copy has no comments", async () => {
    const s = await setup();
    await add(s.mate, noteAt(s));
    const copy = await call(s.mate).post(`${noteAt(s)}/duplicate`);
    expect((await list(s.mate, noteAt(s, copy.body.note.id))).total).toBe(0);
  });
});

describe("activity log", () => {
  it("records only deleting someone else's comment on team content, without the text", async () => {
    const s = await setup();
    const task = await makeTask(s, s.author.id, { noteId: s.teamNote.id });
    const lone = await makeTask(s, s.author.id, { assignedToId: s.mate.id });
    const remove = async (user: TestUser, at: string, author: TestUser) =>
      call(user).delete(`${at}/comments/${(await add(author, at, "SECRETTEXT")).id}`);
    await remove(s.mate, noteAt(s), s.mate);
    await remove(s.author, taskAt(s, lone.id), s.mate);
    await remove(s.admin, noteAt(s), s.mate);
    await remove(s.author, taskAt(s, task.id), s.mate);
    const rows = await prisma.auditLog.findMany({ where: { workspaceId: s.ws.id }, orderBy: { id: "asc" } });
    expect(rows.map((r) => r.action)).toEqual(["NOTE_COMMENT_DELETED", "TASK_COMMENT_DELETED"]);
    expect(rows[0].metadata).toMatchObject({ noteTitle: "Team plan", targetName: "Mo Tester", actorName: "Ada Tester" });
    expect(JSON.stringify(rows)).not.toContain("SECRETTEXT");
  });
});

describe("export and account deletion", () => {
  it("exports only their own comments, and a title only while they can read it", async () => {
    const s = await setup();
    await add(s.mate, noteAt(s), `Mine for <@${s.lead.id}>`);
    await add(s.lead, noteAt(s), "SOMEONE ELSE");
    const before = await exported(s.mate.id);
    expect(before.data.comments).toEqual([
      expect.objectContaining({ text: "Mine for @member", on: "note", title: "Team plan", workspace: s.ws.name, editedAt: null }),
    ]);
    expect(before.text).not.toMatch(/SOMEONE ELSE|Lea Tester/);
    expect((await exported(s.author.id)).data.notes.find((n: { id: number }) => n.id === s.teamNote.id).commentsByOthers).toBe(2);
    await prisma.teamMember.deleteMany({ where: { userId: s.mate.id } });
    const after = await exported(s.mate.id);
    expect(after.data.comments[0]).toMatchObject({ text: "Mine for @member", title: null });
    expect(after.text).not.toContain("Team plan");
  });

  it("keeps comments on what remains as Deleted user, deletes the others, and announces both", async () => {
    const s = await setup();
    const kept = await add(s.mate, noteAt(s), `Hi <@${s.lead.id}>`);
    const mention = await add(s.lead, noteAt(s), `Hi <@${s.mate.id}>`);
    const own = await prisma.note.create({ data: { workspaceId: s.ws.id, userId: s.mate.id, title: "Own", rawContent: "-" } });
    const ownTask = await makeTask(s, s.mate.id);
    const sharedTask = await makeTask(s, s.mate.id, { assignedToId: s.loner.id });
    const gone = [await add(s.mate, noteAt(s, own.id)), await add(s.mate, taskAt(s, ownTask.id))];
    const keptOnTask = await add(s.mate, taskAt(s, sharedTask.id));
    const personal = await prisma.note.create({ data: { workspaceId: s.mate.personalId, userId: s.mate.id, title: "P", rawContent: "-" } });
    await add(s.mate, `/api/workspaces/${s.mate.personalId}/notes/${personal.id}`);

    const preview = await call(s.mate).get("/api/users/me/deletion-preview");
    expect(preview.body.preview ?? preview.body).toMatchObject({ commentsDeleted: 2, commentsKept: 2 });
    const res = await call(s.mate).post("/api/users/me/delete", { confirm: "DELETE", password: PASSWORD });
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);

    const rows = await prisma.comment.findMany({ where: { authorId: s.mate.id }, orderBy: { id: "asc" }, select: { id: true } });
    expect(rows.map((r) => r.id)).toEqual([kept.id, keptOnTask.id]);
    expect(rows.map((r) => r.id)).not.toContain(gone[0].id);
    const page = await call(s.lead).get(`${noteAt(s)}/comments`);
    expect(page.body.comments[0].author.name).toBe("Deleted user");
    expect(page.body.comments.find((c: CommentItem) => c.id === mention.id).mentions).toEqual([{ id: s.mate.id, name: "Deleted user" }]);
    expect(JSON.stringify(page.body)).not.toContain("Mo Tester");
    expect((await bell(s.lead)).mentions[0].payload.actorName).toBe("Deleted user");
  });
});
