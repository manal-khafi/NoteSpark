import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { TEST_RATE_LIMIT_HEADER } from "../src/middlewares/rateLimitMiddleware";
import { resetAiStatusCache } from "../src/services/aiService";
import { AI_CONTENT_LIMIT } from "../src/types/aiTypes";
import { OPEN_TASK_LIMIT } from "../src/types/taskTypes";
import { call, createFixtures, type TestUser } from "./memberTestUtils";

// The Flask service is always a test double (a stubbed fetch); no real provider is ever called.

vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("ai-test");
const savedEnv = { token: process.env.AI_SERVICE_TOKEN, timeout: process.env.AI_SERVICE_TIMEOUT_MS };

beforeEach(() => resetAiStatusCache());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.env.AI_SERVICE_TOKEN = savedEnv.token ?? "";
  if (savedEnv.timeout === undefined) delete process.env.AI_SERVICE_TIMEOUT_MS;
  else process.env.AI_SERVICE_TIMEOUT_MS = savedEnv.timeout;
});

afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

async function setup() {
  const admin = await fx.makeUser("admin", { firstName: "Ada" });
  const author = await fx.makeUser("author", { firstName: "Ana" });
  const mate = await fx.makeUser("mate", { firstName: "Mo" });
  const stranger = await fx.makeUser("stranger");
  const ws = await fx.makeWorkspace(admin.id);
  await fx.addMember(ws.id, author.id);
  await fx.addMember(ws.id, mate.id);
  const team = await prisma.team.create({ data: { workspaceId: ws.id, name: `Team ${fx.tag}` } });
  await prisma.teamMember.createMany({
    data: [
      { teamId: team.id, userId: author.id, role: "member" },
      { teamId: team.id, userId: mate.id, role: "member" },
    ],
  });
  const base = `/api/workspaces/${ws.id}`;
  return { admin, author, mate, stranger, ws, team, base };
}

type Suggestion = { bullets: string[]; takeaways: string[]; tasks: { title: string; description: string | null; dueDate: string | null }[] };
const flaskBody = (s: Suggestion, provider: "openai_compatible" | "heuristic", fallbackUsed = false) => ({
  ...s,
  meta: { provider, model: provider === "heuristic" ? null : "test-model", fallbackUsed, language: "en" },
});

function mockFlaskJson(body: unknown, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: status >= 200 && status < 300, status, json: async () => body });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const SUGGESTION: Suggestion = {
  bullets: ["Align on roadmap", "Ship the schema"],
  takeaways: ["Roadmap first"],
  tasks: [
    { title: "Send schema", description: null, dueDate: "2031-12-20" },
    { title: "Book the room", description: "Big one", dueDate: null },
  ],
};

async function makeNote(user: TestUser, base: string, extra: Record<string, unknown> = {}) {
  const res = await call(user).post(`${base}/notes`, {
    title: "Planning",
    rawContent: "Align on roadmap.\nTODO: Send schema by 2031-12-20.\nBook the room.",
    ...extra,
  });
  expect(res.status).toBe(201);
  return res.body.note as { id: number; updatedAt: string; bullets: { id: number; content: string }[]; takeaways: { id: number; content: string }[] };
}

// Everything the AI steps could change about a note: compared before and after.
async function snapshot(noteId: number) {
  const note = await prisma.note.findUniqueOrThrow({
    where: { id: noteId },
    select: {
      title: true,
      rawContent: true,
      updatedAt: true,
      bullets: { select: { id: true, content: true, position: true }, orderBy: { id: "asc" } },
      takeaways: { select: { id: true, content: true, position: true }, orderBy: { id: "asc" } },
    },
  });
  const tasks = await prisma.task.findMany({ where: { noteId }, select: { id: true, takeawayId: true }, orderBy: { id: "asc" } });
  return { note, tasks };
}

const structure = (user: TestUser, base: string, noteId: number, body: Record<string, unknown> = {}) =>
  call(user).post(`${base}/notes/${noteId}/structure`, body);
