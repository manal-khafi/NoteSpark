import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { createSessionToken } from "../src/services/authService";
import { sendEmail } from "../src/services/emailService";
import { RESEND_MESSAGE } from "../src/services/emailVerificationService";
import { envConfig } from "../src/config/envConfig";
import {
  latestTokenFor,
  settle,
  tokenFromEmail,
  verificationEmailsTo,
  welcomeEmailsTo,
} from "./emailTestUtils";

// The email service is mocked: nothing is sent. Runs against the development database
// with unique emails, and afterAll deletes only the users (and their rows) created here.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));
const sendEmailMock = vi.mocked(sendEmail);

const PASSWORD = "Bright1dea";
const GENERIC_LOGIN_ERROR = { message: "Incorrect email or password. Please try again." };
const createdEmails: string[] = [];

function uniqueEmail() {
  const email = `verify-test-${randomUUID()}@notespark.test`;
  createdEmails.push(email);
  return email;
}

function sessionCookie(res: request.Response) {
  const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
  return cookies.find((c) => c.startsWith("notespark_session="));
}

async function register(email = uniqueEmail(), language?: string) {
  const res = await request(app)
    .post("/api/auth/register")
    .send({
      firstName: "Vera",
      lastName: "Verify",
      email,
      password: PASSWORD,
      confirmPassword: PASSWORD,
      ...(language ? { language } : {}),
    });
  expect(res.status).toBe(201);
  return { email, res, token: latestTokenFor(sendEmailMock.mock.calls, email) };
}

const verify = (token: unknown) => request(app).post("/api/auth/verify-email").send({ token });
const resend = (email: string) =>
  request(app).post("/api/auth/resend-verification").send({ email });
const login = (email: string, password = PASSWORD) =>
  request(app).post("/api/auth/login").send({ email, password });


beforeEach(() => {
  sendEmailMock.mockReset();
});

afterEach(() => {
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
  // Verification tokens are deleted with their user (onDelete: Cascade).
  // Audit entries keep their actor (RESTRICT): only these users' entries go first.
  await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe("register", () => {
  it("does not start a session and sends exactly one verification email", async () => {
    const { email, res } = await register();

    expect(res.body).toEqual({ requiresVerification: true, email });
    expect(sessionCookie(res)).toBeUndefined();
    expect(sendEmailMock).toHaveBeenCalledTimes(1);

    const [to, subject, html, text] = sendEmailMock.mock.calls[0];
    expect(to).toBe(email);
    expect(subject).toBe("Verify your email for NoteSpark");
    expect(html).toContain('dir="ltr"');
    expect(text).toMatch(/\/verify-email\?token=[A-Za-z0-9_-]{43}/);

    const user = await prisma.user.findUniqueOrThrow({
      where: { email },
      include: { emailVerificationTokens: true, memberships: { include: { workspace: true } } },
    });
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.preferredLanguage).toBe("en");
    expect(user.memberships).toHaveLength(1);
    expect(user.memberships[0]).toMatchObject({ role: "admin", isOwner: true });
    expect(user.memberships[0].workspace).toMatchObject({ name: "Personal", type: "personal" });

    // Only the SHA-256 hash is stored, valid for 24 hours.
    expect(user.emailVerificationTokens).toHaveLength(1);
    const [stored] = user.emailVerificationTokens;
    expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.tokenHash).not.toBe(tokenFromEmail(sendEmailMock.mock.calls[0]));
    const ttl = stored.expiresAt.getTime() - stored.createdAt.getTime();
    expect(Math.abs(ttl - 24 * 60 * 60 * 1000)).toBeLessThan(60_000);
  });

  it("saves the language and sends the email in French or Arabic", async () => {
    const fr = await register(uniqueEmail(), "fr");
    const [, frSubject, frHtml] = sendEmailMock.mock.calls.at(-1)!;
    expect(frSubject).toBe("Vérifiez votre adresse e-mail pour NoteSpark");
    expect(frHtml).toContain('lang="fr"');

    const ar = await register(uniqueEmail(), "ar");
    const [, arSubject, arHtml] = sendEmailMock.mock.calls.at(-1)!;
    expect(arSubject).toBe("تأكيد بريدك الإلكتروني على NoteSpark");
    expect(arHtml).toContain('dir="rtl"');

    const users = await prisma.user.findMany({
      where: { email: { in: [fr.email, ar.email] } },
      select: { email: true, preferredLanguage: true },
    });
    expect(Object.fromEntries(users.map((u) => [u.email, u.preferredLanguage]))).toEqual({
      [fr.email]: "fr",
      [ar.email]: "ar",
    });
  });

  it("rejects an unknown language", async () => {
    const email = uniqueEmail();
    const res = await request(app).post("/api/auth/register").send({
      firstName: "Vera",
      lastName: "Verify",
      email,
      password: PASSWORD,
      confirmPassword: PASSWORD,
      language: "de",
    });
    expect(res.status).toBe(400);
    expect(await prisma.user.count({ where: { email } })).toBe(0);
  });

  it("escapes the name in the HTML email", async () => {
    const email = uniqueEmail();
    await request(app).post("/api/auth/register").send({
      firstName: "<b>Eve</b>",
      lastName: "Verify",
      email,
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });
    const [, , html] = sendEmailMock.mock.calls.at(-1)!;
    expect(html).toContain("&lt;b&gt;Eve&lt;/b&gt;");
    expect(html).not.toContain("<b>Eve</b>");
  });
});

