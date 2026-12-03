import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { TEST_RATE_LIMIT_HEADER } from "../src/middlewares/rateLimitMiddleware";
import { sendEmail } from "../src/services/emailService";
import { passwordChangedEmailsTo, settle } from "./emailTestUtils";
import { PASSWORD, call, createFixtures } from "./memberTestUtils";
import type { TestUser } from "./memberTestUtils";

// Settings: /api/users/me, password change, deactivation and reactivation.
// The email service is mocked. Runs against the development database with unique test users;
// afterAll deletes only the users and workspaces created here.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));
const sendEmailMock = vi.mocked(sendEmail);
const calls = () => sendEmailMock.mock.calls;

const NEW_PASSWORD = "Fresh2start";
const { makeUser, makeWorkspace, addMember, cleanup } = createFixtures("user-test");

beforeEach(() => sendEmailMock.mockReset());
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

function sessionCookie(res: request.Response): string | undefined {
  const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
  return cookies.find((c) => c.startsWith("notespark_session="));
}
const cookiePair = (setCookie: string) => setCookie.split(";")[0];

async function loginCookie(email: string, password = PASSWORD): Promise<string> {
  const res = await request(app).post("/api/auth/login").send({ email, password });
  expect(res.status).toBe(200);
  return cookiePair(sessionCookie(res)!);
}

async function googleOnly(label: string): Promise<TestUser> {
  const user = await makeUser(label, { password: false });
  await prisma.user.update({ where: { id: user.id }, data: { googleId: `google-${user.id}-${Date.now()}` } });
  return user;
}

describe("GET /api/users/me", () => {
  it("needs a session", async () => {
    const res = await request(app).get("/api/users/me");
    expect(res.status).toBe(401);
  });

  it("returns the profile with flags, never a hash, Google id or token", async () => {
    const user = await makeUser("profile");
    const res = await call(user).get("/api/users/me");
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      id: user.id,
      firstName: "profile",
      lastName: "Tester",
      email: user.email,
      avatarUrl: null,
      preferredLanguage: "en",
      emailVerified: true,
      hasPassword: true,
      hasGoogle: false,
    });
    const keys = Object.keys(res.body.user);
    for (const hidden of ["passwordHash", "googleId", "isActive", "deactivatedAt", "deactivatedBy"]) {
      expect(keys).not.toContain(hidden);
    }
  });

  it("matches /api/auth/me", async () => {
    const user = await googleOnly("same");
    const users = await call(user).get("/api/users/me");
    const auth = await call(user).get("/api/auth/me");
    expect(auth.body.user).toEqual(users.body.user);
    expect(users.body.user).toMatchObject({ hasPassword: false, hasGoogle: true });
  });
});

describe("PATCH /api/users/me", () => {
  it("updates the name (trimmed) and the language", async () => {
    const user = await makeUser("patch");
    const res = await call(user).patch("/api/users/me", {
      firstName: "  Amina ",
      lastName: " Haddad",
      preferredLanguage: "ar",
    });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ firstName: "Amina", lastName: "Haddad", preferredLanguage: "ar" });
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(saved).toMatchObject({ firstName: "Amina", lastName: "Haddad", preferredLanguage: "ar" });
  });

  it("saves the language alone", async () => {
    const user = await makeUser("lang");
    const res = await call(user).patch("/api/users/me", { preferredLanguage: "fr" });
    expect(res.status).toBe(200);
    expect(res.body.user.preferredLanguage).toBe("fr");
    expect((await call(user).get("/api/users/me")).body.user.preferredLanguage).toBe("fr");
  });

  it("validates the fields", async () => {
    const user = await makeUser("invalid");
    const cases: [object, string][] = [
      [{ firstName: "   " }, "Enter your first name."],
      [{ lastName: "x".repeat(101) }, "Use 100 characters or fewer for your last name."],
      [{ preferredLanguage: "de" }, "Choose English, French or Arabic."],
      [{}, "Nothing to update."],
    ];
    for (const [body, message] of cases) {
      const res = await call(user).patch("/api/users/me", body);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(message);
    }
  });

  it("refuses unknown fields: email, isActive, passwordHash, avatarUrl can't change", async () => {
    const user = await makeUser("unknown");
    for (const body of [
      { email: "someone-else@notespark.test" },
      { firstName: "Ok", isActive: false },
      { passwordHash: "x" },
      { avatarUrl: "https://example.com/a.png" },
      { emailVerifiedAt: null },
    ]) {
      const res = await call(user).patch("/api/users/me", body);
      expect(res.status).toBe(400);
    }
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(saved).toMatchObject({ email: user.email, firstName: "unknown", isActive: true, avatarUrl: null });
  });
});

