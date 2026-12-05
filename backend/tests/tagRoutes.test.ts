import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { TEST_RATE_LIMIT_HEADER } from "../src/middlewares/rateLimitMiddleware";
import { canManageTag, canReadNote, canTagNote } from "../src/policies/accessPolicies";
import { loadWorkspaceAccess, readableNotesWhere } from "../src/services/accessService";
import { findNoteIdsByTags, getTagsForNotes } from "../src/services/tagService";
import type { WorkspaceAccess } from "../src/types/accessTypes";
import { tagFilterQuery } from "../src/validators/tagValidator";
import { call, createFixtures } from "./memberTestUtils";
import type { TestUser } from "./memberTestUtils";

// Personal tags: CRUD, limits, isolation between users and workspaces, tags on notes, the
// helpers for the notes module and the policies. There is no notes API yet, so the notes are
// created here with Prisma. Runs against the development database with unique users;
// afterAll deletes only what this file created (their workspaces take the notes and tags).
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("tag-test");
const TAG_NOT_FOUND = { message: "Tag not found." };
const NOTE_NOT_FOUND = { message: "Note not found." };
const WORKSPACE_NOT_FOUND = { message: "Workspace not found." };

afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

const put = (user: TestUser, path: string, body: object) =>
  request(app).put(path).set("Cookie", user.cookie).send(body);

async function note(
  userId: number,
  workspaceId: number,
  options: { teamId?: number; visibility?: "private" | "team" } = {},
) {
  return prisma.note.create({
    data: {
      userId,
      workspaceId,
      title: `Note ${fx.tag}`,
      rawContent: "test",
      teamId: options.teamId ?? null,
      visibility: options.visibility ?? "private",
    },
    select: { id: true, updatedAt: true },
  });
}

async function newTag(user: TestUser, base: string, name: string, color?: string) {
  const res = await call(user).post(`${base}/tags`, color ? { name, color } : { name });
  expect(res.status).toBe(201);
  return res.body.tag as { id: number; name: string; color: string; noteCount: number };
}

// A team workspace: owner (admin), two members of team A, a member outside any team, and an
// outsider with their own workspace.
async function setup() {
  const owner = await fx.makeUser("owner");
  const ana = await fx.makeUser("ana");
  const ben = await fx.makeUser("ben");
  const loner = await fx.makeUser("loner");
  const outsider = await fx.makeUser("outsider");
  const ws = await fx.makeWorkspace(owner.id);
  for (const u of [ana, ben, loner]) await fx.addMember(ws.id, u.id);
  const team = await prisma.team.create({ data: { workspaceId: ws.id, name: `Team ${fx.tag}` } });
  await prisma.teamMember.createMany({
    data: [
      { teamId: team.id, userId: ana.id, role: "member" },
      { teamId: team.id, userId: ben.id, role: "member" },
    ],
  });
  const other = await fx.makeWorkspace(outsider.id);
  return { owner, ana, ben, loner, outsider, ws, team, other, base: `/api/workspaces/${ws.id}` };
}

describe("auth and membership", () => {
  it("need a session and a membership", async () => {
    const { base, outsider } = await setup();
    expect((await request(app).get(`${base}/tags`)).status).toBe(401);
    expect((await request(app).post(`${base}/tags`).send({ name: "x" })).status).toBe(401);
    const res = await call(outsider).get(`${base}/tags`);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject(WORKSPACE_NOT_FOUND);
    expect((await call(outsider).post(`${base}/tags`, { name: "x" })).status).toBe(404);
  });
});