const apply = (user: TestUser, base: string, noteId: number, body: Record<string, unknown>) =>
  call(user).post(`${base}/notes/${noteId}/structure/apply`, body);

describe("structure: a preview that never changes the note", () => {
  it("returns suggestions with each source and fallbackUsed, and leaves the note and tasks as they were", async () => {
    const { author, base } = await setup();
    const note = await makeNote(author, base);
    const before = await snapshot(note.id);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const cases: { mock: () => unknown; source: string; fallbackUsed: boolean; reason?: string }[] = [
      { mock: () => mockFlaskJson(flaskBody(SUGGESTION, "openai_compatible")), source: "llm", fallbackUsed: false },
      { mock: () => mockFlaskJson(flaskBody(SUGGESTION, "heuristic")), source: "ai-service-heuristic", fallbackUsed: false },
      { mock: () => mockFlaskJson(flaskBody(SUGGESTION, "heuristic", true)), source: "ai-service-heuristic", fallbackUsed: true, reason: "llm_fallback" },
      { mock: () => mockFlaskJson({ ...SUGGESTION, unexpected: 1 }), source: "backend-fallback", fallbackUsed: true, reason: "invalid_payload" },
      { mock: () => mockFlaskJson({ message: "Unauthorized." }, 401), source: "backend-fallback", fallbackUsed: true, reason: "unauthorized" },
      { mock: () => mockFlaskJson({ message: "AI service error." }, 500), source: "backend-fallback", fallbackUsed: true, reason: "bad_response" },
      {
        mock: () => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Object.assign(new Error("slow"), { name: "TimeoutError" }))),
        source: "backend-fallback",
        fallbackUsed: true,
        reason: "timeout",
      },
      { mock: () => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED"))), source: "backend-fallback", fallbackUsed: true, reason: "unreachable" },
    ];
    for (const c of cases) {
      c.mock();
      const res = await structure(author, base, note.id);
      expect(res.status, c.source).toBe(200);
      expect(res.body.source).toBe(c.source);
      expect(res.body.fallbackUsed).toBe(c.fallbackUsed);
      expect(res.body.fallbackReason).toBe(c.reason);
      expect(res.body.noteUpdatedAt).toBe(note.updatedAt);
      expect(res.body.suggestions.bullets.length).toBeGreaterThan(0);
      expect(res.body).not.toHaveProperty("note");
    }
    // The backend's own rules keep only dates written in the note.
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    const fallback = await structure(author, base, note.id);
    expect(fallback.body.suggestions.tasks.find((t: { title: string }) => t.title.includes("Send schema")).dueDate).toBe("2031-12-20");

    expect(await snapshot(note.id)).toEqual(before);
    expect(warn).toHaveBeenCalled();
  });

  it("sends the token, the consent flag and at most the content limit to the AI service", async () => {
    const { author, base } = await setup();
    process.env.AI_SERVICE_TOKEN = "test-shared-token";
    const long = await makeNote(author, base, { rawContent: "😀".repeat(AI_CONTENT_LIMIT + 50) });
    const short = await makeNote(author, base);

    const fetchMock = mockFlaskJson(flaskBody(SUGGESTION, "heuristic"));
    const cut = await structure(author, base, long.id);
    expect(cut.body).toMatchObject({ truncated: true, contentLimit: AI_CONTENT_LIMIT });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/v1\/notes\/structure$/);
    expect(init.headers.Authorization).toBe("Bearer test-shared-token");
    const sent = JSON.parse(init.body);
    // Code points, not UTF-16 units: no emoji is split in half.
    expect(Array.from(sent.rawContent)).toHaveLength(AI_CONTENT_LIMIT);
    expect(sent.rawContent).toBe("😀".repeat(AI_CONTENT_LIMIT));
    expect(sent.allowExternal).toBe(false);
    expect(sent.title).toBe("Planning");

    const whole = await structure(author, base, short.id, { allowExternal: true });
    expect(whole.body.truncated).toBe(false);
    const sentShort = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(sentShort.allowExternal).toBe(true);
    expect(sentShort.rawContent).toContain("Book the room");
    // The note itself still has everything.
    expect(Array.from((await prisma.note.findUniqueOrThrow({ where: { id: long.id } })).rawContent)).toHaveLength(AI_CONTENT_LIMIT + 50);
  });

  it("gives up after the timeout and falls back without changing the note", async () => {
    const { author, base } = await setup();
    process.env.AI_SERVICE_TIMEOUT_MS = "1000";
    const note = await makeNote(author, base);
    const before = await snapshot(note.id);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // A service that never answers: only the abort signal ends the request.
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: { signal: AbortSignal }) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)))),
    );
    const started = Date.now();
    const res = await structure(author, base, note.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ source: "backend-fallback", fallbackUsed: true, fallbackReason: "timeout" });
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(await snapshot(note.id)).toEqual(before);
  });

  it("leaves out tasks the note already has and reports the tasks linked to each takeaway", async () => {
    const { author, base } = await setup();
    const note = await makeNote(author, base, { takeaways: [{ content: "Keep" }, { content: "Other" }] });
    await call(author).post(`${base}/tasks`, { title: "send  SCHEMA", noteId: note.id, takeawayId: note.takeaways[0].id });
    await call(author).post(`${base}/tasks`, { title: "Another", noteId: note.id, takeawayId: note.takeaways[0].id });
    mockFlaskJson(flaskBody(SUGGESTION, "heuristic"));
    const res = await structure(author, base, note.id);
    expect(res.body.suggestions.tasks.map((t: { title: string }) => t.title)).toEqual(["Book the room"]);
    expect(res.body.skippedDuplicateTasks).toBe(1);
    expect(res.body.linkedTasksByTakeaway).toEqual({ [String(note.takeaways[0].id)]: 2 });
  });

  it("refuses an empty note (400 NOTE_EMPTY) and unknown fields, such as the old mode and saveTasks (400)", async () => {
    const { author, base } = await setup();
    const empty = await makeNote(author, base, { rawContent: "" });
    const note = await makeNote(author, base);
    mockFlaskJson(flaskBody(SUGGESTION, "heuristic"));
    expect((await structure(author, base, empty.id)).body.code).toBe("NOTE_EMPTY");
    for (const body of [{ mode: "replace" }, { saveTasks: true }, { rawContent: "x" }, { allowExternal: "yes" }]) {
      expect((await structure(author, base, note.id, body)).status).toBe(400);
    }
  });
});

