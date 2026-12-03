import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { canViewAccountActivity, canViewAuditLog } from "../src/policies/accessPolicies";
import { assertSafeMetadata, auditStore, deleteOldAuditLogs, safeName } from "../src/services/auditService";
import { sendEmail } from "../src/services/emailService";
import { PASSWORD, call, createFixtures } from "./memberTestUtils";
import type { TestUser } from "./memberTestUtils";

// The audit log: every hooked action, the privacy guard, the read endpoints, retention and
// failures. The email service is mocked. Runs against the development database with unique test
// users; afterAll deletes only what was created here.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));
const sendEmailMock = vi.mocked(sendEmail);

const { makeUser, makeWorkspace, addMember, cleanup, newEmail } = createFixtures("audit-test");
const registeredEmails: string[] = [];

afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  const users = await prisma.user.findMany({ where: { email: { in: registeredEmails } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await prisma.workspace.deleteMany({ where: { members: { some: { userId: { in: ids } } } } });
  await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await cleanup();
  await prisma.$disconnect();
});

type Entry = {
  action: string;
  userId: number;
  workspaceId: number | null;
  entityType: string;
  entityId: number | null;
  metadata: Record<string, unknown>;
};
async function entries(where: { workspaceId?: number | null; userId?: number }): Promise<Entry[]> {
  const rows = await prisma.auditLog.findMany({ where, orderBy: { id: "asc" } });
  return rows.map((r) => ({
    action: r.action,
    userId: r.userId,
    workspaceId: r.workspaceId,
    entityType: r.entityType,
    entityId: r.entityId,
    metadata: r.metadata as Record<string, unknown>,
  }));
}
const actionsIn = async (workspaceId: number) => (await entries({ workspaceId })).map((e) => e.action);

// Every stored entry passes the guard (re-checked here).
async function expectAllSafe(workspaceId: number) {
  for (const e of await entries({ workspaceId })) {
    expect(() => assertSafeMetadata(e.action as never, e.metadata as never)).not.toThrow();
  }
}

async function teamSpace(label: string) {
  const owner = await makeUser(`${label}-owner`, { firstName: "Sara" });
  const admin = await makeUser(`${label}-admin`, { firstName: "Adam" });
  const member = await makeUser(`${label}-member`, { firstName: "Omar" });
  const workspace = await makeWorkspace(owner.id);
  await addMember(workspace.id, admin.id, "admin");
  await addMember(workspace.id, member.id, "member");
  return { owner, admin, member, workspace, base: `/api/workspaces/${workspace.id}` };
}

describe("workspace and member actions", () => {
  it("WORKSPACE_CREATED, WORKSPACE_UPDATED (only when something changed) and WORKSPACE_DELETED", async () => {
    const owner = await makeUser("ws-owner", { firstName: "Sara" });
    const created = await call(owner).post("/api/workspaces", { name: `Audit ${randomUUID().slice(0, 6)}` });
    expect(created.status).toBe(201);
    const id = created.body.workspace.id;
    expect(await entries({ workspaceId: id })).toEqual([
      expect.objectContaining({
        action: "WORKSPACE_CREATED",
        userId: owner.id,
        entityType: "workspace",
        entityId: id,
        metadata: expect.objectContaining({ actorName: "Sara Tester", workspaceName: created.body.workspace.name }),
      }),
    ]);
    const newName = `Renamed ${randomUUID().slice(0, 6)}`;
    await call(owner).patch(`/api/workspaces/${id}`, { name: newName, description: "Private plans" });
    await call(owner).patch(`/api/workspaces/${id}`, { name: newName, description: "Private plans" });
    const updated = (await entries({ workspaceId: id })).filter((e) => e.action === "WORKSPACE_UPDATED");
    expect(updated).toHaveLength(1);
    expect(updated[0].metadata).toMatchObject({ fromName: created.body.workspace.name, toName: newName, descriptionChanged: true });
    expect(JSON.stringify(updated[0].metadata)).not.toContain("Private plans");

    const deleted = await request(app).delete(`/api/workspaces/${id}`).set("Cookie", owner.cookie).send({ confirmName: newName });
    expect(deleted.status).toBe(204);
    // The workspace's own entries went with it (cascade); the deletion is kept without a workspace.
    expect(await entries({ workspaceId: id })).toEqual([]);
    const kept = await prisma.auditLog.findMany({ where: { action: "WORKSPACE_DELETED", entityId: id } });
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ userId: owner.id, workspaceId: null, metadata: expect.objectContaining({ workspaceName: newName }) });
  });

  it("MEMBER_ROLE_CHANGED (not for the same role), MEMBER_REMOVED, MEMBER_LEFT, OWNERSHIP_TRANSFERRED", async () => {
    const { owner, admin, member, workspace, base } = await teamSpace("mem");
    await call(admin).patch(`${base}/members/${member.id}`, { role: "admin" });
    await call(admin).patch(`${base}/members/${member.id}`, { role: "admin" });
    const [changed] = await entries({ workspaceId: workspace.id });
    expect(changed).toMatchObject({
      action: "MEMBER_ROLE_CHANGED",
      userId: admin.id,
      entityType: "member",
      entityId: member.id,
      metadata: { fromRole: "member", toRole: "admin", actorName: "Adam Tester", targetName: "Omar Tester", targetUserId: member.id },
    });

    const third = await makeUser("mem-third", { firstName: "Nora" });
    await addMember(workspace.id, third.id, "member");
    expect((await call(owner).delete(`${base}/members/${third.id}`)).status).toBe(204);
    expect((await call(member).post(`${base}/leave`)).status).toBe(204);
    expect((await call(owner).post(`${base}/transfer-ownership`, { userId: admin.id, password: PASSWORD })).status).toBe(204);
    expect(await actionsIn(workspace.id)).toEqual(["MEMBER_ROLE_CHANGED", "MEMBER_REMOVED", "MEMBER_LEFT", "OWNERSHIP_TRANSFERRED"]);
    const rows = await entries({ workspaceId: workspace.id });
    expect(rows[1].metadata).toMatchObject({ targetName: "Nora Tester", role: "member" });
    expect(rows[2]).toMatchObject({ userId: member.id, entityId: member.id });
    expect(rows[3]).toMatchObject({ userId: owner.id, entityId: admin.id, metadata: expect.objectContaining({ previousRole: "admin" }) });
    await expectAllSafe(workspace.id);
  });

  it("the snapshot keeps the old name after a rename", async () => {
    const { admin, member, workspace, base } = await teamSpace("snap");
    await call(admin).patch(`${base}/members/${member.id}`, { role: "admin" });
    await prisma.user.update({ where: { id: member.id }, data: { firstName: "Renamed" } });
    const res = await call(admin).get(`${base}/audit-logs`);
    expect(res.body.entries[0].target).toMatchObject({ type: "member", id: member.id, name: "Omar Tester" });
    expect(workspace.id).toBeGreaterThan(0);
  });
});

