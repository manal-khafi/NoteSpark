import type { LoginTicket } from "google-auth-library";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { googleClient } from "../src/lib/googleClient";
import { prisma } from "../src/lib/prismaClient";
import { TEST_RATE_LIMIT_HEADER } from "../src/middlewares/rateLimitMiddleware";
import { DELETED_NAME, deletedEmail, purgeUnreadableLeftovers } from "../src/services/accountDeletionService";
import { auditStore } from "../src/services/auditService";
import { sendEmail } from "../src/services/emailService";
import { settle } from "./emailTestUtils";
import { PASSWORD, call, createFixtures, type TestUser } from "./memberTestUtils";

// Account deletion and data export (ACCOUNT_DATA.md). Throwaway users in the local database; the
// email service and Google are mocked.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));
const sendEmailMock = vi.mocked(sendEmail);

const fx = createFixtures("acct-del");
// Braces: a returned mock would be called as a teardown function.
beforeEach(() => {
  sendEmailMock.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

const CONFIRM = { confirm: "DELETE", password: PASSWORD };
const del = (user: TestUser, body: object = CONFIRM) => call(user).post("/api/users/me/delete", body);
const rename = (user: TestUser, firstName: string, lastName: string) =>
  prisma.user.update({ where: { id: user.id }, data: { firstName, lastName } });
const userRow = (user: TestUser) => prisma.user.findUniqueOrThrow({ where: { id: user.id } });
const exists = async (model: "note" | "task" | "workspace" | "tag" | "invitation", id: number) =>
  (await (prisma[model] as typeof prisma.note).count({ where: { id } })) === 1;

type NoteOptions = { teamId?: number; title?: string };
const makeNote = (userId: number, workspaceId: number, { teamId, title = "Note" }: NoteOptions = {}) =>
  prisma.note.create({
    data: { userId, workspaceId, title, rawContent: `${title} text`, ...(teamId ? { teamId, visibility: "team" as const } : {}) },
  });
const makeTask = (workspaceId: number, createdById: number, extra: Record<string, unknown> = {}) =>
  prisma.task.create({ data: { workspaceId, createdById, title: "Task", ...extra } });
const makeInvitation = (workspaceId: number, invitedById: number, email: string, status: "pending" | "accepted" = "pending") =>
  prisma.invitation.create({
    data: { workspaceId, invitedById, email, status, tokenHash: `t-${Math.random()}-${Date.now()}`, expiresAt: new Date(Date.now() + 86_400_000) },
  });
const notify = (userId: number, title: string, payload: object) =>
  prisma.notification.create({ data: { userId, title, message: JSON.stringify(payload) } });
const payloadOf = async (id: number) => JSON.parse((await prisma.notification.findUniqueOrThrow({ where: { id } })).message);

// `leaver` is a plain member of a team workspace owned by `owner`, in a team with `mate`.
async function setup() {
  const owner = await fx.makeUser("owner", { firstName: "Olivia" });
  const leaver = await fx.makeUser("leaver", { firstName: "Leo" });
  const mate = await fx.makeUser("mate", { firstName: "Mo" });
  const ws = await fx.makeWorkspace(owner.id);
  await fx.addMember(ws.id, leaver.id);
  await fx.addMember(ws.id, mate.id);
  const team = await prisma.team.create({ data: { workspaceId: ws.id, name: `Team ${fx.tag}` } });
  await prisma.teamMember.createMany({ data: [leaver, mate].map((u) => ({ teamId: team.id, userId: u.id })) });
  return { owner, leaver, mate, ws, team, base: `/api/workspaces/${ws.id}` };
}

describe("confirming", () => {
  it("needs a session, the exact word DELETE and the right password; a refusal changes nothing", async () => {
    const user = await fx.makeUser("confirm");
    expect((await request(app).post("/api/users/me/delete").send(CONFIRM)).status).toBe(401);
    for (const confirm of [undefined, "", "delete", "DELETE ", "SUPPRIMER", true]) {
      const res = await del(user, { password: PASSWORD, confirm });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Type DELETE to confirm.");
    }
    for (const password of [undefined, "", "Wrong1pass"]) {
      expect((await del(user, { confirm: "DELETE", password })).body.code).toBe("PASSWORD_INCORRECT");
    }
    expect((await del(user, { ...CONFIRM, userId: 1 })).status).toBe(400);
    expect(await userRow(user)).toMatchObject({ email: user.email, isActive: true, deletedAt: null });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("Google-only: a fresh sign-in with the connected account, for deletion and export", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "test-client");
    const user = await fx.makeUser("google", { password: false });
    const googleId = `sub-${user.id}-${Date.now()}`;
    await prisma.user.update({ where: { id: user.id }, data: { googleId } });
    const now = Math.floor(Date.now() / 1000);
    const tokens: Record<string, object> = {
      good: { sub: googleId, iat: now },
      old: { sub: googleId, iat: now - 11 * 60 },
      other: { sub: "someone-else", iat: now },
    };
    vi.spyOn(googleClient, "verifyIdToken").mockImplementation((async ({ idToken }: { idToken: string }) => {
      if (!tokens[idToken]) throw new Error("bad token");
      return { getPayload: () => ({ email: user.email, email_verified: true, ...tokens[idToken] }) } as LoginTicket;
    }) as never);
    const cases = [
      [undefined, "GOOGLE_REAUTH_REQUIRED"],
      ["forged", "GOOGLE_REAUTH_REQUIRED"],
      ["old", "GOOGLE_REAUTH_REQUIRED"],
      ["other", "GOOGLE_ACCOUNT_MISMATCH"],
    ] as const;
    for (const [credential, code] of cases) {
      for (const res of [await del(user, { confirm: "DELETE", credential }), await call(user).post("/api/users/me/export", { credential })]) {
        expect(res.status).toBe(400);
        expect(res.body.code).toBe(code);
      }
    }
    // Google alone isn't enough: the word is needed too.
    expect((await del(user, { credential: "good" })).status).toBe(400);
    expect((await call(user).post("/api/users/me/export", { credential: "good" })).status).toBe(200);
    expect((await del(user, { confirm: "DELETE", credential: "good" })).status).toBe(204);
    expect((await userRow(user)).googleId).toBeNull();
  });

  it("is limited to 5 tries per 15 minutes, separately for deletion and export", async () => {
    const user = await fx.makeUser("limit");
    for (const path of ["delete", "export"]) {
      const attempt = () =>
        request(app).post(`/api/users/me/${path}`).set("Cookie", user.cookie).set(TEST_RATE_LIMIT_HEADER, "on").send({ confirm: "DELETE", password: "no" });
      for (let i = 0; i < 5; i++) expect((await attempt()).status).toBe(400);
      expect((await attempt()).status).toBe(429);
    }
  });
});

describe("the account", () => {
  it("removes every personal field, ends all sessions, and the address can sign up again as a new account", async () => {
    const user = await fx.makeUser("account", { language: "fr" });
    await prisma.user.update({ where: { id: user.id }, data: { avatarUrl: "https://example.test/a.png", googleId: `g-${user.id}`, aiLevel: "local" } });
    await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: `r-${user.id}`, expiresAt: new Date() } });
    await prisma.emailVerificationToken.create({ data: { userId: user.id, tokenHash: `v-${user.id}`, expiresAt: new Date() } });
    await prisma.auditLog.create({ data: { userId: user.id, action: "PASSWORD_CHANGED", entityType: "user", metadata: { actorName: "account Tester" } } });

    const res = await del(user);
    expect(res.status).toBe(204);
    expect(String(res.headers["set-cookie"])).toMatch(/notespark_session=;/);
    expect(await userRow(user)).toMatchObject({
      firstName: "Deleted",
      lastName: "user",
      email: deletedEmail(user.id),
      passwordHash: null,
      googleId: null,
      avatarUrl: null,
      preferredLanguage: "en",
      emailVerifiedAt: null,
      isActive: false,
      aiLevel: "local",
      deletedAt: expect.any(Date),
    });
    expect(await exists("workspace", user.personalId)).toBe(false);
    expect(await prisma.passwordResetToken.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.emailVerificationToken.count({ where: { userId: user.id } })).toBe(0);
    const log = await prisma.auditLog.findMany({ where: { userId: user.id } });
    expect(log.map((e) => [e.action, e.workspaceId, e.metadata])).toEqual([["ACCOUNT_DELETED", null, { actorName: DELETED_NAME }]]);

    expect((await call(user).get("/api/users/me")).status).toBe(401);
    expect((await request(app).post("/api/auth/login").send({ email: user.email, password: PASSWORD })).status).toBe(401);
    const again = await request(app).post("/api/auth/register").send({ firstName: "New", lastName: "Start", email: user.email, password: PASSWORD, confirmPassword: PASSWORD });
    expect(again.status).toBe(201);
    const created = await prisma.user.findUniqueOrThrow({ where: { email: user.email }, include: { memberships: true } });
    expect(created.id).not.toBe(user.id);
    await prisma.workspace.deleteMany({ where: { id: { in: created.memberships.map((m) => m.workspaceId) } } });
    await prisma.auditLog.deleteMany({ where: { userId: created.id } });
    await prisma.user.delete({ where: { id: created.id } });
  });

  it("emails the old address in the user's language, once the deletion is saved", async () => {
    const user = await fx.makeUser("mail", { language: "fr" });
    let savedFirst = false;
    sendEmailMock.mockImplementation(async () => {
      savedFirst = (await userRow(user)).deletedAt !== null;
    });
    expect((await del(user)).status).toBe(204);
    await settle();
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0][0]).toBe(user.email);
    expect(sendEmailMock.mock.calls[0][1]).toBe("Votre compte NoteSpark a été supprimé");
    expect(savedFirst).toBe(true);
  });

  it("a failed or hanging email never undoes or delays the deletion, and logs no address", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = [
      () => sendEmailMock.mockRejectedValue(new Error("smtp down")),
      () =>
        sendEmailMock.mockImplementation(() => {
          throw new Error("sync failure");
        }),
      () => sendEmailMock.mockReturnValue(new Promise(() => {})),
    ];
    for (const fail of failing) {
      const user = await fx.makeUser("mail-fail");
      fail();
      const started = Date.now();
      expect((await del(user)).status).toBe(204);
      expect(Date.now() - started).toBeLessThan(5_000);
      await settle();
      expect((await userRow(user)).deletedAt).not.toBeNull();
      expect(JSON.stringify(error.mock.calls)).not.toContain(user.email);
    }
    expect(error).toHaveBeenCalledTimes(2);
  });

  it("is all or nothing: a failure at the very end leaves everything as it was", async () => {
    const { leaver, ws, team } = await setup();
    const note = await makeNote(leaver.id, ws.id);
    const shared = await makeNote(leaver.id, ws.id, { teamId: team.id });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const insert = auditStore.insert;
    vi.spyOn(auditStore, "insert").mockImplementation(((db: never, data: { action: string }) => {
      if (data.action === "ACCOUNT_DELETED") throw new Error("disk full");
      return insert(db, data as never);
    }) as never);
    expect((await del(leaver)).status).toBe(500);
    expect(await userRow(leaver)).toMatchObject({ firstName: "Leo", email: leaver.email, isActive: true, deletedAt: null });
    expect([await exists("note", note.id), await exists("note", shared.id), await exists("workspace", leaver.personalId)]).toEqual([true, true, true]);
    expect(await prisma.workspaceMember.count({ where: { userId: leaver.id } })).toBe(2);
    expect((await call(leaver).get("/api/users/me")).status).toBe(200);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("two requests at once: one deletes, the other is refused", async () => {
    const user = await fx.makeUser("twice");
    const statuses = (await Promise.all([del(user), del(user)])).map((r) => r.status).sort();
    expect(statuses[0]).toBe(204);
    expect([401, 409]).toContain(statuses[1]);
    expect(await prisma.auditLog.count({ where: { userId: user.id, action: "ACCOUNT_DELETED" } })).toBe(1);
  });
});

