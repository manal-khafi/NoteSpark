import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import type { LoginTicket, TokenPayload, VerifyIdTokenOptions } from "google-auth-library";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import { app } from "../src/app";
import { googleClient } from "../src/lib/googleClient";
import { envConfig } from "../src/config/envConfig";
import { prisma } from "../src/lib/prismaClient";
import { sendEmail } from "../src/services/emailService";
import { settle, welcomeEmailsTo } from "./emailTestUtils";

// Registering sends a verification email, and new users get a welcome email; nothing is sent in tests.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));
const sendEmailMock = vi.mocked(sendEmail);

// Google's verification is mocked: each fake credential maps to a token payload, and the
// mock enforces the audience the same way google-auth-library does.
// Runs against the development database and deletes only the rows it created.
const CLIENT_ID = "test-client-id.apps.googleusercontent.com";
const PASSWORD = "Bright1dea";
const createdEmails: string[] = [];
const fakeTokens = new Map<string, TokenPayload>();

function uniqueEmail() {
  const email = `google-test-${randomUUID()}@notespark.test`;
  createdEmails.push(email);
  return email;
}

function googleToken(payload: Partial<TokenPayload> & { email?: string }): string {
  const credential = `fake-google-credential-${randomUUID()}`;
  fakeTokens.set(credential, {
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    sub: `google-${randomUUID()}`,
    iat: 0,
    exp: 0,
    email_verified: true,
    given_name: "Gia",
    family_name: "Google",
    picture: "https://lh3.googleusercontent.com/a/test-picture",
    ...payload,
  });
  return credential;
}

function signInWithGoogle(credential: unknown, extra: Record<string, unknown> = {}) {
  return request(app).post("/api/auth/google").send({ credential, ...extra });
}

// The account events written for a user, oldest first (audit log).
async function auditOf(userId: number) {
  const rows = await prisma.auditLog.findMany({ where: { userId }, orderBy: { id: "asc" } });
  return rows.map((r) => ({ action: r.action, workspaceId: r.workspaceId, metadata: r.metadata }));
}

function sessionCookie(res: request.Response) {
  const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
  return cookies.find((c) => c.startsWith("notespark_session="));
}

let verifyIdToken: MockInstance;

