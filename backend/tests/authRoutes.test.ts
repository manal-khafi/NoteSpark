import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { sendEmail } from "../src/services/emailService";
import { latestTokenFor } from "./emailTestUtils";

vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));
const sendEmailMock = vi.mocked(sendEmail);

beforeEach(() => {
  sendEmailMock.mockReset();
});

// Runs against the development database. Every test user gets a unique email,
// and afterAll deletes only those users and their Personal workspaces.
const createdEmails: string[] = [];
const PASSWORD = "Bright1dea";

function uniqueEmail() {
  const email = `auth-test-${randomUUID()}@notespark.test`;
  createdEmails.push(email);
  return email;
}

function registerBody(email: string, overrides: Record<string, unknown> = {}) {
  return {
    firstName: "Test",
    lastName: "User",
    email,
    password: PASSWORD,
    confirmPassword: PASSWORD,
    ...overrides,
  };
}

function sessionCookie(res: request.Response): string {
  const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
  const cookie = cookies.find((c) => c.startsWith("notespark_session="));
  if (!cookie) throw new Error("No session cookie was set");
  return cookie;
}

// Registers, verifies the email through the link that was "sent", then logs in.
async function registerUser(email = uniqueEmail()) {
  const registered = await request(app).post("/api/auth/register").send(registerBody(email));
  expect(registered.status).toBe(201);
  const token = latestTokenFor(sendEmailMock.mock.calls, email);
  expect((await request(app).post("/api/auth/verify-email").send({ token })).status).toBe(200);
  const res = await request(app).post("/api/auth/login").send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { email, res, cookie: sessionCookie(res).split(";")[0] };
}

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

describe("POST /api/auth/register", () => {
  it("creates the user, a Personal workspace and an owner membership in one go", async () => {
    const email = uniqueEmail();
    const res = await request(app)
      .post("/api/auth/register")
      .send(registerBody(`  ${email.toUpperCase()} `));

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ requiresVerification: true, email });

    const user = await prisma.user.findUniqueOrThrow({
      where: { email },
      include: { memberships: { include: { workspace: true } } },
    });
    expect(user.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(user.memberships).toHaveLength(1);
    expect(user.memberships[0]).toMatchObject({ role: "admin", isOwner: true });
    expect(user.memberships[0].workspace).toMatchObject({ name: "Personal", type: "personal" });
  });

  it("rejects a duplicate email, whatever its case", async () => {
    const { email } = await registerUser();
    const res = await request(app)
      .post("/api/auth/register")
      .send(registerBody(email.toUpperCase()));

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ message: "An account with this email already exists." });
    expect(await prisma.user.count({ where: { email } })).toBe(1);
  });

  it.each([
    ["too short", "Ab1"],
    ["no uppercase letter", "bright1dea"],
    ["no lowercase letter", "BRIGHT1DEA"],
    ["no number", "Brightidea"],
  ])("rejects a weak password (%s)", async (_case, password) => {
    const email = uniqueEmail();
    const res = await request(app)
      .post("/api/auth/register")
      .send(registerBody(email, { password, confirmPassword: password }));

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: "Use a password that meets all the requirements." });
    expect(await prisma.user.count({ where: { email } })).toBe(0);
  });

  it("rejects passwords that do not match and invalid emails", async () => {
    const mismatch = await request(app)
      .post("/api/auth/register")
      .send(registerBody(uniqueEmail(), { confirmPassword: "Different1" }));
    expect(mismatch.status).toBe(400);
    expect(mismatch.body).toEqual({ message: "Passwords do not match" });

    const badEmail = await request(app)
      .post("/api/auth/register")
      .send(registerBody("not-an-email"));
    expect(badEmail.status).toBe(400);
    expect(badEmail.body).toEqual({ message: "Enter a valid email address." });

    const noLastName = await request(app)
      .post("/api/auth/register")
      .send(registerBody(uniqueEmail(), { lastName: "  " }));
    expect(noLastName.status).toBe(400);
    expect(noLastName.body).toEqual({ message: "Enter your last name." });
  });
});

describe("POST /api/auth/login", () => {
  it("logs in with the right password and sets the session cookie", async () => {
    const { email } = await registerUser();
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: email.toUpperCase(), password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(email);
    expect(res.body.user).not.toHaveProperty("passwordHash");
    expect(res.body.user.emailVerifiedAt).toEqual(expect.any(String));
    const cookie = sessionCookie(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it("gives the same error for a wrong password and an unknown email", async () => {
    const { email } = await registerUser();
    const wrongPassword = await request(app)
      .post("/api/auth/login")
      .send({ email, password: "Wrong1password" });
    const unknownEmail = await request(app)
      .post("/api/auth/login")
      .send({ email: `nobody-${randomUUID()}@notespark.test`, password: PASSWORD });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
    expect(wrongPassword.headers["set-cookie"]).toBeUndefined();
  });

  it("does not let inactive users log in or keep using their session", async () => {
    const { email, cookie } = await registerUser();
    await prisma.user.update({ where: { email }, data: { isActive: false } });

    const login = await request(app).post("/api/auth/login").send({ email, password: PASSWORD });
    expect(login.status).toBe(403);
    expect(login.headers["set-cookie"]).toBeUndefined();

    const me = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(401);
  });
});

describe("GET /api/auth/me", () => {
  it("requires the session cookie", async () => {
    const missing = await request(app).get("/api/auth/me");
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({ message: "Please log in to continue." });

    const forged = await request(app)
      .get("/api/auth/me")
      .set("Cookie", "notespark_session=not-a-real-token");
    expect(forged.status).toBe(401);
  });

  it("returns the user and their workspaces with their role", async () => {
    const { email, cookie } = await registerUser();
    const res = await request(app).get("/api/auth/me").set("Cookie", cookie);

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(email);
    expect(res.body.user).not.toHaveProperty("passwordHash");
    expect(res.body.workspaces).toEqual([
      expect.objectContaining({ name: "Personal", type: "personal", role: "admin", isOwner: true }),
    ]);
  });
});

describe("POST /api/auth/logout", () => {
  it("clears the session cookie", async () => {
    const { cookie } = await registerUser();
    const res = await request(app).post("/api/auth/logout").set("Cookie", cookie);

    expect(res.status).toBe(204);
    const cleared = sessionCookie(res);
    expect(cleared).toMatch(/^notespark_session=;/);
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(cleared).toMatch(/HttpOnly/i);
  });
});

describe("errors", () => {
  it("returns JSON { message } without internals for bad input and unknown routes", async () => {
    const badJson = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send("{ not json");
    expect(badJson.status).toBe(400);
    expect(badJson.body).toEqual({ message: "Invalid request." });

    const unknown = await request(app).get("/api/does-not-exist");
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ message: "Not found." });
  });

  it("keeps /api/health working", async () => {
    const res = await request(app).get("/api/health");
    expect(res.body).toEqual({ status: "ok" });
  });
});