describe("POST /api/users/me/password", () => {
  it("refuses a wrong current password with a generic error", async () => {
    const user = await makeUser("wrong-current");
    const res = await call(user).post("/api/users/me/password", {
      currentPassword: "Not1theRight",
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: "The current password is incorrect.", code: "INVALID_CURRENT_PASSWORD" });
    const empty = await call(user).post("/api/users/me/password", { currentPassword: "", newPassword: NEW_PASSWORD });
    expect(empty.body.code).toBe("INVALID_CURRENT_PASSWORD");
  });

  it("applies the registration strength rules", async () => {
    const user = await makeUser("weak");
    for (const newPassword of ["short1A", "alllowercase1", "ALLUPPERCASE1", "NoDigitsHere", `Aa1${"x".repeat(80)}`]) {
      const res = await call(user).post("/api/users/me/password", { currentPassword: PASSWORD, newPassword });
      expect(res.status).toBe(400);
    }
  });

  it("refuses the same password and unknown fields", async () => {
    const user = await makeUser("same-password");
    const same = await call(user).post("/api/users/me/password", { currentPassword: PASSWORD, newPassword: PASSWORD });
    expect(same.status).toBe(400);
    expect(same.body.code).toBe("SAME_PASSWORD");
    const extra = await call(user).post("/api/users/me/password", {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
      userId: 1,
    });
    expect(extra.status).toBe(400);
  });

  it("changes it, keeps this session, ends the others and sends the security email", async () => {
    const user = await makeUser("change", { language: "fr" });
    const other = await loginCookie(user.email);
    const res = await call(user).post("/api/users/me/password", {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(200);
    const fresh = sessionCookie(res);
    expect(fresh).toMatch(/HttpOnly/i);

    // This device: the new cookie works. The old cookie of this device and another session: 401.
    expect((await request(app).get("/api/users/me").set("Cookie", cookiePair(fresh!))).status).toBe(200);
    expect((await call(user).get("/api/users/me")).status).toBe(401);
    expect((await request(app).get("/api/users/me").set("Cookie", other)).status).toBe(401);

    // Only the new password logs in now.
    expect((await request(app).post("/api/auth/login").send({ email: user.email, password: PASSWORD })).status).toBe(401);
    await loginCookie(user.email, NEW_PASSWORD);

    await settle();
    const emails = passwordChangedEmailsTo(calls(), user.email);
    expect(emails).toHaveLength(1);
    expect(emails[0][1]).toBe("Votre mot de passe NoteSpark a été modifié");
    // A link to the forgot-password page only: no token.
    expect(String(emails[0][3])).toContain("/forgot-password");
    expect(String(emails[0][3])).not.toMatch(/token=/);
  });

  it("removes unused reset links", async () => {
    const user = await makeUser("reset-links");
    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: `test-${user.id}-${Date.now()}`, expiresAt: new Date(Date.now() + 60_000) },
    });
    await call(user).post("/api/users/me/password", { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(await prisma.passwordResetToken.count({ where: { userId: user.id, usedAt: null } })).toBe(0);
  });

  it("gives a Google-only account NO_PASSWORD_SET", async () => {
    const user = await googleOnly("google-password");
    const res = await call(user).post("/api/users/me/password", { currentPassword: "", newPassword: NEW_PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("NO_PASSWORD_SET");
    expect(passwordChangedEmailsTo(calls(), user.email)).toHaveLength(0);
  });

  it("is limited to 5 attempts per 15 minutes per user", async () => {
    const user = await makeUser("limit-password");
    const attempt = () =>
      call(user)
        .post("/api/users/me/password", { currentPassword: "Wrong1pass", newPassword: NEW_PASSWORD })
        .set(TEST_RATE_LIMIT_HEADER, "on");
    for (let i = 0; i < 5; i += 1) expect((await attempt()).status).toBe(400);
    expect((await attempt()).status).toBe(429);
    // Another user is not affected.
    const other = await makeUser("limit-other");
    const otherRes = await call(other)
      .post("/api/users/me/password", { currentPassword: "Wrong1pass", newPassword: NEW_PASSWORD })
      .set(TEST_RATE_LIMIT_HEADER, "on");
    expect(otherRes.status).toBe(400);
  });
});

describe("POST /api/users/me/deactivate", () => {
  it("refuses a wrong or missing password", async () => {
    const user = await makeUser("deactivate-wrong");
    for (const body of [{ password: "Wrong1pass" }, {}, { confirmEmail: user.email }]) {
      const res = await call(user).post("/api/users/me/deactivate", body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("PASSWORD_INCORRECT");
    }
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).isActive).toBe(true);
  });

  it("deactivates, clears the cookie, ends sessions and keeps the data", async () => {
    const user = await makeUser("deactivate-ok");
    const other = await loginCookie(user.email);
    // A team workspace where they are a plain member, and a team place: both stay.
    const owner = await makeUser("deactivate-owner");
    const workspace = await makeWorkspace(owner.id);
    await addMember(workspace.id, user.id);
    const team = await prisma.team.create({ data: { workspaceId: workspace.id, name: `Team ${user.id}` } });
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: "member" } });
    const note = await prisma.note.create({
      data: { workspaceId: user.personalId, userId: user.id, title: "Kept", rawContent: "Still here" },
    });

    const res = await call(user).post("/api/users/me/deactivate", { password: PASSWORD });
    expect(res.status).toBe(204);
    expect(sessionCookie(res)).toMatch(/^notespark_session=;/);

    const saved = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(saved.isActive).toBe(false);
    expect(saved.deactivatedAt).toBeInstanceOf(Date);
    expect(saved.deactivatedBy).toBe("user");
    expect(await prisma.workspaceMember.count({ where: { userId: user.id } })).toBe(2);
    expect(await prisma.teamMember.count({ where: { userId: user.id } })).toBe(1);
    expect(await prisma.note.findUnique({ where: { id: note.id } })).not.toBeNull();

    // requireAuth refuses every session, including on workspace routes.
    expect((await call(user).get("/api/users/me")).status).toBe(401);
    expect((await request(app).get("/api/users/me").set("Cookie", other)).status).toBe(401);
    expect((await request(app).get(`/api/workspaces/${workspace.id}/access`).set("Cookie", other)).status).toBe(401);
    expect((await call(user).get("/api/workspaces")).status).toBe(401);

    // Login: ACCOUNT_DEACTIVATED only with the right password.
    const right = await request(app).post("/api/auth/login").send({ email: user.email, password: PASSWORD });
    expect(right.status).toBe(403);
    expect(right.body).toEqual({
      message: "This account is deactivated.",
      code: "ACCOUNT_DEACTIVATED",
      canReactivate: true,
    });
    expect(sessionCookie(right)).toBeUndefined();
    const wrong = await request(app).post("/api/auth/login").send({ email: user.email, password: "Wrong1pass" });
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBeUndefined();

    // Shown as deactivated to the other members; can't get a new team place or ownership.
    const members = await call(owner).get(`/api/workspaces/${workspace.id}/members`);
    const shown = members.body.members.find((m: { id: number }) => m.id === user.id);
    expect(shown.deactivated).toBe(true);
    expect(members.body.members.find((m: { id: number }) => m.id === owner.id).deactivated).toBe(false);
    const team2 = await prisma.team.create({ data: { workspaceId: workspace.id, name: `Team2 ${user.id}` } });
    const add = await call(owner).post(`/api/workspaces/${workspace.id}/teams/${team2.id}/members`, {
      userId: user.id,
      role: "member",
    });
    expect(add.status).toBe(400);
    expect(add.body.code).toBe("MEMBER_DEACTIVATED");
    const transfer = await call(owner).post(`/api/workspaces/${workspace.id}/transfer-ownership`, {
      userId: user.id,
      password: PASSWORD,
    });
    expect(transfer.status).toBe(400);
    expect(transfer.body.code).toBe("MEMBER_DEACTIVATED");
  });

  it("refuses an owner whose team workspace still has other members, listing it", async () => {
    const owner = await makeUser("blocked-owner");
    const shared = await makeWorkspace(owner.id, `Shared ${owner.id}`);
    const member = await makeUser("blocked-member");
    await addMember(shared.id, member.id);
    // Owned with nobody else: not listed.
    await makeWorkspace(owner.id, `Alone ${owner.id}`);

    const res = await call(owner).post("/api/users/me/deactivate", { password: PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("OWNERSHIP_TRANSFER_REQUIRED");
    expect(res.body.workspaces).toEqual([{ id: shared.id, name: shared.name }]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).isActive).toBe(true);

    // Once the other member is gone, it works.
    await prisma.workspaceMember.deleteMany({ where: { workspaceId: shared.id, userId: member.id } });
    expect((await call(owner).post("/api/users/me/deactivate", { password: PASSWORD })).status).toBe(204);
  });

  it("lets a Google-only account confirm by typing its email", async () => {
    const user = await googleOnly("google-deactivate");
    const wrong = await call(user).post("/api/users/me/deactivate", { confirmEmail: "someone@notespark.test" });
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe("CONFIRM_EMAIL_MISMATCH");
    const res = await call(user).post("/api/users/me/deactivate", { confirmEmail: `  ${user.email.toUpperCase()} ` });
    expect(res.status).toBe(204);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).isActive).toBe(false);
  });
});