describe("workspaces they own", () => {
  it("blocked while others are in it, deactivated ones included; transferring or removing unblocks", async () => {
    const owner = await fx.makeUser("boss");
    const active = await fx.makeUser("active");
    const paused = await fx.makeUser("paused");
    const a = await fx.makeWorkspace(owner.id, `A ${fx.tag}`);
    const b = await fx.makeWorkspace(owner.id, `B ${fx.tag}`);
    await fx.addMember(a.id, active.id);
    await fx.addMember(b.id, paused.id, "admin");
    await prisma.user.update({ where: { id: paused.id }, data: { isActive: false, deactivatedBy: "user" } });

    const blocked = await del(owner);
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ code: "OWNERSHIP_TRANSFER_REQUIRED", workspaces: [{ id: a.id, name: a.name }, { id: b.id, name: b.name }] });
    expect((await call(owner).get("/api/users/me/deletion-preview")).body.blockingWorkspaces).toHaveLength(2);
    expect((await userRow(owner)).deletedAt).toBeNull();

    expect((await call(owner).post(`/api/workspaces/${a.id}/transfer-ownership`, { userId: active.id, password: PASSWORD })).status).toBe(204);
    expect((await call(owner).delete(`/api/workspaces/${b.id}/members/${paused.id}`)).status).toBe(204);
    expect((await del(owner)).status).toBe(204);
    // Handed over: stays, with its new owner and admin. Nobody left: gone.
    expect(await prisma.workspaceMember.findMany({ where: { workspaceId: a.id }, select: { userId: true, isOwner: true, role: true } })).toEqual([
      { userId: active.id, isOwner: true, role: "admin" },
    ]);
    expect(await exists("workspace", b.id)).toBe(false);
  });

  it("alone in it: deleted with everything, former members' notes and their notifications too", async () => {
    const owner = await fx.makeUser("solo");
    const former = await fx.makeUser("former");
    const ws = await fx.makeWorkspace(owner.id, `Solo ${fx.tag}`);
    const mine = await makeNote(owner.id, ws.id);
    const theirs = await makeNote(former.id, ws.id);
    const task = await makeTask(ws.id, former.id);
    const invite = await makeInvitation(ws.id, owner.id, fx.newEmail("x"));
    const notice = await notify(former.id, "REMOVED_FROM_WORKSPACE", { workspaceId: ws.id, workspaceName: ws.name, actorName: "solo Tester" });

    const preview = await call(owner).get("/api/users/me/deletion-preview");
    expect(preview.body.deletedWorkspaces).toEqual([{ id: ws.id, name: ws.name, otherPeoplesNotes: 1 }]);
    expect((await del(owner)).status).toBe(204);
    expect(await exists("workspace", ws.id)).toBe(false);
    for (const [model, id] of [["note", mine.id], ["note", theirs.id], ["task", task.id], ["invitation", invite.id]] as const) {
      expect(await exists(model, id)).toBe(false);
    }
    expect(await prisma.notification.count({ where: { id: notice.id } })).toBe(0);
    expect((await userRow(former)).deletedAt).toBeNull();
  });
});

