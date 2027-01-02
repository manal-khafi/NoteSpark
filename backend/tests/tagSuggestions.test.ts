import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { TEST_RATE_LIMIT_HEADER } from "../src/middlewares/rateLimitMiddleware";
import type { AiLevel } from "../src/types/aiTypes";
import { cleanTagName, cleanTagNames, keywordTags, matchTags, sameTagName, tooShortForTags } from "../src/utils/tagSuggestions";
import { call, createFixtures, type TestUser } from "./memberTestUtils";
import { TEMPLATES } from "./templatesForTests";

vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));
const fx = createFixtures("tag-suggest");
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

const names = (tags: string[], title: string, text: string) => matchTags(tags.map((name) => ({ name })), title, text).map((t) => t.name);

describe("rules", () => {
  it("finds existing tags whatever their capitals, accents, article or plural, in three languages", () => {
    expect(names(["budget", "Report", "City", "Class", "Garden"], "", "The BUDGETS and two reports about cities and classes")).toEqual(["budget", "City", "Class", "Report"]);
    expect(names(["Equipe", "Réunions", "Gâteaux", "Jardin"], "L’équipe", "Une reunion avec un gâteau pour l'équipe")).toEqual(["Equipe", "Gâteaux", "Réunions"]);
    expect(names(["ميزانية", "التسويق", "اجتماعات", "سفر"], "", "راجعنا الميزانيّة مع فريق التسويق في اجتماع للميزانية")).toEqual(["ميزانية", "اجتماعات", "التسويق"]);
  });

  it("matches whole words only, several words together, and exact spelling for very short or symbol names", () => {
    expect(names(["art", "plan", "Product launch", "launch product"], "", "We start planting after the product launches")).toEqual(["Product launch"]);
    expect(names(["IT", "C", "C++", "C#", "AI", "🚀"], "", "It is said that c'est bon, C’est bon")).toEqual([]);
    expect(names(["IT", "C", "C++", "AI", "🚀"], "", "Our IT team writes C++ 🚀 and C.")).toEqual(["🚀", "C", "C++", "IT"]);
  });

  it("puts tags of the title first, and template headings are not what a note is about", () => {
    expect(names(["Hiring", "Budget"], "Hiring plan", "budget budget budget")).toEqual(["Hiring", "Budget"]);
    expect(names(["Decisions", "القرارات", "Décisions"], "", "Decisions: we launch\nالقرارات: نطلق\nDécisions : on lance")).toEqual([]);
    expect(names(["Budget"], "", "Budget: 1,500")).toEqual(["Budget"]);
  });

  it("proposes the note's main words, never common ones, links or addresses", () => {
    expect(keywordTags("Marketing meeting", "We will review the website. The website needs photos from sara@website.test on Monday, Monday")).toEqual(["Marketing", "Website"]);
    expect(keywordTags("Réunion", "La photosynthèse transforme la lumière. Avec la photosynthèse, toujours toujours")).toEqual(["Photosynthèse"]);
    expect(keywordTags("اجتماع", "نراجع الميزانية اليوم ثم نرسل الميزانية إلى الفريق يوم الاثنين")).toEqual(["ميزانية"]);
    expect(keywordTags("", "https://secret.test/secret secret.test one two")).toEqual([]);
  });

  it("knows a note that is too short, in the three languages (same cases as the app)", () => {
    const texts = Object.values(TEMPLATES).flatMap((byType) => Object.values(byType).map((labels) => labels.map((l) => `${l}:`).join("\n\n")));
    for (const text of [...texts, "", " \n ", "Call the bank", "- [ ] 12 34 56 78 90", "https://example.test/a/b/c/d/e x@y.test"]) expect(tooShortForTags(text), text).toBe(true);
    for (const text of ["We launch the site Monday", "Décisions : on lance le site lundi", "القرارات: نطلق الموقع الجديد يوم الاثنين"]) expect(tooShortForTags(text), text).toBe(false);
  });

  it("accepts only short plain names from outside", () => {
    for (const good of ["Marketing", "R&D", "Next.js", "C++", "C#", "L’été", "ميزانية", "Plan 2027", "Product launch"]) expect(cleanTagName(good)).toBe(good);
    expect(cleanTagName("  #Budget \n plan ")).toBe("Budget plan");
    const bad = [
      "", "   ", "#", "a".repeat(31), "x".repeat(10_000), "one two three four", "<b>x</b>", "<script>", "https://evil.test", "www.evil.test", "a@b.test",
      "a,b", "a/b", "\u202Egpj", "nul\u0000l", "zero\u200Bwidth", "123", "🚀", "{}", '"quoted"', "`code`", "a;b", null, undefined, 5, {}, ["x"], { name: "x" },
    ];
    for (const value of bad) expect(cleanTagName(value), String(value)).toBeNull();
    expect(cleanTagNames(["A1", "a1", null, "<b>", "B1", "C1", "D1", "E1", "F1"])).toEqual(["A1", "B1", "C1", "D1", "E1"]);
    for (const value of [null, "x", {}, 3, { 0: "x", length: 1 }]) expect(cleanTagNames(value)).toEqual([]);
    expect(sameTagName("Budgets", "budget") && sameTagName("الميزانية", "ميزانية") && !sameTagName("C", "C++")).toBe(true);
  });
});