describe("tag CRUD", () => {
  it("creates, lists, renames, recolors and deletes", async () => {
    const { ana, base } = await setup();
    const empty = await call(ana).get(`${base}/tags`);
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ tags: [], limits: { tagsPerWorkspace: 100, tagsPerNote: 10 } });

    const tag = await newTag(ana, base, "  Bright   ideas  ", "teal");
    expect(tag).toMatchObject({ name: "Bright ideas", color: "teal", noteCount: 0 });
    const plain = await newTag(ana, base, "alpha");
    expect(plain.color).toBe("neutral");

    const list = await call(ana).get(`${base}/tags`);
    expect(list.body.tags.map((t: { name: string }) => t.name)).toEqual(["alpha", "Bright ideas"]);

    const renamed = await call(ana).patch(`${base}/tags/${tag.id}`, { name: "Big ideas" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.tag).toMatchObject({ id: tag.id, name: "Big ideas", color: "teal" });
    const recolored = await call(ana).patch(`${base}/tags/${tag.id}`, { color: "orange" });
    expect(recolored.body.tag).toMatchObject({ name: "Big ideas", color: "orange" });
    // Same name in another case: allowed, it is the same tag.
    const recased = await call(ana).patch(`${base}/tags/${tag.id}`, { name: "big IDEAS" });
    expect(recased.status).toBe(200);

    expect((await call(ana).delete(`${base}/tags/${tag.id}`)).status).toBe(204);
    expect((await call(ana).delete(`${base}/tags/${tag.id}`)).status).toBe(404);
    expect((await call(ana).patch(`${base}/tags/${tag.id}`, { color: "navy" })).status).toBe(404);
    expect((await call(ana).patch(`${base}/tags/abc`, { color: "navy" })).body).toMatchObject(TAG_NOT_FOUND);
  });

  it("validates names and colors", async () => {
    const { ana, base } = await setup();
    const bad = async (body: object, message: string) => {
      const res = await call(ana).post(`${base}/tags`, body);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(message);
    };
    await bad({ name: "" }, "Use a tag name between 1 and 30 characters.");
    await bad({ name: "    " }, "Use a tag name between 1 and 30 characters.");
    await bad({ name: "x".repeat(31) }, "Use a tag name between 1 and 30 characters.");
    await bad({}, "Use a tag name between 1 and 30 characters.");
    await bad({ name: 42 }, "Use a tag name between 1 and 30 characters.");
    await bad({ name: "#idea" }, "Start the tag name without #.");
    await bad({ name: "  #idea" }, "Start the tag name without #.");
    await bad({ name: "ok", color: "red" }, "Choose one of the tag colors.");
    await bad({ name: "ok", color: "#023047" }, "Choose one of the tag colors.");
    await bad({ name: "ok", extra: true }, "Invalid request.");
    await bad({ name: "a\u0007b" }, "Use a tag name between 1 and 30 characters.");

    // 30 characters is fine, and an emoji counts as one character; # inside the name is fine.
    expect((await call(ana).post(`${base}/tags`, { name: "y".repeat(30) })).status).toBe(201);
    expect((await call(ana).post(`${base}/tags`, { name: `${"z".repeat(29)}✨` })).status).toBe(201);
    expect((await call(ana).post(`${base}/tags`, { name: "C# notes" })).status).toBe(201);
    for (const color of ["neutral", "navy", "teal", "lightBlue", "yellow", "orange"]) {
      expect((await call(ana).post(`${base}/tags`, { name: `c-${color}`, color })).status).toBe(201);
    }
    // Arabic names work, inner spaces collapse.
    const arabic = await newTag(ana, base, "أفكار   جديدة");
    expect(arabic.name).toBe("أفكار جديدة");

    const tag = await newTag(ana, base, "valid");
    const patch = async (body: object) => (await call(ana).patch(`${base}/tags/${tag.id}`, body)).body.message;
    expect(await patch({})).toBe("Change the name or the color.");
    expect(await patch({ name: "#x" })).toBe("Start the tag name without #.");
    expect(await patch({ color: "pink" })).toBe("Choose one of the tag colors.");
  });

  it("refuses duplicates in any case (409 TAG_EXISTS), on create and rename", async () => {
    const { ana, base } = await setup();
    const first = await newTag(ana, base, "Research");
    for (const name of ["Research", "research", "RESEARCH", "  research "]) {
      const res = await call(ana).post(`${base}/tags`, { name });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("TAG_EXISTS");
    }
    const second = await newTag(ana, base, "Reading");
    const conflict = await call(ana).patch(`${base}/tags/${second.id}`, { name: "RESEARCH" });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe("TAG_EXISTS");
    expect((await prisma.tag.findUnique({ where: { id: second.id } }))?.name).toBe("Reading");
    expect(first.id).not.toBe(second.id);
    // LIKE wildcards are plain characters.
    await newTag(ana, base, "50%_off");
    expect((await call(ana).post(`${base}/tags`, { name: "50xxoff" })).status).toBe(201);
    expect((await call(ana).post(`${base}/tags`, { name: "50%_OFF" })).status).toBe(409);
  });

  it("allows the same name for different people and in different workspaces", async () => {
    const { ana, ben, base } = await setup();
    await newTag(ana, base, "Shared name");
    await newTag(ben, base, "shared name");
    await newTag(ana, `/api/workspaces/${ana.personalId}`, "Shared name");
  });

  it("stops at 100 tags per user per workspace (409 TAG_LIMIT_REACHED)", async () => {
    const { ana, ben, ws, base } = await setup();
    await prisma.tag.createMany({
      data: Array.from({ length: 100 }, (_, i) => ({ userId: ana.id, workspaceId: ws.id, name: `bulk ${i}` })),
    });
    const res = await call(ana).post(`${base}/tags`, { name: "one more" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("TAG_LIMIT_REACHED");
    // Other people and the Personal workspace have their own limit.
    await newTag(ben, base, "one more");
    await newTag(ana, `/api/workspaces/${ana.personalId}`, "one more");
    // Renaming at the limit still works.
    const some = await prisma.tag.findFirstOrThrow({ where: { userId: ana.id, workspaceId: ws.id } });
    expect((await call(ana).patch(`${base}/tags/${some.id}`, { name: "renamed" })).status).toBe(200);
    // Attaching by a new name at the limit is refused, and creates nothing.
    const n = await note(ana.id, ws.id);
    const attach = await call(ana).post(`${base}/notes/${n.id}/tags`, { name: "brand new" });
    expect(attach.status).toBe(409);
    expect(attach.body.code).toBe("TAG_LIMIT_REACHED");
    expect(await prisma.tag.count({ where: { userId: ana.id, workspaceId: ws.id } })).toBe(100);
  });

  it("works in a Personal workspace", async () => {
    const { ana } = await setup();
    const base = `/api/workspaces/${ana.personalId}`;
    const tag = await newTag(ana, base, "Personal tag", "yellow");
    const n = await note(ana.id, ana.personalId);
    const res = await put(ana, `${base}/notes/${n.id}/tags`, { tagIds: [tag.id] });
    expect(res.status).toBe(200);
    const list = await call(ana).get(`${base}/tags`);
    expect(list.body.tags[0]).toMatchObject({ name: "Personal tag", noteCount: 1 });
  });
});

describe("isolation", () => {
  it("another user never sees, edits, deletes or attaches my tag (404)", async () => {
    const { owner, ana, ben, ws, base } = await setup();
    const mine = await newTag(ana, base, "Secret plan", "navy");
    for (const other of [ben, owner]) {
      const list = await call(other).get(`${base}/tags`);
      expect(list.body.tags.some((t: { id: number }) => t.id === mine.id)).toBe(false);
      const patch = await call(other).patch(`${base}/tags/${mine.id}`, { name: "hacked" });
      expect(patch.status).toBe(404);
      expect(patch.body).toMatchObject(TAG_NOT_FOUND);
      expect((await call(other).delete(`${base}/tags/${mine.id}`)).body).toMatchObject(TAG_NOT_FOUND);
      const own = await note(other.id, ws.id);
      const attach = await put(other, `${base}/notes/${own.id}/tags`, { tagIds: [mine.id] });
      expect(attach.status).toBe(404);
      expect(attach.body).toMatchObject(TAG_NOT_FOUND);
      expect(await prisma.noteTag.count({ where: { noteId: own.id } })).toBe(0);
    }
    expect(await prisma.tag.findUnique({ where: { id: mine.id } })).toMatchObject({ name: "Secret plan" });
  });

  it("a tag id of another workspace is the same 404, even for its owner", async () => {
    const { ana, ws, base } = await setup();
    const personalTag = await newTag(ana, `/api/workspaces/${ana.personalId}`, "Elsewhere");
    expect((await call(ana).patch(`${base}/tags/${personalTag.id}`, { color: "teal" })).body).toMatchObject(TAG_NOT_FOUND);
    expect((await call(ana).delete(`${base}/tags/${personalTag.id}`)).status).toBe(404);
    const n = await note(ana.id, ws.id);
    const res = await put(ana, `${base}/notes/${n.id}/tags`, { tagIds: [personalTag.id] });
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject(TAG_NOT_FOUND);
    expect((await call(ana).get(`${base}/tags`)).body.tags).toEqual([]);
    // A note of another workspace is not found from this one.
    const personalNote = await note(ana.id, ana.personalId);
    const wrongWs = await call(ana).post(`${base}/notes/${personalNote.id}/tags`, { name: "x" });
    expect(wrongWs.status).toBe(404);
    expect(wrongWs.body).toMatchObject(NOTE_NOT_FOUND);
  });

  it("on a shared team note each member sees only their own tags", async () => {
    const { owner, ana, ben, ws, team, base } = await setup();
    const n = await note(ana.id, ws.id, { teamId: team.id, visibility: "team" });
    const anaTag = await newTag(ana, base, "Ana's");
    await put(ana, `${base}/notes/${n.id}/tags`, { tagIds: [anaTag.id] });
    const benRes = await call(ben).post(`${base}/notes/${n.id}/tags`, { name: "Ben's", color: "orange" });
    expect(benRes.status).toBe(201);
    expect(benRes.body.tags.map((t: { name: string }) => t.name)).toEqual(["Ben's"]);
    const ownerRes = await call(owner).post(`${base}/notes/${n.id}/tags`, { name: "Owner's" });
    expect(ownerRes.body.tags.map((t: { name: string }) => t.name)).toEqual(["Owner's"]);

    // Ana replacing her tags leaves Ben's and the owner's alone.
    const cleared = await put(ana, `${base}/notes/${n.id}/tags`, { tagIds: [] });
    expect(cleared.body.tags).toEqual([]);
    expect(await prisma.noteTag.count({ where: { noteId: n.id } })).toBe(2);

    const seen = await getTagsForNotes(ben.id, ws.id, [n.id]);
    expect(seen.get(n.id)?.map((t) => t.name)).toEqual(["Ben's"]);
    // Each one counts the note once, in their own list.
    const benList = await call(ben).get(`${base}/tags`);
    expect(benList.body.tags).toEqual([expect.objectContaining({ name: "Ben's", noteCount: 1 })]);
  });
});

describe("tags on a note", () => {
  it("a user who cannot read the note cannot tag it (404)", async () => {
    const { owner, ana, ben, loner, ws, team, base } = await setup();
    const priv = await note(ana.id, ws.id);
    const teamNote = await note(ana.id, ws.id, { teamId: team.id, visibility: "team" });
    for (const other of [ben, owner, loner]) {
      const tag = await newTag(other, base, `t-${other.id}`);
      const byId = await put(other, `${base}/notes/${priv.id}/tags`, { tagIds: [tag.id] });
      expect(byId.status).toBe(404);
      expect(byId.body).toMatchObject(NOTE_NOT_FOUND);
      const byName = await call(other).post(`${base}/notes/${priv.id}/tags`, { name: "Sneaky" });
      expect(byName.status).toBe(404);
      expect(byName.body).toMatchObject(NOTE_NOT_FOUND);
    }
    // Attaching by name to an unreadable note never creates the tag.
    expect(await prisma.tag.count({ where: { workspaceId: ws.id, name: "Sneaky" } })).toBe(0);
    // A member outside the note's team cannot tag the team note either; an admin can.
    const lonerTag = await prisma.tag.findFirstOrThrow({ where: { userId: loner.id, workspaceId: ws.id } });
    expect((await put(loner, `${base}/notes/${teamNote.id}/tags`, { tagIds: [lonerTag.id] })).status).toBe(404);
    expect((await call(owner).post(`${base}/notes/${teamNote.id}/tags`, { name: "Admin view" })).status).toBe(201);
    // Unknown and malformed note ids.
    const anaTag = await newTag(ana, base, "mine");
    expect((await put(ana, `${base}/notes/2147483000/tags`, { tagIds: [anaTag.id] })).body).toMatchObject(NOTE_NOT_FOUND);
    expect((await put(ana, `${base}/notes/abc/tags`, { tagIds: [anaTag.id] })).status).toBe(404);
  });

  it("replaces the caller's tags, never changes the note, and caps at 10", async () => {
    const { ana, ws, base } = await setup();
    const n = await note(ana.id, ws.id);
    const tags = [];
    for (let i = 0; i < 11; i += 1) tags.push(await newTag(ana, base, `tag ${String(i).padStart(2, "0")}`));
    const ids = tags.map((t) => t.id);

    const first = await put(ana, `${base}/notes/${n.id}/tags`, { tagIds: [ids[0], ids[1], ids[1]] });
    expect(first.status).toBe(200);
    expect(first.body.tags.map((t: { id: number }) => t.id)).toEqual([ids[0], ids[1]]);
    const second = await put(ana, `${base}/notes/${n.id}/tags`, { tagIds: [ids[1], ids[2]] });
    expect(second.body.tags.map((t: { id: number }) => t.id)).toEqual([ids[1], ids[2]]);

    const tooMany = await put(ana, `${base}/notes/${n.id}/tags`, { tagIds: ids });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.message).toBe("A note can have up to 10 of your tags.");
    expect((await put(ana, `${base}/notes/${n.id}/tags`, { tagIds: ids.slice(0, 10) })).status).toBe(200);

    // Attaching an 11th by name is refused (409), and the new tag is not created.
    const full = await call(ana).post(`${base}/notes/${n.id}/tags`, { name: "eleventh" });
    expect(full.status).toBe(409);
    expect(full.body.code).toBe("NOTE_TAG_LIMIT_REACHED");
    expect(await prisma.tag.count({ where: { userId: ana.id, name: "eleventh" } })).toBe(0);
    // One already on the note is fine (nothing changes).
    const again = await call(ana).post(`${base}/notes/${n.id}/tags`, { name: "TAG 00" });
    expect(again.status).toBe(200);
    expect(again.body.created).toBe(false);

    // Bad bodies.
    expect((await put(ana, `${base}/notes/${n.id}/tags`, {})).status).toBe(400);
    expect((await put(ana, `${base}/notes/${n.id}/tags`, { tagIds: ["1"] })).status).toBe(400);
    expect((await put(ana, `${base}/notes/${n.id}/tags`, { tagIds: [0] })).status).toBe(400);
    // One unknown id: 404, and nothing changes.
    const before = await prisma.noteTag.count({ where: { noteId: n.id } });
    expect((await put(ana, `${base}/notes/${n.id}/tags`, { tagIds: [ids[0], 2147483000] })).status).toBe(404);
    expect(await prisma.noteTag.count({ where: { noteId: n.id } })).toBe(before);

    const after = await prisma.note.findUniqueOrThrow({ where: { id: n.id }, select: { updatedAt: true } });
    expect(after.updatedAt.getTime()).toBe(n.updatedAt.getTime());
  });

  it("attach by name uses an existing tag in any case, or creates one", async () => {
    const { ana, ws, base } = await setup();
    const n = await note(ana.id, ws.id);
    const existing = await newTag(ana, base, "Design", "teal");
    const res = await call(ana).post(`${base}/notes/${n.id}/tags`, { name: "design" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ created: false, tag: { id: existing.id, name: "Design", color: "teal" } });
    const created = await call(ana).post(`${base}/notes/${n.id}/tags`, { name: " New   one ", color: "yellow" });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ created: true, tag: { name: "New one", color: "yellow" } });
    expect(created.body.tags.map((t: { name: string }) => t.name)).toEqual(["Design", "New one"]);
    expect((await call(ana).post(`${base}/notes/${n.id}/tags`, { name: "#bad" })).status).toBe(400);
  });

  it("deleting a tag keeps the notes; deleting a note removes its links", async () => {
    const { ana, ws, base } = await setup();
    const a = await note(ana.id, ws.id);
    const b = await note(ana.id, ws.id);
    const tag = await newTag(ana, base, "Temporary");
    await put(ana, `${base}/notes/${a.id}/tags`, { tagIds: [tag.id] });
    await put(ana, `${base}/notes/${b.id}/tags`, { tagIds: [tag.id] });
    expect((await call(ana).delete(`${base}/tags/${tag.id}`)).status).toBe(204);
    expect(await prisma.note.count({ where: { id: { in: [a.id, b.id] } } })).toBe(2);
    expect(await prisma.noteTag.count({ where: { tagId: tag.id } })).toBe(0);

    const keep = await newTag(ana, base, "Keeper");
    await put(ana, `${base}/notes/${a.id}/tags`, { tagIds: [keep.id] });
    await prisma.note.delete({ where: { id: a.id } });
    expect(await prisma.noteTag.count({ where: { noteId: a.id } })).toBe(0);
    expect(await prisma.tag.findUnique({ where: { id: keep.id } })).not.toBeNull();
  });
});

