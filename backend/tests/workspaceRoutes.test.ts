import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { createSessionToken } from "../src/services/authService";
import {
  CONFIRM_NAME_MISMATCH,
  PERSONAL_NOT_DELETABLE,
  PERSONAL_NOT_EDITABLE,
  WORKSPACE_LIMIT_MESSAGE,
} from "../src/services/workspaceService";

// Runs against the development database. Every user here has a unique email, and every
// workspace a test user belongs to was created by this file, so afterAll deletes only those
// workspaces (their rows go with them through the cascades) and then those users.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const tag = randomUUID().slice(0, 8);
const userIds: number[] = [];
const NOT_FOUND = { message: "Workspace not found." };
const FORBIDDEN = { message: "You don’t have permission to do this." };

// A verified user with their Personal workspace, as registration creates it.
async function makeUser(label: string) {
  const user = await prisma.user.create({
    data: {
      firstName: label,
      lastName: "Workspace",
      email: `workspace-test-${label}-${randomUUID()}@notespark.test`,
      emailVerifiedAt: new Date(),
      memberships: {
        create: {
          role: "admin",
          isOwner: true,
          workspace: { create: { name: "Personal", type: "personal" } },
        },
      },
    },
    select: { id: true, memberships: { select: { workspaceId: true } } },
  });
  userIds.push(user.id);
  return {
    id: user.id,
    personalId: user.memberships[0].workspaceId,
    cookie: `notespark_session=${createSessionToken(user.id, null)}`,
  };
}
type U = Awaited<ReturnType<typeof makeUser>>;

const api = {
  list: (u: U) => request(app).get("/api/workspaces").set("Cookie", u.cookie),
  create: (u: U, body: Record<string, unknown>) =>
    request(app).post("/api/workspaces").set("Cookie", u.cookie).send(body),
  get: (u: U, id: number | string) => request(app).get(`/api/workspaces/${id}`).set("Cookie", u.cookie),
  update: (u: U, id: number | string, body: Record<string, unknown>) =>
    request(app).patch(`/api/workspaces/${id}`).set("Cookie", u.cookie).send(body),
  remove: (u: U, id: number | string, body: Record<string, unknown>) =>
    request(app).delete(`/api/workspaces/${id}`).set("Cookie", u.cookie).send(body),
};

async function createWorkspace(u: U, name = `Team ${tag} ${randomUUID().slice(0, 6)}`) {
  const res = await api.create(u, { name });
  expect(res.status).toBe(201);
  return res.body.workspace as { id: number; name: string };
}

async function addMember(workspaceId: number, u: U, role: "admin" | "member") {
  await prisma.workspaceMember.create({ data: { workspaceId, userId: u.id, role } });
}

afterAll(async () => {
  await prisma.workspace.deleteMany({ where: { members: { some: { userId: { in: userIds } } } } });
  // Audit entries keep their actor (RESTRICT): only these users' entries go first.
  await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe("POST /api/workspaces", () => {
  it("creates a team workspace with the caller as admin and owner", async () => {
    const u = await makeUser("creator");
    const res = await api.create(u, { name: `  Bright ${tag}  `, description: "  Ideas together  " });
    expect(res.status).toBe(201);
    expect(res.body.workspace).toMatchObject({
      name: `Bright ${tag}`,
      description: "Ideas together",
      type: "team",
      role: "admin",
      isOwner: true,
      memberCount: 1,
    });
    const members = await prisma.workspaceMember.findMany({ where: { workspaceId: res.body.workspace.id } });
    expect(members).toEqual([expect.objectContaining({ userId: u.id, role: "admin", isOwner: true })]);
  });

  it("never creates a personal workspace and ignores user ids sent by the client", async () => {
    const u = await makeUser("sneaky");
    const other = await makeUser("victim");
    const res = await api.create(u, { name: `Mine ${tag}`, type: "personal", userId: other.id, ownerId: other.id });
    expect(res.status).toBe(201);
    expect(res.body.workspace.type).toBe("team");

    const members = await prisma.workspaceMember.findMany({ where: { workspaceId: res.body.workspace.id } });
    expect(members.map((m) => m.userId)).toEqual([u.id]);
    for (const user of [u, other]) {
      expect(
        await prisma.workspaceMember.count({ where: { userId: user.id, workspace: { type: "personal" } } }),
      ).toBe(1);
    }
  });

  it("rejects invalid names and descriptions", async () => {
    const u = await makeUser("invalid");
    const nameError = "Use a workspace name between 2 and 60 characters.";
    for (const name of [undefined, "", "a", "   a   ", "x".repeat(61), 42]) {
      const res = await api.create(u, { name });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(nameError);
    }
    const long = await api.create(u, { name: "Okay name", description: "x".repeat(301) });
    expect(long.status).toBe(400);
    expect(long.body.message).toBe("Keep the description to 300 characters or fewer.");

    expect((await api.create(u, { name: "xy", description: "x".repeat(300) })).status).toBe(201);
    expect((await api.create(u, { name: "x".repeat(60) })).status).toBe(201);
  });

  it("limits each user to 10 owned team workspaces", async () => {
    const u = await makeUser("limit");
    // Being an admin (not the owner) of someone else's workspace does not count.
    const other = await makeUser("limit-other");
    await addMember((await createWorkspace(other)).id, u, "admin");

    for (let i = 0; i < 10; i++) await createWorkspace(u, `Limit ${i} ${tag}`);
    const res = await api.create(u, { name: `One too many ${tag}` });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ message: WORKSPACE_LIMIT_MESSAGE, code: "WORKSPACE_LIMIT" });
    expect(await prisma.workspaceMember.count({ where: { userId: u.id, isOwner: true, workspace: { type: "team" } } })).toBe(10);
  });

  it("requires a session", async () => {
    expect((await request(app).post("/api/workspaces").send({ name: "Nope" })).status).toBe(401);
  });
});

