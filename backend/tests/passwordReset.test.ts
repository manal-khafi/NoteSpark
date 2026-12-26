import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import type { LoginTicket, TokenPayload, VerifyIdTokenOptions } from "google-auth-library";
import type { Language } from "@prisma/client";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { envConfig } from "../src/config/envConfig";
import { googleClient } from "../src/lib/googleClient";
import { prisma } from "../src/lib/prismaClient";
import { sendEmail } from "../src/services/emailService";
import { hashToken } from "../src/services/emailVerificationService";
import { FORGOT_PASSWORD_MESSAGE } from "../src/services/passwordResetService";
import {
  latestResetTokenFor,
  passwordChangedEmailsTo,
  resetEmailsTo,
  settle,
  welcomeEmailsTo,
} from "./emailTestUtils";

// The email service is mocked: nothing is sent. Runs against the development database
// with unique emails, and afterAll deletes only the users (and their rows) created here.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));
const sendEmailMock = vi.mocked(sendEmail);
const calls = () => sendEmailMock.mock.calls;

const OLD_PASSWORD = "Bright1dea";
const NEW_PASSWORD = "Fresh2start";
const CLIENT_ID = "test-client-id.apps.googleusercontent.com";
const createdEmails: string[] = [];
const fakeTokens = new Map<string, TokenPayload>();

function uniqueEmail() {
  const email = `reset-test-${randomUUID()}@notespark.test`;
  createdEmails.push(email);
  return email;
}

type UserOptions = {
  password?: string | null;
  verified?: boolean;
  active?: boolean;
  googleId?: string | null;
  language?: Language;
};

async function makeUser(options: UserOptions = {}) {
  const { password = OLD_PASSWORD, verified = true, active = true, googleId = null, language = "en" } = options;
  const email = uniqueEmail();
  const user = await prisma.user.create({
    data: {
      firstName: "Rita",
      lastName: "Reset",
      email,
      passwordHash: password ? await bcrypt.hash(password, 4) : null,
      googleId,
      preferredLanguage: language,
      emailVerifiedAt: verified ? new Date() : null,
      isActive: active,
      ...(active ? {} : { deactivatedAt: new Date(), deactivatedBy: "user" as const }),
    },
    select: { id: true, email: true },
  });
  return user;
}

// A reset token stored directly, for accounts that cannot ask for one by email.
async function storeToken(userId: number, expiresAt = new Date(Date.now() + 60 * 60 * 1000)) {
  const token = randomBytes(32).toString("base64url");
  await prisma.passwordResetToken.create({ data: { userId, tokenHash: hashToken(token), expiresAt } });
  return token;
}

const forgot = (email: string, language?: string) =>
  request(app).post("/api/auth/forgot-password").send({ email, ...(language ? { language } : {}) });
const reset = (token: unknown, password = NEW_PASSWORD, confirmPassword = password) =>
  request(app).post("/api/auth/reset-password").send({ token, password, confirmPassword });
const login = (email: string, password: string) =>
  request(app).post("/api/auth/login").send({ email, password });
const me = (cookie: string) => request(app).get("/api/auth/me").set("Cookie", cookie);

function sessionCookie(res: request.Response): string {
  const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
  const cookie = cookies.find((c) => c.startsWith("notespark_session="));
  return cookie ? cookie.split(";")[0] : "";
}

// Asks for a reset link and returns the token from the (mocked) email.
async function requestToken(email: string) {
  const res = await forgot(email);
  expect(res.status).toBe(200);
  const before = resetEmailsTo(calls(), email).length;
  await vi.waitFor(() => expect(resetEmailsTo(calls(), email).length).toBeGreaterThan(before));
  return latestResetTokenFor(calls(), email);
}

function googleCredential(sub: string, email: string) {
  const credential = `fake-google-credential-${randomUUID()}`;
  fakeTokens.set(credential, {
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    sub,
    iat: 0,
    exp: 0,
    email,
    email_verified: true,
  });
  return credential;
}