describe("team actions", () => {
  it("each team action writes one entry; nothing when nothing changed", async () => {
    const { owner, admin, member, workspace, base } = await teamSpace("team");
    const team = (await call(owner).post(`${base}/teams`, { name: "Design" })).body.team;
    await call(owner).patch(`${base}/teams/${team.id}`, { name: "Design" });
    await call(owner).patch(`${base}/teams/${team.id}`, { name: "Product" });
    await call(owner).post(`${base}/teams/${team.id}/members`, { userId: member.id, role: "member" });
    await call(owner).patch(`${base}/teams/${team.id}/members/${member.id}`, { role: "member" });
    await call(owner).patch(`${base}/teams/${team.id}/members/${member.id}`, { role: "lead" });
    await call(owner).delete(`${base}/teams/${team.id}/members/${member.id}`);
    await call(admin).post(`${base}/teams/${team.id}/members`, { userId: admin.id, role: "member" });
    await call(admin).delete(`${base}/teams/${team.id}/members/${admin.id}`);
    expect((await call(owner).delete(`${base}/teams/${team.id}`)).status).toBe(200);

    expect(await actionsIn(workspace.id)).toEqual([
      "TEAM_CREATED",
      "TEAM_UPDATED",
      "TEAM_MEMBER_ADDED",
      "TEAM_ROLE_CHANGED",
      "TEAM_MEMBER_REMOVED",
      "TEAM_MEMBER_ADDED",
      "TEAM_MEMBER_REMOVED",
      "TEAM_DELETED",
    ]);
    const rows = await entries({ workspaceId: workspace.id });
    expect(rows[1].metadata).toMatchObject({ fromName: "Design", toName: "Product" });
    expect(rows[3].metadata).toMatchObject({ teamName: "Product", fromRole: "member", toRole: "lead", targetName: "Omar Tester" });
    expect(rows[6]).toMatchObject({ userId: admin.id, metadata: expect.objectContaining({ self: true }) });
    expect(rows[7]).toMatchObject({ entityType: "team", entityId: team.id, metadata: expect.objectContaining({ teamName: "Product", memberCount: 0 }) });
    await expectAllSafe(workspace.id);
  });
});