describe("GET /api/workspaces", () => {
  it("lists only the caller's workspaces, Personal first, with roles and member counts", async () => {
    const u = await makeUser("lister");
    const a = await makeUser("lister-a");
    const b = await makeUser("lister-b");
    const zebra = await createWorkspace(u, `Zebra ${tag}`);
    const apple = await createWorkspace(u, `Apple ${tag}`);
    const shared = await createWorkspace(a, `Mango ${tag}`);
    await addMember(shared.id, u, "member");
    await addMember(shared.id, b, "member");
    await createWorkspace(b, `Hidden ${tag}`);

    const res = await api.list(u);
    expect(res.status).toBe(200);
    const list = res.body.workspaces as Record<string, unknown>[];
    expect(list.map((w) => w.id)).toEqual([u.personalId, apple.id, shared.id, zebra.id]);
    expect(list[0]).toMatchObject({ type: "personal", role: "admin", isOwner: true, memberCount: 1 });
    expect(list[2]).toMatchObject({ name: `Mango ${tag}`, role: "member", isOwner: false, memberCount: 3 });
    expect(list[1]).toMatchObject({ role: "admin", isOwner: true, memberCount: 1, description: null });
    expect(Object.keys(list[0]).sort()).toEqual(
      ["aiLevel", "createdAt", "description", "id", "isOwner", "memberCount", "name", "role", "type"].sort(),
    );
  });

  it("requires a session", async () => {
    expect((await request(app).get("/api/workspaces")).status).toBe(401);
  });
});

describe("GET /api/workspaces/:workspaceId", () => {
  it("shows the workspace and the caller's access to members, and the same 404 to everyone else", async () => {
    const owner = await makeUser("get-owner");
    const member = await makeUser("get-member");
    const outsider = await makeUser("get-outsider");
    const ws = await createWorkspace(owner, `Visible ${tag}`);
    await addMember(ws.id, member, "member");

    const res = await api.get(member, ws.id);
    expect(res.status).toBe(200);
    expect(res.body.workspace).toMatchObject({ id: ws.id, name: `Visible ${tag}`, type: "team", memberCount: 2 });
    expect(res.body.access).toMatchObject({
      workspaceId: ws.id,
      role: "member",
      isOwner: false,
      permissions: { updateWorkspace: false, deleteWorkspace: false },
    });
    expect((await api.get(owner, ws.id)).body.access.permissions).toMatchObject({
      updateWorkspace: true,
      deleteWorkspace: true,
    });

    const notMember = await api.get(outsider, ws.id);
    const unknown = await api.get(outsider, 2_000_000_000);
    const malformed = await api.get(outsider, "abc");
    for (const r of [notMember, unknown, malformed]) {
      expect(r.status).toBe(404);
      expect(r.body).toEqual(NOT_FOUND);
    }
  });
});