describe("POST /api/auth/reactivate", () => {
  async function deactivated(label: string) {
    const user = await makeUser(label);
    await prisma.user.update({
      where: { id: user.id },
      data: { isActive: false, deactivatedAt: new Date(), deactivatedBy: "user" },
    });
    return user;
  }

  it("reactivates with the right password and logs in", async () => {
    const user = await deactivated("reactivate-ok");
    const res = await request(app).post("/api/auth/reactivate").send({ email: user.email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(user.email);
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(saved).toMatchObject({ isActive: true, deactivatedAt: null, deactivatedBy: null });
    const cookie = cookiePair(sessionCookie(res)!);
    expect((await request(app).get("/api/users/me").set("Cookie", cookie)).status).toBe(200);
  });

  it("refuses a wrong password like login, without revealing the account", async () => {
    const user = await deactivated("reactivate-wrong");
    const wrong = await request(app).post("/api/auth/reactivate").send({ email: user.email, password: "Wrong1pass" });
    const unknown = await request(app)
      .post("/api/auth/reactivate")
      .send({ email: `nobody-${user.id}@notespark.test`, password: PASSWORD });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).isActive).toBe(false);
  });

  it("does not reactivate an account an administrator deactivated", async () => {
    const user = await makeUser("reactivate-admin");
    await prisma.user.update({
      where: { id: user.id },
      data: { isActive: false, deactivatedAt: new Date(), deactivatedBy: "admin" },
    });
    const login = await request(app).post("/api/auth/login").send({ email: user.email, password: PASSWORD });
    expect(login.body).toMatchObject({ code: "ACCOUNT_DEACTIVATED", canReactivate: false });
    const res = await request(app).post("/api/auth/reactivate").send({ email: user.email, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("ACCOUNT_DEACTIVATED_BY_ADMIN");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).isActive).toBe(false);
  });

  it("is limited like login: 10 attempts per 15 minutes per IP", async () => {
    const user = await deactivated("reactivate-limit");
    const attempt = () =>
      request(app)
        .post("/api/auth/reactivate")
        .set(TEST_RATE_LIMIT_HEADER, "on")
        .send({ email: user.email, password: "Wrong1pass" });
    for (let i = 0; i < 10; i += 1) expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(429);
  });
});