// Node's fetch wraps network errors: TypeError("fetch failed") with the system code in `cause`.
const networkError = (code: string) => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(`connect ${code}`), { code }) });

describe("AI service failures: one category each, one safe log line, a precise reason for the banner", () => {
  const saved = { url: process.env.AI_SERVICE_URL, nodeEnv: process.env.NODE_ENV };
  afterEach(() => {
    if (saved.url === undefined) delete process.env.AI_SERVICE_URL;
    else process.env.AI_SERVICE_URL = saved.url;
    process.env.NODE_ENV = saved.nodeEnv;
  });

  async function failWith(mock: () => void) {
    const { author, base } = await setup();
    const note = await makeNote(author, base, { title: "PRIVATE_TITLE", rawContent: "PRIVATE_CONTENT about the launch.\nTODO: PRIVATE_TASK." });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    warn.mockClear();
    mock();
    const res = await structure(author, base, note.id);
    expect(res.status).toBe(200);
    expect(res.body.source).toBe("backend-fallback");
    expect(res.body.fallbackUsed).toBe(true);
    expect(res.body.suggestions.bullets.length).toBeGreaterThan(0);
    const lines = warn.mock.calls.map((args) => args.join(" ")).filter((line) => line.includes("ai_service_call_failed"));
    expect(lines).toHaveLength(1);
    const logged = JSON.parse(lines[0]);
    // Never the token, the note or its title.
    expect(lines[0]).not.toMatch(/PRIVATE_|test-shared-token|Bearer/);
    return { reason: res.body.fallbackReason, logged };
  }

  it.each([
    ["ECONNREFUSED (wrong port or BIND)", "ECONNREFUSED"],
    ["ENOTFOUND (wrong private host name)", "ENOTFOUND"],
    ["EAI_AGAIN (DNS not ready)", "EAI_AGAIN"],
    ["ECONNRESET", "ECONNRESET"],
  ])("unreachable: %s", async (_label, code) => {
    process.env.AI_SERVICE_URL = "http://ai-service.railway.internal:5000/";
    process.env.AI_SERVICE_TOKEN = "test-shared-token";
    const { reason, logged } = await failWith(() => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(networkError(code))));
    expect(reason).toBe("unreachable");
    expect(logged).toEqual({ level: "warn", event: "ai_service_call_failed", reason: "unreachable", code, target: "ai-service.railway.internal:5000" });
  });

  it("unreachable: the code is read from several tried addresses (IPv4 and IPv6)", async () => {
    const error = Object.assign(new TypeError("fetch failed"), { cause: { name: "AggregateError", errors: [{ code: "ECONNREFUSED" }, { code: "ECONNREFUSED" }] } });
    const { reason, logged } = await failWith(() => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(error)));
    expect(reason).toBe("unreachable");
    expect(logged.code).toBe("ECONNREFUSED");
  });

  it("timeout", async () => {
    const { reason, logged } = await failWith(() => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Object.assign(new Error("slow"), { name: "TimeoutError" }))));
    expect(reason).toBe("timeout");
    expect(logged).toMatchObject({ reason: "timeout" });
    expect(logged).not.toHaveProperty("status");
  });

  it.each([401, 403])("unauthorized: %i (the tokens differ)", async (status) => {
    process.env.AI_SERVICE_TOKEN = "test-shared-token";
    const { reason, logged } = await failWith(() => mockFlaskJson({ message: "Unauthorized." }, status));
    expect(reason).toBe("unauthorized");
    expect(logged).toMatchObject({ reason: "unauthorized", status });
  });

  it.each([400, 404, 413, 500, 502, 503])("bad_response: %i", async (status) => {
    const { reason, logged } = await failWith(() => mockFlaskJson({ message: "x" }, status));
    expect(reason).toBe("bad_response");
    expect(logged).toMatchObject({ reason: "bad_response", status });
  });

  it("invalid_payload: not JSON, or not the expected shape", async () => {
    const notJson = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => { throw new SyntaxError("Unexpected token <"); } });
    expect((await failWith(() => vi.stubGlobal("fetch", notJson))).reason).toBe("invalid_payload");
    expect((await failWith(() => mockFlaskJson({ bullets: "not a list" }))).reason).toBe("invalid_payload");
  });

  it("not_configured: production without AI_SERVICE_URL never calls a localhost default", async () => {
    delete process.env.AI_SERVICE_URL;
    process.env.NODE_ENV = "production";
    const fetchMock = vi.fn();
    const { reason, logged } = await failWith(() => vi.stubGlobal("fetch", fetchMock));
    process.env.NODE_ENV = saved.nodeEnv;
    expect(reason).toBe("not_configured");
    expect(logged.reason).toBe("not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an answer from the AI service is never replaced by the backend's basic structure", async () => {
    const { author, base } = await setup();
    const note = await makeNote(author, base);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockFlaskJson(flaskBody(SUGGESTION, "heuristic", true));
    const res = await structure(author, base, note.id);
    expect(res.body).toMatchObject({ source: "ai-service-heuristic", fallbackUsed: true, fallbackReason: "llm_fallback" });
    expect(warn.mock.calls.flat().join(" ")).not.toContain("ai_service_call_failed");
  });
});

