import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { sendEmail } from "../src/services/emailService";
import { hashToken } from "../src/services/emailVerificationService";
import {
  INVITATION_ACCEPTED,
  INVITATION_CANCELLED,
  INVITATION_DECLINED,
  INVITATION_NOT_PENDING,
  PERSONAL_NO_INVITATIONS,
  TOKEN_EXPIRED,
  TOKEN_INVALID,
  WRONG_ACCOUNT,
} from "../src/services/invitationService";
import { call, createFixtures } from "./memberTestUtils";
import type { TestUser } from "./memberTestUtils";

// Runs against the development database with unique users and addresses; afterAll deletes only
// what this file created (its workspaces, and so their invitations, then its users). The email
// service is mocked: nothing is sent.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));
const sendEmailMock = vi.mocked(sendEmail);

const fx = createFixtures("invite-test");
const NOT_FOUND = { message: "Workspace not found." };
const FORBIDDEN = { message: "You don’t have permission to do this." };
const TOKEN_IN_LINK = /\/invitation\?token=([A-Za-z0-9_-]{43})$/;

beforeEach(() => {
  sendEmailMock.mockReset();
  sendEmailMock.mockResolvedValue(undefined);
});

afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

// A team workspace with an admin owner, a plain member and a team; an outsider in another one.
async function setup() {
  const owner = await fx.makeUser("owner", { firstName: "Olivia" });
  const member = await fx.makeUser("member");
  const outsider = await fx.makeUser("outsider");
  const ws = await fx.makeWorkspace(owner.id);
  await fx.addMember(ws.id, member.id);
  const team = await prisma.team.create({ data: { workspaceId: ws.id, name: `Design ${fx.tag}` } });
  const elsewhere = await fx.makeWorkspace(outsider.id);
  const foreignTeam = await prisma.team.create({ data: { workspaceId: elsewhere.id, name: `F ${fx.tag}` } });
  const base = `/api/workspaces/${ws.id}`;
  return { owner, member, outsider, ws, team, elsewhere, foreignTeam, base };
}

type Sent = { email: string; status: string; link: string; invitation: { id: number } };
async function invite(user: TestUser, base: string, body: object) {
  return call(user).post(`${base}/invitations`, body);
}
async function inviteOne(user: TestUser, base: string, email: string, extra: object = {}): Promise<Sent> {
  const res = await invite(user, base, { emails: [email], ...extra });
  expect(res.status).toBe(201);
  return res.body.results[0];
}
const tokenOf = (link: string) => TOKEN_IN_LINK.exec(link)![1];
const preview = (token: string) => request(app).get(`/api/invitations/preview`).query({ token });
const accept = (user: TestUser, token: string) => call(user).post("/api/invitations/accept", { token });
const decline = (user: TestUser, token: string) => call(user).post("/api/invitations/decline", { token });

