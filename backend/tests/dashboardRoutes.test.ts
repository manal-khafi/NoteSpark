import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { TEST_RATE_LIMIT_HEADER } from "../src/middlewares/rateLimitMiddleware";
import { addDays, utcToday } from "../src/services/taskService";
import { call, createFixtures, type TestUser } from "./memberTestUtils";

vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("dash-test");
const today = utcToday();
const day = (n: number) => addDays(today, n);

afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

const dashboard = (user: TestUser, base: string, query = `?today=${today}&tzOffset=0`) => call(user).get(`${base}/dashboard${query}`);

// A team workspace: admin (owner, in no team), mate (in the team), loner (in no team), and a
// deactivated member. Notes, tags, tasks, invitations and audit entries with known numbers.
async function world() {
  const admin = await fx.makeUser("admin", { firstName: "Ada" });
  const mate = await fx.makeUser("mate", { firstName: "Mo" });
  const loner = await fx.makeUser("loner", { firstName: "Lu" });
  const gone = await fx.makeUser("gone", { firstName: "Gus" });
  const ws = await fx.makeWorkspace(admin.id);
  await fx.addMember(ws.id, mate.id);
  await fx.addMember(ws.id, loner.id);
  await fx.addMember(ws.id, gone.id);
  await prisma.user.update({ where: { id: gone.id }, data: { isActive: false } });
  const team = await prisma.team.create({ data: { workspaceId: ws.id, name: `Team ${fx.tag}` } });
  await prisma.teamMember.create({ data: { teamId: team.id, userId: mate.id, role: "member" } });
  const base = `/api/workspaces/${ws.id}`;

  const note = async (user: TestUser, body: Record<string, unknown>) => {
    const res = await call(user).post(`${base}/notes`, { rawContent: "", ...body });
    expect(res.status).toBe(201);
    return res.body.note as { id: number; title: string };
  };
  const teamNote = await note(mate, { title: "TEAMNOTE lecture", noteType: "lecture", visibility: "team", teamId: team.id });
  await call(mate).patch(`${base}/notes/${teamNote.id}`, { isPinned: true });
  const matePrivate = await note(mate, { title: "MATESECRET plan", noteType: "team_meeting" });
  const adminPrivate = await note(admin, { title: "ADMINSECRET draft", noteType: "general" });
  const lonerPrivate = await note(loner, { title: "LONERSECRET idea", noteType: "study_session" });
  const archived = await note(mate, { title: "Archived one", noteType: "general" });
  await call(mate).patch(`${base}/notes/${archived.id}`, { isArchived: true });

  // Tags: mate's on two notes, admin's on the team note.
  const tag = async (user: TestUser, name: string, noteIds: number[]) => {
    const created = (await call(user).post(`${base}/tags`, { name })).body.tag as { id: number };
    for (const id of noteIds) await request(app).put(`${base}/notes/${id}/tags`).set("Cookie", user.cookie).send({ tagIds: [created.id] });
    return created;
  };
  const mateTag = await tag(mate, `alpha-${fx.tag}`, [teamNote.id, matePrivate.id]);
  await tag(mate, `unused-${fx.tag}`, []);
  await tag(admin, `beta-${fx.tag}`, [teamNote.id]);

  // Mate's tasks (today is the server's UTC date).
  const task = async (user: TestUser, body: Record<string, unknown>) => {
    const res = await call(user).post(`${base}/tasks`, body);
    expect(res.status).toBe(201);
    return res.body.task as { id: number };
  };
  await task(mate, { title: "Overdue", dueDate: day(-3), assignedToId: mate.id });
  await task(mate, { title: "Today", dueDate: today, assignedToId: mate.id });
  await task(mate, { title: "Soon", dueDate: day(5), assignedToId: mate.id, noteId: teamNote.id });
  await task(mate, { title: "Later", dueDate: day(20) });
  await task(mate, { title: "Whenever" });
  const done = await task(mate, { title: "Done today", assignedToId: mate.id });
  await call(mate).patch(`${base}/tasks/${done.id}`, { status: "completed" });
  const doneBefore = await task(mate, { title: "Done before" });
  await call(mate).patch(`${base}/tasks/${doneBefore.id}`, { status: "completed" });
  await prisma.task.update({ where: { id: doneBefore.id }, data: { completedAt: new Date(`${day(-3)}T12:00:00.000Z`) } });
  // From mate's private note, assigned to loner: loner sees it, but never the note.
  const hidden = await task(mate, { title: "For Lu", noteId: matePrivate.id, assignedToId: loner.id, dueDate: day(1) });
  // Admin's own task, from their private note.
  await task(admin, { title: "Admin task", noteId: adminPrivate.id });

  return { admin, mate, loner, gone, ws, team, base, teamNote, matePrivate, adminPrivate, lonerPrivate, mateTag, hidden };
}