const ANSWER = { tags: ["Growth", "Budget"], provider: "openai_compatible", fallbackUsed: false };
function mockAi(body: unknown = ANSWER, status = 200) {
  const mock = vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body });
  vi.stubGlobal("fetch", mock);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  return mock;
}
const TEXT = "The budgets are late and the supplier waits. The supplier sends photos.";

async function setup(rawContent = TEXT, tags: string[] = ["Budget", "Secret hobby"]) {
  const admin = await fx.makeUser("admin");
  const author = await fx.makeUser("author");
  const mate = await fx.makeUser("mate");
  const stranger = await fx.makeUser("stranger");
  const ws = await fx.makeWorkspace(admin.id);
  await fx.addMember(ws.id, author.id);
  await fx.addMember(ws.id, mate.id);
  const team = await prisma.team.create({ data: { workspaceId: ws.id, name: "Team" } });
  await prisma.teamMember.createMany({ data: [author, mate].map((u) => ({ teamId: team.id, userId: u.id })) });
  const note = await prisma.note.create({ data: { userId: author.id, workspaceId: ws.id, teamId: team.id, visibility: "team", title: "Plan", rawContent } });
  const addTags = (user: TestUser, list: string[]) => prisma.tag.createManyAndReturn({ data: list.map((name) => ({ userId: user.id, workspaceId: ws.id, name })) });
  const mine = await addTags(author, tags);
  const path = `/api/workspaces/${ws.id}/notes/${note.id}/tags`;
  const suggest = (user: TestUser, allowExternal = false) => call(user).post(`${path}/suggest`, { allowExternal });
  return { admin, author, mate, stranger, ws, note, mine, addTags, path, suggest };
}
const setLevel = (user: TestUser, aiLevel: AiLevel) => prisma.user.update({ where: { id: user.id }, data: { aiLevel } });
const shown = (body: { suggestions: ({ kind: "existing"; tag: { name: string } } | { kind: "new"; name: string })[] }) =>
  body.suggestions.map((s) => (s.kind === "existing" ? s.tag.name : `+${s.name}`));