describe("workspaces that stay", () => {
  it("notes: private ones go (also where they left), team ones stay as Deleted user, others' are untouched", async () => {
    const { owner, leaver, mate, ws, team, base } = await setup();
    const leftWs = await fx.makeWorkspace(owner.id);
    const oldPrivate = await makeNote(leaver.id, leftWs.id);
    const priv = await makeNote(leaver.id, ws.id);
    const shared = await makeNote(leaver.id, ws.id, { teamId: team.id, title: "Shared" });
    const theirs = await makeNote(mate.id, ws.id, { teamId: team.id, title: "Theirs" });
    await prisma.user.update({ where: { id: leaver.id }, data: { aiLevel: "off" } });
    const tag = await prisma.tag.create({ data: { userId: leaver.id, workspaceId: ws.id, name: "mine", notes: { create: { noteId: theirs.id } } } });

    expect((await call(leaver).get("/api/users/me/deletion-preview")).body).toMatchObject({ privateNotesDeleted: 2, teamNotesKept: 1, blockingWorkspaces: [], deletedWorkspaces: [] });
    expect((await del(leaver)).status).toBe(204);

    expect([await exists("note", oldPrivate.id), await exists("note", priv.id), await exists("tag", tag.id)]).toEqual([false, false, false]);
    const seen = await call(mate).get(`${base}/notes/${shared.id}`);
    expect(seen.status).toBe(200);
    expect(seen.body.note).toMatchObject({ title: "Shared", rawContent: "Shared text", author: { name: DELETED_NAME } });
    expect(await prisma.note.findUniqueOrThrow({ where: { id: theirs.id } })).toMatchObject({ title: "Theirs", updatedAt: theirs.updatedAt });
    expect(await prisma.workspaceMember.count({ where: { userId: leaver.id } })).toBe(0);
    expect(await prisma.teamMember.count({ where: { userId: leaver.id } })).toBe(0);
    // An admin can still edit it, and the author's AI choice still protects it.
    expect((await call(owner).patch(`${base}/notes/${shared.id}`, { title: "Edited" })).status).toBe(200);
    expect((await call(owner).get(`${base}/notes/${shared.id}/ai-level`)).body).toEqual({ level: "off", limitedBy: "author" });
  });

  it("tasks: kept when someone else can see them, deleted when only the user could", async () => {
    const { owner, leaver, mate, ws, team, base } = await setup();
    const priv = await makeNote(leaver.id, ws.id);
    const shared = await makeNote(mate.id, ws.id, { teamId: team.id });
    const only = await makeTask(ws.id, leaver.id);
    const onlySelf = await makeTask(ws.id, leaver.id, { assignedToId: leaver.id, noteId: priv.id });
    const forMate = await makeTask(ws.id, leaver.id, { assignedToId: mate.id, noteId: priv.id, title: "For Mo" });
    const onTeamNote = await makeTask(ws.id, leaver.id, { assignedToId: leaver.id, noteId: shared.id });
    const fromMate = await makeTask(ws.id, mate.id, { assignedToId: leaver.id });
    const done = await makeTask(ws.id, mate.id, { status: "completed", completedById: leaver.id, completedAt: new Date() });

    expect((await call(leaver).get("/api/users/me/deletion-preview")).body).toMatchObject({ tasksDeleted: 2, tasksKept: 2 });
    expect((await del(leaver)).status).toBe(204);
    expect([await exists("task", only.id), await exists("task", onlySelf.id)]).toEqual([false, false]);
    const row = (id: number) => prisma.task.findUniqueOrThrow({ where: { id } });
    expect(await row(forMate.id)).toMatchObject({ assignedToId: mate.id, noteId: null, title: "For Mo" });
    expect(await row(onTeamNote.id)).toMatchObject({ assignedToId: null, noteId: shared.id });
    expect(await row(fromMate.id)).toMatchObject({ assignedToId: null, createdById: mate.id });
    const seen = await call(mate).get(`${base}/tasks/${done.id}`);
    expect(seen.body.task.completedBy).toMatchObject({ name: DELETED_NAME, deactivated: false });
    // An admin can hand on the open task of a team note.
    expect((await call(owner).patch(`${base}/tasks/${onTeamNote.id}`, { assignedToId: mate.id })).status).toBe(200);
    // Its creator is gone, so the assignee may delete it.
    const mine = await call(mate).get(`${base}/tasks/${forMate.id}`);
    expect(mine.body.task).toMatchObject({ creator: { name: DELETED_NAME }, permissions: { delete: true } });
    expect((await call(mate).delete(`${base}/tasks/${forMate.id}`)).status).toBe(204);
  });

  it("an assignee still can't delete a task whose creator has an account", async () => {
    const { leaver, mate, ws, base } = await setup();
    const task = await makeTask(ws.id, leaver.id, { assignedToId: mate.id });
    expect((await call(mate).delete(`${base}/tasks/${task.id}`)).status).toBe(403);
  });

  it("invitations: pending ones sent are cancelled, older ones stay, ones to their address go", async () => {
    const { leaver, mate, ws, owner } = await setup();
    const pending = await makeInvitation(ws.id, leaver.id, mate.email);
    const accepted = await makeInvitation(ws.id, leaver.id, fx.newEmail("old"), "accepted");
    const received = await makeInvitation(ws.id, owner.id, leaver.email.toUpperCase());
    const bell = await notify(mate.id, "INVITATION_RECEIVED", { invitationId: pending.id, workspaceId: ws.id, workspaceName: "W", inviterName: "Leo Tester" });
    expect((await del(leaver)).status).toBe(204);
    expect((await prisma.invitation.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe("cancelled");
    expect((await prisma.invitation.findUniqueOrThrow({ where: { id: accepted.id } })).status).toBe("accepted");
    expect(await exists("invitation", received.id)).toBe(false);
    expect(await prisma.notification.count({ where: { id: bell.id } })).toBe(0);
  });

  it("activity log: entries stay, their name and address go, also as a target; other people's stay", async () => {
    const { owner, leaver, ws } = await setup();
    const add = (userId: number, action: string, metadata: object) =>
      prisma.auditLog.create({ data: { workspaceId: ws.id, userId, action, entityType: "member", metadata } });
    const acted = await add(leaver.id, "NOTE_CREATED", { actorName: "Leo Tester", noteTitle: "Leo Tester plan" });
    const target = await add(owner.id, "MEMBER_ROLE_CHANGED", { actorName: "Olivia Tester", targetName: "Leo Tester", targetUserId: leaver.id });
    const invited = await add(owner.id, "INVITATION_CREATED", { actorName: "Olivia Tester", email: leaver.email });
    const other = await add(owner.id, "INVITATION_CREATED", { actorName: "Olivia Tester", email: "else@example.test" });
    expect((await del(leaver)).status).toBe(204);
    const meta = async (id: number) => (await prisma.auditLog.findUniqueOrThrow({ where: { id } })).metadata;
    expect(await meta(acted.id)).toEqual({ actorName: DELETED_NAME, noteTitle: "Leo Tester plan" });
    expect(await meta(target.id)).toEqual({ actorName: "Olivia Tester", targetName: DELETED_NAME, targetUserId: leaver.id });
    expect(await meta(invited.id)).toEqual({ actorName: "Olivia Tester", email: DELETED_NAME });
    expect(await meta(other.id)).toEqual({ actorName: "Olivia Tester", email: "else@example.test" });
    const left = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: ws.id, action: "MEMBER_LEFT" } });
    expect(left.metadata).toEqual({ role: "member", accountDeleted: true, actorName: DELETED_NAME });
  });
});

