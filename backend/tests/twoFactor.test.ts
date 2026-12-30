import type { LoginTicket } from "google-auth-library";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { envConfig } from "../src/config/envConfig";
import { googleClient } from "../src/lib/googleClient";
import { prisma } from "../src/lib/prismaClient";
import { TEST_RATE_LIMIT_HEADER } from "../src/middlewares/rateLimitMiddleware";
import { sendEmail } from "../src/services/emailService";
import { sendResetReminders } from "../src/services/twoFactorResetService";
import { twoFactorKeyWarning } from "../src/services/twoFactorService";
import { open } from "../src/utils/secretBox";
import { codeForStep, stepAt } from "../src/utils/totp";
import { settle } from "./emailTestUtils";
import { PASSWORD, call, createFixtures, type TestUser } from "./memberTestUtils";

// Two-factor authentication (TWO_FACTOR.md). Throwaway users; email and Google are mocked.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));
const mail = vi.mocked(sendEmail);

const KEY = "5a".repeat(32);
const DAY = 24 * 60 * 60 * 1000;
const fx = createFixtures("two-factor");
beforeEach(() => {
  mail.mockReset();
  vi.stubEnv("TWO_FACTOR_KEY", KEY);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

type On = TestUser & { secret: string; recovery: string[]; enabledCookie: string };
const cookieOf = (res: request.Response, name: string) => {
  const found = ([] as string[]).concat(res.headers["set-cookie"] ?? []).find((c) => c.startsWith(`${name}=`));
  const value = found?.split(";")[0];
  return value === `${name}=` ? undefined : value;
};
const session = (res: request.Response) => cookieOf(res, "notespark_session");
const challenge = (res: request.Response) => cookieOf(res, "notespark_two_factor") ?? "";
const post = (path: string, body: object = {}, cookie = "") => request(app).post(path).set("Cookie", cookie).send(body);
const login = (user: TestUser, password = PASSWORD) => post("/api/auth/login", { email: user.email, password });
const enter = (cookie: string, code: string) => post("/api/auth/two-factor", { code }, cookie);
const me = (cookie: string) => request(app).get("/api/users/me").set("Cookie", cookie);

// A code that works now: codes work once, so what was used before is forgotten first.
async function freshCode(user: On) {
  await prisma.twoFactor.updateMany({ where: { userId: user.id }, data: { lastUsedStep: null } });
  return codeForStep(user.secret, stepAt(Date.now()));
}
async function wrongCode(user: On) {
  const right = [-2, -1, 0, 1, 2].map((d) => codeForStep(user.secret, stepAt(Date.now()) + d));
  return ["000000", "111111", "222222", "333333", "444444", "555555"].find((c) => !right.includes(c))!;
}
async function turnOn(label: string, options: Parameters<typeof fx.makeUser>[1] = {}): Promise<On> {
  const user = await fx.makeUser(label, options);
  const setup = await call(user).post("/api/users/me/two-factor/setup", { password: PASSWORD });
  expect(setup.status).toBe(200);
  const { secret } = setup.body;
  const res = await call(user).post("/api/users/me/two-factor/enable", { code: codeForStep(secret, stepAt(Date.now())) });
  expect(res.status).toBe(200);
  return { ...user, cookie: session(res)!, enabledCookie: user.cookie, secret, recovery: res.body.recoveryCodes };
}
const mailsTo = (user: TestUser) => mail.mock.calls.filter((c) => c[0] === user.email);
const linkIn = (text: unknown, path: string) => new RegExp(`/${path}\\?token=([A-Za-z0-9_-]{43})`).exec(String(text))?.[1];
const lastToken = (user: TestUser, path: string) => mailsTo(user).map((c) => linkIn(c[3], path)).filter(Boolean).at(-1)!;
const actions = async (user: TestUser) =>
  (await prisma.auditLog.findMany({ where: { userId: user.id }, orderBy: { id: "asc" } })).map((e) => e.action);

describe("turning it on", () => {
  it("needs the password and a working code; the secret is stored encrypted, the codes hashed", async () => {
    const user = await fx.makeUser("setup");
    expect((await post("/api/users/me/two-factor/setup", { password: PASSWORD })).status).toBe(401);
    expect((await call(user).post("/api/users/me/two-factor/setup", { password: "Wrong1pass" })).body.code).toBe("PASSWORD_INCORRECT");
    const setup = await call(user).post("/api/users/me/two-factor/setup", { password: PASSWORD });
    expect(setup.headers["cache-control"]).toBe("no-store");
    const { secret, uri } = setup.body;
    expect(uri).toContain(`secret=${secret}`);

    // Not on yet: logging in works as before.
    expect((await call(user).get("/api/users/me/two-factor")).body).toMatchObject({ enabled: false, recoveryCodesLeft: 0, available: true });
    expect(session(await login(user))).toBeTruthy();
    const far = codeForStep(secret, stepAt(Date.now()) + 5);
    expect((await call(user).post("/api/users/me/two-factor/enable", { code: far })).body.code).toBe("TWO_FACTOR_CODE_INVALID");

    const res = await call(user).post("/api/users/me/two-factor/enable", { code: codeForStep(secret, stepAt(Date.now())) });
    const codes: string[] = res.body.recoveryCodes;
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^([A-Z2-7]{4}-){3}[A-Z2-7]{4}$/);

    const stored = JSON.stringify(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id }, include: { twoFactor: true, recoveryCodes: true } }),
    );
    expect(stored).not.toContain(secret);
    for (const code of codes) expect(stored).not.toMatch(new RegExp(`${code}|${code.replaceAll("-", "")}`));
    const row = await prisma.twoFactor.findUniqueOrThrow({ where: { userId: user.id } });
    expect(open(row.secretEncrypted, user.id, envConfig.twoFactorKey!)).toBe(secret);

    // This device stays logged in, the others don't.
    expect((await me(session(res)!)).body.user.twoFactorEnabled).toBe(true);
    expect((await call(user).get("/api/users/me")).status).toBe(401);
    expect((await call({ ...user, cookie: session(res)! }).post("/api/users/me/two-factor/setup", { password: PASSWORD, code: codes[0] })).status).toBe(409);
    await settle();
    expect(mailsTo(user).some((c) => c[1] === "Two-factor authentication is on")).toBe(true);
    expect(JSON.stringify(mail.mock.calls)).not.toContain(secret);
  });

  it("a setup expires after 15 minutes, and starting again replaces the secret", async () => {
    const user = await fx.makeUser("setup-old");
    const first = (await call(user).post("/api/users/me/two-factor/setup", { password: PASSWORD })).body.secret;
    const second = (await call(user).post("/api/users/me/two-factor/setup", { password: PASSWORD })).body.secret;
    const enable = (secret: string) => call(user).post("/api/users/me/two-factor/enable", { code: codeForStep(secret, stepAt(Date.now())) });
    expect((await enable(first)).status).toBe(400);
    await prisma.twoFactor.update({ where: { userId: user.id }, data: { createdAt: new Date(Date.now() - 16 * 60_000) } });
    expect((await enable(second)).body.code).toBe("TWO_FACTOR_SETUP_EXPIRED");
  });
});