describe("PATCH /api/workspaces/:workspaceId", () => {
  it("lets admins edit the name and description; members get 403, outsiders 404", async () => {
    const owner = await makeUser("patch-owner");
    const admin = await makeUser("patch-admin");
    const member = await makeUser("patch-member");
    const outsider = await makeUser("patch-outsider");
    const ws = await createWorkspace(owner, `Before ${tag}`);
    await addMember(ws.id, admin, "admin");
    await addMember(ws.id, member, "member");

    const res = await api.update(admin, ws.id, { name: ` After ${tag} `, description: "New description" });
    expect(res.status).toBe(200);
    expect(res.body.workspace).toMatchObject({ name: `After ${tag}`, description: "New description", role: "admin", isOwner: false });

    const cleared = await api.update(owner, ws.id, { description: "" });
    expect(cleared.body.workspace).toMatchObject({ name: `After ${tag}`, description: null });

    const denied = await api.update(member, ws.id, { name: "Hijacked" });
    expect(denied.status).toBe(403);
    expect(denied.body).toEqual(FORBIDDEN);
    // Permissions are checked before the body, so an invalid body still gets the 403.
    expect((await api.update(member, ws.id, {})).status).toBe(403);
    expect((await api.update(outsider, ws.id, { name: "Hijacked" })).body).toEqual(NOT_FOUND);

    expect((await api.update(owner, ws.id, { name: "x" })).status).toBe(400);
    expect((await api.update(owner, ws.id, {})).status).toBe(400);
    const stored = await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } });
    expect(stored.name).toBe(`After ${tag}`);
  });

  it("refuses to edit a personal workspace", async () => {
    const u = await makeUser("patch-personal");
    const res = await api.update(u, u.personalId, { name: "Renamed" });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ message: PERSONAL_NOT_EDITABLE });
    const stored = await prisma.workspace.findUniqueOrThrow({ where: { id: u.personalId } });
    expect(stored.name).toBe("Personal");
  });
});