beforeEach(() => {
  sendEmailMock.mockReset();
  vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
  verifyIdToken = vi.spyOn(googleClient, "verifyIdToken").mockImplementation((async (options: VerifyIdTokenOptions) => {
    const payload = fakeTokens.get(options.idToken);
    if (!payload) throw new Error("Wrong number of segments in token");
    if (payload.aud !== options.audience) throw new Error("Wrong recipient, payload audience != requiredAudience");
    return { getPayload: () => payload } as LoginTicket;
  }) as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

afterAll(async () => {
  const users = await prisma.user.findMany({
    where: { email: { in: createdEmails } },
    select: { id: true },
  });
  const userIds = users.map((u) => u.id);
  await prisma.workspace.deleteMany({
    where: { type: "personal", members: { some: { userId: { in: userIds }, isOwner: true } } },
  });
  // Audit entries keep their actor (RESTRICT): only these users' entries go first.
  await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe("POST /api/auth/google", () => {
  it("creates a new user with a Personal workspace, no password and a verified email", async () => {
    const email = uniqueEmail();
    const credential = googleToken({ email: email.toUpperCase() });
    const res = await signInWithGoogle(credential);

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ email, firstName: "Gia", lastName: "Google" });
    expect(res.body.user).not.toHaveProperty("passwordHash");
    expect(JSON.stringify(res.body)).not.toContain(credential);
    expect(sessionCookie(res)).toMatch(/HttpOnly/i);
    expect(verifyIdToken).toHaveBeenCalledWith({ idToken: credential, audience: CLIENT_ID });

    const user = await prisma.user.findUniqueOrThrow({
      where: { email },
      include: { memberships: { include: { workspace: true } } },
    });
    expect(user.passwordHash).toBeNull();
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    expect(res.body.user.emailVerifiedAt).toEqual(expect.any(String));
    expect(user.googleId).toBe(fakeTokens.get(credential)?.sub);
    expect(user.avatarUrl).toBe("https://lh3.googleusercontent.com/a/test-picture");
    expect(user.memberships).toHaveLength(1);
    expect(user.memberships[0]).toMatchObject({ role: "admin", isOwner: true });
    expect(await auditOf(user.id)).toEqual([
      { action: "USER_REGISTERED", workspaceId: null, metadata: expect.objectContaining({ method: "google", verified: true }) },
    ]);
    expect(user.memberships[0].workspace).toMatchObject({ name: "Personal", type: "personal" });
  });

  it("falls back to the email prefix when Google has no name", async () => {
    const email = uniqueEmail();
    const res = await signInWithGoogle(
      googleToken({ email, given_name: undefined, family_name: undefined }),
    );
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ firstName: email.split("@")[0], lastName: "" });
  });

  it("logs in an existing Google user without creating anything", async () => {
    const email = uniqueEmail();
    const sub = `google-${randomUUID()}`;
    const first = await signInWithGoogle(googleToken({ email, sub }));
    const again = await signInWithGoogle(googleToken({ email, sub }));

    expect(again.status).toBe(200);
    expect(again.body.user.id).toBe(first.body.user.id);
    expect(sessionCookie(again)).toBeDefined();
    expect(await prisma.user.count({ where: { email } })).toBe(1);
    expect(await prisma.workspaceMember.count({ where: { userId: first.body.user.id } })).toBe(1);
  });

  it("verifies an already-linked Google user whose email was not verified yet", async () => {
    const email = uniqueEmail();
    const sub = `google-${randomUUID()}`;
    await signInWithGoogle(googleToken({ email, sub }));
    await prisma.user.update({ where: { email }, data: { emailVerifiedAt: null } });

    const res = await signInWithGoogle(googleToken({ email, sub }));
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toBeDefined();
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
  });

  it("links an unverified email account: clears its password, verifies it and keeps its avatar", async () => {
    const email = uniqueEmail();
    const registered = await request(app).post("/api/auth/register").send({
      firstName: "Pat",
      lastName: "Password",
      email,
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });
    expect(registered.status).toBe(201);
    await prisma.user.update({
      where: { email },
      data: { avatarUrl: "https://example.com/own-photo.png" },
    });

    const before = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(before.emailVerifiedAt).toBeNull();

    const credential = googleToken({ email: email.toUpperCase() });
    const res = await signInWithGoogle(credential);
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: before.id, firstName: "Pat" });
    expect((await auditOf(before.id)).map((e) => e.action)).toEqual(["USER_REGISTERED", "GOOGLE_LINKED", "EMAIL_VERIFIED"]);
    expect((await auditOf(before.id))[1].metadata).toMatchObject({ googleOnly: true });

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.googleId).toBe(fakeTokens.get(credential)?.sub);
    expect(user.passwordHash).toBeNull();
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user.avatarUrl).toBe("https://example.com/own-photo.png");
    expect(await prisma.workspaceMember.count({ where: { userId: user.id } })).toBe(1);

    // The password set before the link no longer works, and gives the generic error.
    const oldPassword = await request(app).post("/api/auth/login").send({ email, password: PASSWORD });
    expect(oldPassword.status).toBe(401);
    expect(oldPassword.body).toEqual({ message: "Incorrect email or password. Please try again." });
  });

  it("links a verified email account and keeps its password", async () => {
    const email = uniqueEmail();
    await request(app).post("/api/auth/register").send({
      firstName: "Val",
      lastName: "Verified",
      email,
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });
    const verifiedAt = new Date("2026-01-01T00:00:00Z");
    const before = await prisma.user.update({
      where: { email },
      data: { emailVerifiedAt: verifiedAt },
    });

    const credential = googleToken({ email });
    const res = await signInWithGoogle(credential);
    expect(res.status).toBe(200);

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.googleId).toBe(fakeTokens.get(credential)?.sub);
    expect(user.passwordHash).toBe(before.passwordHash);
    // Linked once; signing in again with the same Google account writes nothing more.
    expect((await signInWithGoogle(credential)).status).toBe(200);
    expect((await auditOf(before.id)).map((e) => e.action)).toEqual(["USER_REGISTERED", "GOOGLE_LINKED"]);
    expect(user.emailVerifiedAt).toEqual(verifiedAt);

    // Both sign-in methods work.
    const passwordLogin = await request(app).post("/api/auth/login").send({ email, password: PASSWORD });
    expect(passwordLogin.status).toBe(200);
    expect(sessionCookie(passwordLogin)).toBeDefined();
  });

  it("refuses an email account already linked to a different Google account", async () => {
    const email = uniqueEmail();
    const originalSub = `google-${randomUUID()}`;
    const first = await signInWithGoogle(googleToken({ email, sub: originalSub }));
    expect(first.status).toBe(200);

    const other = await signInWithGoogle(googleToken({ email, sub: `google-${randomUUID()}` }));
    expect(other.status).toBe(401);
    expect(other.body).toEqual({ message: "Google sign-in failed. Please try again." });
    expect(sessionCookie(other)).toBeUndefined();

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.googleId).toBe(originalSub);

    // The original Google account still works.
    const again = await signInWithGoogle(googleToken({ email, sub: originalSub }));
    expect(again.status).toBe(200);
    expect(again.body.user.id).toBe(first.body.user.id);
  });

  it("sets the Google picture when the linked account has no avatar", async () => {
    const email = uniqueEmail();
    await request(app).post("/api/auth/register").send({
      firstName: "Pat",
      lastName: "Password",
      email,
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });
    await signInWithGoogle(googleToken({ email }));
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.avatarUrl).toBe("https://lh3.googleusercontent.com/a/test-picture");
  });

  it("rejects an unverified Google email without creating a user", async () => {
    const email = uniqueEmail();
    const res = await signInWithGoogle(googleToken({ email, email_verified: false }));

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ message: "Your Google email address is not verified." });
    expect(sessionCookie(res)).toBeUndefined();
    expect(await prisma.user.count({ where: { email } })).toBe(0);
  });

  it("rejects a token without an email", async () => {
    const res = await signInWithGoogle(googleToken({ email: undefined }));
    expect(res.status).toBe(401);
  });

  it("rejects a token for another app (wrong audience) and an invalid token", async () => {
    const email = uniqueEmail();
    const wrongAudience = await signInWithGoogle(
      googleToken({ email, aud: "someone-else.apps.googleusercontent.com" }),
    );
    expect(wrongAudience.status).toBe(401);
    expect(wrongAudience.body).toEqual({ message: "Google sign-in failed. Please try again." });

    const invalid = await signInWithGoogle("not-a-real-token");
    expect(invalid.status).toBe(401);
    expect(invalid.body).toEqual({ message: "Google sign-in failed. Please try again." });

    const missing = await signInWithGoogle(undefined);
    expect(missing.status).toBe(400);
    expect(missing.body).toEqual({ message: "Google sign-in failed. Please try again." });

    expect(sessionCookie(wrongAudience)).toBeUndefined();
    expect(sessionCookie(invalid)).toBeUndefined();
    expect(await prisma.user.count({ where: { email } })).toBe(0);
  });

  it("rejects deactivated users, whether already linked or matched by email", async () => {
    const linkedEmail = uniqueEmail();
    const sub = `google-${randomUUID()}`;
    await signInWithGoogle(googleToken({ email: linkedEmail, sub }));
    await prisma.user.update({ where: { email: linkedEmail }, data: { isActive: false } });

    const linked = await signInWithGoogle(googleToken({ email: linkedEmail, sub }));
    expect(linked.status).toBe(403);
    expect(linked.body).toEqual({
      message: "This account is deactivated.",
      code: "ACCOUNT_DEACTIVATED",
      canReactivate: true,
    });
    expect(sessionCookie(linked)).toBeUndefined();

    const passwordEmail = uniqueEmail();
    await request(app).post("/api/auth/register").send({
      firstName: "Pat",
      lastName: "Password",
      email: passwordEmail,
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });
    await prisma.user.update({ where: { email: passwordEmail }, data: { isActive: false } });

    const matched = await signInWithGoogle(googleToken({ email: passwordEmail }));
    expect(matched.status).toBe(403);
    expect(sessionCookie(matched)).toBeUndefined();
    const untouched = await prisma.user.findUniqueOrThrow({ where: { email: passwordEmail } });
    expect(untouched.googleId).toBeNull();
    expect(untouched.passwordHash).not.toBeNull();
  });

  it("returns 503 when GOOGLE_CLIENT_ID is missing, and the rest of the API still works", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    const res = await signInWithGoogle(googleToken({ email: uniqueEmail() }));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ message: "Google sign-in is not available right now." });
    expect(verifyIdToken).not.toHaveBeenCalled();

    expect((await request(app).get("/api/health")).body).toEqual({ status: "ok" });
    const login = await request(app)
      .post("/api/auth/login")
      .send({ email: `nobody-${randomUUID()}@notespark.test`, password: PASSWORD });
    expect(login.status).toBe(401);
  });

  it("never logs the credential", async () => {
    const logged: unknown[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => void logged.push(...args));
    }
    const credential = googleToken({ email: uniqueEmail() });
    await signInWithGoogle(credential);
    await signInWithGoogle("not-a-real-token");
    expect(JSON.stringify(logged)).not.toContain("credential");
    expect(JSON.stringify(logged)).not.toContain("not-a-real-token");
  });
});

