import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { strictestAiLevel } from "../src/services/aiLevelService";
import { resetAiStatusCache } from "../src/services/aiService";
import { AI_LEVELS, type AiLevel } from "../src/types/aiTypes";
import { call, createFixtures, type TestUser } from "./memberTestUtils";

// AI privacy controls: the user's, the workspace's and the author's level. The AI service is
// always a stubbed fetch, so what would have been sent can be checked.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("ai-level");
beforeEach(() => resetAiStatusCache());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

const setUser = (user: TestUser, aiLevel: AiLevel) => prisma.user.update({ where: { id: user.id }, data: { aiLevel } });
const setWorkspace = (id: number, aiLevel: AiLevel) => prisma.workspace.update({ where: { id }, data: { aiLevel } });

function mockAi() {
  const body = { bullets: ["One"], takeaways: [], tasks: [], meta: { provider: "heuristic", model: null, fallbackUsed: false, language: "en" } };
  const mock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body });
  vi.stubGlobal("fetch", mock);
  return mock;
}
const sentAllowExternal = (mock: ReturnType<typeof mockAi>) => JSON.parse(mock.mock.calls[0][1].body).allowExternal;

// A team note by `author`, which the workspace admin can edit too.
async function setup() {
  const admin = await fx.makeUser("admin");
  const author = await fx.makeUser("author", { firstName: "Hidden" });
  const mate = await fx.makeUser("mate");
  const stranger = await fx.makeUser("stranger");
  const ws = await fx.makeWorkspace(admin.id);
  await fx.addMember(ws.id, author.id);
  await fx.addMember(ws.id, mate.id);
  const team = await prisma.team.create({ data: { workspaceId: ws.id, name: "Team" } });
  await prisma.teamMember.createMany({ data: [author, mate].map((u) => ({ teamId: team.id, userId: u.id })) });
  const note = await prisma.note.create({
    data: { userId: author.id, workspaceId: ws.id, teamId: team.id, visibility: "team", title: "T", rawContent: "Some notes." },
  });
  const base = `/api/workspaces/${ws.id}`;
  return { admin, author, mate, stranger, ws, note, base, path: `${base}/notes/${note.id}` };
}

describe("strictestAiLevel", () => {
  it("is the strictest of the three for every combination, and names the caller before the author", () => {
    for (const you of AI_LEVELS)
      for (const workspace of AI_LEVELS)
        for (const author of AI_LEVELS) {
          const all = [you, workspace, author];
          const level = AI_LEVELS.find((l) => all.includes(l))!;
          const limitedBy = level === "external" ? null : you === level ? "you" : workspace === level ? "workspace" : "author";
          expect(strictestAiLevel({ you, workspace, author })).toEqual({ level, limitedBy });
        }
  });

  it("refuses a missing or unknown value, wherever it is, instead of using external", () => {
    for (const bad of [undefined, null, "", "on", "EXTERNAL", 2]) {
      for (const levels of [
        { you: bad, workspace: "external", author: "external" },
        { you: "external", workspace: bad, author: "external" },
        { you: "external", workspace: "external", author: bad },
        { you: "off", workspace: bad },
      ]) {
        expect(() => strictestAiLevel(levels)).toThrow(expect.objectContaining({ status: 503, code: "AI_LEVEL_UNAVAILABLE" }));
      }
    }
  });
});

describe("structure follows the level in effect", () => {
  it("external: allowed only with the person's consent", async () => {
    const { author, path } = await setup();
    for (const allowExternal of [true, false]) {
      const mock = mockAi();
      expect((await call(author).post(`${path}/structure`, { allowExternal })).status).toBe(200);
      expect(sentAllowExternal(mock)).toBe(allowExternal);
    }
  });

  it("local, set by the user, the workspace or the author: allowExternal is forced to false", async () => {
    const { admin, author, ws, path } = await setup();
    const reset = () => Promise.all([setUser(admin, "external"), setUser(author, "external"), setWorkspace(ws.id, "external")]);
    for (const limit of [() => setUser(admin, "local"), () => setWorkspace(ws.id, "local"), () => setUser(author, "local")]) {
      await reset();
      await limit();
      const mock = mockAi();
      expect((await call(admin).post(`${path}/structure`, { allowExternal: true })).status).toBe(200);
      expect(sentAllowExternal(mock)).toBe(false);
    }
  });

  it("off, set by any of them: 403 AI_OFF and nothing is sent", async () => {
    const { admin, author, ws, path } = await setup();
    const reset = () => Promise.all([setUser(admin, "external"), setUser(author, "external"), setWorkspace(ws.id, "external")]);
    const cases = [
      [() => setUser(admin, "off"), "you"],
      [() => setWorkspace(ws.id, "off"), "workspace"],
      [() => setUser(author, "off"), "author"],
    ] as const;
    for (const [limit, limitedBy] of cases) {
      await reset();
      await limit();
      const mock = mockAi();
      const res = await call(admin).post(`${path}/structure`, { allowExternal: true });
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ code: "AI_OFF", message: "AI is turned off for this note.", limitedBy });
      expect(mock).not.toHaveBeenCalled();
    }
  });

  it("a level that can't be read: 503, nothing is sent", async () => {
    const { author, path } = await setup();
    const broken = [
      () => vi.spyOn(prisma.workspace, "findUnique").mockRejectedValue(new Error("SECRET database detail")),
      () => vi.spyOn(prisma.workspace, "findUnique").mockResolvedValue(null),
      () => vi.spyOn(prisma.workspace, "findUnique").mockResolvedValue({ aiLevel: "everything" } as never),
    ];
    for (const breakIt of broken) {
      const spy = breakIt();
      const mock = mockAi();
      const results = [await call(author).post(`${path}/structure`, { allowExternal: true }), await call(author).get(`${path}/ai-level`)];
      expect(spy).toHaveBeenCalled();
      for (const res of results) {
        expect(res.status).toBe(503);
        expect(res.body.code).toBe("AI_LEVEL_UNAVAILABLE");
        expect(JSON.stringify(res.body)).not.toMatch(/SECRET|external/);
      }
      expect(mock).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });

  it("suggestions already previewed can still be applied after AI is turned off", async () => {
    const { author, note, path } = await setup();
    await setUser(author, "off");
    const mock = mockAi();
    const res = await call(author).post(`${path}/structure/apply`, { mode: "append", expectedUpdatedAt: note.updatedAt.toISOString(), bullets: ["Kept"] });
    expect(res.status).toBe(200);
    expect(mock).not.toHaveBeenCalled();
  });
});