describe("POST /invitations", () => {
  it("creates invitations with per-address results, trimmed, lowercased and without duplicates", async () => {
    const { owner, member, base, ws, team } = await setup();
    const fresh = fx.newEmail("fresh");
    const pending = fx.newEmail("pending");
    await inviteOne(owner, base, pending);
    sendEmailMock.mockClear();

    const res = await invite(owner, base, {
      emails: [`  ${fresh.toUpperCase()} `, fresh, member.email, pending],
      workspaceRole: "admin",
      teamId: team.id,
      teamRole: "lead",
      language: "fr",
    });
    expect(res.status).toBe(201);
    expect(res.body.results.map((r: Sent) => [r.email, r.status])).toEqual([
      [fresh, "sent"],
      [member.email, "alreadyMember"],
      [pending, "alreadyInvited"],
    ]);
    const sent = res.body.results[0];
    expect(sent.invitation).toMatchObject({
      email: fresh,
      workspaceRole: "admin",
      team: { id: team.id, name: team.name },
      teamRole: "lead",
      status: "pending",
      invitedBy: { firstName: "Olivia", lastName: "Tester" },
    });
    expect(sent.link).toMatch(TOKEN_IN_LINK);

    // One email, to the new address, in the inviter's language (no account exists).
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const [to, subject, html, text] = sendEmailMock.mock.calls[0];
    expect(to).toBe(fresh);
    expect(subject).toContain("Vous êtes invité");
    expect(html).toContain(sent.link.replaceAll("&", "&amp;"));
    expect(text).toContain(sent.link);

    // Stored: the hash only, a 7-day expiry, and the right roles.
    const stored = await prisma.invitation.findFirstOrThrow({ where: { workspaceId: ws.id, email: fresh } });
    expect(stored.tokenHash).toBe(hashToken(tokenOf(sent.link)));
    expect(stored.tokenHash).not.toContain(tokenOf(sent.link));
    expect(stored.expiresAt.getTime() - Date.now()).toBeGreaterThan(7 * 24 * 3600_000 - 60_000);
    expect(stored).toMatchObject({ workspaceRole: "admin", teamId: team.id, teamRole: "lead", status: "pending" });
    // Neither the hash nor the field name ever appears in a response.
    expect(JSON.stringify(res.body)).not.toContain(stored.tokenHash);
    expect(JSON.stringify(res.body)).not.toMatch(/tokenHash/i);
  });

  it("writes in the invitee's own language when they have an account", async () => {
    const { owner, base } = await setup();
    const arabic = await fx.makeUser("arabic", { language: "ar" });
    await inviteOne(owner, base, arabic.email, { language: "fr" });
    expect(sendEmailMock.mock.calls[0][2]).toContain('dir="rtl"');
  });

  it("reports a failed email and keeps the invitation, so it can be resent", async () => {
    const { owner, base, ws } = await setup();
    sendEmailMock.mockRejectedValue(new Error("SMTP down"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const email = fx.newEmail("fails");
    const result = await inviteOne(owner, base, email);
    expect(result.status).toBe("failed");
    expect(result.link).toMatch(TOKEN_IN_LINK);
    expect(await prisma.invitation.count({ where: { workspaceId: ws.id, email, status: "pending" } })).toBe(1);
    expect(JSON.stringify(errors.mock.calls)).not.toContain(email);
    errors.mockRestore();
  });

  it("validates roles, teams and the number of addresses", async () => {
    const { owner, base, foreignTeam, team } = await setup();
    const email = fx.newEmail("v");
    const bad = [
      { emails: [] },
      { emails: Array.from({ length: 11 }, (_, i) => fx.newEmail(`many${i}`)) },
      { emails: ["not-an-email"] },
      { emails: "x@y.z" },
      { emails: [email], workspaceRole: "owner" },
      { emails: [email], teamRole: "lead" },
      { emails: [email], teamId: team.id, teamRole: "boss" },
    ];
    for (const body of bad) expect((await invite(owner, base, body)).status).toBe(400);
    expect((await invite(owner, base, { emails: [email], teamId: foreignTeam.id })).body).toEqual({
      message: "Team not found.",
    });
    // Ten addresses are fine.
    const ten = await invite(owner, base, { emails: Array.from({ length: 10 }, (_, i) => fx.newEmail(`ten${i}`)) });
    expect(ten.status).toBe(201);
    expect(ten.body.results).toHaveLength(10);
    // A team without a role means Member; no team means no team role.
    const withTeam = await inviteOne(owner, base, fx.newEmail("t"), { teamId: team.id });
    expect(withTeam.invitation).toMatchObject({ teamRole: "member", workspaceRole: "member" });
  });

  it("is for admins of team workspaces only; other workspaces are 404", async () => {
    const { owner, member, outsider, base, elsewhere } = await setup();
    expect((await invite(member, base, { emails: [fx.newEmail("m")] })).body).toEqual(FORBIDDEN);
    expect((await invite(outsider, base, { emails: [fx.newEmail("o")] })).body).toEqual(NOT_FOUND);
    expect((await invite(owner, `/api/workspaces/${elsewhere.id}`, { emails: [fx.newEmail("x")] })).body).toEqual(
      NOT_FOUND,
    );
    const personal = await invite(owner, `/api/workspaces/${owner.personalId}`, { emails: [fx.newEmail("p")] });
    expect(personal.status).toBe(403);
    expect(personal.body).toEqual({ message: PERSONAL_NO_INVITATIONS });
    expect((await request(app).post(`${base}/invitations`).send({ emails: [fx.newEmail("a")] })).status).toBe(401);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });
});

describe("GET /invitations", () => {
  it("lists pending and expired invitations for admins, without tokens", async () => {
    const { owner, member, base, ws } = await setup();
    const a = await inviteOne(owner, base, fx.newEmail("a"));
    const b = await inviteOne(owner, base, fx.newEmail("b"));
    await prisma.invitation.update({ where: { id: a.invitation.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const cancelled = await inviteOne(owner, base, fx.newEmail("c"));
    await call(owner).delete(`${base}/invitations/${cancelled.invitation.id}`);

    const res = await call(owner).get(`${base}/invitations`);
    expect(res.status).toBe(200);
    expect(res.body.invitations.map((i: { id: number; status: string }) => [i.id, i.status])).toEqual([
      [b.invitation.id, "pending"],
      [a.invitation.id, "expired"],
    ]);
    const hashes = await prisma.invitation.findMany({ where: { workspaceId: ws.id }, select: { tokenHash: true } });
    const body = JSON.stringify(res.body);
    for (const { tokenHash } of hashes) expect(body).not.toContain(tokenHash);
    expect(body).not.toMatch(/token|link/i);

    expect((await call(member).get(`${base}/invitations`)).status).toBe(403);
    expect((await call(owner).get(`/api/workspaces/${owner.personalId}/invitations`)).status).toBe(403);
  });
});

describe("GET /api/invitations/preview", () => {
  it("shows the invitation without a login", async () => {
    const { owner, base, team, ws } = await setup();
    const email = fx.newEmail("p");
    const sent = await inviteOne(owner, base, email, { teamId: team.id, teamRole: "lead" });
    const res = await preview(tokenOf(sent.link));
    expect(res.status).toBe(200);
    expect(res.body.invitation).toEqual({
      workspaceName: ws.name,
      inviterFirstName: "Olivia",
      email,
      workspaceRole: "member",
      team: { name: team.name, role: "lead" },
      expiresAt: expect.any(String),
    });
  });

  it("gives a generic error for each unusable case", async () => {
    const { owner, base } = await setup();
    const expect400 = async (token: string, code: string, message: string, status = 400) => {
      const res = await preview(token);
      expect(res.status).toBe(status);
      expect(res.body).toEqual({ message, code });
    };
    await expect400("not-a-token", "TOKEN_INVALID", TOKEN_INVALID);
    await expect400("A".repeat(43), "TOKEN_INVALID", TOKEN_INVALID);
    expect((await request(app).get("/api/invitations/preview")).body.code).toBe("TOKEN_INVALID");

    const expired = await inviteOne(owner, base, fx.newEmail("e"));
    await prisma.invitation.update({ where: { id: expired.invitation.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    await expect400(tokenOf(expired.link), "TOKEN_EXPIRED", TOKEN_EXPIRED, 410);

    const cancelled = await inviteOne(owner, base, fx.newEmail("c"));
    await call(owner).delete(`${base}/invitations/${cancelled.invitation.id}`);
    await expect400(tokenOf(cancelled.link), "INVITATION_CANCELLED", INVITATION_CANCELLED, 410);

    const acceptedUser = await fx.makeUser("acc");
    const accepted = await inviteOne(owner, base, acceptedUser.email);
    await accept(acceptedUser, tokenOf(accepted.link));
    await expect400(tokenOf(accepted.link), "INVITATION_ACCEPTED", INVITATION_ACCEPTED, 409);

    const declinedUser = await fx.makeUser("dec");
    const declined = await inviteOne(owner, base, declinedUser.email);
    await decline(declinedUser, tokenOf(declined.link));
    await expect400(tokenOf(declined.link), "INVITATION_DECLINED", INVITATION_DECLINED, 409);
  });
});

describe("POST /api/invitations/accept", () => {
  it("adds the invited account to the workspace and team with the invited roles", async () => {
    const { owner, base, ws, team } = await setup();
    const invitee = await fx.makeUser("invitee");
    const sent = await inviteOne(owner, base, invitee.email.toUpperCase(), {
      workspaceRole: "admin",
      teamId: team.id,
      teamRole: "lead",
    });
    const res = await accept(invitee, tokenOf(sent.link));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      workspace: { id: ws.id, name: ws.name, type: "team", role: "admin", isOwner: false, memberCount: 3 },
      alreadyMember: false,
      teamRemoved: false,
    });
    expect(
      await prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: ws.id, userId: invitee.id } },
        select: { role: true, isOwner: true },
      }),
    ).toEqual({ role: "admin", isOwner: false });
    expect(
      await prisma.teamMember.findUnique({ where: { teamId_userId: { teamId: team.id, userId: invitee.id } }, select: { role: true } }),
    ).toEqual({ role: "lead" });
    const stored = await prisma.invitation.findUniqueOrThrow({ where: { id: sent.invitation.id } });
    expect(stored.status).toBe("accepted");
    expect(stored.acceptedAt).not.toBeNull();

    // Accepting twice fails.
    const again = await accept(invitee, tokenOf(sent.link));
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("INVITATION_ACCEPTED");
  });

  it("refuses another account without revealing the invited address", async () => {
    const { owner, base, ws } = await setup();
    const email = fx.newEmail("someone");
    const sent = await inviteOne(owner, base, email);
    const other = await fx.makeUser("other");
    const res = await accept(other, tokenOf(sent.link));
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ message: WRONG_ACCOUNT, code: "WRONG_ACCOUNT" });
    expect(JSON.stringify(res.body)).not.toContain(email);
    expect((await decline(other, tokenOf(sent.link))).body.code).toBe("WRONG_ACCOUNT");
    expect(await prisma.workspaceMember.count({ where: { workspaceId: ws.id, userId: other.id } })).toBe(0);
    expect((await prisma.invitation.findUniqueOrThrow({ where: { id: sent.invitation.id } })).status).toBe("pending");
  });

  it("only marks the invitation accepted for an existing member", async () => {
    const { owner, base, ws } = await setup();
    const invitee = await fx.makeUser("existing");
    const sent = await inviteOne(owner, base, invitee.email, { workspaceRole: "admin" });
    await fx.addMember(ws.id, invitee.id, "member");
    const res = await accept(invitee, tokenOf(sent.link));
    expect(res.status).toBe(200);
    expect(res.body.alreadyMember).toBe(true);
    expect(res.body.workspace.role).toBe("member");
    expect((await prisma.invitation.findUniqueOrThrow({ where: { id: sent.invitation.id } })).status).toBe("accepted");
  });

  it("joins the workspace only when the team was deleted, and fails clearly when the workspace was", async () => {
    const { owner, base, ws, team } = await setup();
    const invitee = await fx.makeUser("noteam");
    const sent = await inviteOne(owner, base, invitee.email, { teamId: team.id, teamRole: "lead" });
    await call(owner).delete(`${base}/teams/${team.id}`);
    const res = await accept(invitee, tokenOf(sent.link));
    expect(res.status).toBe(200);
    expect(res.body.teamRemoved).toBe(true);
    expect(await prisma.workspaceMember.count({ where: { workspaceId: ws.id, userId: invitee.id } })).toBe(1);
    expect(await prisma.teamMember.count({ where: { userId: invitee.id } })).toBe(0);

    const gone = await fx.makeWorkspace(owner.id);
    const lateUser = await fx.makeUser("late");
    const late = await inviteOne(owner, `/api/workspaces/${gone.id}`, lateUser.email);
    await call(owner).delete(`/api/workspaces/${gone.id}`).send({ confirmName: gone.name });
    const lateRes = await accept(lateUser, tokenOf(late.link));
    expect(lateRes.status).toBe(400);
    expect(lateRes.body.code).toBe("TOKEN_INVALID");
  });

  it("refuses logged-out and unverified callers, and bad tokens", async () => {
    const { owner, base } = await setup();
    const unverified = await fx.makeUser("unverified", { verified: false });
    const sent = await inviteOne(owner, base, unverified.email);
    expect((await request(app).post("/api/invitations/accept").send({ token: tokenOf(sent.link) })).status).toBe(401);
    expect((await accept(unverified, tokenOf(sent.link))).status).toBe(401);
    expect((await decline(unverified, tokenOf(sent.link))).status).toBe(401);
    const someone = await fx.makeUser("tok");
    expect((await accept(someone, "nope")).body.code).toBe("TOKEN_INVALID");
    expect((await call(someone).post("/api/invitations/accept", {})).status).toBe(400);
  });
});