describe("Google sign-in: language and welcome email", () => {
  const calls = () => sendEmailMock.mock.calls;

  it("saves the language for a new user and sends one welcome email in it", async () => {
    const email = uniqueEmail();
    const sub = `google-${randomUUID()}`;
    const res = await signInWithGoogle(googleToken({ email, sub, given_name: "<b>Sam</b>" }), {
      language: "ar",
    });
    expect(res.status).toBe(200);
    expect(res.body.user.preferredLanguage).toBe("ar");

    await vi.waitFor(() => expect(welcomeEmailsTo(calls(), email)).toHaveLength(1));
    const [, subject, html] = welcomeEmailsTo(calls(), email)[0];
    expect(subject).toBe("أهلًا بك في NoteSpark");
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("&lt;b&gt;Sam&lt;/b&gt;");
    expect(html).toContain(`href="${new URL("/login", envConfig.frontendUrl).toString()}"`);

    // Signing in again sends nothing more.
    expect((await signInWithGoogle(googleToken({ email, sub }), { language: "fr" })).status).toBe(200);
    await settle();
    expect(welcomeEmailsTo(calls(), email)).toHaveLength(1);
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.preferredLanguage).toBe("ar");
  });

  it("falls back to English without a language, and rejects an unknown one", async () => {
    const email = uniqueEmail();
    const res = await signInWithGoogle(googleToken({ email }));
    expect(res.status).toBe(200);
    expect(res.body.user.preferredLanguage).toBe("en");
    await vi.waitFor(() => expect(welcomeEmailsTo(calls(), email)).toHaveLength(1));
    expect(welcomeEmailsTo(calls(), email)[0][1]).toBe("Welcome to NoteSpark");

    const otherEmail = uniqueEmail();
    const bad = await signInWithGoogle(googleToken({ email: otherEmail }), { language: "de" });
    expect(bad.status).toBe(400);
    expect(await prisma.user.count({ where: { email: otherEmail } })).toBe(0);
  });

  // Registers a password account (unverified) in the given language.
  async function registerPasswordAccount(language: string) {
    const email = uniqueEmail();
    const res = await request(app).post("/api/auth/register").send({
      firstName: "Lin",
      lastName: "Linked",
      email,
      password: PASSWORD,
      confirmPassword: PASSWORD,
      language,
    });
    expect(res.status).toBe(201);
    return email;
  }

  it("linking an unverified account sends exactly one welcome email, in the account's language", async () => {
    const email = await registerPasswordAccount("fr");
    const sub = `google-${randomUUID()}`;

    // The request's language (ar) must not change the existing account's language (fr).
    const res = await signInWithGoogle(googleToken({ email, sub }), { language: "ar" });
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toBeDefined();
    await vi.waitFor(() => expect(welcomeEmailsTo(calls(), email)).toHaveLength(1));
    const [, subject, html] = welcomeEmailsTo(calls(), email)[0];
    expect(subject).toBe("Bienvenue sur NoteSpark");
    expect(html).toContain('lang="fr"');

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.preferredLanguage).toBe("fr");
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);

    // A second Google login sends nothing more.
    expect((await signInWithGoogle(googleToken({ email, sub }))).status).toBe(200);
    await settle();
    expect(welcomeEmailsTo(calls(), email)).toHaveLength(1);
  });

  it("linking a verified account sends no welcome email, and a password login sends none either", async () => {
    const email = await registerPasswordAccount("en");
    await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });

    const login = await request(app).post("/api/auth/login").send({ email, password: PASSWORD });
    expect(login.status).toBe(200);
    expect((await signInWithGoogle(googleToken({ email }))).status).toBe(200);
    await settle();
    expect(welcomeEmailsTo(calls(), email)).toHaveLength(0);
  });

  it("still logs in when the welcome email for a linked account cannot be sent", async () => {
    const errors: unknown[] = [];
    vi.spyOn(console, "error").mockImplementation((...args) => void errors.push(...args));
    const email = await registerPasswordAccount("ar");
    sendEmailMock.mockRejectedValue(new Error(`SMTP down for ${email}`));

    const res = await signInWithGoogle(googleToken({ email }));
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toMatch(/HttpOnly/i);
    await vi.waitFor(() => expect(errors).toContain("Welcome email could not be sent:"));
    expect(welcomeEmailsTo(calls(), email)).toHaveLength(1); // attempted once, not retried
    expect(JSON.stringify(errors)).not.toContain(email);
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
  });

  it("still logs a new user in when the welcome email cannot be sent", async () => {
    const errors: unknown[] = [];
    vi.spyOn(console, "error").mockImplementation((...args) => void errors.push(...args));
    sendEmailMock.mockRejectedValue(new Error("SMTP down"));
    const email = uniqueEmail();

    const res = await signInWithGoogle(googleToken({ email }));
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toMatch(/HttpOnly/i);
    await vi.waitFor(() => expect(errors).toContain("Welcome email could not be sent:"));
    expect(JSON.stringify(errors)).not.toContain(email);
  });
});

