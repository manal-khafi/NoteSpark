import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { canNotifyAbout, notificationRecipients } from "../src/policies/accessPolicies";
import {
  createNotification,
  deleteOldReadNotifications,
  notificationStore,
  notifyRoleChanged,
} from "../src/services/notificationService";
import { PASSWORD, call, createFixtures } from "./memberTestUtils";
import type { TestUser } from "./memberTestUtils";

// In-app notifications: the routes, every event, the invitation-by-id flow and the cleanup.
// The email service is mocked. Runs against the development database with unique test users;
// afterAll deletes only what was created here (notifications go with their users).
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const { makeUser, makeWorkspace, addMember, cleanup, newEmail } = createFixtures("notif-test");

afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

type Row = { id: number; type: string; payload: Record<string, unknown>; isRead: boolean };
async function notificationsOf(user: { id: number }, type?: string): Promise<Row[]> {
  const rows = await prisma.notification.findMany({
    where: { userId: user.id, ...(type ? { title: type } : {}) },
    orderBy: { id: "asc" },
  });
  return rows.map((r) => ({ id: r.id, type: r.title, payload: JSON.parse(r.message), isRead: r.isRead }));
}
const typesOf = async (user: { id: number }) => (await notificationsOf(user)).map((n) => n.type);

async function seed(user: { id: number }, count: number, read = false) {
  for (let i = 0; i < count; i += 1) {
    await createNotification({
      userId: user.id,
      type: "ROLE_CHANGED",
      payload: { workspaceId: 1, workspaceName: `W${i}`, role: "member", actorName: "Ada Admin" },
    });
  }
  if (read) await prisma.notification.updateMany({ where: { userId: user.id }, data: { isRead: true } });
}

// A team workspace with an owner (admin), a second admin and a member.
async function workspaceWithPeople(label: string) {
  const owner = await makeUser(`${label}-owner`, { firstName: "Olive" });
  const admin = await makeUser(`${label}-admin`, { firstName: "Ada" });
  const member = await makeUser(`${label}-member`, { firstName: "Milo" });
  const workspace = await makeWorkspace(owner.id);
  await addMember(workspace.id, admin.id, "admin");
  await addMember(workspace.id, member.id, "member");
  const base = `/api/workspaces/${workspace.id}`;
  return { owner, admin, member, workspace, base };
}

async function invite(admin: TestUser, base: string, emails: string[], extra: object = {}) {
  const res = await call(admin).post(`${base}/invitations`, { emails, ...extra });
  expect(res.status).toBe(201);
  return res.body.results as { email: string; status: string; invitation?: { id: number }; link?: string }[];
}

