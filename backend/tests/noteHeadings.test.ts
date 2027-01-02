import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { TEMPLATES, templateText } from "./templatesForTests";
import { prisma } from "../src/lib/prismaClient";
import { buildFallbackStructure } from "../src/services/aiService";
import { TEMPLATE_HEADINGS, headingLabel, withoutEmptyHeadings, withoutHeadingSuggestions } from "../src/utils/noteHeadings";
import { call, createFixtures } from "./memberTestUtils";

// Headings (from a template or typed) never become suggestions, and content is never lost.
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));
const fx = createFixtures("headings-test");
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

const LANGUAGES = ["en", "fr", "ar"] as const;
const TYPES = ["lecture", "team_meeting", "study_session", "general"] as const;
const all = LANGUAGES.flatMap((language) => TYPES.map((type) => [language, type] as const));
const CONTENT = {
  en: "we launch Monday",
  fr: "on lance lundi",
  ar: "نطلق يوم الاثنين",
};

describe("templates in every language", () => {
  it.each(all)("%s %s: empty, nothing is left", (language, type) => {
    expect(withoutEmptyHeadings(templateText(type, language)).trim()).toBe("");
    for (const label of TEMPLATES[language][type]) expect(headingLabel(`${label}:`), label).toBe(label);
  });

  it.each(all)("%s %s: text on the same line as any heading is kept exactly", (language, type) => {
    const lines = templateText(type, language).split("\n\n");
    for (let i = 0; i < lines.length; i++) {
      for (const space of [" ", "", "\u00a0", "  "]) {
        const written = `${lines[i]}${space}${CONTENT[language]}`;
        const note = lines.map((line, j) => (j === i ? written : line)).join("\n\n");
        expect(withoutEmptyHeadings(note).trim(), written).toBe(written);
        const found = buildFallbackStructure(withoutEmptyHeadings(note));
        expect(found.bullets.join(" "), written).toContain(CONTENT[language]);
        expect(withoutHeadingSuggestions(note, found).bullets.join(" "), written).toContain(CONTENT[language]);
      }
    }
  });

  it.each(all)("%s %s: text under a heading keeps that heading, the others go", (language, type) => {
    const lines = templateText(type, language).split("\n\n");
    for (let i = 0; i < lines.length; i++) {
      const note = lines.map((line, j) => (j === i ? `${line}\n${CONTENT[language]}` : line)).join("\n\n");
      expect(withoutEmptyHeadings(note).trim()).toBe(`${lines[i]}\n${CONTENT[language]}`);
      expect(buildFallbackStructure(withoutEmptyHeadings(note)).bullets).toEqual([CONTENT[language]]);
    }
  });
});

describe("what counts as a heading", () => {
  it("knows every template heading, and only those start a section with text on the same line", () => {
    expect(new Set(TEMPLATE_HEADINGS)).toEqual(new Set(all.flatMap(([language, type]) => TEMPLATES[language][type])));
    expect(withoutEmptyHeadings("Topic:\n\nAgenda: the launch")).toBe("\nAgenda: the launch");
    for (const note of ["Action items:\nSara: write the README", "Actions à faire :\nNadia : préparer la démo", "المهام:\nسارة: كتابة الملف"]) {
      expect(withoutEmptyHeadings(note)).toBe(note);
    }
  });

  it.each([
    "Decisions: we launch Monday", "Décisions : on lance lundi", "Décisions\u00a0: on lance lundi", "القرارات: نطلق يوم الاثنين", "القرارات : نطلق",
    "- Decisions: we launch Monday", "Decisions:we launch Monday", "Decisions: ?", "Decisions: 5", "Decisions: 👍", "Decisions: https://example.com", "Decisions: a:",
    "At 10:", "Chapter 3:", "a/b:", "We all agreed to launch Monday:", "We launch Monday", "Decisions", "12:30",
  ])("keeps %s", (line) => {
    expect(headingLabel(line)).toBeNull();
    expect(withoutEmptyHeadings(`Topic:\n\n${line}\n\nSummary:`)).toContain(line);
  });

  it.each(["Decisions:", "Décisions :", "Décisions\u202f:", "القرارات:", "\u200fالقرارات:\u200f", "- Decisions:", "  Decisions:  ", "القرارات："])("drops %j when empty", (line) => {
    expect(withoutEmptyHeadings(`Hello there\n${line}\n- [ ] \n- `).trim()).toBe("Hello there");
  });

  it("changes no other line", () => {
    const note = "Intro  line\r\n\r\nDecisions:\r\n- [ ] Call Sam\r\n  * two  spaces\r\n\r\nQuestions:\r\n";
    expect(withoutEmptyHeadings(note).trimEnd()).toBe("Intro  line\n\nDecisions:\n- [ ] Call Sam\n  * two  spaces");
  });
});