describe("their name in other people's notifications", () => {
  it("very short names: only a whole name field changes, never parts of names, titles or workspace names", async () => {
    const { leaver, mate, ws } = await setup();
    for (const [first, last, longer] of [["Al", "", "Alice"], ["A", "B", "A Bo"], ["李", "", "李明"]] as const) {
      const user = first === "Al" ? leaver : await fx.makeUser(`short-${first}`);
      if (user !== leaver) await fx.addMember(ws.id, user.id);
      await rename(user, first, last);
      const name = `${first} ${last}`.trim();
      const base = { workspaceId: ws.id, workspaceName: name };
      const exact = await notify(mate.id, "TASK_ASSIGNED", { ...base, taskId: 1, taskTitle: name, assignerName: name });
      const untouched = [
        { ...base, teamId: 1, teamName: name, role: "lead", actorName: longer },
        { ...base, taskId: 1, taskTitle: `Call ${name} today`, assignerName: `${longer} Smith` },
        { ...base, actorName: name.toLowerCase() === name ? `${name}x` : name.toLowerCase() },
        { ...base, actorName: `x ${name}` },
      ];
      const rows = [];
      for (const payload of untouched) rows.push(await notify(mate.id, "ROLE_CHANGED", payload));
      expect((await del(user)).status).toBe(204);
      expect(await payloadOf(exact.id)).toEqual({ ...base, taskId: 1, taskTitle: name, assignerName: DELETED_NAME });
      for (const [i, row] of rows.entries()) expect(await payloadOf(row.id)).toEqual(untouched[i]);
    }
  });

  it("namesakes: their account, notes and identifiable notifications stay; other workspaces are not touched", async () => {
    const { owner, leaver, mate, ws, team, base } = await setup();
    const twin = await fx.makeUser("twin");
    await fx.addMember(ws.id, twin.id);
    await prisma.teamMember.create({ data: { teamId: team.id, userId: twin.id } });
    await rename(leaver, "Sam", "Lee");
    await rename(twin, "Sam", "Lee");
    const elsewhere = await fx.makeWorkspace(twin.id);
    const twinNote = await makeNote(twin.id, ws.id, { teamId: team.id });
    const w = { workspaceId: ws.id, workspaceName: "W" };
    const joinedTwin = await notify(owner.id, "MEMBER_JOINED", { ...w, memberName: "Sam Lee", userId: twin.id });
    const joinedLeaver = await notify(owner.id, "MEMBER_JOINED", { ...w, memberName: "Sam Lee", userId: leaver.id });
    const foreign = await notify(mate.id, "ROLE_CHANGED", { workspaceId: elsewhere.id, workspaceName: "E", role: "admin", actorName: "Sam Lee" });
    const ambiguous = await notify(mate.id, "ROLE_CHANGED", { ...w, role: "admin", actorName: "Sam Lee" });
    expect((await del(leaver)).status).toBe(204);
    expect((await payloadOf(joinedTwin.id)).memberName).toBe("Sam Lee");
    expect((await payloadOf(joinedLeaver.id)).memberName).toBe(DELETED_NAME);
    expect((await payloadOf(foreign.id)).actorName).toBe("Sam Lee");
    // The documented limit: no id says which Sam Lee this was.
    expect((await payloadOf(ambiguous.id)).actorName).toBe(DELETED_NAME);
    expect(await userRow(twin)).toMatchObject({ firstName: "Sam", lastName: "Lee", isActive: true });
    expect((await call(mate).get(`${base}/notes/${twinNote.id}`)).body.note.author.name).toBe("Sam Lee");
  });

  it("finds an earlier name after a rename, names with quotes, and survives a broken notification", async () => {
    const { leaver, mate, ws } = await setup();
    await prisma.auditLog.create({ data: { workspaceId: ws.id, userId: leaver.id, action: "NOTE_CREATED", entityType: "note", metadata: { actorName: "Old Name" } } });
    await rename(leaver, 'Jo "J"', "O'Neil\\");
    const w = { workspaceId: ws.id, workspaceName: "W" };
    const old = await notify(mate.id, "ROLE_CHANGED", { ...w, actorName: "Old Name" });
    const quoted = await notify(mate.id, "ROLE_CHANGED", { ...w, actorName: `Jo "J" O'Neil\\` });
    const broken = await prisma.notification.create({ data: { userId: mate.id, title: "ROLE_CHANGED", message: '{"actorName":"Old Name"' } });
    expect((await del(leaver)).status).toBe(204);
    expect((await payloadOf(old.id)).actorName).toBe(DELETED_NAME);
    expect((await payloadOf(quoted.id)).actorName).toBe(DELETED_NAME);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: broken.id } })).message).toBe('{"actorName":"Old Name"');
  });
});