beforeEach(() => {
  sendEmailMock.mockReset();
  vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
  vi.spyOn(googleClient, "verifyIdToken").mockImplementation((async (options: VerifyIdTokenOptions) => {
    const payload = fakeTokens.get(options.idToken);
    if (!payload) throw new Error("Wrong number of segments in token");
    return { getPayload: () => payload } as LoginTicket;
  }) as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

afterAll(async () => {
  // Reset and verification tokens are deleted with their user (onDelete: Cascade).
  // These users have no workspaces.
  // Audit entries keep their actor (RESTRICT): only these users' entries go first.
  await prisma.auditLog.deleteMany({ where: { user: { email: { in: createdEmails } } } });
  await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
  await prisma.$disconnect();
});

describe("POST /api/auth/forgot-password", () => {
  it("answers identically for every account, and emails every active one, verified or not", async () => {
    const verified = await makeUser();
    const unverified = await makeUser({ verified: false });
    const deactivated = await makeUser({ active: false });
    const googleOnly = await makeUser({ password: null, googleId: `google-${randomUUID()}` });
    const unknown = `nobody-${randomUUID()}@notespark.test`;

    const responses = [
      await forgot(` ${verified.email.toUpperCase()} `),
      await forgot(unknown),
      await forgot(unverified.email),
      await forgot(deactivated.email),
      await forgot(googleOnly.email),
    ];
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ message: FORGOT_PASSWORD_MESSAGE });
      expect(res.text).toBe(responses[0].text);
      expect(res.headers["content-type"]).toBe(responses[0].headers["content-type"]);
      expect(sessionCookie(res)).toBe("");
    }

    await vi.waitFor(() => expect(sendEmailMock).toHaveBeenCalledTimes(3));
    await settle();
    expect(sendEmailMock).toHaveBeenCalledTimes(3);
    expect(resetEmailsTo(calls(), verified.email)).toHaveLength(1);
    expect(resetEmailsTo(calls(), unverified.email)).toHaveLength(1);
    expect(resetEmailsTo(calls(), googleOnly.email)).toHaveLength(1);

    // No email and no token for a deactivated account.
    expect(resetEmailsTo(calls(), deactivated.email)).toHaveLength(0);
    expect(await prisma.passwordResetToken.count({ where: { userId: deactivated.id } })).toBe(0);
  });

  it("stores only the SHA-256 hash, valid for 1 hour, and links to /reset-password", async () => {
    const user = await makeUser();
    const before = Date.now();
    const token = await requestToken(user.email);

    const [, subject, html, text] = resetEmailsTo(calls(), user.email)[0];
    expect(subject).toBe("Reset your NoteSpark password");
    expect(String(text)).toMatch(/\/reset-password\?token=[A-Za-z0-9_-]{43}/);
    expect(html).toContain('dir="ltr"');

    const stored = await prisma.passwordResetToken.findMany({ where: { userId: user.id } });
    expect(stored).toHaveLength(1);
    expect(stored[0].tokenHash).toBe(hashToken(token));
    expect(stored[0].tokenHash).not.toBe(token);
    expect(stored[0].usedAt).toBeNull();
    const ttl = stored[0].expiresAt.getTime() - before;
    expect(Math.abs(ttl - 60 * 60 * 1000)).toBeLessThan(60_000);
  });

  it("uses the account's language for the email, not the one sent with the request", async () => {
    const fr = await makeUser({ language: "fr" });
    const ar = await makeUser({ language: "ar" });
    await forgot(fr.email, "ar");
    await forgot(ar.email, "en");
    await vi.waitFor(() => expect(sendEmailMock).toHaveBeenCalledTimes(2));

    expect(resetEmailsTo(calls(), fr.email)[0][1]).toBe("Réinitialisez votre mot de passe NoteSpark");
    const [, arSubject, arHtml] = resetEmailsTo(calls(), ar.email)[0];
    expect(arSubject).toBe("إعادة تعيين كلمة مرورك على NoteSpark");
    expect(arHtml).toContain('dir="rtl"');
  });

  it("rejects a malformed email or an unknown language", async () => {
    expect((await forgot("not-an-email")).status).toBe(400);
    expect((await forgot(`x-${randomUUID()}@notespark.test`, "de")).status).toBe(400);
  });
});