describe("apply: the suggestions the person kept, all-or-nothing", () => {
  it("append: keeps current items (and their ids), adds new ones once, creates the kept tasks, never touches rawContent", async () => {
    const { author, base } = await setup();
    const note = await makeNote(author, base, { bullets: [{ content: "Mine" }], takeaways: [{ content: "Roadmap first" }] });
    const res = await apply(author, base, note.id, {
      mode: "append",
      expectedUpdatedAt: note.updatedAt,
      bullets: ["Align on roadmap", "  mine  ", "Align on roadmap"],
      takeaways: ["roadmap FIRST", "New point"],
      tasks: [{ title: "Book the room", description: "Big one", dueDate: null }],
    });
    expect(res.status).toBe(200);
    expect(res.body.note.bullets.map((b: { content: string }) => b.content)).toEqual(["Mine", "Align on roadmap"]);
    expect(res.body.note.bullets[0].id).toBe(note.bullets[0].id);
    expect(res.body.note.takeaways.map((t: { content: string }) => t.content)).toEqual(["Roadmap first", "New point"]);
    expect(res.body.note.takeaways[0].id).toBe(note.takeaways[0].id);
    expect(res.body.note.rawContent).toBe("Align on roadmap.\nTODO: Send schema by 2031-12-20.\nBook the room.");
    expect(res.body.createdTasks).toHaveLength(1);
    expect(res.body.createdTasks[0]).toMatchObject({ title: "Book the room", description: "Big one" });
    const tasks = await prisma.task.findMany({ where: { noteId: note.id }, select: { title: true, createdById: true } });
    expect(tasks).toEqual([{ title: "Book the room", createdById: author.id }]);

    // The same task again is skipped, not duplicated.
    const again = await apply(author, base, note.id, { mode: "append", expectedUpdatedAt: res.body.note.updatedAt, tasks: [{ title: "book the ROOM" }] });
    expect(again.body).toMatchObject({ skippedDuplicateTasks: 1, createdTasks: [] });
  });

  it("replace: asks for confirmation before breaking takeaway-task links, then reports them", async () => {
    const { author, base } = await setup();
    const note = await makeNote(author, base, { bullets: [{ content: "Old" }], takeaways: [{ content: "Keep me" }, { content: "Drop me" }] });
    const keep = note.takeaways[0].id;
    const drop = note.takeaways[1].id;
    const linkedKeep = (await call(author).post(`${base}/tasks`, { title: "On keep", noteId: note.id, takeawayId: keep })).body.task;
    const linkedDrop = (await call(author).post(`${base}/tasks`, { title: "On drop", noteId: note.id, takeawayId: drop })).body.task;
    const before = await snapshot(note.id);

    const body = { mode: "replace", expectedUpdatedAt: note.updatedAt, bullets: ["New"], takeaways: ["keep  ME", "Fresh"] };
    const refused = await apply(author, base, note.id, body);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "AI_REPLACE_CONFIRMATION_REQUIRED", linkedTasks: 1 });
    expect(await snapshot(note.id)).toEqual(before);

    const done = await apply(author, base, note.id, { ...body, confirmReplace: true });
    expect(done.status).toBe(200);
    expect(done.body.unlinkedTasks).toBe(1);
    expect(done.body.note.bullets.map((b: { content: string }) => b.content)).toEqual(["New"]);
    // Same text: the takeaway keeps its id (and its task link).
    expect(done.body.note.takeaways[0]).toMatchObject({ id: keep, content: "keep  ME" });
    const links = await prisma.task.findMany({ where: { id: { in: [linkedKeep.id, linkedDrop.id] } }, select: { id: true, takeawayId: true } });
    expect(Object.fromEntries(links.map((l) => [l.id, l.takeawayId]))).toEqual({ [linkedKeep.id]: keep, [linkedDrop.id]: null });
    expect(done.body.note.rawContent).toBe(before.note.rawContent);

    // Nothing linked would be lost: no confirmation needed.
    const plain = await makeNote(author, base, { takeaways: [{ content: "A" }] });
    expect((await apply(author, base, plain.id, { mode: "replace", expectedUpdatedAt: plain.updatedAt, takeaways: ["B"] })).status).toBe(200);
  });

  it("one failing task saves nothing: a deactivated assignee, the open-task limit, an invalid task", async () => {
    const { author, mate, ws, team, base } = await setup();
    const note = await makeNote(author, base, { visibility: "team", teamId: team.id });
    const before = await snapshot(note.id);
    const auditBefore = await prisma.auditLog.count({ where: { workspaceId: ws.id } });
    const payload = { mode: "append", expectedUpdatedAt: note.updatedAt, bullets: ["Added"], takeaways: ["Added too"] };

    await prisma.user.update({ where: { id: mate.id }, data: { isActive: false } });
    const deactivated = await apply(author, base, note.id, {
      ...payload,
      tasks: [{ title: "Fine" }, { title: "To a deactivated member", assignedToId: mate.id }],
    });
    expect(deactivated.status).toBe(400);
    expect(deactivated.body).toMatchObject({ code: "MEMBER_DEACTIVATED", failedTaskIndex: 1 });
    await prisma.user.update({ where: { id: mate.id }, data: { isActive: true } });

    const invalid = await apply(author, base, note.id, { ...payload, tasks: [{ title: "Fine" }, { title: "x".repeat(201) }] });
    expect(invalid.status).toBe(400);
    const badDate = await apply(author, base, note.id, { ...payload, tasks: [{ title: "Fine", dueDate: "2031-02-30" }] });
    expect(badDate.status).toBe(400);

    await prisma.task.createMany({
      data: Array.from({ length: OPEN_TASK_LIMIT - 1 }, (_, i) => ({ workspaceId: ws.id, createdById: author.id, title: `Filler ${i}` })),
    });
    const limit = await apply(author, base, note.id, { ...payload, tasks: [{ title: "Last one allowed" }, { title: "One too many" }] });
    expect(limit.status).toBe(409);
    expect(limit.body).toMatchObject({ code: "TASK_LIMIT_REACHED", failedTaskIndex: 1 });

    expect(await snapshot(note.id)).toEqual(before);
    expect(await prisma.auditLog.count({ where: { workspaceId: ws.id } })).toBe(auditBefore);
    await prisma.task.deleteMany({ where: { workspaceId: ws.id, title: { startsWith: "Filler " } } });
  });

  it("refuses a stale version (409 NOTE_CONFLICT) and too many items (400), saving nothing", async () => {
    const { author, base } = await setup();
    const note = await makeNote(author, base, { bullets: Array.from({ length: 199 }, (_, i) => ({ content: `B${i}` })) });
    const before = await snapshot(note.id);
    const stale = await apply(author, base, note.id, { mode: "append", expectedUpdatedAt: new Date(0).toISOString(), bullets: ["x"] });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("NOTE_CONFLICT");
    const tooMany = await apply(author, base, note.id, { mode: "append", expectedUpdatedAt: note.updatedAt, bullets: ["x", "y"] });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.code).toBe("AI_TOO_MANY_ITEMS");
    expect((await apply(author, base, note.id, { mode: "append", bullets: [] })).status).toBe(400);
    expect(await snapshot(note.id)).toEqual(before);
  });

  it("tasks follow the task rules: assignment notification and task audit on a team note, none on a private one", async () => {
    const { author, mate, ws, team, base } = await setup();
    const shared = await makeNote(author, base, { visibility: "team", teamId: team.id });
    const priv = await makeNote(author, base);
    const noteAudit = () => prisma.auditLog.count({ where: { workspaceId: ws.id, entityType: "note" } });
    const notesBefore = await noteAudit();

    const res = await apply(author, base, shared.id, { mode: "append", expectedUpdatedAt: shared.updatedAt, tasks: [{ title: "For Mo", assignedToId: mate.id }] });
    expect(res.status).toBe(200);
    const taskId = res.body.createdTasks[0].id;
    const sent = await prisma.notification.findMany({ where: { userId: mate.id, taskId }, select: { title: true } });
    expect(sent.map((n) => n.title)).toEqual(["TASK_ASSIGNED"]);
    expect(await prisma.auditLog.count({ where: { workspaceId: ws.id, entityType: "task", entityId: taskId, action: "TASK_CREATED" } })).toBe(1);

    const privRes = await apply(author, base, priv.id, { mode: "append", expectedUpdatedAt: priv.updatedAt, bullets: ["P"], tasks: [{ title: "Private follow-up" }] });
    expect(privRes.status).toBe(200);
    expect(await prisma.auditLog.count({ where: { workspaceId: ws.id, entityId: privRes.body.createdTasks[0].id, entityType: "task" } })).toBe(0);
    // Applying is a content edit, like any edit of bullets and takeaways: no note audit entry.
    expect(await noteAudit()).toBe(notesBefore);
  });
});