describe("suggestions", () => {
  const task = (title: string) => ({ title });
  it("drops headings and questions, keeps content", () => {
    const note = "Decisions:\nWe launch Monday\n\nQuestions:\nShould we create a proof?\n\nAction items:\nSend the plan\n\nSummary\n\nSummary:\nGood";
    const found = withoutHeadingSuggestions(note, {
      bullets: ["Decisions", "decisions:", "We launch Monday", "Summary", "Should we create a proof?"],
      takeaways: ["Action items:", "Good"],
      tasks: [task("Action items"), task("Send the plan"), task("Should we create a proof")],
    });
    expect(found.bullets).toEqual(["We launch Monday", "Summary", "Should we create a proof?"]);
    expect(found.takeaways).toEqual(["Good"]);
    expect(found.tasks).toEqual([task("Send the plan")]);
  });

  it.each([
    ["Questions: Should we create a proof?", "Should we create a proof?"],
    ["Questions : Il faut réviser la preuve ?", "Il faut réviser la preuve ?"],
    ["الأسئلة: هل يجب إعداد البرهان؟", "هل يجب إعداد البرهان؟"],
  ])("a question on the same line is not a task: %s", (note, question) => {
    const own = buildFallbackStructure(note);
    expect(withoutHeadingSuggestions(note, own).tasks).toEqual([]);
    expect(own.bullets.join(" ")).toContain(question.replace(/[.;]$/, ""));
    expect(withoutHeadingSuggestions(note, { bullets: [], takeaways: [], tasks: [task(question)] }).tasks).toEqual([]);
  });
});

describe("Structure with AI", () => {
  async function note(rawContent: string) {
    const user = await fx.makeUser("author");
    const ws = await fx.makeWorkspace(user.id);
    const base = `/api/workspaces/${ws.id}/notes`;
    const created = (await call(user).post(base, { title: "Note", rawContent })).body.note;
    return { created, ask: () => call(user).post(`${base}/${created.id}/structure`, { allowExternal: true }) };
  }

  it.each(LANGUAGES)("%s: only headings: 400, and nothing is sent", async (language) => {
    const sent = vi.fn();
    vi.stubGlobal("fetch", sent);
    const res = await (await note(templateText("team_meeting", language))).ask();
    expect([res.status, res.body.code]).toEqual([400, "NOTE_EMPTY"]);
    expect(sent).not.toHaveBeenCalled();
  });

  it.each(LANGUAGES)("%s: sends no empty heading, drops a model's headings, and never changes the note", async (language) => {
    const [first, second, ...rest] = templateText("team_meeting", language).split("\n\n");
    const text = [first, `${second} ${CONTENT[language]}`, ...rest].join("\n\n");
    const { created, ask } = await note(text);
    const answer = {
      bullets: [first, CONTENT[language]],
      takeaways: [rest[0]],
      tasks: [{ title: rest[2], description: null, dueDate: null }],
      meta: { provider: "openai_compatible", model: "m", fallbackUsed: false, language },
    };
    const sent = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => answer });
    vi.stubGlobal("fetch", sent);
    const { suggestions } = (await ask()).body;
    expect(JSON.parse(sent.mock.calls[0][1].body).rawContent.trim()).toBe(`${second} ${CONTENT[language]}`);
    expect(suggestions).toEqual({ bullets: [CONTENT[language]], takeaways: [], tasks: [] });
    expect((await prisma.note.findUniqueOrThrow({ where: { id: created.id } })).rawContent).toBe(text);
  });

  it.each(LANGUAGES)("%s: the backend's own rules, when the AI service is down", async (language) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    const [first, second, ...rest] = templateText("team_meeting", language).split("\n\n");
    const { suggestions, source } = (await (await note([first, `${second}\n${CONTENT[language]}`, ...rest].join("\n\n"))).ask()).body;
    expect(source).toBe("backend-fallback");
    expect(suggestions).toEqual({ bullets: [CONTENT[language]], takeaways: [CONTENT[language]], tasks: [] });
  });
});
