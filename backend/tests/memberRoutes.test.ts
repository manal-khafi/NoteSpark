import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import {
  CANNOT_LEAVE_PERSONAL,
  INCORRECT_PASSWORD,
  MEMBER_NOT_FOUND,
  OWNER_MUST_TRANSFER,
  OWNER_PROTECTED,
  PERSONAL_NO_MEMBERS,
  SELF_REMOVE,
  SELF_ROLE_CHANGE,
} from "../src/services/memberService";
import { PASSWORD, call, createFixtures } from "./memberTestUtils";
import type { TestUser } from "./memberTestUtils";

// Runs against the development database with unique users; afterAll deletes only what this
// file created (see memberTestUtils).
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("member-test");
const NOT_FOUND = { message: "Workspace not found." };
const FORBIDDEN = { message: "You don’t have permission to do this." };

afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

// A team workspace with an owner, an admin, two members and an outsider (member of another
// workspace only), plus a team where `member` is the lead.
async function setup() {
  const owner = await fx.makeUser("owner", { firstName: "Olivia" });
  const admin = await fx.makeUser("admin", { firstName: "Adam" });
  const member = await fx.makeUser("member", { firstName: "Mia" });
  const other = await fx.makeUser("other", { firstName: "Otto" });
  const outsider = await fx.makeUser("outsider");
  const ws = await fx.makeWorkspace(owner.id);
  await fx.addMember(ws.id, admin.id, "admin");
  await fx.addMember(ws.id, member.id);
  await fx.addMember(ws.id, other.id);
  const elsewhere = await fx.makeWorkspace(outsider.id);
  const team = await prisma.team.create({ data: { workspaceId: ws.id, name: `Design ${fx.tag}` } });
  await prisma.teamMember.create({ data: { teamId: team.id, userId: member.id, role: "lead" } });
  const base = `/api/workspaces/${ws.id}`;
  return { owner, admin, member, other, outsider, ws, elsewhere, team, base };
}

const roleOf = async (workspaceId: number, user: TestUser) =>
  prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: user.id } },
    select: { role: true, isOwner: true },
  });

describe("GET /members", () => {
  it("lists members for any member, with emails for admins only, in role order", async () => {
    const { owner, admin, member, other, base, team } = await setup();

    const asMember = await call(member).get(`${base}/members`);
    expect(asMember.status).toBe(200);
    const list = asMember.body.members as Record<string, unknown>[];
    expect(list.map((m) => m.id)).toEqual([owner.id, admin.id, member.id, other.id]);
    expect(list[0]).toMatchObject({ firstName: "Olivia", role: "admin", isOwner: true, teams: [] });
    expect(list[2]).toMatchObject({
      role: "member",
      isOwner: false,
      teams: [{ id: team.id, name: `Design ${fx.tag}`, role: "lead" }],
    });
    expect(list.every((m) => !("email" in m))).toBe(true);
    expect(Object.keys(list[0]).sort()).toEqual(
      ["avatarUrl", "deactivated", "firstName", "id", "isOwner", "joinedAt", "lastName", "role", "teams"].sort(),
    );

    const asAdmin = await call(admin).get(`${base}/members`);
    expect(asAdmin.body.members.map((m: { email: string }) => m.email)).toEqual(
      [owner, admin, member, other].map((u) => u.email),
    );
  });

  it("is the same 404 for non-members and unknown workspaces, and 403 in a Personal space", async () => {
    const { outsider, base, owner } = await setup();
    expect((await call(outsider).get(`${base}/members`)).body).toEqual(NOT_FOUND);
    expect((await call(outsider).get(`/api/workspaces/2000000000/members`)).body).toEqual(NOT_FOUND);
    expect((await request(app).get(`${base}/members`)).status).toBe(401);
    const personal = await call(owner).get(`/api/workspaces/${owner.personalId}/members`);
    expect(personal.status).toBe(403);
    expect(personal.body).toEqual({ message: PERSONAL_NO_MEMBERS });
  });
});