describe("invitation actions", () => {
  it("created (not for members or pending), resent, cancelled, accepted (+ joined), declined", async () => {
    const { owner, member, workspace, base } = await teamSpace("inv");
    const invitee = await makeUser("inv-invitee", { firstName: "Ines" });
    const decliner = await makeUser("inv-decliner", { firstName: "Dina" });
    const outsider = newEmail("outsider");
    const first = await call(owner).post(`${base}/invitations`, { emails: [invitee.email, member.email, outsider] });
    const again = await call(owner).post(`${base}/invitations`, { emails: [invitee.email] });
    expect(again.body.results[0].status).toBe("alreadyInvited");
    const created = (await entries({ workspaceId: workspace.id })).filter((e) => e.action === "INVITATION_CREATED");
    expect(created).toHaveLength(2);
    expect(created.map((e) => e.metadata.email).sort()).toEqual([invitee.email, outsider].sort());

    const [toInvitee, , toOutsider] = first.body.results;
    await call(owner).post(`${base}/invitations/${toOutsider.invitation.id}/resend`);
    await call(owner).delete(`${base}/invitations/${toOutsider.invitation.id}`);
    expect((await call(invitee).post(`/api/invitations/${toInvitee.invitation.id}/accept`)).status).toBe(200);
    const dec = (await call(owner).post(`${base}/invitations`, { emails: [decliner.email] })).body.results[0];
    expect((await call(decliner).post(`/api/invitations/${dec.invitation.id}/decline`)).status).toBe(204);

    expect((await actionsIn(workspace.id)).slice(2)).toEqual([
      "INVITATION_RESENT",
      "INVITATION_CANCELLED",
      "INVITATION_ACCEPTED",
      "MEMBER_JOINED",
      "INVITATION_CREATED",
      "INVITATION_DECLINED",
    ]);
    const rows = await entries({ workspaceId: workspace.id });
    expect(rows.find((e) => e.action === "INVITATION_ACCEPTED")).toMatchObject({
      userId: invitee.id,
      entityId: toInvitee.invitation.id,
      metadata: expect.objectContaining({ alreadyMember: false, role: "member" }),
    });
    expect(rows.find((e) => e.action === "MEMBER_JOINED")).toMatchObject({ userId: invitee.id, entityId: invitee.id });
    expect(rows.find((e) => e.action === "INVITATION_DECLINED")).toMatchObject({ userId: decliner.id });
    // Invitation events keep the address; nothing else does.
    for (const e of rows) {
      const hasEmail = JSON.stringify(e.metadata).includes("@");
      expect(hasEmail).toBe(e.action.startsWith("INVITATION_"));
    }
    await expectAllSafe(workspace.id);
  });

  it("someone already a member: INVITATION_ACCEPTED only, no MEMBER_JOINED", async () => {
    const { owner, member, workspace, base } = await teamSpace("already");
    const invitation = await prisma.invitation.create({
      data: {
        workspaceId: workspace.id,
        invitedById: owner.id,
        email: member.email,
        workspaceRole: "member",
        tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    expect((await call(member).post(`/api/invitations/${invitation.id}/accept`)).status).toBe(200);
    expect(await actionsIn(workspace.id)).toEqual(["INVITATION_ACCEPTED"]);
    expect((await entries({ workspaceId: workspace.id }))[0].metadata).toMatchObject({ alreadyMember: true });
  });
});

describe("account actions", () => {
  it("registered, verified, password changed, deactivated, reactivated, password reset", async () => {
    const email = `audit-test-account-${randomUUID()}@notespark.test`;
    registeredEmails.push(email);
    sendEmailMock.mockClear();
    const reg = await request(app)
      .post("/api/auth/register")
      .send({ firstName: "Lina", lastName: "Account", email, password: PASSWORD, confirmPassword: PASSWORD });
    expect(reg.status).toBe(201);
    const user = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
    const link = sendEmailMock.mock.calls.find(([to]) => to === email)![3];
    const token = /verify-email\?token=([A-Za-z0-9_-]{43})/.exec(link)![1];
    expect((await request(app).post("/api/auth/verify-email").send({ token })).status).toBe(200);
    // The same link again: no second entry.
    await request(app).post("/api/auth/verify-email").send({ token });

    const login = await request(app).post("/api/auth/login").send({ email, password: PASSWORD });
    let cookie = ([] as string[]).concat(login.headers["set-cookie"])[0].split(";")[0];
    const changed = await request(app)
      .post("/api/users/me/password")
      .set("Cookie", cookie)
      .send({ currentPassword: PASSWORD, newPassword: "Fresh2start" });
    expect(changed.status).toBe(200);
    cookie = ([] as string[]).concat(changed.headers["set-cookie"])[0].split(";")[0];
    expect((await request(app).post("/api/users/me/deactivate").set("Cookie", cookie).send({ password: "Fresh2start" })).status).toBe(204);
    expect((await request(app).post("/api/auth/reactivate").send({ email, password: "Fresh2start" })).status).toBe(200);
    // Reactivating an active account changes nothing.
    await request(app).post("/api/auth/reactivate").send({ email, password: "Fresh2start" });

    sendEmailMock.mockClear();
    await request(app).post("/api/auth/forgot-password").send({ email });
    // Sent in the background: wait for it.
    for (let i = 0; i < 50 && !sendEmailMock.mock.calls.some(([to]) => to === email); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    const resetText = sendEmailMock.mock.calls.find(([to]) => to === email)![3];
    const resetToken = /reset-password\?token=([A-Za-z0-9_-]{43})/.exec(resetText)![1];
    expect(
      (await request(app).post("/api/auth/reset-password").send({ token: resetToken, password: PASSWORD, confirmPassword: PASSWORD })).status,
    ).toBe(200);

    const rows = await entries({ userId: user.id });
    expect(rows.map((e) => e.action)).toEqual([
      "USER_REGISTERED",
      "EMAIL_VERIFIED",
      "PASSWORD_CHANGED",
      "ACCOUNT_DEACTIVATED",
      "ACCOUNT_REACTIVATED",
      "PASSWORD_RESET",
    ]);
    for (const e of rows) {
      expect(e).toMatchObject({ workspaceId: null, entityType: "user", entityId: user.id, userId: user.id });
      // "password" may only appear as the sign-in method's name, never as a key.
      expect(JSON.stringify(e.metadata)).not.toMatch(/@|token|https?:/i);
      expect(Object.keys(e.metadata).some((k) => /password|hash/i.test(k))).toBe(false);
    }
    expect(rows[0].metadata).toMatchObject({ method: "password", verified: false, actorName: "Lina Account" });

    // GET /users/me/activity: these, newest first, and nobody else's.
    const login2 = await request(app).post("/api/auth/login").send({ email, password: PASSWORD });
    const cookie2 = ([] as string[]).concat(login2.headers["set-cookie"])[0].split(";")[0];
    const mine = await request(app).get("/api/users/me/activity").set("Cookie", cookie2);
    expect(mine.status).toBe(200);
    expect(mine.body.entries.map((e: { action: string }) => e.action)).toEqual([...rows.map((e) => e.action)].reverse());
    const other = await makeUser("activity-other");
    expect((await call(other).get("/api/users/me/activity")).body.entries).toEqual([]);
  }, 30_000);

  it("/users/me/activity shows account events only, not the user's workspace actions", async () => {
    const { owner, member, base } = await teamSpace("acct");
    await call(owner).patch(`${base}/members/${member.id}`, { role: "admin" });
    await prisma.auditLog.create({
      data: { userId: owner.id, workspaceId: null, action: "PASSWORD_CHANGED", entityType: "user", entityId: owner.id },
    });
    const res = await call(owner).get("/api/users/me/activity");
    expect(res.body.entries.map((e: { action: string }) => e.action)).toEqual(["PASSWORD_CHANGED"]);
    expect((await call(member).get("/api/users/me/activity")).body.entries).toEqual([]);
    expect((await request(app).get("/api/users/me/activity")).status).toBe(401);
    expect(canViewAccountActivity(owner.id, { userId: owner.id, workspaceId: null })).toBe(true);
    expect(canViewAccountActivity(member.id, { userId: owner.id, workspaceId: null })).toBe(false);
    expect(canViewAccountActivity(owner.id, { userId: owner.id, workspaceId: 5 })).toBe(false);
  });
});

describe("GET /api/workspaces/:workspaceId/audit-logs", () => {
  it("admins only: member 403, non-member 404, Personal 404, another workspace never visible", async () => {
    const { owner, admin, member, workspace, base } = await teamSpace("read");
    const other = await teamSpace("read-other");
    await call(other.owner).patch(`${other.base}/members/${other.member.id}`, { role: "admin" });
    await call(owner).patch(`${base}/members/${member.id}`, { role: "admin" });
    await call(owner).patch(`${base}/members/${member.id}`, { role: "member" });

    expect((await call(admin).get(`${base}/audit-logs`)).status).toBe(200);
    expect((await call(member).get(`${base}/audit-logs`)).status).toBe(403);
    expect((await call(other.owner).get(`${base}/audit-logs`)).status).toBe(404);
    expect((await call(owner).get(`/api/workspaces/${owner.personalId}/audit-logs`)).status).toBe(404);
    expect((await request(app).get(`${base}/audit-logs`)).status).toBe(401);
    const mine = await call(owner).get(`${base}/audit-logs`);
    expect(mine.body.entries).toHaveLength(2);
    expect(mine.body.entries.every((e: { target: { id: number } }) => e.target.id === member.id)).toBe(true);
    expect(canViewAuditLog({ userId: 1, workspaceId: 1, type: "personal", role: "admin", isOwner: true, teams: [] })).toBe(false);
    expect(canViewAuditLog({ userId: 1, workspaceId: 1, type: "team", role: "member", isOwner: false, teams: [] })).toBe(false);
    expect(canViewAuditLog({ userId: 1, workspaceId: 1, type: "team", role: "admin", isOwner: false, teams: [] })).toBe(true);
    expect(workspace.id).not.toBe(other.workspace.id);
  });

  it("returns only id, action, actor, target, metadata, createdAt", async () => {
    const { owner, member, base } = await teamSpace("shape");
    await call(owner).patch(`${base}/members/${member.id}`, { role: "admin" });
    const [entry] = (await call(owner).get(`${base}/audit-logs`)).body.entries;
    expect(Object.keys(entry).sort()).toEqual(["action", "actor", "createdAt", "id", "metadata", "target"]);
    expect(entry).toEqual({
      id: expect.any(Number),
      action: "MEMBER_ROLE_CHANGED",
      actor: { id: owner.id, name: "Sara Tester" },
      target: { type: "member", id: member.id, name: "Omar Tester" },
      metadata: { fromRole: "member", toRole: "admin", targetUserId: member.id },
      createdAt: expect.any(String),
    });
    expect(JSON.stringify(entry)).not.toMatch(/@|"workspaceId"|"userId"|password|token|"ip"|agent/i);
  });

  it("filters (action, category, actor, dates) and cursor pagination", async () => {
    const { owner, admin, member, workspace, base } = await teamSpace("filter");
    const team = (await call(owner).post(`${base}/teams`, { name: "Ops" })).body.team;
    await call(admin).post(`${base}/teams/${team.id}/members`, { userId: member.id, role: "member" });
    await call(owner).patch(`${base}/members/${member.id}`, { role: "admin" });
    await call(admin).patch(`${base}/members/${member.id}`, { role: "member" });
    await call(owner).patch(`${base}/teams/${team.id}`, { name: "Ops 2" });
    const all = (await call(owner).get(`${base}/audit-logs`)).body.entries;
    expect(all).toHaveLength(5);

    const byAction = await call(owner).get(`${base}/audit-logs?action=MEMBER_ROLE_CHANGED`);
    expect(byAction.body.entries).toHaveLength(2);
    const byCategory = await call(owner).get(`${base}/audit-logs?action=teams`);
    expect(byCategory.body.entries.map((e: { action: string }) => e.action)).toEqual(["TEAM_UPDATED", "TEAM_MEMBER_ADDED", "TEAM_CREATED"]);
    const byActor = await call(owner).get(`${base}/audit-logs?actorId=${admin.id}`);
    expect(byActor.body.entries.map((e: { action: string }) => e.action)).toEqual(["MEMBER_ROLE_CHANGED", "TEAM_MEMBER_ADDED"]);

    // Dates: the oldest entry moved a week back.
    const oldest = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: workspace.id }, orderBy: { id: "asc" } });
    await prisma.auditLog.update({ where: { id: oldest.id }, data: { createdAt: new Date(Date.now() - 7 * 86_400_000) } });
    const since = new Date(Date.now() - 86_400_000).toISOString();
    expect((await call(owner).get(`${base}/audit-logs?from=${since}`)).body.entries).toHaveLength(4);
    expect((await call(owner).get(`${base}/audit-logs?to=${since}`)).body.entries).toHaveLength(1);

    const page1 = await call(owner).get(`${base}/audit-logs?limit=2`);
    const page2 = await call(owner).get(`${base}/audit-logs?limit=2&cursor=${page1.body.nextCursor}`);
    const page3 = await call(owner).get(`${base}/audit-logs?limit=2&cursor=${page2.body.nextCursor}`);
    expect([page1, page2, page3].map((p) => p.body.entries.length)).toEqual([2, 2, 1]);
    expect(page3.body.nextCursor).toBeNull();
    const ids = [page1, page2, page3].flatMap((p) => p.body.entries.map((e: { id: number }) => e.id));
    expect(ids).toEqual([...ids].sort((a, b) => b - a));

    for (const bad of ["limit=51", "limit=0", "cursor=abc", "action=USER_REGISTERED", "action=nope", "actorId=-1", "from=yesterday", `from=${since}&to=2020-01-01`, "other=1"]) {
      expect((await call(owner).get(`${base}/audit-logs?${bad}`)).status).toBe(400);
    }
  });

  it("there is no way to change or delete an entry through the API", async () => {
    const { owner, member, workspace, base } = await teamSpace("immut");
    await call(owner).patch(`${base}/members/${member.id}`, { role: "admin" });
    const [entry] = (await call(owner).get(`${base}/audit-logs`)).body.entries;
    const attempts = [
      call(owner).delete(`${base}/audit-logs/${entry.id}`),
      call(owner).delete(`${base}/audit-logs`),
      call(owner).patch(`${base}/audit-logs/${entry.id}`, { action: "X" }),
      call(owner).post(`${base}/audit-logs`, { action: "X" }),
      request(app).put(`${base}/audit-logs/${entry.id}`).set("Cookie", owner.cookie).send({}),
      call(owner).delete(`/api/users/me/activity`),
    ];
    for (const res of await Promise.all(attempts)) expect(res.status).toBe(404);
    expect(await actionsIn(workspace.id)).toEqual(["MEMBER_ROLE_CHANGED"]);
  });
});

describe("privacy guard", () => {
  it("refuses emails, links, tokens and forbidden keys", () => {
    const bad: [string, Record<string, unknown>][] = [
      ["MEMBER_ROLE_CHANGED", { note: "sara@example.com" }],
      ["TEAM_CREATED", { teamName: "see https://evil.test" }],
      ["TEAM_CREATED", { teamName: "www.example.com" }],
      ["TEAM_CREATED", { value: "x?token=abc" }],
      ["USER_REGISTERED", { password: "x" }],
      ["USER_REGISTERED", { passwordHash: "x" }],
      ["USER_REGISTERED", { resetToken: "x" }],
      ["USER_REGISTERED", { link: "x" }],
      ["USER_REGISTERED", { avatarUrl: "x" }],
      ["USER_REGISTERED", { ip: "1.2.3.4" }],
      ["USER_REGISTERED", { userAgent: "Chrome" }],
      ["USER_REGISTERED", { noteContent: "x" }],
      ["USER_REGISTERED", { nested: { a: 1 } }],
      // The email exception is for invitation events only, and only under `email`.
      ["MEMBER_JOINED", { email: "sara@example.com" }],
      ["INVITATION_CREATED", { inviter: "sara@example.com" }],
      ["INVITATION_CREATED", { email: "https://x.test/?token=1" }],
    ];
    for (const [action, metadata] of bad) {
      expect(() => assertSafeMetadata(action as never, metadata as never), `${action} ${JSON.stringify(metadata)}`).toThrow();
    }
    expect(() => assertSafeMetadata("INVITATION_CREATED", { email: "sara@example.com", role: "admin" })).not.toThrow();
    expect(() =>
      assertSafeMetadata("TEAM_DELETED", { teamName: "Design", notesMadePrivate: 2, descriptionChanged: true, teamId: 3 }),
    ).not.toThrow();
  });

  it("names typed by people never block the action: addresses and links are hidden", async () => {
    expect(safeName("Write to sara@example.com today")).toBe("Write to … today");
    expect(safeName("See https://x.test/a now")).toBe("See … now");
    const { owner, workspace, base } = await teamSpace("names");
    const res = await call(owner).post(`${base}/teams`, { name: "Ops sara@example.com" });
    expect(res.status).toBe(201);
    const [created] = await entries({ workspaceId: workspace.id });
    expect(created.metadata.teamName).toBe("Ops …");
  });
});

describe("retention and failures", () => {
  it("cleanup deletes only entries older than 365 days", async () => {
    const user = await makeUser("retention");
    const make = (days: number) =>
      prisma.auditLog.create({
        data: {
          userId: user.id,
          action: "PASSWORD_CHANGED",
          entityType: "user",
          entityId: user.id,
          createdAt: new Date(Date.now() - days * 86_400_000),
        },
      });
    const old = await make(366);
    const recent = await make(364);
    const today = await make(0);
    expect(await deleteOldAuditLogs(new Date(), [user.id])).toBe(1);
    const left = (await entries({ userId: user.id })).length;
    expect(left).toBe(2);
    expect(await prisma.auditLog.findUnique({ where: { id: old.id } })).toBeNull();
    expect([recent.id, today.id].length).toBe(2);
  });

  it("a failed write rolls the action back and logs nothing personal", async () => {
    const { owner, member, workspace, base } = await teamSpace("fail");
    vi.spyOn(auditStore, "insert").mockRejectedValue(
      new Error(`insert failed for ${member.email} Omar Tester https://x.test/?token=secret`),
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call(owner).patch(`${base}/members/${member.id}`, { role: "admin" });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: "Something went wrong. Please try again." });
    // The action and its entry can't disagree: neither happened.
    const membership = await prisma.workspaceMember.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: workspace.id, userId: member.id } },
    });
    expect(membership.role).toBe("member");
    expect(await actionsIn(workspace.id)).toEqual([]);
    const text = logged.mock.calls.flat().map(String).join(" | ");
    expect(text).toContain("Audit log entry could not be written.");
    expect(text).not.toMatch(/@|Omar|token|https?:|secret/);
  });
});