describe("logging in", () => {
  it("the password alone gives no session; the code does", async () => {
    const user = await turnOn("login");
    const first = await login(user);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ twoFactorRequired: true, reset: { state: "none" } });
    expect(session(first)).toBeUndefined();
    const pending = challenge(first);
    // The cookie in between is not a session, even under the session's name.
    const value = pending.split("=")[1];
    expect((await me(`notespark_session=${value}`)).status).toBe(401);
    expect((await enter(`notespark_two_factor=${user.cookie.split("=")[1]}`, await freshCode(user))).status).toBe(401);
    expect((await enter("", await freshCode(user))).body.code).toBe("TWO_FACTOR_SIGN_IN_EXPIRED");

    const done = await enter(pending, ` ${(await freshCode(user)).replace(/(...)/, "$1 ")} `);
    expect(done.status).toBe(200);
    expect(done.body.user).toMatchObject({ id: user.id });
    expect(JSON.stringify(done.body)).not.toMatch(/passwordHash|secret|twoFactor"/);
    expect((await me(session(done)!)).status).toBe(200);
    expect(challenge(done)).toBe("");
  });

  it("accepts a clock 30 seconds off, not 60", async () => {
    const user = await turnOn("drift");
    const pending = challenge(await login(user));
    // Starts early in a step, so the step can't change during the requests.
    const into = Date.now() % 30_000;
    if (into > 25_000) await new Promise((r) => setTimeout(r, 30_100 - into));
    const step = stepAt(Date.now());
    for (const [drift, status] of [[-2, 400], [2, 400], [-1, 200], [1, 200]] as const) {
      await freshCode(user);
      expect((await enter(pending, codeForStep(user.secret, step + drift))).status, `drift ${drift}`).toBe(status);
    }
  }, 20_000);

  it("a code works once, even twice at the same moment", async () => {
    const user = await turnOn("replay");
    const pending = challenge(await login(user));
    const code = await freshCode(user);
    const both = await Promise.all([enter(pending, code), enter(pending, code)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    const again = await enter(pending, code);
    expect(again.body.code).toBe("TWO_FACTOR_CODE_REUSED");
  });

  it("changing the password or turning two-factor off ends a sign-in that was waiting", async () => {
    const user = await turnOn("stale");
    const pending = challenge(await login(user));
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: "changed" } });
    expect((await enter(pending, await freshCode(user))).status).toBe(401);
  });

  it("a password reset doesn't turn it off", async () => {
    const user = await turnOn("pw-reset");
    await post("/api/auth/forgot-password", { email: user.email });
    await settle();
    const token = lastToken(user, "reset-password");
    expect((await post("/api/auth/reset-password", { token, password: "Another1pass", confirmPassword: "Another1pass" })).status).toBe(200);
    expect((await login(user, "Another1pass")).body.twoFactorRequired).toBe(true);
  });

  it("changing the password keeps this device logged in", async () => {
    const user = await turnOn("pw-change");
    const res = await call(user).post("/api/users/me/password", { currentPassword: PASSWORD, newPassword: "Another1pass" });
    expect((await me(session(res)!)).status).toBe(200);
  });

  it("accounts without it log in as before, with the same session tokens", async () => {
    const user = await fx.makeUser("without");
    const res = await login(user);
    expect(res.body.user.id).toBe(user.id);
    expect((await me(session(res)!)).body.user.twoFactorEnabled).toBe(false);
    expect((await me(user.cookie)).status).toBe(200);
  });
});

