import { randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import {
  loadWorkspaceContext,
  requireTeamLead,
  requireTeamMember,
  requireWorkspaceRole,
  workspaceAccessOf,
} from "../src/middlewares/accessMiddleware";
import { requireAuth } from "../src/middlewares/authMiddleware";
import { errorHandler, notFoundHandler } from "../src/middlewares/errorMiddleware";
import { canChangeMemberRole, canRemoveMember } from "../src/policies/accessPolicies";
import {
  assertCanCreateTask,
  assertCanDeleteNote,
  assertCanEditNote,
  assertCanReadNote,
  loadWorkspaceAccess,
  parseId,
} from "../src/services/accessService";
import { createSessionToken } from "../src/services/authService";

// Runs against the development database. Every user, workspace, team and note here is
// created by this file with unique names, and afterAll deletes only those rows.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

// No notes or team routes exist yet, so a small app mounts the access middleware the way
// the next features will.
const testApp = express();
testApp.use(express.json());
testApp.use(cookieParser());
const ws = express.Router({ mergeParams: true });
ws.get("/", (req, res) => void res.json({ ok: true, access: workspaceAccessOf(req) }));
ws.get("/admin-only", requireWorkspaceRole("admin"), (_req, res) => void res.json({ ok: true }));
ws.get("/teams/:teamId/member", requireTeamMember, (req, res) => void res.json({ team: req.teamAccess }));
ws.get("/teams/:teamId/lead", requireTeamLead, (req, res) => void res.json({ team: req.teamAccess }));
const noteId = (req: express.Request) => parseId(req.params.noteId) ?? 0;
ws.get("/notes/:noteId", async (req, res) => {
  res.json({ note: await assertCanReadNote(workspaceAccessOf(req), noteId(req)) });
});
ws.patch("/notes/:noteId", async (req, res) => {
  res.json({ note: await assertCanEditNote(workspaceAccessOf(req), noteId(req)) });
});
ws.delete("/notes/:noteId", async (req, res) => {
  res.json({ note: await assertCanDeleteNote(workspaceAccessOf(req), noteId(req)) });
});
// Creating a task, optionally assigned: { assigneeId?: number }.
ws.post("/notes/:noteId/tasks", async (req, res) => {
  const assigneeId = typeof req.body?.assigneeId === "number" ? req.body.assigneeId : null;
  res.json({ note: await assertCanCreateTask(workspaceAccessOf(req), noteId(req), assigneeId) });
});
testApp.use("/w/:workspaceId", requireAuth, loadWorkspaceContext, ws);
testApp.use(notFoundHandler);
testApp.use(errorHandler);

const tag = randomUUID().slice(0, 8);
const workspaceIds: number[] = [];
const userIds: number[] = [];

async function makeUser(label: string) {
  const user = await prisma.user.create({
    data: {
      firstName: label,
      lastName: "Access",
      email: `access-test-${label}-${randomUUID()}@notespark.test`,
      emailVerifiedAt: new Date(),
    },
    select: { id: true },
  });
  userIds.push(user.id);
  return { id: user.id, cookie: `notespark_session=${createSessionToken(user.id, null)}` };
}

async function makeWorkspace(type: "team" | "personal", ownerId: number) {
  const workspace = await prisma.workspace.create({
    data: {
      name: `access-test-${tag}`,
      type,
      members: { create: { userId: ownerId, role: "admin", isOwner: true } },
    },
    select: { id: true },
  });
  workspaceIds.push(workspace.id);
  return workspace.id;
}

async function makeNote(workspaceId: number, userId: number, visibility: "private" | "team", teamId: number | null) {
  const note = await prisma.note.create({
    data: { workspaceId, userId, visibility, teamId, title: "Access test", rawContent: "-" },
    select: { id: true },
  });
  return note.id;
}

type U = Awaited<ReturnType<typeof makeUser>>;
let owner: U, admin: U, leadA: U, memberA: U, memberB: U, plain: U, outsider: U;
let W: number, teamA: number, teamB: number, W2: number, teamC: number, personal: number;
let privateNote: number, teamNoteA: number, teamNoteB: number, otherWsNote: number;

beforeAll(async () => {
  [owner, admin, leadA, memberA, memberB, plain, outsider] = await Promise.all(
    ["owner", "admin", "leadA", "memberA", "memberB", "plain", "outsider"].map(makeUser),
  );

  W = await makeWorkspace("team", owner.id);
  await prisma.workspaceMember.createMany({
    data: [
      { workspaceId: W, userId: admin.id, role: "admin" },
      ...[leadA, memberA, memberB, plain].map((u) => ({ workspaceId: W, userId: u.id, role: "member" as const })),
    ],
  });
  teamA = (await prisma.team.create({ data: { workspaceId: W, name: `A-${tag}` } })).id;
  teamB = (await prisma.team.create({ data: { workspaceId: W, name: `B-${tag}` } })).id;
  await prisma.teamMember.createMany({
    data: [
      { teamId: teamA, userId: leadA.id, role: "lead" },
      { teamId: teamA, userId: memberA.id, role: "member" },
      { teamId: teamB, userId: memberB.id, role: "member" },
    ],
  });

  // Another team workspace, where only `outsider` is a member.
  W2 = await makeWorkspace("team", outsider.id);
  teamC = (await prisma.team.create({ data: { workspaceId: W2, name: `C-${tag}` } })).id;
  otherWsNote = await makeNote(W2, outsider.id, "team", teamC);

  personal = await makeWorkspace("personal", memberA.id);

  privateNote = await makeNote(W, memberA.id, "private", teamA);
  teamNoteA = await makeNote(W, memberA.id, "team", teamA);
  teamNoteB = await makeNote(W, memberB.id, "team", teamB);
});

afterAll(async () => {
  // Deleting the workspaces also deletes their members, teams and notes (cascade).
  await prisma.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
  // Audit entries keep their actor (RESTRICT): only these users' entries go first.
  await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

const get = (path: string, user: U) => request(testApp).get(path).set("Cookie", user.cookie);
const NOT_FOUND = { message: "Workspace not found." };

describe("workspace context", () => {
  it("lets members in and sets the access from the logged-in user", async () => {
    const res = await get(`/w/${W}`, memberA);
    expect(res.status).toBe(200);
    expect(res.body.access).toEqual({
      userId: memberA.id,
      workspaceId: W,
      type: "team",
      role: "member",
      isOwner: false,
      teams: [{ teamId: teamA, role: "member" }],
    });
  });

  it("gives non-members and unknown workspaces the same 404", async () => {
    const notMember = await get(`/w/${W}`, outsider);
    const unknown = await get(`/w/2147483647`, outsider);
    const garbage = await get(`/w/abc`, outsider);
    for (const res of [notMember, unknown, garbage]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
    }
  });

  it("requires a session", async () => {
    expect((await request(testApp).get(`/w/${W}`)).status).toBe(401);
  });

  it("ignores user ids sent by the client", async () => {
    const res = await request(testApp)
      .get(`/w/${W}?userId=${owner.id}`)
      .set("Cookie", outsider.cookie)
      .set("X-User-Id", String(owner.id));
    expect(res.status).toBe(404);
  });

  it("rejects members on admin-only routes", async () => {
    expect((await get(`/w/${W}/admin-only`, owner)).status).toBe(200);
    expect((await get(`/w/${W}/admin-only`, admin)).status).toBe(200);
    const member = await get(`/w/${W}/admin-only`, leadA);
    expect(member.status).toBe(403);
    expect(member.body).toEqual({ message: "You don’t have permission to do this." });
  });
});

describe("team context", () => {
  it("allows team members, leads and workspace admins", async () => {
    expect((await get(`/w/${W}/teams/${teamA}/member`, memberA)).body.team).toMatchObject({ role: "member" });
    expect((await get(`/w/${W}/teams/${teamA}/member`, leadA)).body.team).toMatchObject({ role: "lead" });
    expect((await get(`/w/${W}/teams/${teamA}/member`, admin)).body.team).toEqual({
      teamId: teamA,
      role: null,
      viaWorkspaceAdmin: true,
    });
    expect((await get(`/w/${W}/teams/${teamA}/member`, memberB)).status).toBe(403);
  });

  it("allows only the lead and workspace admins on lead routes", async () => {
    expect((await get(`/w/${W}/teams/${teamA}/lead`, leadA)).status).toBe(200);
    expect((await get(`/w/${W}/teams/${teamA}/lead`, owner)).status).toBe(200);
    expect((await get(`/w/${W}/teams/${teamA}/lead`, memberA)).status).toBe(403);
  });

  it("rejects a team id from another workspace as not found", async () => {
    const res = await get(`/w/${W}/teams/${teamC}/member`, owner);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: "Team not found." });
    // And a team of W through W2, for a member of W2 only.
    expect((await get(`/w/${W2}/teams/${teamA}/member`, outsider)).status).toBe(404);
  });
});

describe("notes", () => {
  const read = (id: number, user: U) => get(`/w/${W}/notes/${id}`, user);

  it("a private note is readable by its owner only, with a generic 404 for everyone else", async () => {
    expect((await read(privateNote, memberA)).status).toBe(200);
    for (const user of [leadA, admin, owner, memberB, plain]) {
      const res = await read(privateNote, user);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ message: "Note not found." });
    }
    // Same response as a note that does not exist.
    expect((await read(2147483647, admin)).body).toEqual({ message: "Note not found." });
  });

  it("a team note is readable by its team and admins, not by other teams", async () => {
    for (const user of [memberA, leadA, admin, owner]) expect((await read(teamNoteA, user)).status).toBe(200);
    for (const user of [memberB, plain]) expect((await read(teamNoteA, user)).status).toBe(404);
    expect((await read(teamNoteB, memberA)).status).toBe(404);
  });

  it("rejects a note id from another workspace, even for an admin of the route's workspace", async () => {
    expect((await read(otherWsNote, owner)).status).toBe(404);
    // And the note's own author cannot reach it through a workspace they are not in.
    expect((await get(`/w/${W}/notes/${otherWsNote}`, outsider)).body).toEqual(NOT_FOUND);
  });

  it("edit and delete: owner, and admins on team notes; readable-but-not-allowed is a 403", async () => {
    const edit = (id: number, user: U) => request(testApp).patch(`/w/${W}/notes/${id}`).set("Cookie", user.cookie);
    const del = (id: number, user: U) => request(testApp).delete(`/w/${W}/notes/${id}`).set("Cookie", user.cookie);
    expect((await edit(privateNote, memberA)).status).toBe(200);
    expect((await edit(teamNoteA, admin)).status).toBe(200);
    expect((await del(teamNoteA, admin)).status).toBe(200); // the helper only checks; nothing is deleted
    expect((await edit(teamNoteA, leadA)).status).toBe(403);
    expect((await del(teamNoteA, memberA)).status).toBe(200);
    expect((await edit(privateNote, admin)).status).toBe(404);
    expect((await del(privateNote, leadA)).status).toBe(404);
  });
});