describe("PATCH /members/:userId", () => {
  it("lets an admin change a member's role", async () => {
    const { admin, other, ws, base } = await setup();
    const res = await call(admin).patch(`${base}/members/${other.id}`, { role: "admin" });
    expect(res.status).toBe(200);
    expect(res.body.member).toEqual({ id: other.id, role: "admin", isOwner: false });
    expect(await roleOf(ws.id, other)).toEqual({ role: "admin", isOwner: false });
    expect((await call(admin).patch(`${base}/members/${other.id}`, { role: "member" })).status).toBe(200);
  });

  it("refuses members, the owner's role, self-changes, bad roles and other workspaces' users", async () => {
    const { owner, admin, member, other, outsider, ws, base } = await setup();
    // A member gets 403 whatever they send.
    expect((await call(member).patch(`${base}/members/${other.id}`, { role: "admin" })).body).toEqual(FORBIDDEN);
    expect((await call(member).patch(`${base}/members/${other.id}`, {})).status).toBe(403);

    const ownerChange = await call(admin).patch(`${base}/members/${owner.id}`, { role: "member" });
    expect(ownerChange.status).toBe(403);
    expect(ownerChange.body).toEqual({ message: OWNER_PROTECTED });

    const self = await call(admin).patch(`${base}/members/${admin.id}`, { role: "member" });
    expect(self.status).toBe(403);
    expect(self.body).toEqual({ message: SELF_ROLE_CHANGE });

    expect((await call(admin).patch(`${base}/members/${other.id}`, { role: "owner" })).status).toBe(400);
    const stranger = await call(admin).patch(`${base}/members/${outsider.id}`, { role: "admin" });
    expect(stranger.status).toBe(404);
    expect(stranger.body).toEqual({ message: MEMBER_NOT_FOUND });
    expect((await call(admin).patch(`${base}/members/abc`, { role: "admin" })).status).toBe(404);
    expect((await call(outsider).patch(`${base}/members/${other.id}`, { role: "admin" })).body).toEqual(NOT_FOUND);

    expect(await roleOf(ws.id, owner)).toEqual({ role: "admin", isOwner: true });
    expect(await roleOf(ws.id, other)).toEqual({ role: "member", isOwner: false });
  });
});

describe("DELETE /members/:userId", () => {
  it("removes a member: team memberships go, assigned tasks are unassigned, notes stay", async () => {
    const { admin, member, other, ws, elsewhere, base, team, outsider } = await setup();
    // `member` leads a team here, has notes and an assigned task here, and the same in another
    // workspace (which must not change).
    const privateNote = await prisma.note.create({
      data: { workspaceId: ws.id, userId: member.id, title: "Private", rawContent: "-" },
    });
    const teamNote = await prisma.note.create({
      data: { workspaceId: ws.id, userId: member.id, teamId: team.id, visibility: "team", title: "Team", rawContent: "-" },
    });
    const task = await prisma.task.create({
      data: { workspaceId: ws.id, noteId: teamNote.id, createdById: admin.id, assignedToId: member.id, title: "Do it" },
    });
    const otherTask = await prisma.task.create({
      data: { workspaceId: ws.id, noteId: teamNote.id, createdById: admin.id, assignedToId: other.id, title: "Other" },
    });
    await fx.addMember(elsewhere.id, member.id);
    const elsewhereTeam = await prisma.team.create({ data: { workspaceId: elsewhere.id, name: `E ${fx.tag}` } });
    await prisma.teamMember.create({ data: { teamId: elsewhereTeam.id, userId: member.id } });
    const elsewhereNote = await prisma.note.create({
      data: { workspaceId: elsewhere.id, userId: outsider.id, title: "E", rawContent: "-" },
    });
    const elsewhereTask = await prisma.task.create({
      data: { workspaceId: elsewhere.id, noteId: elsewhereNote.id, createdById: outsider.id, assignedToId: member.id, title: "E" },
    });

    const res = await call(admin).delete(`${base}/members/${member.id}`);
    expect(res.status).toBe(204);

    expect(await roleOf(ws.id, member)).toBeNull();
    expect(await prisma.teamMember.count({ where: { userId: member.id, team: { workspaceId: ws.id } } })).toBe(0);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).assignedToId).toBeNull();
    expect((await prisma.task.findUniqueOrThrow({ where: { id: otherTask.id } })).assignedToId).toBe(other.id);
    expect(await prisma.note.count({ where: { id: { in: [privateNote.id, teamNote.id] } } })).toBe(2);
    expect((await prisma.note.findUniqueOrThrow({ where: { id: teamNote.id } })).teamId).toBe(team.id);

    // Their other workspace is untouched.
    expect(await roleOf(elsewhere.id, member)).toEqual({ role: "member", isOwner: false });
    expect(await prisma.teamMember.count({ where: { userId: member.id, teamId: elsewhereTeam.id } })).toBe(1);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: elsewhereTask.id } })).assignedToId).toBe(member.id);

    // They no longer see the workspace.
    expect((await call(member).get(`${base}/members`)).body).toEqual(NOT_FOUND);
  });

  it("never removes the owner or the caller, and is admin only", async () => {
    const { owner, admin, member, other, outsider, base } = await setup();
    expect((await call(admin).delete(`${base}/members/${owner.id}`)).body).toEqual({ message: OWNER_PROTECTED });
    expect((await call(admin).delete(`${base}/members/${admin.id}`)).body).toEqual({ message: SELF_REMOVE });
    expect((await call(member).delete(`${base}/members/${other.id}`)).body).toEqual(FORBIDDEN);
    expect((await call(admin).delete(`${base}/members/${outsider.id}`)).status).toBe(404);
    expect((await call(outsider).delete(`${base}/members/${other.id}`)).body).toEqual(NOT_FOUND);
    expect(await prisma.workspaceMember.count({ where: { userId: { in: [owner.id, admin.id, other.id] }, workspace: { name: { contains: fx.tag } } } })).toBeGreaterThanOrEqual(3);
  });
});

