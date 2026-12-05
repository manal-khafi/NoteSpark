import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { TEST_RATE_LIMIT_HEADER } from "../src/middlewares/rateLimitMiddleware";
import { containsPattern, findRanges, foldText, makeSnippet } from "../src/utils/searchText";
import { call, createFixtures } from "./memberTestUtils";
import type { TestUser } from "./memberTestUtils";

// Note search (GET /notes?q=): matching, visibility, filters, ranking, pagination, snippets,
// validation, rate limit, and nothing in the logs or the audit log. Runs against the development
// database with unique users; afterAll deletes only what this file created.
const queries = vi.hoisted(() => ({ count: 0 }));

// Prisma sends query events asynchronously, a little after each query: wait until none has
// arrived for 100 ms, so a count covers exactly one request (under a busy parallel run too).
async function settle() {
  for (let last = -1; last !== queries.count; ) {
    last = queries.count;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
vi.mock("../src/lib/prismaClient", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const client = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
  client.$on("query", () => {
    queries.count += 1;
  });
  return { prisma: client };
});
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("search-test");

afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

type Body = Record<string, unknown>;
type Range = { start: number; length: number };
type Item = {
  id: number;
  title: string;
  matchedIn: string[];
  titleMatches: Range[];
  snippet: { field: string; text: string; start: number; length: number; ranges: Range[] } | null;
};

// A team workspace: the owner (admin), the author and a mate in team A, a member in no team.
async function setup() {
  const admin = await fx.makeUser("admin", { firstName: "Ada" });
  const author = await fx.makeUser("author", { firstName: "Ana" });
  const mate = await fx.makeUser("mate", { firstName: "Mo" });
  const loner = await fx.makeUser("loner", { firstName: "Lou" });
  const ws = await fx.makeWorkspace(admin.id);
  for (const u of [author, mate, loner]) await fx.addMember(ws.id, u.id);
  const teamA = await prisma.team.create({ data: { workspaceId: ws.id, name: `Alpha ${fx.tag}` } });
  const teamB = await prisma.team.create({ data: { workspaceId: ws.id, name: `Beta ${fx.tag}` } });
  await prisma.teamMember.createMany({
    data: [
      { teamId: teamA.id, userId: admin.id, role: "lead" },
      { teamId: teamA.id, userId: author.id, role: "member" },
      { teamId: teamA.id, userId: mate.id, role: "member" },
      { teamId: teamB.id, userId: author.id, role: "member" },
    ],
  });
  return { admin, author, mate, loner, ws, teamA, teamB, base: `/api/workspaces/${ws.id}` };
}

async function create(user: TestUser, base: string, body: Body = {}) {
  const res = await call(user).post(`${base}/notes`, { title: "A note", ...body });
  expect(res.status).toBe(201);
  return res.body.note as { id: number; updatedAt: string };
}

async function tagNote(user: TestUser, base: string, noteId: number, name: string) {
  const res = await call(user).post(`${base}/notes/${noteId}/tags`, { name });
  expect([200, 201]).toContain(res.status);
}

const search = (user: TestUser, base: string, q: string, extra = "") =>
  call(user).get(`${base}/notes?q=${encodeURIComponent(q)}${extra}`);
const ids = (res: request.Response) => (res.body.notes as { id: number }[]).map((n) => n.id);
const found = async (user: TestUser, base: string, q: string, extra = "") => {
  const res = await search(user, base, q, extra);
  expect(res.status).toBe(200);
  return ids(res);
};

describe("text folding", () => {
  it("folds case, Latin accents and Arabic marks the same way as the SQL", async () => {
    expect(foldText("École Été ÇA")).toBe("ecole ete ca");
    expect(foldText("أَحْمَد إلى مدرسة")).toBe("احمد الي مدرسه");
    expect(foldText("été")).toBe("ete");
    expect(containsPattern("100%_a\\b")).toBe("%100\\%\\_a\\\\b%");
    // The same folding in Postgres (translate + lower), with no extension.
    const { FOLD_FROM, FOLD_TO } = await import("../src/utils/searchText");
    for (const text of ["École Été ÇA", "أَحْمَد إلى مدرسة", "été", "Ñandú Œuvre ﻻ"]) {
      const [row] = await prisma.$queryRaw<{ f: string }[]>`SELECT translate(lower(${text}), ${FOLD_FROM}, ${FOLD_TO}) AS f`;
      expect(row.f).toBe(foldText(text));
    }
  });

  it("maps matches back to the original text, across removed marks", () => {
    const text = "Notes: أَحْمَد and École";
    const ranges = findRanges(text, ["احمد", "ecole"]);
    expect(ranges.map((r) => text.slice(r.start, r.start + r.length))).toEqual(["أَحْمَد", "École"]);
  });

  it("cuts a plain-text snippet around the first match, with positions in the snippet", () => {
    const text = `${"word ".repeat(80)}needle here\nand ${"more ".repeat(80)}`;
    const cut = makeSnippet(text, findRanges(text, ["needle"]), 160);
    expect(cut.text.length).toBeLessThanOrEqual(162);
    expect(cut.text.startsWith("…") && cut.text.endsWith("…")).toBe(true);
    expect(cut.text).not.toContain("\n");
    expect(cut.text.slice(cut.ranges[0].start, cut.ranges[0].start + cut.ranges[0].length)).toBe("needle");
  });
});

describe("matching", () => {
  it("finds notes by title, content, bullet, takeaway and the caller's own tag, ranked in that order", async () => {
    const { author, base } = await setup();
    const tagged = await create(author, base, { title: "Tag only" });
    await tagNote(author, base, tagged.id, "Orbital");
    const bullet = await create(author, base, { title: "Bullet", bullets: ["the ORBIT changes"] });
    const takeaway = await create(author, base, { title: "Takeaway", takeaways: ["new orbit soon"] });
    const content = await create(author, base, { title: "Content", rawContent: "Talking about the orbit today." });
    const title = await create(author, base, { title: "Orbit review" });
    await create(author, base, { title: "Nothing here", rawContent: "orb it" });

    const res = await search(author, base, "orbit");
    expect(res.status).toBe(200);
    // Title, content, then bullets and takeaways (most recently updated first), then tags.
    expect(ids(res)).toEqual([title.id, content.id, takeaway.id, bullet.id, tagged.id]);
    const byId = new Map((res.body.notes as Item[]).map((n) => [n.id, n]));
    expect(byId.get(title.id)!.matchedIn).toEqual(["title"]);
    expect(byId.get(content.id)!.matchedIn).toEqual(["content"]);
    expect(byId.get(bullet.id)!.matchedIn).toEqual(["bullet"]);
    expect(byId.get(takeaway.id)!.matchedIn).toEqual(["takeaway"]);
    expect(byId.get(tagged.id)!.matchedIn).toEqual(["tag"]);
    expect(byId.get(title.id)!.titleMatches).toEqual([{ start: 0, length: 5 }]);
    expect(byId.get(title.id)!.snippet).toBeNull();
    expect(byId.get(bullet.id)!.snippet).toMatchObject({ field: "bullet", text: "the ORBIT changes", start: 4, length: 5 });

    // A pinned note comes first among notes of the same rank.
    await call(author).patch(`${base}/notes/${bullet.id}`, { isPinned: true });
    expect(await found(author, base, "orbit")).toEqual([title.id, content.id, bullet.id, takeaway.id, tagged.id]);
  });

  it("needs every word, in any field, ignoring case", async () => {
    const { author, base } = await setup();
    const both = await create(author, base, { title: "Budget MEETING", bullets: ["Quarterly numbers"] });
    const split = await create(author, base, { title: "Quarterly", rawContent: "the budget" });
    await create(author, base, { title: "Budget only" });
    expect((await found(author, base, "budget quarterly")).sort()).toEqual([both.id, split.id].sort());
    expect(await found(author, base, "  BUDGET   meeting  ")).toEqual([both.id]);
    expect(await found(author, base, "budget missingword")).toEqual([]);
  });

  it("matches French accents both ways, and Arabic with or without vowel marks and alef forms", async () => {
    const { author, base } = await setup();
    const fr = await create(author, base, { title: "Réunion de l'équipe", rawContent: "Prochaine étape : le café" });
    const plain = await create(author, base, { title: "Ecole", bullets: ["cafe"] });
    const ar = await create(author, base, { title: "اجتماع الفريق", rawContent: "ناقشنا مع أَحْمَد خطة المدرسة" });
    const ar2 = await create(author, base, { takeaways: ["احمد سيرسل الملخص"] });
    expect(await found(author, base, "reunion equipe")).toEqual([fr.id]);
    expect(await found(author, base, "RÉUNION")).toEqual([fr.id]);
    expect(await found(author, base, "école")).toEqual([plain.id]);
    expect((await found(author, base, "café")).sort()).toEqual([fr.id, plain.id].sort());
    expect((await found(author, base, "أحمد")).sort()).toEqual([ar.id, ar2.id].sort());
    expect((await found(author, base, "احمد")).sort()).toEqual([ar.id, ar2.id].sort());
    expect(await found(author, base, "المدرسه")).toEqual([ar.id]);
    expect(await found(author, base, "الفريق")).toEqual([ar.id]);

    const res = await search(author, base, "احمد");
    const item = (res.body.notes as Item[]).find((n) => n.id === ar.id)!;
    expect(item.matchedIn).toEqual(["content"]);
    const s = item.snippet!;
    expect(s.text.slice(s.start, s.start + s.length)).toBe("أَحْمَد");
  });

  it("treats % _ and \\ as plain text", async () => {
    const { author, base } = await setup();
    const percent = await create(author, base, { title: "100% sure" });
    const under = await create(author, base, { title: "file_name" });
    const slash = await create(author, base, { title: "back\\slash" });
    await create(author, base, { title: "100 sure and filename and backslash and backXslash" });
    expect(await found(author, base, "100%")).toEqual([percent.id]);
    expect(await found(author, base, "%%")).toEqual([]);
    expect(await found(author, base, "e_n")).toEqual([under.id]);
    expect(await found(author, base, "__")).toEqual([]);
    expect(await found(author, base, "k\\s")).toEqual([slash.id]);
    expect(await found(author, base, "\\\\")).toEqual([]);
  });

  it("returns a note matching in several fields once, with a plain-text snippet", async () => {
    const { author, base } = await setup();
    const long = `${"Intro words go here. ".repeat(20)}Then <b>kiwi</b> & "quotes" appear.\n${"Outro. ".repeat(40)}`;
    const note = await create(author, base, { title: "Kiwi", rawContent: long, bullets: ["kiwi", "kiwi again"], takeaways: ["kiwi"] });
    const tagged = await create(author, base, { title: "Other" });
    await tagNote(author, base, note.id, "kiwi");
    await tagNote(author, base, tagged.id, "unrelated");
    const res = await search(author, base, "kiwi");
    expect(ids(res)).toEqual([note.id]);
    const item = res.body.notes[0] as Item;
    expect(item.matchedIn).toEqual(["title", "content", "bullet", "takeaway", "tag"]);
    const s = item.snippet!;
    expect(s.field).toBe("content");
    expect(s.text).toContain('<b>kiwi</b> & "quotes"');
    expect(s.text.slice(s.start, s.start + s.length)).toBe("kiwi");
    expect(s.ranges[0]).toEqual({ start: s.start, length: s.length });
    expect(s.text.length).toBeLessThanOrEqual(162);
    expect(s.text).not.toContain("\n");
  });

  it("highlights every word in the title and the snippet", async () => {
    const { author, base } = await setup();
    await create(author, base, { title: "Plan the launch, then plan again", rawContent: "launch day plan" });
    const item = (await search(author, base, "plan launch")).body.notes[0] as Item;
    const marked = (text: string, ranges: Range[]) => ranges.map((r) => text.slice(r.start, r.start + r.length));
    expect(marked(item.title, item.titleMatches)).toEqual(["Plan", "launch", "plan"]);
    expect(marked(item.snippet!.text, item.snippet!.ranges)).toEqual(["launch", "plan"]);
  });
});

describe("visibility", () => {
  it("never shows another user's private note, not even to an admin or through a bullet or a tag", async () => {
    const { admin, author, mate, loner, teamA, base } = await setup();
    const priv = await create(author, base, { title: "Secret zephyr", bullets: ["zephyr"], takeaways: ["zephyr"] });
    await tagNote(author, base, priv.id, "zephyr");
    const team = await create(author, base, { title: "Team zephyr", visibility: "team", teamId: teamA.id });
    const lonerOwn = await create(loner, base, { rawContent: "my zephyr" });

    expect((await found(author, base, "zephyr")).sort()).toEqual([priv.id, team.id].sort());
    expect(await found(mate, base, "zephyr")).toEqual([team.id]);
    expect(await found(admin, base, "zephyr")).toEqual([team.id]);
    expect(await found(loner, base, "zephyr")).toEqual([lonerOwn.id]);
    // Words only in the private note's bullet, takeaway or tag find nothing for others.
    await call(author).patch(`${base}/notes/${priv.id}`, { title: "Hidden", bullets: ["quokka"] });
    expect(await found(admin, base, "quokka")).toEqual([]);
    expect(await found(mate, base, "quokka")).toEqual([]);
    expect(await found(author, base, "quokka")).toEqual([priv.id]);
  });

  it("matches the caller's own tag names only", async () => {
    const { admin, author, mate, teamA, base } = await setup();
    const team = await create(author, base, { title: "Shared", visibility: "team", teamId: teamA.id });
    await tagNote(mate, base, team.id, "Platypus");
    expect(await found(mate, base, "platypus")).toEqual([team.id]);
    expect(await found(author, base, "platypus")).toEqual([]);
    expect(await found(admin, base, "platypus")).toEqual([]);
    const res = await search(mate, base, "platypus");
    expect(res.body.notes[0].tags.map((t: { name: string }) => t.name)).toEqual(["Platypus"]);
  });

  it("searches the caller's Personal workspace", async () => {
    const { author } = await setup();
    const personal = `/api/workspaces/${author.personalId}`;
    const note = await create(author, personal, { title: "Personal walrus" });
    expect(await found(author, personal, "walrus")).toEqual([note.id]);
    expect((await search(author, personal, "walrus", "&visibility=team")).body.notes).toEqual([]);
  });
});

describe("with the filters", () => {
  it("combines with every filter and tag ANY / ALL", async () => {
    const { admin, author, teamA, teamB, base } = await setup();
    const a = await create(author, base, { title: "Ibex one", noteType: "lecture" });
    const b = await create(author, base, { title: "Ibex two", visibility: "team", teamId: teamA.id, noteType: "team_meeting" });
    const c = await create(author, base, { title: "Ibex three", visibility: "team", teamId: teamB.id });
    const d = await create(admin, base, { title: "Ibex four", visibility: "team", teamId: teamA.id });
    const archived = await create(author, base, { title: "Ibex archived" });
    await call(author).patch(`${base}/notes/${archived.id}`, { isArchived: true });
    await call(author).patch(`${base}/notes/${c.id}`, { isPinned: true });
    const t1 = await call(author).post(`${base}/tags`, { name: "first" });
    const t2 = await call(author).post(`${base}/tags`, { name: "second" });
    await request(app).put(`${base}/notes/${a.id}/tags`).set("Cookie", author.cookie).send({ tagIds: [t1.body.tag.id, t2.body.tag.id] });
    await request(app).put(`${base}/notes/${b.id}/tags`).set("Cookie", author.cookie).send({ tagIds: [t1.body.tag.id] });

    const sorted = (list: number[]) => [...list].sort((x, y) => x - y);
    expect(sorted(await found(author, base, "ibex"))).toEqual(sorted([a.id, b.id, c.id, d.id]));
    expect(await found(author, base, "ibex", "&visibility=private")).toEqual([a.id]);
    expect(sorted(await found(author, base, "ibex", "&visibility=team"))).toEqual(sorted([b.id, c.id, d.id]));
    expect(sorted(await found(author, base, "ibex", `&teamId=${teamA.id}`))).toEqual(sorted([b.id, d.id]));
    expect(await found(author, base, "ibex", "&noteType=lecture")).toEqual([a.id]);
    expect(await found(author, base, "ibex", `&authorId=${admin.id}`)).toEqual([d.id]);
    expect(sorted(await found(author, base, "ibex", "&authorId=me"))).toEqual(sorted([a.id, b.id, c.id]));
    expect(await found(author, base, "ibex", "&pinned=true")).toEqual([c.id]);
    expect(await found(author, base, "ibex", "&archived=true")).toEqual([archived.id]);
    expect(await found(author, base, "ibex", "&archived=all")).toHaveLength(5);
    expect(sorted(await found(author, base, "ibex", `&tagIds=${t1.body.tag.id},${t2.body.tag.id}&tagMatch=any`))).toEqual(sorted([a.id, b.id]));
    expect(await found(author, base, "ibex", `&tagIds=${t1.body.tag.id},${t2.body.tag.id}&tagMatch=all`)).toEqual([a.id]);
    const future = new Date(Date.now() + 86_400_000).toISOString();
    expect(await found(author, base, "ibex", `&createdFrom=${future}`)).toEqual([]);
    expect(await found(author, base, "ibex", `&createdTo=${future}`)).toHaveLength(4);
    // Another sort than relevance, still only the matches.
    expect(await found(author, base, "ibex", "&sort=title")).toEqual([c.id, d.id, a.id, b.id]);
  });
});

describe("pagination", () => {
  it("pages through the relevance order with no duplicates and no gaps", async () => {
    const { author, base } = await setup();
    const made: number[] = [];
    for (let i = 0; i < 4; i += 1) made.push((await create(author, base, { title: `Lynx ${i}` })).id);
    for (let i = 0; i < 4; i += 1) made.push((await create(author, base, { title: `Note ${i}`, rawContent: "a lynx" })).id);
    for (let i = 0; i < 3; i += 1) made.push((await create(author, base, { title: `Item ${i}`, bullets: ["lynx"] })).id);
    await call(author).patch(`${base}/notes/${made[9]}`, { isPinned: true });

    const all = await found(author, base, "lynx", "&limit=50");
    expect(all).toHaveLength(11);
    // total counts every match, on every page.
    expect((await search(author, base, "lynx", "&limit=2")).body.total).toBe(11);
    const firstTwo = await search(author, base, "lynx", "&limit=2");
    expect((await search(author, base, "lynx", `&limit=2&cursor=${firstTwo.body.nextCursor}`)).body.total).toBe(11);
    expect((await call(author).get(`${base}/notes?limit=1`)).body.total).toBe(11);
    for (const size of [1, 2, 3, 5]) {
      const seen: number[] = [];
      let cursor: string | null = null;
      do {
        const res = await search(author, base, "lynx", `&limit=${size}${cursor ? `&cursor=${cursor}` : ""}`);
        expect(res.status).toBe(200);
        expect(res.body.notes.length).toBeLessThanOrEqual(size);
        seen.push(...ids(res));
        cursor = res.body.nextCursor;
      } while (cursor);
      expect(seen).toEqual(all);
    }
    // Pages of another sort, with a search.
    const byTitle = await found(author, base, "lynx", "&sort=title&limit=50");
    const first = await search(author, base, "lynx", "&sort=title&limit=4");
    const second = await search(author, base, "lynx", `&sort=title&limit=50&cursor=${first.body.nextCursor}`);
    expect([...ids(first), ...ids(second)]).toEqual(byTitle);
  }, 30_000);

  it("refuses a cursor from another search or another sort", async () => {
    const { author, base } = await setup();
    for (let i = 0; i < 3; i += 1) await create(author, base, { title: `Gecko ${i} newt` });
    const { body } = await search(author, base, "gecko", "&limit=1");
    expect(body.nextCursor).toBeTruthy();
    expect((await search(author, base, "newt", `&limit=1&cursor=${body.nextCursor}`)).status).toBe(400);
    expect((await search(author, base, "gecko", `&sort=title&cursor=${body.nextCursor}`)).status).toBe(400);
    expect((await call(author).get(`${base}/notes?cursor=${body.nextCursor}`)).status).toBe(400);
    expect((await search(author, base, "gecko", "&cursor=garbage")).status).toBe(400);
  });

  it("uses the same number of queries for 3 matches and 30 (no N+1)", async () => {
    const { author, teamA, base } = await setup();
    const count = async () => {
      await settle();
      queries.count = 0;
      const res = await search(author, base, "heron", "&limit=50");
      expect(res.status).toBe(200);
      await settle();
      return { queries: queries.count, notes: res.body.notes.length };
    };
    const add = async (n: number) => {
      for (let i = 0; i < n; i += 1) {
        const note = await create(author, base, { title: `Heron ${i}`, rawContent: "heron", bullets: ["heron"], takeaways: ["heron"], visibility: "team", teamId: teamA.id });
        await tagNote(author, base, note.id, `heron${i % 3}`);
      }
    };
    await add(3);
    const small = await count();
    await add(27);
    const big = await count();
    expect(small.notes).toBe(3);
    expect(big.notes).toBe(30);
    expect(big.queries).toBe(small.queries);
  }, 30_000);
});

describe("validation, rate limit and privacy", () => {
  it("refuses a search that is too short, too long or has too many words", async () => {
    const { author, base } = await setup();
    for (const q of ["a", " a ", "   ", "َُ", "x".repeat(101), "a b c d e f g h i j k"]) {
      const res = await search(author, base, q);
      expect(res.status).toBe(400);
    }
    expect((await search(author, base, "x".repeat(100))).status).toBe(200);
    expect((await call(author).get(`${base}/notes?q=ab&q=cd`)).status).toBe(400);
    expect((await call(author).get(`${base}/notes?sort=relevance`)).status).toBe(400);
    expect((await call(author).get(`${base}/notes?q=ab%00cd`)).status).toBe(400);
  });

  it("allows 30 searches a minute per user, separately from plain reads", async () => {
    const { author, mate, base } = await setup();
    const limited = (u: TestUser, q?: string) =>
      request(app)
        .get(`${base}/notes${q ? `?q=${q}` : ""}`)
        .set("Cookie", u.cookie)
        .set(TEST_RATE_LIMIT_HEADER, "on");
    for (let i = 0; i < 30; i += 1) expect((await limited(author, "abc")).status).toBe(200);
    const blocked = await limited(author, "abc");
    expect(blocked.status).toBe(429);
    expect(blocked.body.message).toBe("Too many requests. Please wait a moment and try again.");
    expect((await limited(author)).status).toBe(200);
    expect((await limited(mate, "abc")).status).toBe(200);
  });

  it("writes nothing about searches to the logs or the audit log", async () => {
    const { admin, author, teamA, ws, base } = await setup();
    await create(author, base, { title: "Team pelican", rawContent: "pelican secret content", visibility: "team", teamId: teamA.id });
    const auditBefore = await prisma.auditLog.count({ where: { workspaceId: ws.id } });
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    try {
      await search(admin, base, "pelican secret");
      await search(author, base, "pelican", "&cursor=bad");
      await search(author, base, "p");
      const printed = spies.flatMap((spy) => spy.mock.calls.flat().map(String)).join(" ");
      expect(printed).not.toMatch(/pelican|secret/i);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(await prisma.auditLog.count({ where: { workspaceId: ws.id } })).toBe(auditBefore);
  });
});