describe("tasks", () => {
  const createTask = (id: number, user: U, assigneeId?: number) =>
    request(testApp)
      .post(`/w/${W}/notes/${id}/tasks`)
      .set("Cookie", user.cookie)
      .send(assigneeId === undefined ? {} : { assigneeId });

  it("the note owner can create a task on their own team note, and assign it to themself", async () => {
    expect((await createTask(teamNoteA, memberA)).status).toBe(200);
    expect((await createTask(teamNoteA, memberA, memberA.id)).status).toBe(200);
    // Also on their private note.
    expect((await createTask(privateNote, memberA, memberA.id)).status).toBe(200);
  });

  it("the note owner cannot assign a task to another member", async () => {
    const res = await createTask(teamNoteA, memberA, plain.id);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ message: "You don’t have permission to do this." });
    expect((await createTask(privateNote, memberA, leadA.id)).status).toBe(403);
  });

  it("a team lead or admin can assign to a member of the note's team", async () => {
    expect((await createTask(teamNoteA, admin, leadA.id)).status).toBe(200); // leadA is in team A
    expect((await createTask(teamNoteB, leadA, memberB.id)).status).toBe(404); // cannot read team B's note
  });

  it("a team lead can assign to the note's author", async () => {
    expect((await createTask(teamNoteA, leadA, memberA.id)).status).toBe(200);
  });

  it("a team lead can assign to a workspace admin, even one outside the team", async () => {
    expect((await createTask(teamNoteA, leadA, admin.id)).status).toBe(200);
    expect((await createTask(teamNoteA, leadA, owner.id)).status).toBe(200);
  });

  it("rejects a workspace member outside the note's team with 400", async () => {
    const res = await createTask(teamNoteA, leadA, plain.id); // plain is in no team
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: "Choose someone who can access this note." });
    const otherTeam = await createTask(teamNoteA, admin, memberB.id); // memberB is in team B
    expect(otherTeam.status).toBe(400);
    expect(otherTeam.body).toEqual({ message: "Choose someone who can access this note." });
    // A caller who may not assign to others still gets 403, whoever they pick.
    expect((await createTask(teamNoteA, memberA, plain.id)).status).toBe(403);
  });

  it("an admin cannot create or assign a task on someone else's private note", async () => {
    for (const assigneeId of [undefined, admin.id, memberA.id]) {
      const res = await createTask(privateNote, admin, assigneeId);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ message: "Note not found." });
    }
    expect((await createTask(privateNote, leadA, memberA.id)).status).toBe(404);
  });

  it("rejects an assignee outside the workspace", async () => {
    const res = await createTask(teamNoteA, leadA, outsider.id);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: "Choose a member of this workspace." });
    expect((await createTask(teamNoteA, admin, 2147483647)).status).toBe(400);
    // A caller who may not assign to others learns nothing about membership: always 403.
    expect((await createTask(teamNoteA, memberA, outsider.id)).status).toBe(403);
  });
});

