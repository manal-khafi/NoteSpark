import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prismaClient";
import {
  ALREADY_IN_TEAM,
  NOT_WORKSPACE_MEMBER,
  ONLY_ADMINS_ADD_LEADS,
  PERSONAL_NO_TEAMS,
  TEAM_MEMBER_NOT_FOUND,
  TEAM_NAME_TAKEN,
} from "../src/services/teamService";
import { call, createFixtures } from "./memberTestUtils";

// Runs against the development database with unique users; afterAll deletes only what this
// file created (see memberTestUtils).
vi.mock("../src/services/emailService", () => ({ sendEmail: vi.fn() }));

const fx = createFixtures("team-test");
const NOT_FOUND = { message: "Workspace not found." };
const TEAM_NOT_FOUND = { message: "Team not found." };
const FORBIDDEN = { message: "You don’t have permission to do this." };

afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

// A team workspace with an admin owner, a lead and members of team A, a plain member outside
// any team, and another workspace with its own team.
async function setup() {
  const owner = await fx.makeUser("owner");
  const lead = await fx.makeUser("lead");
  const member = await fx.makeUser("member");
  const loner = await fx.makeUser("loner");
  const otherLead = await fx.makeUser("other-lead");
  const outsider = await fx.makeUser("outsider");
  const ws = await fx.makeWorkspace(owner.id);
  for (const u of [lead, member, loner, otherLead]) await fx.addMember(ws.id, u.id);
  const teamA = await prisma.team.create({ data: { workspaceId: ws.id, name: `Alpha ${fx.tag}` } });
  const teamB = await prisma.team.create({ data: { workspaceId: ws.id, name: `Beta ${fx.tag}` } });
  await prisma.teamMember.createMany({
    data: [
      { teamId: teamA.id, userId: lead.id, role: "lead" },
      { teamId: teamA.id, userId: otherLead.id, role: "lead" },
      { teamId: teamA.id, userId: member.id, role: "member" },
    ],
  });
  const elsewhere = await fx.makeWorkspace(outsider.id);
  const foreignTeam = await prisma.team.create({ data: { workspaceId: elsewhere.id, name: `Foreign ${fx.tag}` } });
  const base = `/api/workspaces/${ws.id}`;
  return { owner, lead, member, loner, otherLead, outsider, ws, teamA, teamB, elsewhere, foreignTeam, base };
}

const teamRole = async (teamId: number, userId: number) =>
  (await prisma.teamMember.findUnique({ where: { teamId_userId: { teamId, userId } }, select: { role: true } }))
    ?.role ?? null;

describe("GET /teams", () => {
  it("lists teams with member counts and the caller's role, for any member", async () => {
    const { lead, loner, teamA, teamB, base, outsider, owner } = await setup();
    const res = await call(lead).get(`${base}/teams`);
    expect(res.status).toBe(200);
    expect(res.body.teams).toEqual([
      { id: teamA.id, name: teamA.name, memberCount: 3, myRole: "lead", createdAt: expect.any(String) },
      { id: teamB.id, name: teamB.name, memberCount: 0, myRole: null, createdAt: expect.any(String) },
    ]);
    expect((await call(loner).get(`${base}/teams`)).body.teams.map((t: { myRole: null }) => t.myRole)).toEqual([
      null,
      null,
    ]);
    expect((await call(outsider).get(`${base}/teams`)).body).toEqual(NOT_FOUND);
    expect((await call(owner).get(`/api/workspaces/${owner.personalId}/teams`)).body).toEqual({ teams: [] });
  });
});