describe("routes", () => {
  it("need a session", async () => {
    expect((await request(app).get("/api/notifications")).status).toBe(401);
    expect((await request(app).get("/api/notifications/unread-count")).status).toBe(401);
    expect((await request(app).post("/api/notifications/read-all")).status).toBe(401);
    expect((await request(app).get("/api/invitations/mine")).status).toBe(401);
  });

  it("list newest first with cursor pagination, unreadOnly and unread-count", async () => {
    const user = await makeUser("list");
    await seed(user, 5);
    const first = await call(user).get("/api/notifications?limit=2");
    expect(first.status).toBe(200);
    expect(first.body.notifications).toHaveLength(2);
    const ids = first.body.notifications.map((n: { id: number }) => n.id);
    expect(ids[0]).toBeGreaterThan(ids[1]);
    expect(first.body.notifications[0]).toMatchObject({
      type: "ROLE_CHANGED",
      isRead: false,
      payload: { workspaceName: "W4", role: "member" },
    });
    const second = await call(user).get(`/api/notifications?limit=2&cursor=${first.body.nextCursor}`);
    const third = await call(user).get(`/api/notifications?limit=2&cursor=${second.body.nextCursor}`);
    expect(third.body.notifications).toHaveLength(1);
    expect(third.body.nextCursor).toBeNull();
    const all = [...first.body.notifications, ...second.body.notifications, ...third.body.notifications];
    expect(new Set(all.map((n: { id: number }) => n.id)).size).toBe(5);

    expect((await call(user).get("/api/notifications/unread-count")).body).toEqual({ count: 5 });
    expect((await call(user).post(`/api/notifications/${ids[0]}/read`)).status).toBe(204);
    expect((await call(user).get("/api/notifications/unread-count")).body.count).toBe(4);
    const unread = await call(user).get("/api/notifications?unreadOnly=true&limit=50");
    expect(unread.body.notifications).toHaveLength(4);
    expect(unread.body.notifications.every((n: { isRead: boolean }) => !n.isRead)).toBe(true);

    expect((await call(user).post("/api/notifications/read-all")).body).toEqual({ updated: 4 });
    expect((await call(user).get("/api/notifications/unread-count")).body.count).toBe(0);
    expect((await call(user).delete(`/api/notifications/${ids[1]}`)).status).toBe(204);
    expect((await call(user).get("/api/notifications?limit=50")).body.notifications).toHaveLength(4);
  });

  it("validate the query", async () => {
    const user = await makeUser("query");
    for (const query of ["limit=51", "limit=0", "limit=abc", "cursor=-1", "unreadOnly=maybe", "other=1"]) {
      expect((await call(user).get(`/api/notifications?${query}`)).status).toBe(400);
    }
    expect((await call(user).get("/api/notifications?limit=50")).status).toBe(200);
  });

  it("someone else's notification gets the same 404 as a missing one", async () => {
    const owner = await makeUser("mine");
    const other = await makeUser("theirs");
    await seed(owner, 1);
    const [theirs] = await notificationsOf(owner);
    for (const path of [`/api/notifications/${theirs.id}/read`, "/api/notifications/2147483000/read", "/api/notifications/abc/read"]) {
      const res = await call(other).post(path);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ message: "Notification not found." });
    }
    expect((await call(other).delete(`/api/notifications/${theirs.id}`)).status).toBe(404);
    expect((await notificationsOf(owner))[0]).toMatchObject({ isRead: false });
    // read-all only touches the caller's own.
    await call(other).post("/api/notifications/read-all");
    expect((await notificationsOf(owner))[0].isRead).toBe(false);
  });
});