describe("wrong codes", () => {
  it("5 lock for 15 minutes; a recovery code still works", async () => {
    const user = await turnOn("lock");
    const pending = challenge(await login(user));
    for (let i = 0; i < 5; i++) expect((await enter(pending, await wrongCode(user))).body.code).toBe("TWO_FACTOR_CODE_INVALID");
    const locked = await enter(pending, await freshCode(user));
    expect(locked.status).toBe(429);
    expect(locked.body).toMatchObject({ code: "TWO_FACTOR_LOCKED", lockedUntil: expect.any(String) });
    // A new login doesn't help.
    expect((await enter(challenge(await login(user)), await freshCode(user))).status).toBe(429);
    expect((await enter(pending, user.recovery[0])).status).toBe(200);

    for (let i = 0; i < 5; i++) await enter(pending, "AAAA-AAAA-AAAA-AAAA");
    expect((await enter(pending, await freshCode(user))).status).toBe(429);
    await prisma.twoFactor.update({ where: { userId: user.id }, data: { lockedUntil: new Date(Date.now() - 1) } });
    expect((await enter(pending, await freshCode(user))).status).toBe(200);
  });

  it("at most 20 a day, counted together with Settings", async () => {
    const user = await turnOn("daily");
    const pending = challenge(await login(user));
    await prisma.twoFactor.update({ where: { userId: user.id }, data: { dailyFailedAttempts: 19, dailyWindowStart: new Date() } });
    const body = { password: PASSWORD, code: await wrongCode(user) };
    expect((await call(user).post("/api/users/me/two-factor/disable", body)).status).toBe(400);
    expect((await enter(pending, await freshCode(user))).status).toBe(429);
    await prisma.twoFactor.update({ where: { userId: user.id }, data: { dailyWindowStart: new Date(Date.now() - DAY - 1000) } });
    expect((await enter(pending, await freshCode(user))).status).toBe(200);
  });

  it("the second step is limited per address too", async () => {
    const attempt = () => request(app).post("/api/auth/two-factor").set(TEST_RATE_LIMIT_HEADER, "on").send({ code: "1" });
    for (let i = 0; i < 20; i++) expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(429);
  });
});