describe("dashboard sections", () => {
  it("myTasks, recentNotes, myTags and charts are right for a team member, with a full 14-day series", async () => {
    const w = await world();
    const res = await dashboard(w.mate, w.base);
    expect(res.status).toBe(200);
    const s = res.body.sections;

    expect(s.overview.data).toMatchObject({
      workspace: { id: w.ws.id, type: "team" },
      role: "member",
      isOwner: false,
      memberCount: 3,
      teamCount: 1,
      myTeams: [{ id: w.team.id, role: "member", memberCount: 1 }],
      // teamNote + matePrivate (archived left out).
      readableNotes: 2,
      // Overdue, Today, Soon, Later, Whenever, For Lu.
      readableOpenTasks: 6,
    });

    // Mine: assigned to me, or created by me and unassigned. "For Lu" is created for someone else.
    expect(s.myTasks.status).toBe("ok");
    expect(s.myTasks.data.counts).toEqual({ open: 5, overdue: 1, dueToday: 1, dueNext7Days: 1, completedLast7Days: 2, assignedToOthers: 1 });
    expect(s.myTasks.data.next.map((t: { title: string }) => t.title)).toEqual(["Overdue", "Today", "Soon", "Later", "Whenever"]);
    expect(s.myTasks.data.next[2].sourceNote).toMatchObject({ id: w.teamNote.id });

    expect(s.recentNotes.data.recent.map((n: { id: number }) => n.id).sort()).toEqual([w.teamNote.id, w.matePrivate.id].sort());
    expect(s.recentNotes.data.pinned.map((n: { id: number }) => n.id)).toEqual([w.teamNote.id]);
    const pinned = s.recentNotes.data.pinned[0];
    expect(pinned).toMatchObject({ noteType: "lecture", visibility: "team", team: { id: w.team.id }, isPinned: true });
    // The caller's tags only: never the admin's beta.
    expect(pinned.tags.map((t: { name: string }) => t.name)).toEqual([`alpha-${fx.tag}`]);

    expect(s.myTags.data.tags).toEqual([{ id: w.mateTag.id, name: `alpha-${fx.tag}`, color: expect.any(String), count: 2 }]);

    expect(s.charts.data.notesByType).toEqual({ lecture: 1, team_meeting: 1, study_session: 0, general: 0 });
    expect(s.charts.data.tasksByStatus).toEqual({ open: 6, completed: 2 });
    const series = s.charts.data.tasksCompletedPerDay as { date: string; count: number }[];
    expect(series).toHaveLength(14);
    expect(series[0].date).toBe(day(-13));
    expect(series[13]).toEqual({ date: today, count: 1 });
    expect(series.find((d) => d.date === day(-3))!.count).toBe(1);
    expect(series.reduce((sum, d) => sum + d.count, 0)).toBe(2);

    // Not an admin: the admin sections are absent, not errors.
    expect(Object.keys(s).sort()).toEqual(["charts", "myInvitations", "myTags", "myTasks", "overview", "recentNotes"]);
  });

  it("the admin sections: people, invitations (no tokens) and activity with its 14-day series", async () => {
    const w = await world();
    const invited = await call(w.admin).post(`${w.base}/invitations`, { emails: [`a-${fx.tag}@notespark.test`, `b-${fx.tag}@notespark.test`], teamId: w.team.id });
    expect(invited.status).toBe(201);
    const links = invited.body.results.map((r: { link?: string }) => r.link).filter(Boolean) as string[];
    // One expires within 48 hours.
    const first = invited.body.results[0].invitation.id as number;
    await prisma.invitation.update({ where: { id: first }, data: { expiresAt: new Date(Date.now() + 3_600_000) } });

    const res = await dashboard(w.admin, w.base);
    const s = res.body.sections;
    expect(s.overview.data).toMatchObject({ role: "admin", isOwner: true, memberCount: 3 });
    // Admin reads team notes and their own: teamNote + adminPrivate, never mate's or loner's private notes.
    expect(s.overview.data.readableNotes).toBe(2);
    // Admin reads: "Soon" (team note), "Admin task". Never mate's private tasks.
    expect(s.overview.data.readableOpenTasks).toBe(2);
    expect(s.charts.data.notesByType).toEqual({ lecture: 1, team_meeting: 0, study_session: 0, general: 1 });

    expect(s.people.data).toMatchObject({ admins: 1, members: 2, owner: { id: w.admin.id }, deactivated: 1, teams: [{ id: w.team.id, memberCount: 1 }] });
    expect(s.people.data.newest).toHaveLength(4);
    expect(s.invitations.data).toMatchObject({ pending: 2, expiringSoon: 1 });
    expect(s.invitations.data.recent[0]).toMatchObject({ role: "member", team: { id: w.team.id } });
    expect(Object.keys(s.invitations.data.recent[0]).sort()).toEqual(["email", "expiresAt", "id", "role", "team"]);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/token/i);
    for (const link of links) expect(text).not.toContain(new URL(link).searchParams.get("token")!);

    // NOTE_CREATED (team note), TASK_CREATED (Soon), two INVITATION_CREATED... all today.
    expect(s.activity.data.latest.length).toBeGreaterThanOrEqual(4);
    expect(s.activity.data.latest.length).toBeLessThanOrEqual(8);
    expect(s.activity.data.latest[0]).toHaveProperty("actor");
    const perDay = s.activity.data.perDay as { date: string; count: number }[];
    expect(perDay).toHaveLength(14);
    const total = await prisma.auditLog.count({ where: { workspaceId: w.ws.id } });
    expect(perDay[13]).toEqual({ date: today, count: total });
    expect(perDay.slice(0, 13).every((d) => d.count === 0)).toBe(true);
  });
});