describe("invitation events", () => {
  it("INVITATION_RECEIVED only for addresses with an account; resend refreshes; cancel removes", async () => {
    const { owner, base } = await workspaceWithPeople("inv");
    const invitee = await makeUser("inv-invitee");
    const results = await invite(owner, base, [invitee.email, newEmail("nobody")]);
    const received = await notificationsOf(invitee, "INVITATION_RECEIVED");
    expect(received).toHaveLength(1);
    expect(received[0].payload).toMatchObject({
      invitationId: results[0].invitation!.id,
      inviterName: "Olive Tester",
      role: "member",
      teamName: null,
    });
    expect(await typesOf(owner)).toEqual([]);
    const total = await prisma.notification.count({ where: { message: { contains: `"invitationId":${results[1].invitation!.id}` } } });
    expect(total).toBe(0);

    await call(invitee).post(`/api/notifications/${received[0].id}/read`);
    const id = results[0].invitation!.id;
    expect((await call(owner).post(`${base}/invitations/${id}/resend`)).status).toBe(200);
    const refreshed = await notificationsOf(invitee, "INVITATION_RECEIVED");
    expect(refreshed).toHaveLength(1);
    expect(refreshed[0].isRead).toBe(false);

    expect((await call(owner).delete(`${base}/invitations/${id}`)).status).toBe(204);
    expect(await notificationsOf(invitee, "INVITATION_RECEIVED")).toHaveLength(0);
  });

  it("accept by id: the inviter gets ACCEPTED, the other admins MEMBER_JOINED, the joiner nothing", async () => {
    const { owner, admin, member, workspace, base } = await workspaceWithPeople("acc");
    const invitee = await makeUser("acc-invitee", { firstName: "Ines" });
    const team = await prisma.team.create({ data: { workspaceId: workspace.id, name: `Design ${workspace.id}` } });
    const [result] = await invite(admin, base, [invitee.email], { teamId: team.id, teamRole: "lead" });

    const mine = await call(invitee).get("/api/invitations/mine");
    expect(mine.status).toBe(200);
    expect(mine.body.invitations).toEqual([
      expect.objectContaining({
        id: result.invitation!.id,
        workspaceName: workspace.name,
        inviterFirstName: "Ada",
        workspaceRole: "member",
        team: { name: team.name, role: "lead" },
      }),
    ]);
    expect(JSON.stringify(mine.body)).not.toMatch(/token|hash|@/i);

    const res = await call(invitee).post(`/api/invitations/${result.invitation!.id}/accept`);
    expect(res.status).toBe(200);
    expect(res.body.workspace.id).toBe(workspace.id);
    expect(await prisma.teamMember.count({ where: { teamId: team.id, userId: invitee.id, role: "lead" } })).toBe(1);

    expect(await typesOf(invitee)).toEqual([]);
    expect(await typesOf(admin)).toEqual(["INVITATION_ACCEPTED"]);
    expect((await notificationsOf(admin))[0].payload).toMatchObject({ memberName: "Ines Tester", workspaceId: workspace.id });
    expect(await typesOf(owner)).toEqual(["MEMBER_JOINED"]);
    expect(await typesOf(member)).toEqual([]);
    expect((await call(invitee).get("/api/invitations/mine")).body.invitations).toEqual([]);
  });

  it("accept with the emailed link does the same, and resolves the bell notification", async () => {
    const { owner, admin, base } = await workspaceWithPeople("tok");
    const invitee = await makeUser("tok-invitee");
    const [result] = await invite(owner, base, [invitee.email]);
    expect(await notificationsOf(invitee, "INVITATION_RECEIVED")).toHaveLength(1);
    const token = new URL(result.link!).searchParams.get("token");
    expect((await call(invitee).post("/api/invitations/accept", { token })).status).toBe(200);
    expect(await notificationsOf(invitee)).toHaveLength(0);
    expect(await typesOf(owner)).toEqual(["INVITATION_ACCEPTED"]);
    expect(await typesOf(admin)).toEqual(["MEMBER_JOINED"]);
  });

  it("decline by id: the inviter gets DECLINED, the bell notification goes", async () => {
    const { owner, admin, base } = await workspaceWithPeople("dec");
    const invitee = await makeUser("dec-invitee", { firstName: "Dora" });
    const [result] = await invite(owner, base, [invitee.email]);
    expect((await call(invitee).post(`/api/invitations/${result.invitation!.id}/decline`)).status).toBe(204);
    expect(await notificationsOf(invitee)).toHaveLength(0);
    expect(await typesOf(owner)).toEqual(["INVITATION_DECLINED"]);
    expect((await notificationsOf(owner))[0].payload).toMatchObject({ inviteeName: "Dora Tester" });
    expect(await typesOf(admin)).toEqual([]);
    expect((await prisma.invitation.findUniqueOrThrow({ where: { id: result.invitation!.id } })).status).toBe("declined");
  });

  it("by id follows the token rules; another email gets 404", async () => {
    const { owner, base } = await workspaceWithPeople("rules");
    const invitee = await makeUser("rules-invitee");
    const stranger = await makeUser("rules-stranger");
    const [a, b, c] = await invite(owner, base, [invitee.email, newEmail("x1"), newEmail("x2")]);
    const id = a.invitation!.id;

    for (const action of ["accept", "decline"]) {
      const res = await call(stranger).post(`/api/invitations/${id}/${action}`);
      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Invitation not found.");
    }
    expect((await call(invitee).post("/api/invitations/2147483000/accept")).status).toBe(404);
    expect((await call(invitee).post("/api/invitations/abc/accept")).status).toBe(404);

    // The same answers as the link: expired, cancelled, already used.
    await prisma.invitation.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await call(invitee).post(`/api/invitations/${id}/accept`)).body.code).toBe("TOKEN_EXPIRED");
    // An expired invitation is not offered by the bell either.
    expect((await call(invitee).get("/api/notifications/unread-count")).body.count).toBe(0);
    expect(await notificationsOf(invitee)).toHaveLength(0);

    await prisma.invitation.update({
      where: { id },
      data: { expiresAt: new Date(Date.now() + 60_000), status: "cancelled" },
    });
    expect((await call(invitee).post(`/api/invitations/${id}/accept`)).body.code).toBe("INVITATION_CANCELLED");
    await prisma.invitation.update({ where: { id }, data: { status: "accepted" } });
    expect((await call(invitee).post(`/api/invitations/${id}/decline`)).body.code).toBe("INVITATION_ACCEPTED");
    await prisma.invitation.update({ where: { id }, data: { status: "declined" } });
    expect((await call(invitee).post(`/api/invitations/${id}/accept`)).body.code).toBe("INVITATION_DECLINED");
    expect([b.status, c.status]).toEqual(["sent", "sent"]);
  });
});