describe("team CRUD", () => {
  it("lets an admin create, rename and delete teams", async () => {
    const { owner, base, ws } = await setup();
    const created = await call(owner).post(`${base}/teams`, { name: `  Gamma ${fx.tag}  ` });
    expect(created.status).toBe(201);
    expect(created.body.team).toMatchObject({ name: `Gamma ${fx.tag}`, memberCount: 0, myRole: null });
    const id = created.body.team.id;

    const renamed = await call(owner).patch(`${base}/teams/${id}`, { name: `Delta ${fx.tag}` });
    expect(renamed.status).toBe(200);
    expect(renamed.body.team).toEqual({ id, name: `Delta ${fx.tag}` });

    const removed = await call(owner).delete(`${base}/teams/${id}`);
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ notesMadePrivate: 0 });
    expect(await prisma.team.count({ where: { id, workspaceId: ws.id } })).toBe(0);
  });

  it("keeps names unique in a workspace (case-insensitive) and validates them", async () => {
    const { owner, teamA, teamB, base, outsider, elsewhere } = await setup();
    const dup = await call(owner).post(`${base}/teams`, { name: teamA.name.toUpperCase() });
    expect(dup.status).toBe(409);
    expect(dup.body).toEqual({ message: TEAM_NAME_TAKEN, code: "TEAM_NAME_TAKEN" });
    expect((await call(owner).patch(`${base}/teams/${teamB.id}`, { name: teamA.name })).status).toBe(409);
    // Renaming a team to its own name is fine.
    expect((await call(owner).patch(`${base}/teams/${teamA.id}`, { name: teamA.name })).status).toBe(200);
    // The same name in another workspace is fine.
    expect((await call(outsider).post(`/api/workspaces/${elsewhere.id}/teams`, { name: teamA.name })).status).toBe(201);

    for (const name of ["x", "a".repeat(61), "   ", 42]) {
      const res = await call(owner).post(`${base}/teams`, { name });
      expect(res.status).toBe(400);
    }
  });

  it("is admin only, never in a Personal space, and 404 for another workspace's team", async () => {
    const { lead, member, owner, outsider, teamA, foreignTeam, base } = await setup();
    expect((await call(lead).post(`${base}/teams`, { name: "Nope" })).body).toEqual(FORBIDDEN);
    expect((await call(member).patch(`${base}/teams/${teamA.id}`, { name: "Nope" })).status).toBe(403);
    expect((await call(lead).delete(`${base}/teams/${teamA.id}`)).status).toBe(403);
    expect((await call(outsider).post(`${base}/teams`, { name: "Nope" })).body).toEqual(NOT_FOUND);

    expect((await call(owner).patch(`${base}/teams/${foreignTeam.id}`, { name: "Nope" })).body).toEqual(TEAM_NOT_FOUND);
    expect((await call(owner).delete(`${base}/teams/${foreignTeam.id}`)).body).toEqual(TEAM_NOT_FOUND);
    expect((await call(owner).delete(`${base}/teams/abc`)).status).toBe(404);
    expect(await prisma.team.count({ where: { id: foreignTeam.id } })).toBe(1);

    const personal = await call(owner).post(`/api/workspaces/${owner.personalId}/teams`, { name: "Solo" });
    expect(personal.status).toBe(403);
    expect(personal.body).toEqual({ message: PERSONAL_NO_TEAMS });
  });

  it("deleting a team makes its notes private and leaves other teams' notes alone", async () => {
    const { owner, lead, member, teamA, teamB, ws, base } = await setup();
    const note = (teamId: number, userId: number) =>
      prisma.note.create({
        data: { workspaceId: ws.id, userId, teamId, visibility: "team", title: "T", rawContent: "-" },
      });
    const a1 = await note(teamA.id, lead.id);
    const a2 = await note(teamA.id, member.id);
    const b1 = await note(teamB.id, owner.id);
    const priv = await prisma.note.create({ data: { workspaceId: ws.id, userId: lead.id, title: "P", rawContent: "-" } });

    const res = await call(owner).delete(`${base}/teams/${teamA.id}`);
    expect(res.body).toEqual({ notesMadePrivate: 2 });
    for (const id of [a1.id, a2.id]) {
      expect(await prisma.note.findUniqueOrThrow({ where: { id }, select: { visibility: true, teamId: true, userId: true } }))
        .toMatchObject({ visibility: "private", teamId: null });
    }
    expect((await prisma.note.findUniqueOrThrow({ where: { id: a1.id } })).userId).toBe(lead.id);
    expect(await prisma.note.findUniqueOrThrow({ where: { id: b1.id }, select: { visibility: true, teamId: true } }))
      .toEqual({ visibility: "team", teamId: teamB.id });
    expect((await prisma.note.findUniqueOrThrow({ where: { id: priv.id } })).visibility).toBe("private");
    expect(await prisma.teamMember.count({ where: { teamId: teamA.id } })).toBe(0);
    // The people stay in the workspace.
    expect(await prisma.workspaceMember.count({ where: { workspaceId: ws.id } })).toBe(5);
  });
});