describe("password login before verification", () => {
  it("refuses with EMAIL_NOT_VERIFIED only when the password is right", async () => {
    const { email } = await register();

    const right = await login(email);
    expect(right.status).toBe(403);
    expect(right.body).toEqual({
      message: "Please verify your email address before logging in.",
      code: "EMAIL_NOT_VERIFIED",
    });
    expect(sessionCookie(right)).toBeUndefined();

    const wrong = await login(email, "Wrong1password");
    const unknown = await login(`nobody-${randomUUID()}@notespark.test`);
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual(GENERIC_LOGIN_ERROR);
    expect(unknown.body).toEqual(wrong.body);
    expect(sessionCookie(wrong)).toBeUndefined();
  });
});

describe("POST /api/auth/verify-email", () => {
  it("verifies once, without logging in, then the user can log in", async () => {
    const { email, token } = await register();

    const res = await verify(token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ verified: true });
    expect(sessionCookie(res)).toBeUndefined();

    const user = await prisma.user.findUniqueOrThrow({
      where: { email },
      include: { emailVerificationTokens: true },
    });
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user.emailVerificationTokens[0].usedAt).toBeInstanceOf(Date);

    const loggedIn = await login(email);
    expect(loggedIn.status).toBe(200);
    expect(sessionCookie(loggedIn)).toBeDefined();

    const reused = await verify(token);
    expect(reused.status).toBe(400);
    expect(reused.body).toEqual({
      message: "This verification link has already been used.",
      code: "TOKEN_USED",
    });
  });

  it("rejects an expired token and leaves the user unverified", async () => {
    const { email, token } = await register();
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    await prisma.emailVerificationToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await verify(token);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: "This verification link has expired.", code: "TOKEN_EXPIRED" });
    const after = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(after.emailVerifiedAt).toBeNull();
  });

  it("rejects unknown and malformed tokens", async () => {
    const unknown = await verify(randomBytes(32).toString("base64url"));
    expect(unknown.status).toBe(400);
    expect(unknown.body).toEqual({ message: "This verification link is invalid.", code: "TOKEN_INVALID" });

    for (const bad of ["short", "", undefined, 123, "x".repeat(500)]) {
      const res = await verify(bad);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("This verification link is invalid.");
    }
  });
});

describe("POST /api/auth/resend-verification", () => {
  it("always returns the same message, and only sends to unverified accounts", async () => {
    const unverified = await register();
    const verified = await register();
    await verify(verified.token);
    sendEmailMock.mockReset();

    const responses = [
      await resend(`nobody-${randomUUID()}@notespark.test`),
      await resend(verified.email),
      await resend(unverified.email.toUpperCase()),
    ];
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ message: RESEND_MESSAGE });
    }

    await vi.waitFor(() => expect(sendEmailMock).toHaveBeenCalledTimes(1));
    await settle();
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0][0]).toBe(unverified.email);
  });

  it("invalidates the previous token", async () => {
    const { email, token: first } = await register();
    sendEmailMock.mockReset();

    await resend(email);
    await vi.waitFor(() => expect(sendEmailMock).toHaveBeenCalledTimes(1));
    const second = tokenFromEmail(sendEmailMock.mock.calls[0]);
    expect(second).not.toBe(first);

    const old = await verify(first);
    expect(old.status).toBe(400);
    expect(old.body.code).toBe("TOKEN_INVALID");

    expect((await verify(second)).status).toBe(200);
    const user = await prisma.user.findUniqueOrThrow({
      where: { email },
      include: { emailVerificationTokens: true },
    });
    expect(user.emailVerificationTokens).toHaveLength(1);
  });

  it("rejects a malformed email with a validation error", async () => {
    const res = await resend("not-an-email");
    expect(res.status).toBe(400);
  });
});