describe("access", () => {
  it("author yes; team member who can't edit 403; no read access 404; admin follows the edit policy", async () => {
    const { admin, author, mate, stranger, team, base } = await setup();
    const priv = await makeNote(author, base);
    const shared = await makeNote(author, base, { visibility: "team", teamId: team.id });
    mockFlaskJson(flaskBody(SUGGESTION, "heuristic"));
    const body = (n: { updatedAt: string }) => ({ mode: "append", expectedUpdatedAt: n.updatedAt, bullets: ["x"] });

    expect((await request(app).post(`${base}/notes/${priv.id}/structure`).send({})).status).toBe(401);
    expect((await request(app).post(`${base}/notes/${priv.id}/structure/apply`).send(body(priv))).status).toBe(401);
    for (const [user, noteObj, status] of [
      [stranger, priv, 404],
      [admin, priv, 404],
      [mate, priv, 404],
      [mate, shared, 403],
    ] as const) {
      expect((await structure(user, base, noteObj.id)).status).toBe(status);
      expect((await apply(user, base, noteObj.id, body(noteObj))).status).toBe(status);
    }
    expect((await structure(author, base, 999_999_999)).status).toBe(404);
    expect((await apply(author, base, Number.NaN, body(priv))).status).toBe(404);

    // Admins can edit team notes (canEditNote), so they can structure and apply them.
    expect((await structure(admin, base, shared.id)).status).toBe(200);
    const byAdmin = await apply(admin, base, shared.id, { ...body(shared), tasks: [{ title: "Admin task" }] });
    expect(byAdmin.status).toBe(200);
    expect(byAdmin.body.createdTasks[0].creator.id).toBe(admin.id);
    expect((await apply(author, base, priv.id, body(priv))).status).toBe(200);
  });

  it("works in a Personal workspace, where tasks can only be assigned to oneself", async () => {
    const { author, mate } = await setup();
    const base = `/api/workspaces/${author.personalId}`;
    const note = await makeNote(author, base);
    mockFlaskJson(flaskBody(SUGGESTION, "heuristic"));
    expect((await structure(author, base, note.id)).status).toBe(200);
    expect((await structure(mate, base, note.id)).status).toBe(404);
    const other = await apply(author, base, note.id, { mode: "append", expectedUpdatedAt: note.updatedAt, bullets: ["x"], tasks: [{ title: "T", assignedToId: mate.id }] });
    expect(other.status).toBe(400);
    expect(other.body.failedTaskIndex).toBe(0);
    const mine = await apply(author, base, note.id, { mode: "append", expectedUpdatedAt: note.updatedAt, bullets: ["x"], tasks: [{ title: "T", assignedToId: author.id }] });
    expect(mine.status).toBe(200);
    expect(mine.body.createdTasks[0].assignee.id).toBe(author.id);
  });
});