describe("GET ai-level", () => {
  it("says the level and whose setting decided, and nothing else about the author", async () => {
    const { admin, author, ws, base, path } = await setup();
    expect((await call(admin).get(`${path}/ai-level`)).body).toEqual({ level: "external", limitedBy: null });
    await setUser(author, "local");
    expect((await call(admin).get(`${path}/ai-level`)).body).toEqual({ level: "local", limitedBy: "author" });
    // For the author it is their own setting.
    expect((await call(author).get(`${path}/ai-level`)).body).toEqual({ level: "local", limitedBy: "you" });
    // When the caller's or the workspace's setting explains it, the author isn't mentioned.
    await setWorkspace(ws.id, "local");
    expect((await call(admin).get(`${path}/ai-level`)).body).toEqual({ level: "local", limitedBy: "workspace" });
    await setWorkspace(ws.id, "off");
    expect((await call(admin).get(`${path}/ai-level`)).body).toEqual({ level: "off", limitedBy: "workspace" });
    // A note that isn't saved yet: no author but the caller.
    expect((await call(admin).get(`${base}/ai-level`)).body).toEqual({ level: "off", limitedBy: "workspace" });
  });

  it("needs a session, membership and the right to edit the note", async () => {
    const { mate, stranger, base, path } = await setup();
    expect((await request(app).get(`${path}/ai-level`)).status).toBe(401);
    expect((await call(stranger).get(`${path}/ai-level`)).status).toBe(404);
    expect((await call(stranger).get(`${base}/ai-level`)).status).toBe(404);
    // Can read the team note but not edit it.
    expect((await call(mate).get(`${path}/ai-level`)).status).toBe(403);
    expect((await call(mate).get(`${base}/notes/999999999/ai-level`)).status).toBe(404);
  });
});

describe("changing the levels", () => {
  it("a user changes only their own, and it starts as external", async () => {
    const user = await fx.makeUser("own");
    const other = await fx.makeUser("other");
    expect((await call(user).get("/api/users/me")).body.user.aiLevel).toBe("external");
    const res = await call(user).patch("/api/users/me", { aiLevel: "local" });
    expect(res.status).toBe(200);
    expect(res.body.user.aiLevel).toBe("local");
    expect((await call(other).get("/api/users/me")).body.user.aiLevel).toBe("external");
    for (const aiLevel of ["on", null, true, ""]) expect((await call(user).patch("/api/users/me", { aiLevel })).status).toBe(400);
    expect((await call(user).get("/api/users/me")).body.user.aiLevel).toBe("local");
  });

  it("only admins change a team workspace's level, and each change is in the activity log once", async () => {
    const { admin, author, stranger, ws, base } = await setup();
    expect((await call(author).patch(base, { aiLevel: "off" })).status).toBe(403);
    expect((await call(stranger).patch(base, { aiLevel: "off" })).status).toBe(404);
    expect((await call(admin).patch(base, { aiLevel: "on" })).status).toBe(400);
    expect((await call(admin).patch(`/api/workspaces/${admin.personalId}`, { aiLevel: "off" })).status).toBe(403);
    const res = await call(admin).patch(base, { aiLevel: "local" });
    expect(res.status).toBe(200);
    expect(res.body.workspace).toMatchObject({ aiLevel: "local", name: ws.name });
    await call(admin).patch(base, { aiLevel: "local" });
    const log = await prisma.auditLog.findMany({ where: { workspaceId: ws.id, action: "WORKSPACE_UPDATED" } });
    expect(log).toHaveLength(1);
    expect(log[0].metadata).toEqual({ fromAiLevel: "external", toAiLevel: "local", actorName: "admin Tester" });
  });
});