describe("POST /api/auth/reset-password", () => {
  it("works once, does not log in, and replaces the old password", async () => {
    const user = await makeUser();
    const oldSession = sessionCookie(await login(user.email, OLD_PASSWORD));
    expect((await me(oldSession)).status).toBe(200);

    const token = await requestToken(user.email);
    const res = await reset(token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ reset: true });
    expect(sessionCookie(res)).toBe("");

    const reused = await reset(token, "Another3pass");
    expect(reused.status).toBe(400);
    expect(reused.body).toEqual({ message: "This reset link has already been used.", code: "TOKEN_USED" });

    // Old password and old session fail; the new password works.
    expect((await login(user.email, OLD_PASSWORD)).status).toBe(401);
    expect((await me(oldSession)).status).toBe(401);
    const fresh = await login(user.email, NEW_PASSWORD);
    expect(fresh.status).toBe(200);
    expect((await me(sessionCookie(fresh))).status).toBe(200);

    const stored = await prisma.passwordResetToken.findMany({ where: { userId: user.id } });
    expect(stored).toHaveLength(1);
    expect(stored[0].usedAt).toBeInstanceOf(Date);
  });

  it("rejects an expired token", async () => {
    const user = await makeUser();
    const token = await requestToken(user.email);
    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await reset(token);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: "This reset link has expired.", code: "TOKEN_EXPIRED" });
    expect((await login(user.email, OLD_PASSWORD)).status).toBe(200);
  });

  it("rejects unknown and malformed tokens with TOKEN_INVALID", async () => {
    for (const bad of [randomBytes(32).toString("base64url"), "short", "", "x".repeat(200)]) {
      const res = await reset(bad);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ message: "This reset link is invalid.", code: "TOKEN_INVALID" });
    }
    for (const bad of [undefined, 123, "x".repeat(500)]) {
      expect((await reset(bad)).status).toBe(400);
    }
  });

  it("a new request invalidates the earlier link", async () => {
    const user = await makeUser();
    const first = await requestToken(user.email);
    const second = await requestToken(user.email);
    expect(second).not.toBe(first);

    expect((await reset(first)).body.code).toBe("TOKEN_INVALID");
    expect((await reset(second)).status).toBe(200);
  });

  it("rejects weak or mismatched passwords and keeps the token usable", async () => {
    const user = await makeUser();
    const token = await requestToken(user.email);

    for (const weak of ["Short1", "alllowercase1", "ALLUPPERCASE1", "NoNumbersHere"]) {
      const res = await reset(token, weak);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Use a password that meets all the requirements.");
    }
    const mismatch = await reset(token, NEW_PASSWORD, "Different9pass");
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.message).toBe("Passwords do not match");

    expect((await reset(token)).status).toBe(200);
  });

  it("refuses a deactivated account, even with a stored token", async () => {
    const user = await makeUser({ active: false });
    const token = await storeToken(user.id);
    const res = await reset(token);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("TOKEN_INVALID");
    await settle();
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("lets an unverified account reset from the email, which verifies it", async () => {
    const user = await makeUser({ verified: false });
    expect((await login(user.email, OLD_PASSWORD)).body.code).toBe("EMAIL_NOT_VERIFIED");
    const token = await requestToken(user.email);

    expect((await reset(token)).status).toBe(200);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.emailVerifiedAt).toBeInstanceOf(Date);
    expect((await login(user.email, NEW_PASSWORD)).status).toBe(200);
  });

  it("lets a Google-only account set a password, keeping Google sign-in", async () => {
    const googleId = `google-${randomUUID()}`;
    const user = await makeUser({ password: null, googleId });
    const googleSession = sessionCookie(
      await request(app).post("/api/auth/google").send({ credential: googleCredential(googleId, user.email) }),
    );
    expect((await me(googleSession)).status).toBe(200);

    const token = await requestToken(user.email);
    expect((await reset(token)).status).toBe(200);

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.googleId).toBe(googleId);
    expect(after.passwordHash).toEqual(expect.any(String));

    // The session from before the reset stops working; both methods work afterwards.
    expect((await me(googleSession)).status).toBe(401);
    expect((await login(user.email, NEW_PASSWORD)).status).toBe(200);
    const google = await request(app)
      .post("/api/auth/google")
      .send({ credential: googleCredential(googleId, user.email) });
    expect(google.status).toBe(200);
    expect((await me(sessionCookie(google))).status).toBe(200);
  });
});