describe("member and team events", () => {
  it("ROLE_CHANGED to the member only, and only when the role changes", async () => {
    const { owner, admin, member, base } = await workspaceWithPeople("role");
    expect((await call(admin).patch(`${base}/members/${member.id}`, { role: "admin" })).status).toBe(200);
    const [changed] = await notificationsOf(member);
    expect(changed).toMatchObject({ type: "ROLE_CHANGED", payload: { role: "admin", actorName: "Ada Tester" } });
    expect(await typesOf(admin)).toEqual([]);
    expect(await typesOf(owner)).toEqual([]);
    await call(admin).patch(`${base}/members/${member.id}`, { role: "admin" });
    expect(await notificationsOf(member)).toHaveLength(1);
  });

  it("team: ADDED_TO_TEAM, TEAM_ROLE_CHANGED, REMOVED_FROM_TEAM; leaving yourself is silent", async () => {
    const { owner, admin, member, workspace, base } = await workspaceWithPeople("team");
    const team = await call(owner).post(`${base}/teams`, { name: `Crew ${workspace.id}` });
    const teamId = team.body.team.id;
    await call(owner).post(`${base}/teams/${teamId}/members`, { userId: member.id, role: "member" });
    await call(owner).patch(`${base}/teams/${teamId}/members/${member.id}`, { role: "lead" });
    await call(owner).delete(`${base}/teams/${teamId}/members/${member.id}`);
    const rows = await notificationsOf(member);
    expect(rows.map((r) => r.type)).toEqual(["ADDED_TO_TEAM", "TEAM_ROLE_CHANGED", "REMOVED_FROM_TEAM"]);
    expect(rows[1].payload).toMatchObject({ teamId, teamName: `Crew ${workspace.id}`, role: "lead" });

    // The admin adds themselves (no notification), then leaves the team (no notification).
    await call(admin).post(`${base}/teams/${teamId}/members`, { userId: admin.id, role: "member" });
    await call(admin).delete(`${base}/teams/${teamId}/members/${admin.id}`);
    expect(await typesOf(admin)).toEqual([]);
    expect(await typesOf(owner)).toEqual([]);
  });

  it("REMOVED_FROM_WORKSPACE and OWNERSHIP_TRANSFERRED", async () => {
    const { owner, admin, member, base } = await workspaceWithPeople("own");
    expect((await call(owner).delete(`${base}/members/${member.id}`)).status).toBe(204);
    expect(await typesOf(member)).toEqual(["REMOVED_FROM_WORKSPACE"]);
    const transfer = await call(owner).post(`${base}/transfer-ownership`, { userId: admin.id, password: PASSWORD });
    expect(transfer.status).toBe(204);
    expect(await typesOf(admin)).toEqual(["OWNERSHIP_TRANSFERRED"]);
    expect(await typesOf(owner)).toEqual([]);
  });

  it("TEAM_DELETED to the team's members (not the actor), with the notes made private", async () => {
    const { owner, admin, member, workspace, base } = await workspaceWithPeople("del");
    const team = await prisma.team.create({ data: { workspaceId: workspace.id, name: `Gone ${workspace.id}` } });
    await prisma.teamMember.createMany({
      data: [
        { teamId: team.id, userId: member.id, role: "member" },
        { teamId: team.id, userId: owner.id, role: "lead" },
      ],
    });
    await prisma.note.create({
      data: { workspaceId: workspace.id, userId: member.id, teamId: team.id, visibility: "team", title: "T", rawContent: "x" },
    });
    expect((await call(owner).delete(`${base}/teams/${team.id}`)).status).toBe(200);
    const [deleted] = await notificationsOf(member);
    expect(deleted).toMatchObject({ type: "TEAM_DELETED", payload: { teamName: `Gone ${workspace.id}`, notesMadePrivate: 1 } });
    expect(await typesOf(owner)).toEqual([]);
    expect(await typesOf(admin)).toEqual([]);
  });

  it("nothing from Personal workspaces", async () => {
    const user = await makeUser("personal");
    const other = await makeUser("personal-other");
    await notifyRoleChanged(
      { userId: user.id, workspaceId: user.personalId, type: "personal", role: "admin", isOwner: true, teams: [] },
      other.id,
      "member",
    );
    expect(await typesOf(other)).toEqual([]);
    expect(canNotifyAbout("personal")).toBe(false);
    expect(canNotifyAbout("team")).toBe(true);
    expect(notificationRecipients([3, 3, 4, 5], 4)).toEqual([3, 5]);
  });

  it("deleting a workspace removes its notifications", async () => {
    const { owner, member, workspace, base } = await workspaceWithPeople("wsdel");
    await call(owner).patch(`${base}/members/${member.id}`, { role: "admin" });
    expect(await notificationsOf(member)).toHaveLength(1);
    expect((await call(owner).delete(base).send({ confirmName: workspace.name })).status).toBe(204);
    expect(await notificationsOf(member)).toHaveLength(0);
  });
});