describe("requireAuth and /auth/me", () => {
  it("rejects a session for an unverified user", async () => {
    const { email } = await register();
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    const cookie = `notespark_session=${createSessionToken(user.id, user.passwordHash)}`;

    const res = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(res.status).toBe(401);

    await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    const after = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(after.status).toBe(200);
    expect(after.body.user.emailVerifiedAt).toEqual(expect.any(String));
  });
});

describe("logging", () => {
  it("never logs tokens, links or email contents", async () => {
    const logged: unknown[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => void logged.push(...args));
    }
    // Make delivery fail so the error path runs too.
    sendEmailMock.mockRejectedValue(new Error("SMTP down: verify-email?token=leak"));

    const email = uniqueEmail();
    const res = await request(app).post("/api/auth/register").send({
      firstName: "Vera",
      lastName: "Verify",
      email,
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });
    expect(res.status).toBe(201);
    const token = tokenFromEmail(sendEmailMock.mock.calls[0]);
    await resend(email);
    await vi.waitFor(() => expect(sendEmailMock).toHaveBeenCalledTimes(2));
    await settle();

    const output = JSON.stringify(logged);
    expect(output).not.toContain(token);
    expect(output).not.toContain("verify-email");
    expect(output).not.toContain(email);
  });
});

describe("welcome email", () => {
  const calls = () => sendEmailMock.mock.calls;
  const appUrl = () => new URL("/login", envConfig.frontendUrl).toString();

  it("is sent once after verification, in the user's language, and not on resend or reuse", async () => {
    const { email, token } = await register(uniqueEmail(), "fr");
    expect(welcomeEmailsTo(calls(), email)).toHaveLength(0);

    expect((await verify(token)).status).toBe(200);
    await vi.waitFor(() => expect(welcomeEmailsTo(calls(), email)).toHaveLength(1));
    const [, subject, html, text] = welcomeEmailsTo(calls(), email)[0];
    expect(subject).toBe("Bienvenue sur NoteSpark");
    expect(html).toContain(`href="${appUrl()}"`);
    expect(String(text)).toContain(appUrl());

    // Reusing the link, resending and logging in send nothing more.
    expect((await verify(token)).status).toBe(400);
    await resend(email);
    expect((await login(email)).status).toBe(200);
    await settle();
    expect(welcomeEmailsTo(calls(), email)).toHaveLength(1);
    expect(verificationEmailsTo(calls(), email)).toHaveLength(1);
  });

  it("is not sent when verification fails or on resend", async () => {
    const { email, token } = await register();
    await resend(email);
    await vi.waitFor(() => expect(verificationEmailsTo(calls(), email)).toHaveLength(2));
    const latest = latestTokenFor(calls(), email);

    expect((await verify(token)).body.code).toBe("TOKEN_INVALID"); // replaced by the resend
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    await prisma.emailVerificationToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await verify(latest)).body.code).toBe("TOKEN_EXPIRED");
    expect((await verify(randomBytes(32).toString("base64url"))).body.code).toBe("TOKEN_INVALID");

    await settle();
    expect(welcomeEmailsTo(calls(), email)).toHaveLength(0);
  });

  it("does not break verification when it cannot be sent", async () => {
    const errors: unknown[] = [];
    vi.spyOn(console, "error").mockImplementation((...args) => void errors.push(...args));
    const { email, token } = await register();
    sendEmailMock.mockRejectedValue(new Error(`SMTP down for ${email}`));

    const res = await verify(token);
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(welcomeEmailsTo(calls(), email)).toHaveLength(1));
    await settle();

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    expect((await login(email)).status).toBe(200);
    expect(errors).toContain("Welcome email could not be sent:");
    expect(JSON.stringify(errors)).not.toContain(email);
  });
});