describe("counts", () => {
  it("only count notes the caller can read now", async () => {
    const { ana, ben, ws, team, base } = await setup();
    const tag = await newTag(ben, base, "Counted");
    const own = await note(ben.id, ws.id);
    const teamNote = await note(ana.id, ws.id, { teamId: team.id, visibility: "team" });
    await put(ben, `${base}/notes/${own.id}/tags`, { tagIds: [tag.id] });
    await put(ben, `${base}/notes/${teamNote.id}/tags`, { tagIds: [tag.id] });
    const count = async () => (await call(ben).get(`${base}/tags`)).body.tags[0].noteCount;
    expect(await count()).toBe(2);
    // Ana makes the team note private: Ben can no longer read it, so it is no longer counted.
    await prisma.note.update({ where: { id: teamNote.id }, data: { visibility: "private", teamId: null } });
    expect(await count()).toBe(1);
    // And he can no longer change his tags on it.
    expect((await put(ben, `${base}/notes/${teamNote.id}/tags`, { tagIds: [] })).status).toBe(404);
    // PATCH returns the same count.
    expect((await call(ben).patch(`${base}/tags/${tag.id}`, { color: "teal" })).body.tag.noteCount).toBe(1);
  });
});

describe("helpers for the notes module", () => {
  it("getTagsForNotes returns only the caller's tags, per note", async () => {
    const { ana, ben, ws, team, base } = await setup();
    const n1 = await note(ana.id, ws.id, { teamId: team.id, visibility: "team" });
    const n2 = await note(ana.id, ws.id);
    const n3 = await note(ana.id, ws.id);
    const [x, y] = [await newTag(ana, base, "Yankee"), await newTag(ana, base, "xray")];
    await put(ana, `${base}/notes/${n1.id}/tags`, { tagIds: [x.id, y.id] });
    await put(ana, `${base}/notes/${n2.id}/tags`, { tagIds: [y.id] });
    await call(ben).post(`${base}/notes/${n1.id}/tags`, { name: "Ben only" });

    const map = await getTagsForNotes(ana.id, ws.id, [n1.id, n2.id, n3.id, n1.id]);
    expect([...map.keys()].sort()).toEqual([n1.id, n2.id, n3.id].sort());
    expect(map.get(n1.id)?.map((t) => t.name)).toEqual(["xray", "Yankee"]);
    expect(map.get(n2.id)).toEqual([{ id: y.id, name: "xray", color: "neutral" }]);
    expect(map.get(n3.id)).toEqual([]);
    expect((await getTagsForNotes(ana.id, ws.id, [])).size).toBe(0);
    // Another workspace: nothing.
    expect((await getTagsForNotes(ana.id, ana.personalId, [n1.id])).get(n1.id)).toEqual([]);
  });

  it("findNoteIdsByTags matches ANY or ALL of the caller's tags only", async () => {
    const { ana, ben, ws, team, base } = await setup();
    const n1 = await note(ana.id, ws.id, { teamId: team.id, visibility: "team" });
    const n2 = await note(ana.id, ws.id);
    const n3 = await note(ana.id, ws.id);
    const a = await newTag(ana, base, "A");
    const b = await newTag(ana, base, "B");
    await put(ana, `${base}/notes/${n1.id}/tags`, { tagIds: [a.id, b.id] });
    await put(ana, `${base}/notes/${n2.id}/tags`, { tagIds: [a.id] });
    await put(ana, `${base}/notes/${n3.id}/tags`, { tagIds: [b.id] });
    const benTag = await newTag(ben, base, "A");
    await put(ben, `${base}/notes/${n2.id}/tags`, { tagIds: [benTag.id] });

    expect(await findNoteIdsByTags(ana.id, ws.id, [a.id], "any")).toEqual([n1.id, n2.id]);
    expect(await findNoteIdsByTags(ana.id, ws.id, [a.id, b.id], "any")).toEqual([n1.id, n2.id, n3.id]);
    expect(await findNoteIdsByTags(ana.id, ws.id, [a.id, b.id], "all")).toEqual([n1.id]);
    expect(await findNoteIdsByTags(ana.id, ws.id, [a.id, a.id, b.id], "all")).toEqual([n1.id]);
    expect(await findNoteIdsByTags(ana.id, ws.id, [], "any")).toEqual([]);
    // Someone else's tag id never matches: ignored with ANY, matches nothing with ALL.
    expect(await findNoteIdsByTags(ana.id, ws.id, [benTag.id], "any")).toEqual([]);
    expect(await findNoteIdsByTags(ana.id, ws.id, [a.id, benTag.id], "any")).toEqual([n1.id, n2.id]);
    expect(await findNoteIdsByTags(ana.id, ws.id, [a.id, benTag.id], "all")).toEqual([]);
    expect(await findNoteIdsByTags(ben.id, ws.id, [a.id], "any")).toEqual([]);
    // Wrong workspace: nothing.
    expect(await findNoteIdsByTags(ana.id, ana.personalId, [a.id], "any")).toEqual([]);
  });

  it("combined with readableNotesWhere, a private note of another user never appears", async () => {
    const { ana, ben, ws, team, base } = await setup();
    const tag = await newTag(ben, base, "Follow up");
    const shared = await note(ana.id, ws.id, { teamId: team.id, visibility: "team" });
    await put(ben, `${base}/notes/${shared.id}/tags`, { tagIds: [tag.id] });
    await prisma.note.update({ where: { id: shared.id }, data: { visibility: "private", teamId: null } });
    const access = (await loadWorkspaceAccess(ben.id, ws.id))!;
    const ids = await findNoteIdsByTags(ben.id, ws.id, [tag.id], "any");
    expect(ids).toEqual([shared.id]); // the helper does not check visibility...
    const visible = await prisma.note.findMany({
      where: { AND: [readableNotesWhere(access), { id: { in: ids } }] },
      select: { id: true },
    });
    expect(visible).toEqual([]); // ...the notes service's filter does.
  });
});

