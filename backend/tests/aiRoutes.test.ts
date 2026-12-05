import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { TEST_RATE_LIMIT_HEADER } from "../src/middlewares/rateLimitMiddleware";
import { call, createFixtures } from "./memberTestUtils";

vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("ai-test");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

function mockFlaskJson(body: unknown, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("auth and permissions", () => {
  it("enforces session, membership, readability, and edit permission", async () => {
    const { admin, author, mate, stranger, team, base } = await setup();
    const priv = await call(author).post(`${base}/notes`, {
      title: "Private draft",
      rawContent: "Remember to check logs.",
    });
    const shared = await call(author).post(`${base}/notes`, {
      title: "Team draft",
      visibility: "team",
      teamId: team.id,
      rawContent: "Review API endpoints.",
    });

    // Unauthenticated
    expect((await request(app).post(`${base}/notes/${priv.body.note.id}/structure`).send({})).status).toBe(401);
    // Stranger to workspace
    expect((await call(stranger).post(`${base}/notes/${priv.body.note.id}/structure`, {})).status).toBe(404);
    // Admin cannot see author's private note
    expect((await call(admin).post(`${base}/notes/${priv.body.note.id}/structure`, {})).status).toBe(404);
    // Teammate can read team note but cannot edit it -> 403
    expect((await call(mate).post(`${base}/notes/${shared.body.note.id}/structure`, {})).status).toBe(403);

    // Admin can structure team note
    mockFlaskJson({
      bullets: ["Review API endpoints"],
      takeaways: ["API review needed"],
      tasks: [{ title: "Review API endpoints", description: null, dueDate: null }],
      meta: { provider: "openai_compatible", model: "gpt-4o-mini", fallbackUsed: false, language: "en" },
    });
    const okAdmin = await call(admin).post(`${base}/notes/${shared.body.note.id}/structure`, {});
    expect(okAdmin.status).toBe(200);
    expect(okAdmin.body.source).toBe("ai");
  });
});

describe("structuring, rawContent preservation, and tasks default", () => {
  it("validates Flask response with Zod, saves bullets/takeaways, preserves rawContent, and returns suggestedTasks by default", async () => {
    const { author, base } = await setup();
    const raw = "  Meeting notes:\n- Align on Q4 roadmap.\n- TODO: Send schema by 2026-12-20.\nImportant: Keep raw notes intact. ";
    const created = await call(author).post(`${base}/notes`, {
      title: "Roadmap",
      noteType: "team_meeting",
      rawContent: raw,
    });
    const noteId = created.body.note.id as number;
    const beforeRaw = (await prisma.note.findUniqueOrThrow({ where: { id: noteId } })).rawContent;

    const fetchMock = mockFlaskJson({
      bullets: ["Align on Q4 roadmap", "Send schema by 2026-12-20", "Keep raw notes intact"],
      takeaways: ["Keep raw notes intact as primary source"],
      tasks: [
        { title: "Send schema by 2026-12-20", description: null, dueDate: "2026-12-20" },
        // Fabricated date not in rawContent must be stripped to null
        { title: "Align on Q4 roadmap", description: "Team sync", dueDate: "2099-05-05" },
      ],
      meta: { provider: "openai_compatible", model: "gpt-4o-mini", fallbackUsed: false, language: "en" },
    });

    const res = await call(author).post(`${base}/notes/${noteId}/structure`, {});
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.body.source).toBe("ai");
    expect(res.body.provider).toBe("openai_compatible");
    expect(res.body.note.rawContent).toBe(beforeRaw);
    expect(res.body.note.bullets.map((b: { content: string }) => b.content)).toEqual([
      "Align on Q4 roadmap",
      "Send schema by 2026-12-20",
      "Keep raw notes intact",
    ]);
    expect(res.body.note.takeaways.map((t: { content: string }) => t.content)).toEqual([
      "Keep raw notes intact as primary source",
    ]);
    // saveTasks defaults to false: suggestions returned, zero DB tasks created
    expect(res.body.createdTasks).toEqual([]);
    expect(res.body.suggestedTasks).toEqual([
      { title: "Send schema by 2026-12-20", description: null, dueDate: "2026-12-20" },
      { title: "Align on Q4 roadmap", description: "Team sync", dueDate: null },
    ]);
    expect(await prisma.task.count({ where: { noteId } })).toBe(0);

    const afterRow = await prisma.note.findUniqueOrThrow({ where: { id: noteId } });
    expect(afterRow.rawContent).toBe(beforeRaw);
  });

  it("creates non-duplicate DB tasks when saveTasks is true and prevents duplicates on re-run", async () => {
    const { author, team, base } = await setup();
    const created = await call(author).post(`${base}/notes`, {
      title: "Release Prep",
      visibility: "team",
      teamId: team.id,
      rawContent: "TODO: Tag release.\nTODO: Notify QA by 2026-12-21.",
    });
    const noteId = created.body.note.id as number;

    mockFlaskJson({
      bullets: ["Tag release", "Notify QA by 2026-12-21"],
      takeaways: ["Release readiness requires tagging and QA notice"],
      tasks: [
        { title: "Tag release", description: null, dueDate: null },
        { title: "Notify QA by 2026-12-21", description: null, dueDate: "2026-12-21" },
      ],
      meta: { provider: "openai_compatible", model: "gpt-4o-mini", fallbackUsed: false, language: "en" },
    });

    const first = await call(author).post(`${base}/notes/${noteId}/structure`, { saveTasks: true });
    expect(first.status).toBe(200);
    expect(first.body.createdTasks).toHaveLength(2);
    expect(first.body.suggestedTasks).toEqual([]);
    expect(first.body.skippedDuplicateTasks).toBe(0);

    // Re-running with saveTasks: true skips existing tasks with the same normalized title
    const second = await call(author).post(`${base}/notes/${noteId}/structure`, { saveTasks: true });
    expect(second.status).toBe(200);
    expect(second.body.createdTasks).toEqual([]);
    expect(second.body.skippedDuplicateTasks).toBe(2);
    expect(await prisma.task.count({ where: { noteId } })).toBe(2);
  });
});

