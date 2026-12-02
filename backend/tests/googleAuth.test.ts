import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import type { LoginTicket, TokenPayload, VerifyIdTokenOptions } from "google-auth-library";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import { app } from "../src/app";
import { googleClient } from "../src/lib/googleClient";
import { prisma } from "../src/lib/prismaClient";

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

function signInWithGoogle(credential: unknown) {
  return request(app).post("/api/auth/google").send({ credential });
}

function sessionCookie(res: request.Response) {
  const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
  return cookies.find((c) => c.startsWith("notespark_session="));
}

let verifyIdToken: MockInstance;

beforeEach(() => {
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
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe("POST /api/auth/google", () => {
  it("creates a new user with a Personal workspace and no password", async () => {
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
    expect(user.googleId).toBe(fakeTokens.get(credential)?.sub);
    expect(user.avatarUrl).toBe("https://lh3.googleusercontent.com/a/test-picture");
    expect(user.memberships).toHaveLength(1);
    expect(user.memberships[0]).toMatchObject({ role: "admin", isOwner: true });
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

  it("links an existing email account, clears its password and keeps its avatar", async () => {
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

    const credential = googleToken({ email: email.toUpperCase() });
    const res = await signInWithGoogle(credential);
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: registered.body.user.id, firstName: "Pat" });

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.googleId).toBe(fakeTokens.get(credential)?.sub);
    expect(user.passwordHash).toBeNull();
    expect(user.avatarUrl).toBe("https://example.com/own-photo.png");
    expect(await prisma.workspaceMember.count({ where: { userId: user.id } })).toBe(1);

    // The password set before the link no longer works, and gives the generic error.
    const oldPassword = await request(app).post("/api/auth/login").send({ email, password: PASSWORD });
    expect(oldPassword.status).toBe(401);
    expect(oldPassword.body).toEqual({ message: "Incorrect email or password. Please try again." });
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
    expect(linked.body).toEqual({ message: "This account is deactivated." });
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