describe("personal workspace", () => {
  it("has no member, team or invitation permissions, and no teams", async () => {
    const res = await request(app).get(`/api/workspaces/${personal}/access`).set("Cookie", memberA.cookie);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      type: "personal",
      role: "admin",
      isOwner: true,
      teams: [],
      permissions: {
        manageTeams: false,
        invite: false,
        manageMembers: false,
        updateWorkspace: false,
        deleteWorkspace: false,
      },
    });
    expect((await get(`/w/${personal}/teams/${teamA}/member`, memberA)).status).toBe(404);
  });
});

describe("owner protection", () => {
  it("the owner cannot be demoted or removed, even by another admin", async () => {
    const adminAccess = (await loadWorkspaceAccess(admin.id, W))!;
    const ownerMember = await prisma.workspaceMember.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: W, userId: owner.id } },
    });
    const plainMember = await prisma.workspaceMember.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: W, userId: plain.id } },
    });
    expect(canChangeMemberRole(adminAccess, ownerMember)).toBe(false);
    expect(canRemoveMember(adminAccess, ownerMember)).toBe(false);
    expect(canChangeMemberRole(adminAccess, plainMember)).toBe(true);
    expect(canRemoveMember(adminAccess, plainMember)).toBe(true);
  });
});

describe("GET /api/workspaces/:workspaceId/access", () => {
  const access = (id: number | string, user: U) =>
    request(app).get(`/api/workspaces/${id}/access`).set("Cookie", user.cookie);

  it("returns the caller's role, ownership, type, teams and permissions", async () => {
    const lead = await access(W, leadA);
    expect(lead.status).toBe(200);
    expect(lead.body).toEqual({
      workspaceId: W,
      type: "team",
      role: "member",
      isOwner: false,
      teams: [{ id: teamA, name: `A-${tag}`, role: "lead" }],
      permissions: {
        manageMembers: false,
        manageTeams: false,
        invite: false,
        manageWorkspaceSettings: false,
        viewAuditLog: false,
        updateWorkspace: false,
        deleteWorkspace: false,
      },
    });

    const ownerRes = await access(W, owner);
    expect(ownerRes.body).toMatchObject({
      role: "admin",
      isOwner: true,
      teams: [],
      permissions: {
        manageMembers: true,
        manageTeams: true,
        invite: true,
        viewAuditLog: true,
        updateWorkspace: true,
        deleteWorkspace: true,
      },
    });
  });

  it("is 404 for non-members and unknown ids, and 401 without a session", async () => {
    expect((await access(W, outsider)).status).toBe(404);
    expect((await access(W2, memberA)).body).toEqual(NOT_FOUND);
    expect((await access("0", memberA)).status).toBe(404);
    expect((await request(app).get(`/api/workspaces/${W}/access`)).status).toBe(401);
  });

  it("does not log emails, cookies or note contents", async () => {
    const logged: unknown[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => void logged.push(...args));
    }
    await access(W, leadA);
    await access(W, outsider);
    await get(`/w/${W}/notes/${privateNote}`, admin);
    expect(JSON.stringify(logged)).not.toMatch(/@notespark\.test|notespark_session|Access test/);
    vi.restoreAllMocks();
  });
});