describe("POST /api/invitations/decline", () => {
  it("declines without joining", async () => {
    const { owner, base, ws } = await setup();
    const invitee = await fx.makeUser("decliner");
    const sent = await inviteOne(owner, base, invitee.email);
    expect((await decline(invitee, tokenOf(sent.link))).status).toBe(204);
    expect((await prisma.invitation.findUniqueOrThrow({ where: { id: sent.invitation.id } })).status).toBe("declined");
    expect(await prisma.workspaceMember.count({ where: { workspaceId: ws.id, userId: invitee.id } })).toBe(0);
    expect((await accept(invitee, tokenOf(sent.link))).body.code).toBe("INVITATION_DECLINED");
  });
});

describe("resend and cancel", () => {
  it("resend: a new link and expiry, the old link stops working, the email goes again", async () => {
    const { owner, base } = await setup();
    const invitee = await fx.makeUser("resend");
    const sent = await inviteOne(owner, base, invitee.email);
    await prisma.invitation.update({ where: { id: sent.invitation.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    sendEmailMock.mockClear();

    const res = await call(owner).post(`${base}/invitations/${sent.invitation.id}/resend`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("sent");
    expect(res.body.invitation.status).toBe("pending");
    expect(res.body.link).toMatch(TOKEN_IN_LINK);
    expect(res.body.link).not.toBe(sent.link);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0][3]).toContain(res.body.link);

    expect((await preview(tokenOf(sent.link))).body.code).toBe("TOKEN_INVALID");
    expect((await preview(tokenOf(res.body.link))).status).toBe(200);
    expect((await accept(invitee, tokenOf(res.body.link))).status).toBe(200);
    const after = await call(owner).post(`${base}/invitations/${sent.invitation.id}/resend`);
    expect(after.status).toBe(409);
    expect(after.body).toEqual({ message: INVITATION_NOT_PENDING, code: "INVITATION_NOT_PENDING" });
  });

  it("cancel: the link stops working", async () => {
    const { owner, base } = await setup();
    const invitee = await fx.makeUser("cancel");
    const sent = await inviteOne(owner, base, invitee.email);
    expect((await call(owner).delete(`${base}/invitations/${sent.invitation.id}`)).status).toBe(204);
    expect((await accept(invitee, tokenOf(sent.link))).body.code).toBe("INVITATION_CANCELLED");
    expect((await call(owner).delete(`${base}/invitations/${sent.invitation.id}`)).status).toBe(409);
  });

  it("is admin only, and 404 for another workspace's invitation", async () => {
    const { owner, member, outsider, base, elsewhere } = await setup();
    const sent = await inviteOne(owner, base, fx.newEmail("x"));
    const foreign = await inviteOne(outsider, `/api/workspaces/${elsewhere.id}`, fx.newEmail("y"));
    expect((await call(member).post(`${base}/invitations/${sent.invitation.id}/resend`)).body).toEqual(FORBIDDEN);
    expect((await call(member).delete(`${base}/invitations/${sent.invitation.id}`)).body).toEqual(FORBIDDEN);
    expect((await call(owner).post(`${base}/invitations/${foreign.invitation.id}/resend`)).body).toEqual({
      message: "Invitation not found.",
    });
    expect((await call(owner).delete(`${base}/invitations/${foreign.invitation.id}`)).status).toBe(404);
    expect((await call(owner).delete(`${base}/invitations/abc`)).status).toBe(404);
    expect((await prisma.invitation.findUniqueOrThrow({ where: { id: foreign.invitation.id } })).status).toBe("pending");
  });
});

describe("logging", () => {
  it("logs no links, tokens or email addresses", async () => {
    const logged: unknown[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args) => void logged.push(...args)),
    );
    const { owner, base } = await setup();
    const invitee = await fx.makeUser("logs");
    sendEmailMock.mockRejectedValueOnce(new Error("SMTP down"));
    const sent = await inviteOne(owner, base, invitee.email);
    await preview(tokenOf(sent.link));
    await call(owner).post(`${base}/invitations/${sent.invitation.id}/resend`);
    await accept(await fx.makeUser("wrong"), tokenOf(sent.link));
    const output = JSON.stringify(logged);
    for (const value of [invitee.email, owner.email, sent.link, tokenOf(sent.link)]) expect(output).not.toContain(value);
    for (const spy of spies) spy.mockRestore();
  });
});