describe("privacy", () => {
  it("a task from a hidden note shows noteHidden with nothing about the note", async () => {
    const w = await world();
    const res = await dashboard(w.loner, w.base);
    const s = res.body.sections;
    const forLu = s.myTasks.data.next.find((t: { id: number }) => t.id === w.hidden.id);
    expect(forLu).toMatchObject({ title: "For Lu", noteHidden: true, sourceNote: null });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("MATESECRET");
    expect(text).not.toContain(`"id":${w.matePrivate.id},`);
    // Loner reads their own note only, and the one task assigned to them.
    expect(s.overview.data).toMatchObject({ readableNotes: 1, readableOpenTasks: 1 });
    expect(s.myTags.status).toBe("empty");
    expect(s.people).toBeUndefined();
    expect(s.invitations).toBeUndefined();
    expect(s.activity).toBeUndefined();
  });

  it("no one sees another user's private notes, in lists or counts", async () => {
    const w = await world();
    for (const user of [w.admin, w.mate, w.loner]) {
      const text = JSON.stringify((await dashboard(user, w.base)).body);
      for (const [owner, title] of [
        [w.mate, "MATESECRET"],
        [w.admin, "ADMINSECRET"],
        [w.loner, "LONERSECRET"],
      ] as const) {
        if (owner !== user) expect(text).not.toContain(title);
      }
    }
  });

  it("myInvitations lists only the caller's own invitations to other workspaces", async () => {
    const w = await world();
    const other = await fx.makeWorkspace(w.admin.id, `Other ${fx.tag}`);
    expect((await call(w.admin).post(`/api/workspaces/${other.id}/invitations`, { emails: [w.loner.email] })).status).toBe(201);
    // An invitation to this same workspace is not shown here.
    await call(w.admin).post(`${w.base}/invitations`, { emails: [w.loner.email] });

    const loner = (await dashboard(w.loner, w.base)).body.sections.myInvitations;
    expect(loner.status).toBe("ok");
    expect(loner.data.invitations).toHaveLength(1);
    expect(loner.data.invitations[0]).toMatchObject({ workspaceId: other.id, workspaceName: `Other ${fx.tag}`, inviterFirstName: "Ada" });
    expect(JSON.stringify(loner)).not.toMatch(/token/i);
    expect((await dashboard(w.mate, w.base)).body.sections.myInvitations).toMatchObject({ status: "empty", data: { invitations: [] } });
  });

  it("a non-member gets 404; no session 401; bad parameters 400", async () => {
    const w = await world();
    const stranger = await fx.makeUser("stranger");
    expect((await dashboard(stranger, w.base)).status).toBe(404);
    expect((await request(app).get(`${w.base}/dashboard`)).status).toBe(401);
    for (const q of ["?today=2031-02-30", "?tzOffset=900", "?tzOffset=abc", "?extra=1"]) {
      expect((await dashboard(w.mate, w.base, q)).status, q).toBe(400);
    }
    expect((await dashboard(w.mate, w.base, "")).status).toBe(200);
  });

  it("a Personal workspace has only the personal sections", async () => {
    const w = await world();
    const base = `/api/workspaces/${w.mate.personalId}`;
    await call(w.mate).post(`${base}/notes`, { title: "Mine", rawContent: "" });
    const res = await dashboard(w.mate, base);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.sections).sort()).toEqual(["charts", "myTags", "myTasks", "overview", "recentNotes"]);
    expect(res.body.sections.overview.data).toMatchObject({ workspace: { type: "personal" }, readableNotes: 1, teamCount: 0, myTeams: [] });
  });
});