describe("welcome email on reset", () => {
  it("is sent exactly once when the reset verifies the account, in its language", async () => {
    const user = await makeUser({ verified: false, language: "fr" });
    const token = await requestToken(user.email);
    expect(welcomeEmailsTo(calls(), user.email)).toHaveLength(0);

    expect((await reset(token)).status).toBe(200);
    await vi.waitFor(() => expect(welcomeEmailsTo(calls(), user.email)).toHaveLength(1));
    expect(welcomeEmailsTo(calls(), user.email)[0][1]).toBe("Bienvenue sur NoteSpark");

    // A second reset on the now-verified account sends no other welcome email.
    const second = await requestToken(user.email);
    expect((await reset(second, "Another3pass")).status).toBe(200);
    await vi.waitFor(() => expect(passwordChangedEmailsTo(calls(), user.email)).toHaveLength(2));
    await settle();
    expect(welcomeEmailsTo(calls(), user.email)).toHaveLength(1);
  });

  it("is not sent when the account was already verified", async () => {
    const user = await makeUser();
    const token = await requestToken(user.email);
    expect((await reset(token)).status).toBe(200);
    await vi.waitFor(() => expect(passwordChangedEmailsTo(calls(), user.email)).toHaveLength(1));
    await settle();
    expect(welcomeEmailsTo(calls(), user.email)).toHaveLength(0);
  });

  it("does not block the reset when it cannot be sent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await makeUser({ verified: false });
    const token = await requestToken(user.email);
    sendEmailMock.mockRejectedValue(new Error("SMTP down"));
    expect((await reset(token)).status).toBe(200);
    await vi.waitFor(() => expect(welcomeEmailsTo(calls(), user.email)).toHaveLength(1));
    await settle();
    expect((await login(user.email, NEW_PASSWORD)).status).toBe(200);
  });
});

describe("password changed email", () => {
  it("is sent once after a successful reset, in the account's language", async () => {
    const user = await makeUser({ language: "ar" });
    const token = await requestToken(user.email);
    await settle();
    expect(passwordChangedEmailsTo(calls(), user.email)).toHaveLength(0);

    expect((await reset(token)).status).toBe(200);
    await vi.waitFor(() => expect(passwordChangedEmailsTo(calls(), user.email)).toHaveLength(1));
    const [, subject, html, text] = passwordChangedEmailsTo(calls(), user.email)[0];
    expect(subject).toBe("تم تغيير كلمة مرورك على NoteSpark");
    expect(html).toContain('dir="rtl"');
    const loginUrl = new URL("/login", envConfig.frontendUrl).toString();
    expect(html).toContain(`href="${loginUrl}"`);
    expect(String(text)).toContain(loginUrl);
    expect(String(text)).not.toMatch(/reset-password\?token=/);
    expect(`${html}${text}`).not.toMatch(/\bsupport\b|\bassistance\b|الدعم/i);

    await reset(token);
    await settle();
    expect(passwordChangedEmailsTo(calls(), user.email)).toHaveLength(1);
  });

  it("is not sent when the reset fails", async () => {
    const user = await makeUser();
    const token = await requestToken(user.email);
    await reset(token, "weak");
    await reset(token, NEW_PASSWORD, "Mismatch1x");
    await reset(randomBytes(32).toString("base64url"));
    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await reset(token);
    await settle();
    expect(passwordChangedEmailsTo(calls(), user.email)).toHaveLength(0);
  });

  it("does not break the reset when it cannot be sent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await makeUser();
    const token = await requestToken(user.email);
    sendEmailMock.mockRejectedValue(new Error("SMTP down"));
    expect((await reset(token)).status).toBe(200);
    await settle();
    expect((await login(user.email, NEW_PASSWORD)).status).toBe(200);
  });
});

describe("logging", () => {
  it("never logs tokens, links, passwords or email addresses", async () => {
    const logged: unknown[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => void logged.push(...args));
    }
    const user = await makeUser();
    // Delivery fails, so the error paths run too.
    sendEmailMock.mockRejectedValue(new Error(`SMTP down for ${user.email}`));
    await forgot(user.email);
    await vi.waitFor(() => expect(resetEmailsTo(calls(), user.email)).toHaveLength(1));
    const token = latestResetTokenFor(calls(), user.email);
    expect((await reset(token)).status).toBe(200);
    await settle();

    const output = JSON.stringify(logged);
    expect(logged.length).toBeGreaterThan(0);
    expect(output).not.toContain(token);
    expect(output).not.toContain("reset-password");
    expect(output).not.toContain(user.email);
    expect(output).not.toContain(NEW_PASSWORD);
  });
});