describe("GET /api/ai/status", () => {
  it("is local or external and never exposes the configuration", async () => {
    const { author } = await setup();
    expect((await request(app).get("/api/ai/status")).status).toBe(401);
    const secrets = { status: "ok", provider: "openai_compatible", external: true, model: "secret-model", key: "sk-secret", url: "https://secret.example" };

    mockFlaskJson(secrets);
    const external = await call(author).get("/api/ai/status");
    expect(external.status).toBe(200);
    expect(external.body).toEqual({ mode: "external" });
    expect(JSON.stringify(external.body)).not.toMatch(/secret|openai|model|http/);

    resetAiStatusCache();
    mockFlaskJson({ status: "ok", provider: "heuristic", external: false });
    expect((await call(author).get("/api/ai/status")).body).toEqual({ mode: "local" });

    // Unreachable or odd answers: local (the backend's rules run, nothing leaves).
    for (const mock of [
      () => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down"))),
      () => mockFlaskJson({ external: "yes" }),
      () => mockFlaskJson({ external: true }, 500),
    ]) {
      resetAiStatusCache();
      mock();
      expect((await call(author).get("/api/ai/status")).body).toEqual({ mode: "local" });
    }
  });
});

describe("limits and privacy", () => {
  it("rate limits: 15 structure requests and 30 apply requests a minute per user", async () => {
    const { author, base } = await setup();
    const note = await makeNote(author, base);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const limited = (path: string, body: object) =>
      request(app).post(`${base}/notes/${note.id}/${path}`).set("Cookie", author.cookie).set(TEST_RATE_LIMIT_HEADER, "on").send(body);
    for (let i = 0; i < 15; i++) expect((await limited("structure", {})).status).toBe(200);
    expect((await limited("structure", {})).status).toBe(429);
    for (let i = 0; i < 30; i++) expect((await limited("structure/apply", {})).status).toBe(400);
    expect((await limited("structure/apply", {})).status).toBe(429);
  });

  it("never logs titles, content or suggestions", async () => {
    const { author, base } = await setup();
    const note = await makeNote(author, base, { title: "SECRET_TITLE", rawContent: "SECRET_CONTENT.\nTODO: SECRET_TASK." });
    const logged: unknown[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(...args));
    }
    mockFlaskJson({ bullets: ["SECRET_BULLET\u0000"], takeaways: [], tasks: [] });
    await structure(author, base, note.id);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Object.assign(new Error("SECRET_CONTENT"), { name: "TimeoutError" })));
    await structure(author, base, note.id);
    mockFlaskJson(flaskBody({ bullets: ["SECRET_BULLET"], takeaways: ["SECRET_TAKEAWAY"], tasks: [{ title: "SECRET_TASK", description: null, dueDate: null }] }, "openai_compatible"));
    await structure(author, base, note.id);
    await apply(author, base, note.id, { mode: "append", expectedUpdatedAt: note.updatedAt, bullets: ["SECRET_BULLET"], tasks: [{ title: "SECRET_TASK", assignedToId: 999_999_999 }] });
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged.map(String))).not.toMatch(/SECRET_/);
  });

  it("builds French and Arabic suggestions with the backend's rules when the service is down", async () => {
    const { author, base } = await setup();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const fr = await makeNote(author, base, { title: "Notes FR", rawContent: "- Nous avons validé l'architecture.\n- À faire: Préparer la démo avant 2031-12-24.\nEn résumé: Garder les notes brutes." });
    const frRes = await structure(author, base, fr.id, { language: "fr" });
    expect(frRes.body.suggestions.bullets.length).toBeGreaterThanOrEqual(2);
    expect(frRes.body.suggestions.tasks.some((t: { title: string; dueDate: string | null }) => t.title.includes("Préparer") && t.dueDate === "2031-12-24")).toBe(true);
    const ar = await makeNote(author, base, { title: "ملاحظات", rawContent: "- ناقشنا خطة العمل.\n- يجب مراجعة التوثيق قبل 2031-12-25.\nالخلاصة: الحفاظ على المحتوى الأصلي." });
    const arRes = await structure(author, base, ar.id, { language: "ar" });
    expect(arRes.body.suggestions.takeaways.length).toBeGreaterThanOrEqual(1);
    expect(arRes.body.suggestions.tasks.some((t: { dueDate: string | null }) => t.dueDate === "2031-12-25")).toBe(true);
  });
});