describe("POST /leave", () => {
  it("lets a member leave with the same cleanup", async () => {
    const { member, ws, base, team, admin } = await setup();
    const note = await prisma.note.create({
      data: { workspaceId: ws.id, userId: member.id, teamId: team.id, visibility: "team", title: "N", rawContent: "-" },
    });
    const task = await prisma.task.create({
      data: { workspaceId: ws.id, noteId: note.id, createdById: admin.id, assignedToId: member.id, title: "T" },
    });
    expect((await call(member).post(`${base}/leave`)).status).toBe(204);
    expect(await roleOf(ws.id, member)).toBeNull();
    expect(await prisma.teamMember.count({ where: { teamId: team.id, userId: member.id } })).toBe(0);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).assignedToId).toBeNull();
    expect(await prisma.note.count({ where: { id: note.id } })).toBe(1);
    expect((await call(member).post(`${base}/leave`)).body).toEqual(NOT_FOUND);
  });

  it("refuses the owner (409) and Personal spaces", async () => {
    const { owner, ws, base } = await setup();
    const res = await call(owner).post(`${base}/leave`);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ message: OWNER_MUST_TRANSFER, code: "OWNER_MUST_TRANSFER" });
    expect(await roleOf(ws.id, owner)).toEqual({ role: "admin", isOwner: true });

    const personal = await call(owner).post(`/api/workspaces/${owner.personalId}/leave`);
    expect(personal.status).toBe(403);
    expect(personal.body).toEqual({ message: CANNOT_LEAVE_PERSONAL });
    expect(await roleOf(owner.personalId, owner)).toEqual({ role: "admin", isOwner: true });
  });
});