describe("what is left behind later", () => {
  it("deleting a team deletes the notes of deleted authors, after telling admins how many", async () => {
    const { owner, leaver, mate, ws, team, base } = await setup();
    const orphan = await makeNote(leaver.id, ws.id, { teamId: team.id });
    const live = await makeNote(mate.id, ws.id, { teamId: team.id });
    expect((await del(leaver)).status).toBe(204);
    const listed = async (user: TestUser) => (await call(user).get(`${base}/teams`)).body.teams[0];
    expect((await listed(owner)).deletedAuthorNotes).toBe(1);
    expect(await listed(mate)).not.toHaveProperty("deletedAuthorNotes");
    expect((await call(owner).delete(`${base}/teams/${team.id}`)).body).toEqual({ notesMadePrivate: 1 });
    expect(await exists("note", orphan.id)).toBe(false);
    expect(await prisma.note.findUniqueOrThrow({ where: { id: live.id } })).toMatchObject({ visibility: "private", teamId: null });
  });

  it("the daily cleanup removes only what nobody can read any more", async () => {
    const { leaver, mate, ws, team } = await setup();
    const kept = await makeNote(leaver.id, ws.id, { teamId: team.id });
    const forMate = await makeTask(ws.id, leaver.id, { assignedToId: mate.id });
    const mateOnly = await makeTask(ws.id, mate.id);
    const matePrivate = await makeNote(mate.id, ws.id);
    expect((await del(leaver)).status).toBe(204);
    await purgeUnreadableLeftovers();
    expect([await exists("note", kept.id), await exists("task", forMate.id)]).toEqual([true, true]);
    const late = await makeNote(leaver.id, ws.id);
    await prisma.task.update({ where: { id: forMate.id }, data: { assignedToId: null } });
    await purgeUnreadableLeftovers();
    expect([await exists("note", late.id), await exists("task", forMate.id)]).toEqual([false, false]);
    expect([await exists("note", kept.id), await exists("note", matePrivate.id), await exists("task", mateOnly.id)]).toEqual([true, true, true]);
  });
});