describe("manual-edit protection, append vs replace, and concurrency", () => {
  it("preserves manually edited bullets, takeaways, and Takeaway.id task links in default append mode", async () => {
    const { author, base } = await setup();
    const created = await call(author).post(`${base}/notes`, {
      title: "Manual Protection",
      rawContent: "Point one. Point two.",
      bullets: ["My manually edited bullet"],
      takeaways: ["My manually edited takeaway"],
    });
    const note = created.body.note;
    const originalTakeawayId = note.takeaways[0].id as number;
    const taskRes = await call(author).post(`${base}/tasks`, {
      title: "Follow up on manual takeaway",
      noteId: note.id,
      takeawayId: originalTakeawayId,
    });
    expect(taskRes.status).toBe(201);

    mockFlaskJson({
      bullets: ["My manually edited bullet", "Point two"],
      takeaways: ["Point one and two summary"],
      tasks: [],
      meta: { provider: "heuristic", model: null, fallbackUsed: false, language: "en" },
    });

    const res = await call(author).post(`${base}/notes/${note.id}/structure`, {});
    expect(res.status).toBe(200);
    // Manual bullet preserved first, duplicate suppressed, only new bullet appended
    expect(res.body.note.bullets.map((b: { content: string }) => b.content)).toEqual([
      "My manually edited bullet",
      "Point two",
    ]);
    // Original takeaway keeps its exact id so linked task still points to it
    expect(res.body.note.takeaways[0]).toMatchObject({
      id: originalTakeawayId,
      content: "My manually edited takeaway",
    });
    expect(res.body.note.takeaways[1].content).toBe("Point one and two summary");

    const taskRow = await prisma.task.findUniqueOrThrow({ where: { id: taskRes.body.task.id } });
    expect(taskRow.takeawayId).toBe(originalTakeawayId);

    // Explicit replace mode overwrites when requested
    const replaced = await call(author).post(`${base}/notes/${note.id}/structure`, {
      mode: "replace",
      expectedUpdatedAt: res.body.note.updatedAt,
    });
    expect(replaced.status).toBe(200);
    expect(replaced.body.note.bullets.map((b: { content: string }) => b.content)).toEqual([
      "My manually edited bullet",
      "Point two",
    ]);
    expect(replaced.body.note.takeaways.map((t: { content: string }) => t.content)).toEqual([
      "Point one and two summary",
    ]);
  });

  it("returns 409 NOTE_CONFLICT on stale expectedUpdatedAt without overwriting", async () => {
    const { author, base } = await setup();
    const created = await call(author).post(`${base}/notes`, {
      title: "Conflict Note",
      rawContent: "Some content here.",
    });
    const staleDate = "2020-01-01T00:00:00.000Z";
    const fetchMock = mockFlaskJson({ bullets: ["x"], takeaways: ["y"], tasks: [] });

    const res = await call(author).post(`${base}/notes/${created.body.note.id}/structure`, {
      expectedUpdatedAt: staleDate,
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("NOTE_CONFLICT");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Zod validation, fallbacks, multilingual EN/FR/AR, and privacy", () => {
  it("falls back when Flask returns invalid JSON/Zod-failing payload, times out, or is unavailable", async () => {
    const { author, base } = await setup();
    const created = await call(author).post(`${base}/notes`, {
      title: "Fallback Test",
      rawContent: "SECRET_RAW_TOKEN_DO_NOT_LOG.\nTODO: Verify fallback works tomorrow.",
    });
    const noteId = created.body.note.id as number;
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    // 1. Invalid Zod response (e.g., NUL byte or unexpected key or invalid dueDate)
    mockFlaskJson({
      bullets: ["bad\u0000bullet"],
      takeaways: ["ok"],
      tasks: [],
      unexpectedField: true,
    });
    const badZod = await call(author).post(`${base}/notes/${noteId}/structure`, {});
    expect(badZod.status).toBe(200);
    expect(badZod.body.source).toBe("fallback");
    expect(badZod.body.fallbackReason).toBe("invalid_response");
    expect(badZod.body.note.rawContent).toContain("SECRET_RAW_TOKEN_DO_NOT_LOG");
    expect(badZod.body.suggestedTasks[0].dueDate).toBeNull();

    // 2. Timeout (TimeoutError)
    const timeoutErr = new Error("timed out");
    timeoutErr.name = "TimeoutError";
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(timeoutErr));
    const timedOut = await call(author).post(`${base}/notes/${noteId}/structure`, {
      mode: "replace",
      expectedUpdatedAt: badZod.body.note.updatedAt,
    });
    expect(timedOut.status).toBe(200);
    expect(timedOut.body.source).toBe("fallback");
    expect(timedOut.body.fallbackReason).toBe("timeout");

    // 3. Unavailable (connection refused)
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
    const down = await call(author).post(`${base}/notes/${noteId}/structure`, {});
    expect(down.status).toBe(200);
    expect(down.body.source).toBe("fallback");
    expect(down.body.fallbackReason).toBe("unavailable");

    // 4. Flask internal LLM fallback surfaced cleanly
    mockFlaskJson({
      bullets: ["SECRET_RAW_TOKEN_DO_NOT_LOG"],
      takeaways: ["Verify fallback works tomorrow"],
      tasks: [{ title: "Verify fallback works tomorrow", description: null, dueDate: null }],
      meta: { provider: "heuristic", model: null, fallbackUsed: true, language: "en" },
    });
    const llmFallback = await call(author).post(`${base}/notes/${noteId}/structure`, {});
    expect(llmFallback.status).toBe(200);
    expect(llmFallback.body.source).toBe("fallback");
    expect(llmFallback.body.fallbackReason).toBe("llm_fallback");

    // Privacy: raw note content must never appear in console logs
    const allLogs = warnSpy.mock.calls.flat().join(" ");
    expect(allLogs).not.toContain("SECRET_RAW_TOKEN_DO_NOT_LOG");
  });

  it("handles French and Arabic notes cleanly in Express fallback mode", async () => {
    const { author, base } = await setup();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));

    const frNote = await call(author).post(`${base}/notes`, {
      title: "Notes FR",
      rawContent: "- Nous avons validé l'architecture.\n- À faire: Préparer la démo avant 2026-12-24.\nEn résumé: Garder les notes brutes.",
    });
    const frRes = await call(author).post(`${base}/notes/${frNote.body.note.id}/structure`, { language: "fr" });
    expect(frRes.status).toBe(200);
    expect(frRes.body.note.bullets.length).toBeGreaterThanOrEqual(2);
    expect(frRes.body.suggestedTasks.some((t: { title: string; dueDate: string | null }) => t.title.includes("Préparer") && t.dueDate === "2026-12-24")).toBe(true);

    const arNote = await call(author).post(`${base}/notes`, {
      title: "ملاحظات",
      rawContent: "- ناقشنا خطة العمل.\n- يجب مراجعة التوثيق قبل 2026-12-25.\nالخلاصة: الحفاظ على المحتوى الأصلي.",
    });
    const arRes = await call(author).post(`${base}/notes/${arNote.body.note.id}/structure`, { language: "ar" });
    expect(arRes.status).toBe(200);
    expect(arRes.body.note.bullets.length).toBeGreaterThanOrEqual(2);
    expect(arRes.body.note.takeaways.length).toBeGreaterThanOrEqual(1);
    expect(arRes.body.suggestedTasks.some((t: { dueDate: string | null }) => t.dueDate === "2026-12-25")).toBe(true);
  });

  it("rejects empty rawContent (400), unknown body fields (400), and enforces rate limits (429)", async () => {
    const { author, base } = await setup();
    const empty = await call(author).post(`${base}/notes`, { title: "Empty", rawContent: "" });
    expect((await call(author).post(`${base}/notes/${empty.body.note.id}/structure`, {})).status).toBe(400);
    expect((await call(author).post(`${base}/notes/${empty.body.note.id}/structure`, { rawContent: "forbidden" })).status).toBe(400);

    const nonEmpty = await call(author).post(`${base}/notes`, { title: "Rate", rawContent: "One point." });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    for (let i = 0; i < 15; i++) {
      const ok = await request(app)
        .post(`${base}/notes/${nonEmpty.body.note.id}/structure`)
        .set("Cookie", author.cookie)
        .set(TEST_RATE_LIMIT_HEADER, "on")
        .send({});
      expect(ok.status).toBe(200);
    }
    const limited = await request(app)
      .post(`${base}/notes/${nonEmpty.body.note.id}/structure`)
      .set("Cookie", author.cookie)
      .set(TEST_RATE_LIMIT_HEADER, "on")
      .send({});
    expect(limited.status).toBe(429);
  });
});