describe("safety", () => {
  it("a failing notification never breaks the action", async () => {
    vi.spyOn(notificationStore, "insert").mockRejectedValue(new Error("database down"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { owner, admin, member, workspace, base } = await workspaceWithPeople("fail");
    const invitee = await makeUser("fail-invitee");

    const [result] = await invite(owner, base, [invitee.email]);
    expect(result.status).toBe("sent");
    expect((await call(invitee).post(`/api/invitations/${result.invitation!.id}/accept`)).status).toBe(200);
    expect((await call(owner).patch(`${base}/members/${member.id}`, { role: "admin" })).status).toBe(200);
    const team = await call(owner).post(`${base}/teams`, { name: `Fail ${workspace.id}` });
    const teamId = team.body.team.id;
    expect((await call(owner).post(`${base}/teams/${teamId}/members`, { userId: admin.id, role: "member" })).status).toBe(201);
    expect((await call(owner).delete(`${base}/teams/${teamId}/members/${admin.id}`)).status).toBe(204);
    expect((await call(owner).delete(`${base}/members/${invitee.id}`)).status).toBe(204);
    expect((await call(owner).delete(`${base}/teams/${teamId}`)).status).toBe(200);

    expect(await prisma.notification.count({ where: { userId: { in: [owner.id, admin.id, member.id, invitee.id] } } })).toBe(0);
    // Logged with a generic line only.
    expect(logged).toHaveBeenCalled();
    for (const args of logged.mock.calls) {
      expect(args.join(" ")).toBe("Notification could not be created: Error");
    }
  });

  it("payloads never contain emails or tokens", async () => {
    const all = await prisma.notification.findMany({ where: { user: { email: { startsWith: "notif-test-" } } } });
    expect(all.length).toBeGreaterThan(10);
    for (const n of all) {
      expect(n.message).not.toMatch(/@|token|https?:/i);
    }
    const user = await makeUser("unsafe");
    await expect(
      createNotification({
        userId: user.id,
        type: "MEMBER_JOINED",
        payload: { workspaceId: 1, workspaceName: "W", memberName: "someone@example.com", userId: 2 },
      }),
    ).rejects.toThrow();
    await expect(
      createNotification({
        userId: user.id,
        type: "TASK_ASSIGNED",
        // @ts-expect-error A payload the types forbid, sent anyway: it must be refused at runtime.
        payload: { link: "http://localhost:5173/invitation?token=abc" },
      }),
    ).rejects.toThrow();
    expect(await notificationsOf(user)).toHaveLength(0);
  });

  it("cleanup deletes only read notifications older than 90 days", async () => {
    const user = await makeUser("cleanup");
    await seed(user, 3);
    const [oldRead, oldUnread, recentRead] = await notificationsOf(user);
    const old = new Date(Date.now() - 91 * 24 * 60 * 60 * 1000);
    await prisma.notification.update({ where: { id: oldRead.id }, data: { isRead: true, createdAt: old } });
    await prisma.notification.update({ where: { id: oldUnread.id }, data: { createdAt: old } });
    await prisma.notification.update({ where: { id: recentRead.id }, data: { isRead: true } });
    expect(await deleteOldReadNotifications(new Date(), [user.id])).toBe(1);
    expect((await notificationsOf(user)).map((n) => n.id)).toEqual([oldUnread.id, recentRead.id]);
  });
});