describe("export", () => {
  it("needs a session and the password", async () => {
    const user = await fx.makeUser("export-auth");
    expect((await request(app).post("/api/users/me/export").send({ password: PASSWORD })).status).toBe(401);
    expect((await call(user).post("/api/users/me/export", { password: "Wrong1pass" })).body.code).toBe("PASSWORD_INCORRECT");
  });

  it("holds everything the user wrote, and nothing of other people's", async () => {
    const { owner, leaver, mate, ws, team } = await setup();
    await rename(mate, "Zelda", "Hiddenname");
    const leftWs = await fx.makeWorkspace(owner.id, `Left ${fx.tag}`);
    // More than one page of notes.
    await prisma.note.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ userId: leaver.id, workspaceId: leaver.personalId, title: `P${i}`, rawContent: "x" })) });
    const shared = await prisma.note.create({
      data: {
        userId: leaver.id, workspaceId: ws.id, teamId: team.id, visibility: "team", title: "Shared", rawContent: 'Full "text"\nنص', isArchived: true,
        bullets: { create: [{ content: "second", position: 1 }, { content: "first", position: 0 }] }, takeaways: { create: { content: "key", position: 0 } },
      },
    });
    await makeNote(leaver.id, leftWs.id, { title: "Left behind" });
    const theirs = await makeNote(mate.id, ws.id, { teamId: team.id, title: "SECRET-TITLE" });
    await prisma.tag.create({ data: { userId: leaver.id, workspaceId: ws.id, name: "exam", notes: { create: [{ noteId: shared.id }, { noteId: theirs.id }] } } });
    await makeTask(ws.id, leaver.id, { title: "Created", dueDate: new Date("2031-05-06"), noteId: theirs.id });
    await makeTask(ws.id, mate.id, { title: "Assigned", assignedToId: leaver.id });
    await makeTask(leftWs.id, owner.id, { title: "SECRET-LEFT", completedById: leaver.id, status: "completed" });
    await makeTask(ws.id, mate.id, { title: "SECRET-TASK" });
    await makeInvitation(ws.id, leaver.id, "secret-invitee@example.test");
    await notify(leaver.id, "ROLE_CHANGED", { workspaceId: ws.id, workspaceName: ws.name, actorName: "Zelda Hiddenname" });

    const res = await call(leaver).post("/api/users/me/export", { password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="notespark-export-\d{4}-\d\d-\d\d\.json"$/);
    expect(res.headers["cache-control"]).toBe("no-store");
    const data = JSON.parse(res.text);
    expect(data).toMatchObject({ format: "notespark-export", version: 1, profile: { firstName: "Leo", email: leaver.email, hasPassword: true, googleConnected: false } });
    expect(Object.keys(data).sort()).toEqual(
      ["activity", "comments", "exportedAt", "format", "invitationsReceived", "invitationsSent", "notes", "notifications", "profile", "tags", "tasks", "version", "workspaces"],
    );
    expect(data.notes).toHaveLength(62);
    expect(new Set(data.notes.map((n: { id: number }) => n.id)).size).toBe(62);
    expect(data.notes.find((n: { title: string }) => n.title === "Shared")).toMatchObject({
      text: 'Full "text"\nنص', bullets: ["first", "second"], takeaways: ["key"], tags: ["exam"], visibility: "team", team: team.name, isArchived: true,
    });
    expect(data.notes.some((n: { title: string }) => n.title === "Left behind")).toBe(true);
    expect(data.workspaces.map((w: { name: string }) => w.name)).toEqual(["Personal", ws.name]);
    expect(data.workspaces[1].teams).toMatchObject([{ name: team.name, role: "member" }]);
    expect(data.tags).toMatchObject([{ name: "exam", onMyNotes: [{ title: "Shared" }], onOtherPeoplesNotes: 1 }]);
    expect(data.tasks).toMatchObject([
      { title: "Created", dueDate: "2031-05-06", createdByMe: true, assignedToMe: false, fromMyNote: null },
      { title: "Assigned", createdByMe: false, assignedToMe: true },
    ]);
    expect(data.invitationsSent).toMatchObject([{ status: "pending", workspace: ws.name }]);
    expect(data.notifications).toMatchObject([{ type: "ROLE_CHANGED", workspace: ws.name }]);
    expect(res.text).not.toMatch(/SECRET|Hiddenname|secret-invitee|passwordHash|\$2[aby]\$|googleId|tokenHash/);
    // Exporting changes nothing.
    expect((await userRow(leaver)).deletedAt).toBeNull();
  });
});