describe("DELETE /api/workspaces/:workspaceId", () => {
  it("is only for the owner of a team workspace", async () => {
    const owner = await makeUser("del-owner");
    const admin = await makeUser("del-admin");
    const member = await makeUser("del-member");
    const outsider = await makeUser("del-outsider");
    const ws = await createWorkspace(owner, `Keep ${tag}`);
    await addMember(ws.id, admin, "admin");
    await addMember(ws.id, member, "member");

    expect((await api.remove(admin, ws.id, { confirmName: ws.name })).body).toEqual(FORBIDDEN);
    expect((await api.remove(member, ws.id, { confirmName: ws.name })).status).toBe(403);
    expect((await api.remove(outsider, ws.id, { confirmName: ws.name })).body).toEqual(NOT_FOUND);

    const personal = await api.remove(owner, owner.personalId, { confirmName: "Personal" });
    expect(personal.status).toBe(403);
    expect(personal.body).toEqual({ message: PERSONAL_NOT_DELETABLE });

    expect(await prisma.workspace.count({ where: { id: { in: [ws.id, owner.personalId] } } })).toBe(2);
  });

  it("requires the exact workspace name", async () => {
    const owner = await makeUser("del-confirm");
    const ws = await createWorkspace(owner, `Exact Name ${tag}`);
    for (const confirmName of [undefined, "", "exact name", `${ws.name} `, `Exact  Name ${tag}`]) {
      const res = await api.remove(owner, ws.id, { confirmName });
      expect(res.status).toBe(400);
    }
    const wrong = await api.remove(owner, ws.id, { confirmName: "Something else" });
    expect(wrong.body).toEqual({ message: CONFIRM_NAME_MISMATCH, code: "CONFIRM_NAME_MISMATCH" });
    expect(await prisma.workspace.count({ where: { id: ws.id } })).toBe(1);
  });

  it("deletes everything in the workspace and leaves other workspaces untouched", async () => {
    const owner = await makeUser("del-cascade");
    const member = await makeUser("del-cascade-member");
    const doomed = await createWorkspace(owner, `Doomed ${tag}`);
    const kept = await createWorkspace(owner, `Kept ${tag}`);

    // The same set of rows in both workspaces.
    async function fill(workspaceId: number) {
      await addMember(workspaceId, member, "member");
      const team = await prisma.team.create({ data: { workspaceId, name: `Team ${tag}` } });
      await prisma.teamMember.create({ data: { teamId: team.id, userId: member.id, role: "lead" } });
      const note = await prisma.note.create({
        data: { workspaceId, userId: member.id, teamId: team.id, visibility: "team", title: "N", rawContent: "-" },
      });
      await prisma.noteBullet.create({ data: { noteId: note.id, content: "b", position: 0 } });
      await prisma.takeaway.create({ data: { noteId: note.id, content: "t", position: 0 } });
      const task = await prisma.task.create({
        data: { workspaceId, noteId: note.id, createdById: member.id, assignedToId: owner.id, title: "T" },
      });
      const tagRow = await prisma.tag.create({ data: { workspaceId, userId: member.id, name: `tag-${tag}` } });
      await prisma.noteTag.create({ data: { noteId: note.id, tagId: tagRow.id } });
      await prisma.invitation.create({
        data: {
          workspaceId,
          invitedById: owner.id,
          teamId: team.id,
          email: `invitee-${randomUUID()}@notespark.test`,
          tokenHash: randomUUID(),
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
      await prisma.auditLog.create({ data: { workspaceId, userId: owner.id, action: "created", entityType: "note" } });
      await prisma.notification.create({ data: { userId: owner.id, noteId: note.id, taskId: task.id, title: "x", message: "y" } });
      return { noteId: note.id };
    }
    const doomedRows = await fill(doomed.id);
    const keptRows = await fill(kept.id);

    async function counts(workspaceId: number, noteId: number) {
      return {
        workspace: await prisma.workspace.count({ where: { id: workspaceId } }),
        members: await prisma.workspaceMember.count({ where: { workspaceId } }),
        teams: await prisma.team.count({ where: { workspaceId } }),
        teamMembers: await prisma.teamMember.count({ where: { team: { workspaceId } } }),
        notes: await prisma.note.count({ where: { workspaceId } }),
        bullets: await prisma.noteBullet.count({ where: { noteId } }),
        takeaways: await prisma.takeaway.count({ where: { noteId } }),
        tasks: await prisma.task.count({ where: { workspaceId } }),
        tags: await prisma.tag.count({ where: { workspaceId } }),
        noteTags: await prisma.noteTag.count({ where: { noteId } }),
        invitations: await prisma.invitation.count({ where: { workspaceId } }),
        auditLogs: await prisma.auditLog.count({ where: { workspaceId } }),
        notifications: await prisma.notification.count({ where: { noteId } }),
      };
    }
    const keptBefore = await counts(kept.id, keptRows.noteId);
    expect(Object.values(keptBefore).every((n) => n > 0)).toBe(true);

    const res = await api.remove(owner, doomed.id, { confirmName: `Doomed ${tag}` });
    expect(res.status).toBe(204);

    const after = await counts(doomed.id, doomedRows.noteId);
    expect(Object.values(after).every((n) => n === 0)).toBe(true);
    expect(await counts(kept.id, keptRows.noteId)).toEqual(keptBefore);

    // The people and their Personal spaces stay.
    expect(await prisma.user.count({ where: { id: { in: [owner.id, member.id] } } })).toBe(2);
    expect(await prisma.workspace.count({ where: { id: { in: [owner.personalId, member.personalId] } } })).toBe(2);
    expect((await api.get(owner, doomed.id)).status).toBe(404);
    expect((await api.list(owner)).body.workspaces.map((w: { id: number }) => w.id)).toEqual([
      owner.personalId,
      kept.id,
    ]);
  });
});

describe("logging", () => {
  it("does not log workspace names, descriptions or cookies", async () => {
    const logged: unknown[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => void logged.push(...args));
    }
    const u = await makeUser("logging");
    const ws = await createWorkspace(u, `Secret plans ${tag}`);
    await api.update(u, ws.id, { description: `Secret description ${tag}` });
    await api.remove(u, ws.id, { confirmName: "wrong" });
    await api.remove(u, ws.id, { confirmName: `Secret plans ${tag}` });
    const output = JSON.stringify(logged);
    expect(output).not.toContain("Secret");
    expect(output).not.toContain(u.cookie);
    vi.restoreAllMocks();
  });
});