describe("tagFilterQuery (for the notes list)", () => {
  it("parses tagId, tagIds and tagMatch", () => {
    expect(tagFilterQuery.parse({})).toEqual({ tagIds: [], mode: "any" });
    expect(tagFilterQuery.parse({ tagId: "3" })).toEqual({ tagIds: [3], mode: "any" });
    expect(tagFilterQuery.parse({ tagIds: "3,5,3", tagMatch: "all" })).toEqual({ tagIds: [3, 5], mode: "all" });
    expect(tagFilterQuery.parse({ tagId: "7", tagIds: "3" })).toEqual({ tagIds: [7, 3], mode: "any" });
    for (const bad of [{ tagId: "x" }, { tagId: "0" }, { tagIds: "3,,5" }, { tagIds: "a" }, { tagMatch: "some" }]) {
      expect(tagFilterQuery.safeParse(bad).success).toBe(false);
    }
    expect(tagFilterQuery.safeParse({ tagIds: Array.from({ length: 11 }, (_, i) => i + 1).join(",") }).success).toBe(false);
  });
});

describe("policies", () => {
  it("canManageTag: the owner, in the tag's own workspace", () => {
    const access: WorkspaceAccess = { userId: 1, workspaceId: 10, type: "team", role: "admin", isOwner: true, teams: [] };
    expect(canManageTag(access, { id: 5, userId: 1, workspaceId: 10 })).toBe(true);
    expect(canManageTag(access, { id: 5, userId: 2, workspaceId: 10 })).toBe(false);
    expect(canManageTag(access, { id: 5, userId: 1, workspaceId: 11 })).toBe(false);
  });

  it("canTagNote follows canReadNote, and readableNotesWhere agrees with canReadNote", async () => {
    const { owner, ana, ben, loner, ws, team } = await setup();
    const other = await prisma.team.create({ data: { workspaceId: ws.id, name: `Other ${fx.tag}` } });
    const notes = [
      await note(ana.id, ws.id),
      await note(ana.id, ws.id, { teamId: team.id, visibility: "team" }),
      await note(ana.id, ws.id, { teamId: other.id, visibility: "team" }),
      await note(ben.id, ws.id),
      await note(loner.id, ws.id),
    ];
    const resources = await prisma.note.findMany({
      where: { id: { in: notes.map((n) => n.id) } },
      select: { id: true, userId: true, workspaceId: true, teamId: true, visibility: true },
      orderBy: { id: "asc" },
    });
    for (const user of [owner, ana, ben, loner]) {
      const access = (await loadWorkspaceAccess(user.id, ws.id))!;
      const expected = resources.filter((n) => canReadNote(access, n)).map((n) => n.id);
      expect(resources.filter((n) => canTagNote(access, n)).map((n) => n.id)).toEqual(expected);
      const fromDb = await prisma.note.findMany({
        where: { AND: [readableNotesWhere(access), { id: { in: notes.map((n) => n.id) } }] },
        select: { id: true },
        orderBy: { id: "asc" },
      });
      expect(fromDb.map((n) => n.id)).toEqual(expected);
    }
  });
});

describe("rate limit", () => {
  it("allows 60 writes a minute per user", async () => {
    const { ana, ben, base } = await setup();
    const attempt = (user: TestUser) =>
      request(app).post(`${base}/tags`).set("Cookie", user.cookie).set(TEST_RATE_LIMIT_HEADER, "on").send({ name: "" });
    for (let i = 0; i < 60; i += 1) expect((await attempt(ana)).status).toBe(400);
    expect((await attempt(ana)).status).toBe(429);
    expect((await attempt(ben)).status).toBe(400);
  });
});