describe("team members", () => {
  it("lists a team's members for any workspace member, emails for admins only", async () => {
    const { owner, loner, lead, otherLead, member, teamA, base, foreignTeam, outsider } = await setup();
    const res = await call(loner).get(`${base}/teams/${teamA.id}/members`);
    expect(res.status).toBe(200);
    const ids = res.body.members.map((m: { id: number }) => m.id);
    expect(new Set(ids.slice(0, 2))).toEqual(new Set([lead.id, otherLead.id]));
    expect(ids[2]).toBe(member.id);
    expect(res.body.members.every((m: object) => !("email" in m))).toBe(true);
    expect((await call(owner).get(`${base}/teams/${teamA.id}/members`)).body.members[0].email).toMatch(/@notespark\.test$/);
    expect((await call(owner).get(`${base}/teams/${foreignTeam.id}/members`)).body).toEqual(TEAM_NOT_FOUND);
    expect((await call(outsider).get(`${base}/teams/${teamA.id}/members`)).body).toEqual(NOT_FOUND);
  });

  it("admins add anyone of the workspace, with any role, and change roles", async () => {
    const { owner, loner, member, teamB, teamA, base } = await setup();
    const added = await call(owner).post(`${base}/teams/${teamB.id}/members`, { userId: loner.id, role: "lead" });
    expect(added.status).toBe(201);
    expect(added.body.member).toEqual({ id: loner.id, role: "lead" });
    expect((await call(owner).post(`${base}/teams/${teamB.id}/members`, { userId: member.id })).body.member.role).toBe(
      "member",
    );
    const dup = await call(owner).post(`${base}/teams/${teamB.id}/members`, { userId: member.id });
    expect(dup.status).toBe(409);
    expect(dup.body).toEqual({ message: ALREADY_IN_TEAM, code: "ALREADY_IN_TEAM" });

    expect((await call(owner).patch(`${base}/teams/${teamA.id}/members/${member.id}`, { role: "lead" })).body.member).toEqual({
      id: member.id,
      role: "lead",
    });
    expect(await teamRole(teamA.id, member.id)).toBe("lead");
    expect((await call(owner).patch(`${base}/teams/${teamA.id}/members/${loner.id}`, { role: "lead" })).body).toEqual({
      message: TEAM_MEMBER_NOT_FOUND,
    });
    expect((await call(owner).patch(`${base}/teams/${teamA.id}/members/${member.id}`, { role: "boss" })).status).toBe(400);
  });

  it("only adds people who are members of this workspace", async () => {
    const { owner, outsider, teamA, base } = await setup();
    const res = await call(owner).post(`${base}/teams/${teamA.id}/members`, { userId: outsider.id });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: NOT_WORKSPACE_MEMBER });
    expect(await teamRole(teamA.id, outsider.id)).toBeNull();
  });

  it("a lead adds and removes plain members of their team, never leads, never other teams", async () => {
    const { lead, loner, member, otherLead, teamA, teamB, base } = await setup();
    expect((await call(lead).post(`${base}/teams/${teamA.id}/members`, { userId: loner.id })).status).toBe(201);
    const asLead = await call(lead).post(`${base}/teams/${teamA.id}/members`, { userId: loner.id, role: "lead" });
    expect(asLead.status).toBe(403);
    expect(await teamRole(teamA.id, loner.id)).toBe("member");

    expect((await call(lead).delete(`${base}/teams/${teamA.id}/members/${loner.id}`)).status).toBe(204);
    expect(await teamRole(teamA.id, loner.id)).toBeNull();
    expect((await call(lead).delete(`${base}/teams/${teamA.id}/members/${otherLead.id}`)).body).toEqual(FORBIDDEN);
    expect(await teamRole(teamA.id, otherLead.id)).toBe("lead");

    // A lead cannot promote, and cannot manage a team they do not lead.
    expect((await call(lead).patch(`${base}/teams/${teamA.id}/members/${member.id}`, { role: "lead" })).status).toBe(403);
    expect((await call(lead).post(`${base}/teams/${teamB.id}/members`, { userId: loner.id })).status).toBe(403);

    const leadOnlyError = await call(lead).post(`${base}/teams/${teamA.id}/members`, { userId: member.id, role: "lead" });
    expect(leadOnlyError.body).toEqual({ message: ONLY_ADMINS_ADD_LEADS });
  });

  it("plain members can only remove themselves", async () => {
    const { member, lead, loner, teamA, base } = await setup();
    expect((await call(member).post(`${base}/teams/${teamA.id}/members`, { userId: loner.id })).status).toBe(403);
    expect((await call(member).delete(`${base}/teams/${teamA.id}/members/${lead.id}`)).status).toBe(403);
    expect((await call(loner).delete(`${base}/teams/${teamA.id}/members/${member.id}`)).status).toBe(403);
    expect((await call(member).delete(`${base}/teams/${teamA.id}/members/${member.id}`)).status).toBe(204);
    expect(await teamRole(teamA.id, member.id)).toBeNull();
    expect((await call(member).delete(`${base}/teams/${teamA.id}/members/${member.id}`)).body).toEqual({
      message: TEAM_MEMBER_NOT_FOUND,
    });
  });

  it("rejects cross-workspace teams and users everywhere", async () => {
    const { owner, outsider, foreignTeam, base, member, elsewhere } = await setup();
    await fx.addMember(elsewhere.id, member.id);
    await prisma.teamMember.create({ data: { teamId: foreignTeam.id, userId: member.id } });
    for (const res of [
      await call(owner).post(`${base}/teams/${foreignTeam.id}/members`, { userId: member.id }),
      await call(owner).patch(`${base}/teams/${foreignTeam.id}/members/${member.id}`, { role: "lead" }),
      await call(owner).delete(`${base}/teams/${foreignTeam.id}/members/${member.id}`),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(TEAM_NOT_FOUND);
    }
    expect(await teamRole(foreignTeam.id, member.id)).toBe("member");
    expect((await call(outsider).delete(`${base}/teams/${foreignTeam.id}/members/${member.id}`)).body).toEqual(NOT_FOUND);
  });
});