describe("robustness and limits", () => {
  it("one failing section doesn't break the others, and its error says nothing", async () => {
    const w = await world();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(prisma.tag, "findMany").mockRejectedValueOnce(new Error("SECRET_DB_DETAIL"));
    const res = await dashboard(w.mate, w.base);
    expect(res.status).toBe(200);
    expect(res.body.sections.myTags).toEqual({ status: "error", message: "This part of the dashboard couldn’t be loaded." });
    for (const key of ["overview", "myTasks", "recentNotes", "charts", "myInvitations"]) {
      expect(["ok", "empty"]).toContain(res.body.sections[key].status);
    }
    expect(JSON.stringify(res.body)).not.toContain("SECRET_DB_DETAIL");
    const logged = JSON.stringify(errors.mock.calls);
    expect(logged).toContain("myTags");
    expect(logged).not.toContain("SECRET_DB_DETAIL");
  });

  it("logs no titles or names", async () => {
    const w = await world();
    const logged: unknown[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(...args));
    }
    vi.spyOn(prisma.note, "findMany").mockRejectedValueOnce(new Error("TEAMNOTE Mo"));
    await dashboard(w.mate, w.base);
    await dashboard(w.admin, w.base);
    expect(JSON.stringify(logged.map(String))).not.toMatch(/TEAMNOTE|MATESECRET|Ada|Mo\b|Lu\b/);
  });

  it("is rate limited: 60 a minute per user", async () => {
    const w = await world();
    const get = () => request(app).get(`${w.base}/dashboard`).set("Cookie", w.loner.cookie).set(TEST_RATE_LIMIT_HEADER, "on");
    for (let i = 0; i < 60; i++) expect((await get()).status).toBe(200);
    expect((await get()).status).toBe(429);
  });
});