describe("password login on a Google-only account", () => {
  it("gives the generic error and still runs a bcrypt comparison", async () => {
    const email = uniqueEmail();
    await signInWithGoogle(googleToken({ email }));
    const compare = vi.spyOn(bcrypt, "compare");

    const res = await request(app).post("/api/auth/login").send({ email, password: PASSWORD });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ message: "Incorrect email or password. Please try again." });
    expect(sessionCookie(res)).toBeUndefined();
    expect(compare).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/auth/google/reactivate", () => {
  const reactivate = (credential: string) => request(app).post("/api/auth/google/reactivate").send({ credential });
  const now = () => Math.floor(Date.now() / 1000);

  it("reactivates an account the user deactivated, after a fresh Google sign-in", async () => {
    const email = uniqueEmail();
    const sub = `google-${randomUUID()}`;
    await signInWithGoogle(googleToken({ email, sub }));
    await prisma.user.update({
      where: { email },
      data: { isActive: false, deactivatedAt: new Date(), deactivatedBy: "user" },
    });

    const refused = await signInWithGoogle(googleToken({ email, sub, iat: now() }));
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("ACCOUNT_DEACTIVATED");

    // A Google token that is not recent is not enough.
    const stale = await reactivate(googleToken({ email, sub, iat: now() - 3600 }));
    expect(stale.status).toBe(401);
    expect(stale.body.code).toBe("GOOGLE_REAUTH_REQUIRED");
    expect((await prisma.user.findUniqueOrThrow({ where: { email } })).isActive).toBe(false);

    const res = await reactivate(googleToken({ email, sub, iat: now() }));
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toBeDefined();
    const saved = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(saved).toMatchObject({ isActive: true, deactivatedAt: null, deactivatedBy: null, googleId: sub });
  });

  it("does not reactivate an account an administrator deactivated", async () => {
    const email = uniqueEmail();
    const sub = `google-${randomUUID()}`;
    await signInWithGoogle(googleToken({ email, sub }));
    await prisma.user.update({
      where: { email },
      data: { isActive: false, deactivatedAt: new Date(), deactivatedBy: "admin" },
    });
    const res = await reactivate(googleToken({ email, sub, iat: now() }));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("ACCOUNT_DEACTIVATED_BY_ADMIN");
    expect(sessionCookie(res)).toBeUndefined();
  });

  it("refuses a credential Google does not accept", async () => {
    const res = await reactivate("not-a-google-token");
    expect(res.status).toBe(401);
  });
});