describe("POST /transfer-ownership", () => {
  it("makes the target admin and owner; the previous owner stays admin", async () => {
    const { owner, other, ws, base } = await setup();
    const res = await call(owner).post(`${base}/transfer-ownership`, { userId: other.id, password: PASSWORD });
    expect(res.status).toBe(204);
    expect(await roleOf(ws.id, other)).toEqual({ role: "admin", isOwner: true });
    expect(await roleOf(ws.id, owner)).toEqual({ role: "admin", isOwner: false });
    expect(await prisma.workspaceMember.count({ where: { workspaceId: ws.id, isOwner: true } })).toBe(1);

    // The new owner can now delete; the previous owner can leave.
    const access = await call(other).get(`/api/workspaces/${ws.id}/access`);
    expect(access.body.permissions).toMatchObject({ deleteWorkspace: true });
    expect((await call(owner).post(`${base}/leave`)).status).toBe(204);
  });

  it("requires the owner and the right password, and a member of this workspace as target", async () => {
    const { owner, admin, member, other, outsider, ws, base } = await setup();
    const wrong = await call(owner).post(`${base}/transfer-ownership`, { userId: other.id, password: "Wrong1pass" });
    expect(wrong.status).toBe(400);
    expect(wrong.body).toEqual({ message: INCORRECT_PASSWORD, code: "PASSWORD_INCORRECT" });
    expect((await call(owner).post(`${base}/transfer-ownership`, { userId: other.id })).body.code).toBe(
      "PASSWORD_INCORRECT",
    );

    expect((await call(admin).post(`${base}/transfer-ownership`, { userId: admin.id, password: PASSWORD })).body).toEqual(
      FORBIDDEN,
    );
    expect((await call(member).post(`${base}/transfer-ownership`, { userId: member.id, password: PASSWORD })).status).toBe(403);
    const stranger = await call(owner).post(`${base}/transfer-ownership`, { userId: outsider.id, password: PASSWORD });
    expect(stranger.status).toBe(404);
    expect(stranger.body).toEqual({ message: MEMBER_NOT_FOUND });
    expect((await call(owner).post(`${base}/transfer-ownership`, { userId: owner.id, password: PASSWORD })).status).toBe(400);
    expect((await call(owner).post(`${base}/transfer-ownership`, { userId: "x", password: PASSWORD })).status).toBe(400);
    expect((await call(outsider).post(`${base}/transfer-ownership`, { userId: outsider.id })).body).toEqual(NOT_FOUND);
    expect(
      (await call(owner).post(`/api/workspaces/${owner.personalId}/transfer-ownership`, { userId: other.id, password: PASSWORD }))
        .status,
    ).toBe(403);

    expect(await roleOf(ws.id, owner)).toEqual({ role: "admin", isOwner: true });
    expect(await prisma.workspaceMember.count({ where: { workspaceId: ws.id, isOwner: true } })).toBe(1);
  });

  it("lets a Google-only owner transfer without a password", async () => {
    const googleOwner = await fx.makeUser("google-owner", { password: false });
    const target = await fx.makeUser("google-target");
    const ws = await fx.makeWorkspace(googleOwner.id);
    await fx.addMember(ws.id, target.id);
    const res = await call(googleOwner).post(`/api/workspaces/${ws.id}/transfer-ownership`, { userId: target.id });
    expect(res.status).toBe(204);
    expect(await roleOf(ws.id, target)).toEqual({ role: "admin", isOwner: true });
  });

  // The way out for an owner who wants to close their account: no deactivated member blocks it.
  it("an owner with only deactivated members can't transfer to them, but can remove them and is then unblocked", async () => {
    const owner = await fx.makeUser("stuck-owner");
    const gone = await fx.makeUser("gone");
    const goneAdmin = await fx.makeUser("gone-admin");
    const ws = await fx.makeWorkspace(owner.id);
    await fx.addMember(ws.id, gone.id);
    await fx.addMember(ws.id, goneAdmin.id, "admin");
    for (const user of [gone, goneAdmin]) {
      expect((await call(user).post("/api/users/me/deactivate", { password: PASSWORD })).status).toBe(204);
    }
    const base = `/api/workspaces/${ws.id}`;
    const transfer = await call(owner).post(`${base}/transfer-ownership`, { userId: gone.id, password: PASSWORD });
    expect(transfer.status).toBe(400);
    expect(transfer.body.code).toBe("MEMBER_DEACTIVATED");
    const blocked = await call(owner).post("/api/users/me/deactivate", { password: PASSWORD });
    expect(blocked.body.code).toBe("OWNERSHIP_TRANSFER_REQUIRED");

    for (const user of [gone, goneAdmin]) expect((await call(owner).delete(`${base}/members/${user.id}`)).status).toBe(204);
    expect(await prisma.workspaceMember.count({ where: { workspaceId: ws.id } })).toBe(1);
    expect((await call(owner).post("/api/users/me/deactivate", { password: PASSWORD })).status).toBe(204);
  });

  it("refuses a target who already owns 10 team workspaces", async () => {
    const { owner, other, ws, base } = await setup();
    for (let i = 0; i < 10; i++) await fx.makeWorkspace(other.id);
    const res = await call(owner).post(`${base}/transfer-ownership`, { userId: other.id, password: PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("WORKSPACE_LIMIT");
    expect(await roleOf(ws.id, owner)).toEqual({ role: "admin", isOwner: true });
  });
});

describe("GET /auth/me", () => {
  it("tells whether the account has a password, without the hash", async () => {
    const withPassword = await fx.makeUser("me-password");
    const googleOnly = await fx.makeUser("me-google", { password: false });
    const a = await call(withPassword).get("/api/auth/me");
    const b = await call(googleOnly).get("/api/auth/me");
    expect(a.body.user.hasPassword).toBe(true);
    expect(b.body.user.hasPassword).toBe(false);
    expect(JSON.stringify([a.body, b.body])).not.toMatch(/passwordHash|\$2[aby]\$/);
  });
});

describe("logging", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("does not log names or emails", async () => {
    const logged: unknown[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => void logged.push(...args));
    }
    const { owner, admin, other, base } = await setup();
    await call(admin).get(`${base}/members`);
    await call(admin).patch(`${base}/members/${other.id}`, { role: "admin" });
    await call(owner).post(`${base}/transfer-ownership`, { userId: other.id, password: "Wrong1pass" });
    await call(admin).delete(`${base}/members/${other.id}`);
    const output = JSON.stringify(logged);
    for (const value of [owner.email, admin.email, other.email, "Olivia", "Adam", "Otto"]) {
      expect(output).not.toContain(value);
    }
    vi.restoreAllMocks();
  });
});