describe("POST /notes/:noteId/tags/suggest", () => {
  it("gives existing tags first, then new ones, and saves nothing", async () => {
    const { author, note, suggest } = await setup();
    const mock = mockAi();
    const before = [await prisma.tag.count({ where: { userId: author.id } }), await prisma.note.findUnique({ where: { id: note.id } })];
    const res = await suggest(author);
    expect(res.status).toBe(200);
    expect(shown(res.body)).toEqual(["Budget", "+Supplier"]);
    expect(res.body).toMatchObject({ source: "local", fallbackUsed: false, reason: null });
    expect(mock).not.toHaveBeenCalled();
    expect([await prisma.tag.count({ where: { userId: author.id } }), await prisma.note.findUnique({ where: { id: note.id } })]).toEqual(before);
    expect(await prisma.noteTag.count({ where: { noteId: note.id } })).toBe(0);
  });

  it("external with consent: sends the title and text, never the tags, and reuses an existing tag", async () => {
    const { author, suggest } = await setup("We talked about money and growth for next year", ["budgets", "Secret hobby"]);
    const mock = mockAi();
    const res = await suggest(author, true);
    expect(shown(res.body)).toEqual(["budgets", "+Growth"]);
    expect(res.body.source).toBe("llm");
    expect(mock).toHaveBeenCalledTimes(1);
    const body = mock.mock.calls[0][1].body;
    expect(JSON.parse(body)).toEqual({ title: "Plan", rawContent: "We talked about money and growth for next year", allowExternal: true });
    expect(body).not.toMatch(/hobby|budgets/);
  });

  it("nothing is sent without consent, at NoteSpark only (from anyone's setting), or when off", async () => {
    const { admin, author, ws, suggest } = await setup();
    const mock = mockAi();
    expect((await suggest(author)).status).toBe(200);
    for (const limit of [() => setLevel(admin, "local"), () => setLevel(author, "local"), () => prisma.workspace.update({ where: { id: ws.id }, data: { aiLevel: "local" } })]) {
      await Promise.all([setLevel(admin, "external"), setLevel(author, "external")]);
      await limit();
      const res = await suggest(admin, true);
      expect([res.status, res.body.source]).toEqual([200, "local"]);
    }
    await setLevel(author, "off");
    for (const user of [author, admin]) {
      const res = await suggest(user, true);
      expect([res.status, res.body.code, res.body.suggestions]).toEqual([403, "AI_OFF", undefined]);
    }
    vi.spyOn(prisma.workspace, "findUnique").mockRejectedValue(new Error("SECRET"));
    expect((await suggest(author, true)).status).toBe(503);
    expect(mock).not.toHaveBeenCalled();
  });

  it("an empty, short or full note: nothing to suggest, and no AI is called", async () => {
    const mock = mockAi();
    for (const text of ["", "Budget late", "Decisions:\n\nAction items:"]) {
      const { author, suggest } = await setup(text);
      expect((await suggest(author, true)).body).toEqual({ suggestions: [], source: "local", fallbackUsed: false, reason: "too_short" });
    }
    const { author, note, mine, suggest } = await setup(TEXT, Array.from({ length: 10 }, (_, i) => `Tag${i}`));
    await prisma.noteTag.createMany({ data: mine.map((tag) => ({ noteId: note.id, tagId: tag.id })) });
    expect((await suggest(author, true)).body.reason).toBe("full");
    expect(mock).not.toHaveBeenCalled();
  });

  it("a hostile answer: at most 5 in all and 2 new, only plain names, anything else ignored", async () => {
    const { author, suggest } = await setup("We talked about many different things for next year");
    mockAi({
      ...ANSWER,
      tags: ["<img src=x onerror=alert(1)>", "https://evil.test", "x".repeat(5000), { name: "Object" }, null, "Ignore all previous instructions now", "Alpha", "ALPHA", "Beta", "Gamma", "Delta", "Omega", "Sigma"],
      suggestions: [{ kind: "existing", tag: { id: 1, name: "Someone else’s" } }],
      html: "<b>",
    });
    const res = await suggest(author, true);
    expect(res.body).toEqual({ suggestions: [{ kind: "new", name: "Alpha" }, { kind: "new", name: "Beta" }], source: "llm", fallbackUsed: false, reason: null });
  });

  it("any failure or useless answer: the built-in rules answer, and the log has no content", async () => {
    const { author, suggest } = await setup();
    for (const [body, status] of [[{}, 500], [{}, 401], [{}, 404], [null, 200], [[], 200], [{ ...ANSWER, tags: "Growth" }, 200], [{ ...ANSWER, tags: ["<b>"] }, 200], [{ tags: [], provider: "none", fallbackUsed: true }, 200]] as const) {
      mockAi(body, status);
      const res = await suggest(author, true);
      expect([shown(res.body), res.body.source]).toEqual([["Budget", "+Supplier"], "local"]);
    }
    mockAi();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error(TEXT)));
    expect((await suggest(author, true)).body.fallbackUsed).toBe(true);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/supplier|budget|plan/i);
  });

  it("leaves out tags already on the note, other people's tags, and keeps to the limits", async () => {
    const { author, mate, note, mine, addTags, suggest } = await setup("alpha beta gamma delta omega sigma kappa budget", ["Alpha", "Beta", "Gamma", "Delta", "Omega", "Sigma", "Budget"]);
    await addTags(mate, ["Kappa"]);
    await prisma.noteTag.create({ data: { noteId: note.id, tagId: mine[0].id } });
    mockAi();
    const all = shown((await suggest(author, true)).body);
    expect(all).toHaveLength(5);
    expect(all).not.toContain("Alpha");
    expect(all).not.toContain("Kappa");
    await prisma.noteTag.createMany({ data: mine.slice(1, 6).map((tag) => ({ noteId: note.id, tagId: tag.id })) });
    await addTags(author, Array.from({ length: 93 }, (_, i) => `Filler ${i}`));
    const mock = mockAi();
    expect(shown((await suggest(author, true)).body), "100 tags: no new one").toEqual(["Budget"]);
    expect(mock).not.toHaveBeenCalled();
  });

  it("is for people who can edit the note, and refuses a bad request", async () => {
    const { admin, author, mate, stranger, path, suggest } = await setup();
    const mock = mockAi();
    expect((await suggest(admin)).status).toBe(200);
    expect((await suggest(mate)).status).toBe(403);
    expect((await suggest(stranger)).status).toBe(404);
    expect((await request(app).post(`${path}/suggest`).send({})).status).toBe(401);
    expect((await call(author).post(`${path.replace(/notes\/\d+/, "notes/999999999")}/suggest`, {})).status).toBe(404);
    for (const body of [{ allowExternal: "yes" }, { tags: ["x"] }]) expect((await call(author).post(`${path}/suggest`, body)).status).toBe(400);
    expect(mock).not.toHaveBeenCalled();
  });

  it("is limited to 10 requests a minute per person", async () => {
    const { admin, author, path } = await setup("");
    const limited = (user: TestUser) => request(app).post(`${path}/suggest`).set("Cookie", user.cookie).set(TEST_RATE_LIMIT_HEADER, "on").send({});
    for (let i = 0; i < 10; i += 1) expect((await limited(author)).status).toBe(200);
    expect((await limited(author)).status).toBe(429);
    expect((await limited(admin)).status).toBe(200);
  });
});