describe("recovery codes", () => {
  it("each works once, typed any way, and only for its own account", async () => {
    const user = await turnOn("recovery");
    const other = await turnOn("recovery-other");
    const pending = challenge(await login(user));
    expect((await enter(pending, other.recovery[0])).status).toBe(400);
    const both = await Promise.all([enter(pending, user.recovery[0]), enter(pending, user.recovery[0])]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    expect((await enter(pending, user.recovery[1].toLowerCase().replaceAll("-", " "))).status).toBe(200);
    expect((await call(user).get("/api/users/me/two-factor")).body.recoveryCodesLeft).toBe(8);
    await settle();
    expect(mailsTo(user).filter((c) => c[1] === "A recovery code was used")).toHaveLength(2);
  });

  it("new ones replace all the old ones", async () => {
    const user = await turnOn("regenerate");
    const path = "/api/users/me/two-factor/recovery-codes";
    expect((await call(user).post(path, { password: PASSWORD })).body.code).toBe("TWO_FACTOR_CODE_REQUIRED");
    const res = await call(user).post(path, { password: PASSWORD, code: await freshCode(user) });
    expect(res.body.recoveryCodes).toHaveLength(10);
    const pending = challenge(await login(user));
    expect((await enter(pending, user.recovery[3])).status).toBe(400);
    expect((await enter(pending, res.body.recoveryCodes[3])).status).toBe(200);
  });
});

describe("turning it off", () => {
  it("needs the password and a code, removes everything and ends other sessions", async () => {
    const user = await turnOn("off");
    const second = session(await enter(challenge(await login(user)), await freshCode(user)))!;
    const path = "/api/users/me/two-factor/disable";
    expect((await call(user).post(path, { password: "Wrong1pass", code: user.recovery[0] })).body.code).toBe("PASSWORD_INCORRECT");
    // The wrong password didn't use the recovery code up.
    const res = await call(user).post(path, { password: PASSWORD, code: user.recovery[0] });
    expect(res.status).toBe(204);
    expect((await me(session(res)!)).status).toBe(200);
    expect((await me(second)).status).toBe(401);
    expect(await prisma.twoFactor.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.twoFactorRecoveryCode.count({ where: { userId: user.id } })).toBe(0);
    expect((await login(user)).body.user.id).toBe(user.id);
    expect(await actions(user)).toEqual(["TWO_FACTOR_ENABLED", "RECOVERY_CODE_USED", "TWO_FACTOR_DISABLED"]);
  });
});

describe("a missing or different key", () => {
  it("never lets anyone in without a code; recovery codes still work", async () => {
    const user = await turnOn("key");
    const plain = await fx.makeUser("key-none");
    for (const key of ["", "77".repeat(32)]) {
      vi.stubEnv("TWO_FACTOR_KEY", key);
      const first = await login(user);
      expect(first.body.twoFactorRequired).toBe(true);
      expect(session(first)).toBeUndefined();
      expect((await enter(challenge(first), await freshCode(user))).body.code).toBe("TWO_FACTOR_UNAVAILABLE");
      expect((await enter(challenge(first), user.recovery[key ? 0 : 1])).status).toBe(200);
    }
    vi.stubEnv("TWO_FACTOR_KEY", "");
    expect((await call(plain).post("/api/users/me/two-factor/setup", { password: PASSWORD })).status).toBe(503);
    expect((await call(plain).get("/api/users/me/two-factor")).body.available).toBe(false);
    // Not a wrong code: nothing was counted.
    expect((await prisma.twoFactor.findUniqueOrThrow({ where: { userId: user.id } })).dailyFailedAttempts).toBe(0);
  });

  it("the startup warning says which, never the key", async () => {
    await turnOn("key-warning");
    expect(await twoFactorKeyWarning()).toBeNull();
    vi.stubEnv("TWO_FACTOR_KEY", "");
    expect(await twoFactorKeyWarning()).toContain("missing");
    vi.stubEnv("TWO_FACTOR_KEY", "77".repeat(32));
    const text = await twoFactorKeyWarning();
    expect(text).toContain("not the key");
    expect(text).not.toContain("77");
  });
});

describe("Google and reactivation", () => {
  function google(tokens: Record<string, object>) {
    vi.stubEnv("GOOGLE_CLIENT_ID", "test-client");
    vi.spyOn(googleClient, "verifyIdToken").mockImplementation((async ({ idToken }: { idToken: string }) => {
      if (!tokens[idToken]) throw new Error("bad token");
      return { getPayload: () => ({ email_verified: true, iat: Math.floor(Date.now() / 1000), ...tokens[idToken] }) } as LoginTicket;
    }) as never);
  }

  it("a linked Google account needs the code too, also to turn it off", async () => {
    const user = await turnOn("google");
    const sub = `g-${user.id}`;
    google({ mine: { sub, email: user.email } });
    await prisma.user.update({ where: { id: user.id }, data: { googleId: sub, passwordHash: null } });
    const first = await post("/api/auth/google", { credential: "mine" });
    expect(first.body.twoFactorRequired).toBe(true);
    expect(session(first)).toBeUndefined();
    const done = await enter(challenge(first), await freshCode(user));
    const cookie = session(done)!;
    expect((await me(cookie)).status).toBe(200);
    const off = (body: object) => post("/api/users/me/two-factor/disable", body, cookie);
    expect((await off({ credential: "mine" })).body.code).toBe("TWO_FACTOR_CODE_REQUIRED");
    expect((await off({ credential: "mine", code: await freshCode(user) })).status).toBe(204);
    expect((await post("/api/auth/google", { credential: "mine" })).body.user.id).toBe(user.id);
  });

  it("Google is linked to an account with the same address only after the code", async () => {
    const user = await turnOn("google-link");
    google({ mine: { sub: `l-${user.id}`, email: user.email, picture: "https://example.test/p.png" } });
    const row = () => prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const first = await post("/api/auth/google", { credential: "mine" });
    expect(first.body.twoFactorRequired).toBe(true);
    expect((await enter(challenge(first), await wrongCode(user))).status).toBe(400);
    expect((await row()).googleId).toBeNull();
    expect((await enter(challenge(first), await freshCode(user))).status).toBe(200);
    expect(await row()).toMatchObject({ googleId: `l-${user.id}`, avatarUrl: "https://example.test/p.png" });
    expect(await actions(user)).toContain("GOOGLE_LINKED");
  });

  it("a deactivated account comes back only after the code, with the password or Google", async () => {
    const user = await turnOn("reactivate");
    google({ mine: { sub: `r-${user.id}`, email: user.email } });
    const deactivate = () => prisma.user.update({ where: { id: user.id }, data: { isActive: false, deactivatedBy: "user" } });
    const active = async () => (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).isActive;
    for (const [path, body] of [
      ["/api/auth/reactivate", { email: user.email, password: PASSWORD }],
      ["/api/auth/google/reactivate", { credential: "mine" }],
    ] as const) {
      await deactivate();
      expect((await login(user)).body.code).toBe("ACCOUNT_DEACTIVATED");
      const first = await post(path, body);
      expect(first.body.twoFactorRequired).toBe(true);
      expect(await active()).toBe(false);
      expect((await enter(challenge(first), await wrongCode(user))).status).toBe(400);
      expect(await active()).toBe(false);
      const done = await enter(challenge(first), await freshCode(user));
      expect(done.body.reactivated).toBe(true);
      expect(await active()).toBe(true);
      expect((await me(session(done)!)).status).toBe(200);
    }
    // Deactivated by an administrator meanwhile: refused.
    await deactivate();
    const pending = challenge(await post("/api/auth/reactivate", { email: user.email, password: PASSWORD }));
    await prisma.user.update({ where: { id: user.id }, data: { deactivatedBy: "admin" } });
    expect((await enter(pending, await freshCode(user))).status).toBe(401);
    expect(await active()).toBe(false);
  });
});

describe("the 7-day reset", () => {
  const ask = (cookie: string) => post("/api/auth/two-factor/reset/request", {}, cookie);
  const start = (token: string) => post("/api/auth/two-factor/reset/start", { token });
  const cancel = (token: string) => post("/api/auth/two-factor/reset/cancel", { token });
  const complete = (cookie: string) => post("/api/auth/two-factor/reset/complete", {}, cookie);
  const row = (user: TestUser) => prisma.twoFactorReset.findUniqueOrThrow({ where: { userId: user.id } });
  // Time passes: every date moves back.
  async function skip(user: TestUser, ms: number) {
    const now = await row(user);
    const dates = ["linkExpiresAt", "linksWindowStart", "lastLinkSentAt", "startedAt", "availableAt", "halfwayReminderSentAt", "finalReminderSentAt"] as const;
    const data = Object.fromEntries(dates.map((key) => [key, now[key] && new Date(now[key].getTime() - ms)]));
    await prisma.twoFactorReset.update({ where: { userId: user.id }, data });
  }
  async function started(label: string, options: Parameters<typeof fx.makeUser>[1] = {}) {
    const user = await turnOn(label, options);
    const pending = challenge(await login(user));
    expect((await ask(pending)).body).toEqual({ sent: true, reset: { state: "none" } });
    const token = lastToken(user, "two-factor-reset");
    const res = await start(token);
    expect(res.status).toBe(200);
    await settle();
    return { user, pending, token };
  }

  it("the whole way: email, 7 days, two reminders, then the next login turns it off", async () => {
    const { user, pending, token } = await started("reset");
    const { availableAt } = await row(user);
    expect(Math.abs(availableAt!.getTime() - Date.now() - 7 * DAY)).toBeLessThan(10_000);
    expect((await start(token)).body.code).toBe("TOKEN_INVALID");
    expect((await login(user)).body.reset).toEqual({ state: "waiting", availableAt: availableAt!.toISOString() });
    expect((await complete(pending)).body.code).toBe("TWO_FACTOR_RESET_NOT_READY");

    const subjects = () => mailsTo(user).map((c) => c[1]);
    await sendResetReminders([user.id]);
    const before = subjects().length;
    await skip(user, 3.6 * DAY);
    await sendResetReminders([user.id]);
    await sendResetReminders([user.id]);
    expect(subjects().slice(before)).toEqual(["Reminder: your two-factor reset is running"]);
    await skip(user, 2.4 * DAY);
    await sendResetReminders([user.id]);
    await sendResetReminders([user.id]);
    expect(subjects().slice(before + 1)).toEqual(["Last reminder: two-factor authentication can be turned off tomorrow"]);
    const cancelLinks = mailsTo(user).map((c) => linkIn(c[3], "two-factor-cancel")).filter(Boolean);
    expect(new Set(cancelLinks).size).toBe(3);

    expect((await complete(pending)).status).toBe(409);
    await skip(user, 1.01 * DAY);
    const back = await login(user);
    expect(back.body.reset.state).toBe("ready");
    // Without the password step it's worth nothing.
    expect((await complete("")).status).toBe(401);
    const done = await complete(challenge(back));
    expect(done.status).toBe(200);
    expect((await me(session(done)!)).body.user.twoFactorEnabled).toBe(false);
    expect((await me(user.cookie)).status).toBe(401);
    expect((await login(user)).body.user.id).toBe(user.id);
    await settle();
    expect(subjects().at(-1)).toBe("Two-factor authentication is off");
    expect(await actions(user)).toEqual(["TWO_FACTOR_ENABLED", "TWO_FACTOR_RESET_STARTED", "TWO_FACTOR_RESET"]);
  });

  it("if reminders can't be sent it takes longer, never shorter", async () => {
    const { user, pending } = await started("reset-mail-down");
    vi.spyOn(console, "error").mockImplementation(() => {});
    mail.mockRejectedValue(new Error("smtp down"));
    await skip(user, 8 * DAY);
    const links = (await row(user)).cancelTokenHashes.length;
    await sendResetReminders([user.id]);
    expect(await row(user)).toMatchObject({ halfwayReminderSentAt: null, finalReminderSentAt: null });
    expect((await row(user)).cancelTokenHashes).toHaveLength(links);
    expect((await complete(pending)).status).toBe(409);
    mail.mockReset();
    await sendResetReminders([user.id]);
    expect((await complete(pending)).status).toBe(409);
    await skip(user, 1.01 * DAY);
    expect((await complete(pending)).status).toBe(200);
  });

  it("every emailed link cancels it without a login, once", async () => {
    for (const which of [0, 1, 2]) {
      const { user, pending } = await started(`cancel-${which}`);
      for (const days of [3.6, 2.4]) {
        await skip(user, days * DAY);
        await sendResetReminders([user.id]);
      }
      const tokens = mailsTo(user).map((c) => linkIn(c[3], "two-factor-cancel")).filter(Boolean) as string[];
      expect(tokens).toHaveLength(3);
      expect((await cancel(tokens[which])).body).toEqual({ cancelled: true });
      for (const token of tokens) expect((await cancel(token)).status).toBe(400);
      await skip(user, 2 * DAY);
      expect((await complete(pending)).status).toBe(409);
      expect((await login(user)).body).toEqual({ twoFactorRequired: true, reset: { state: "none" } });
    }
  }, 20_000);

  it("a login with a code cancels it, and so does Settings", async () => {
    const { user, pending } = await started("cancel-code");
    expect((await enter(pending, await freshCode(user))).status).toBe(200);
    expect((await row(user)).startedAt).toBeNull();
    const again = await started("cancel-settings");
    expect((await call(again.user).get("/api/users/me/two-factor")).body.reset.state).toBe("waiting");
    expect((await call(again.user).post("/api/users/me/two-factor/cancel-reset")).status).toBe(204);
    expect((await call(again.user).get("/api/users/me/two-factor")).body.reset).toEqual({ state: "none" });
  });

  it("emails: 5 minutes apart and 3 a day, also after cancelling", async () => {
    const user = await turnOn("limit");
    const pending = challenge(await login(user));
    const count = () => mailsTo(user).filter((c) => linkIn(c[3], "two-factor-reset")).length;
    const both = await Promise.all([ask(pending), ask(pending)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 429]);
    expect((await ask(pending)).body.code).toBe("TWO_FACTOR_RESET_LIMIT");
    await skip(user, 6 * 60_000);
    const oldLink = lastToken(user, "two-factor-reset");
    expect((await ask(pending)).status).toBe(200);
    expect((await start(oldLink)).status).toBe(400);
    expect((await start(lastToken(user, "two-factor-reset"))).status).toBe(200);
    await settle();
    await cancel(lastToken(user, "two-factor-cancel"));
    await skip(user, 6 * 60_000);
    expect((await ask(pending)).status).toBe(200);
    await skip(user, 6 * 60_000);
    expect((await ask(pending)).status).toBe(429);
    expect(count()).toBe(3);
    await skip(user, DAY);
    expect((await ask(pending)).status).toBe(200);
  });

  it("asking again while it runs sends nothing and keeps the date", async () => {
    const { user, pending } = await started("again");
    await skip(user, 2 * DAY);
    const { availableAt } = await row(user);
    const sent = mailsTo(user).length;
    for (let i = 0; i < 4; i++) {
      expect((await ask(pending)).body).toEqual({ sent: false, reset: { state: "waiting", availableAt: availableAt!.toISOString() } });
    }
    expect(mailsTo(user)).toHaveLength(sent);
    expect((await row(user)).availableAt).toEqual(availableAt);
  });

  it("the first link expires after an hour; a finished wait must be used within 7 days", async () => {
    const user = await turnOn("expiry");
    const pending = challenge(await login(user));
    await ask(pending);
    await skip(user, 61 * 60_000);
    expect((await start(lastToken(user, "two-factor-reset"))).status).toBe(400);
    const late = await started("too-late");
    await skip(late.user, 6 * DAY);
    await sendResetReminders([late.user.id]);
    await skip(late.user, 8.1 * DAY);
    expect((await complete(late.pending)).status).toBe(409);
    expect((await ask(late.pending)).body.sent).toBe(true);
  });

  it("needs the first sign-in step, and says so if the email fails", async () => {
    expect((await ask("")).status).toBe(401);
    const user = await turnOn("mail-fails");
    vi.spyOn(console, "error").mockImplementation(() => {});
    mail.mockRejectedValue(new Error("smtp down"));
    expect((await ask(challenge(await login(user)))).body.code).toBe("EMAIL_FAILED");
  });
});

describe("export and deletion", () => {
  it("both need a code; the export never holds the secret; deletion removes everything", async () => {
    const user = await turnOn("delete");
    await enter(challenge(await login(user)), user.recovery[0]);
    const body = { password: PASSWORD };
    for (const [path, extra] of [["export", {}], ["delete", { confirm: "DELETE" }]] as const) {
      expect((await call(user).post(`/api/users/me/${path}`, { ...body, ...extra })).body.code).toBe("TWO_FACTOR_CODE_REQUIRED");
      expect((await call(user).post(`/api/users/me/${path}`, { ...body, ...extra, code: await wrongCode(user) })).body.code).toBe("TWO_FACTOR_CODE_INVALID");
    }
    const exported = await call(user).post("/api/users/me/export", { ...body, code: await freshCode(user) });
    expect(exported.status).toBe(200);
    expect(JSON.parse(exported.text).profile.twoFactor).toEqual({ enabled: true, enabledAt: expect.any(String), recoveryCodesLeft: 9 });
    const stored = await prisma.twoFactor.findUniqueOrThrow({ where: { userId: user.id } });
    for (const hidden of [user.secret, stored.secretEncrypted, "codeHash", ...user.recovery]) expect(exported.text).not.toContain(hidden);

    await prisma.twoFactorReset.create({ data: { userId: user.id, linksSent: 1 } });
    const code = await freshCode(user);
    expect((await call(user).post("/api/users/me/delete", { ...body, confirm: "delete", code })).status).toBe(400);
    expect((await call(user).post("/api/users/me/delete", { ...body, confirm: "DELETE", code })).status).toBe(204);
    const where = { where: { userId: user.id } };
    expect([await prisma.twoFactor.count(where), await prisma.twoFactorRecoveryCode.count(where), await prisma.twoFactorReset.count(where)]).toEqual([0, 0, 0]);
  });

  it("a blocked deletion doesn't use the recovery code up", async () => {
    const user = await turnOn("blocked");
    const mate = await fx.makeUser("blocked-mate");
    const ws = await fx.makeWorkspace(user.id);
    await fx.addMember(ws.id, mate.id);
    const res = await call(user).post("/api/users/me/delete", { password: PASSWORD, confirm: "DELETE", code: user.recovery[0] });
    expect(res.body.code).toBe("OWNERSHIP_TRANSFER_REQUIRED");
    expect((await call(user).get("/api/users/me/two-factor")).body.recoveryCodesLeft).toBe(10);
  });
});
