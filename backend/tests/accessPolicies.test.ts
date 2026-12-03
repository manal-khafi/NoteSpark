import { describe, expect, it } from "vitest";
import {
  canAddTeamMember,
  canAssignTask,
  canChangeMemberRole,
  canChangeTeamMemberRole,
  canCompleteTask,
  canCreateTask,
  canDeleteNote,
  canDeleteWorkspace,
  canEditNote,
  canInvite,
  canInviteWithRole,
  canLeaveWorkspace,
  canManageMembers,
  canManageTeamMembers,
  canManageTeams,
  canManageWorkspaceSettings,
  canReadNote,
  canRemoveMember,
  canRemoveTeamMember,
  canRespondToInvitation,
  canDeactivateAccount,
  canReactivateAccount,
  canReceiveNewWork,
  canNotifyAbout,
  canSeeNotification,
  notificationRecipients,
  deactivationBlockers,
  canShareNoteWithTeam,
  canTransferOwnership,
  canUpdateWorkspace,
  canViewAccountActivity,
  canViewAuditLog,
  canViewMembers,
} from "../src/policies/accessPolicies";
import type { NoteResource, TaskAssignee, TaskResource, WorkspaceAccess } from "../src/types/accessTypes";

// Pure rules: no database. Workspace 1 has teams 10 and 20; workspace 2 is another workspace.
const WS = 1;
const OTHER_WS = 2;
const TEAM_A = 10;
const TEAM_B = 20;

function access(overrides: Partial<WorkspaceAccess> = {}): WorkspaceAccess {
  return { userId: 100, workspaceId: WS, type: "team", role: "member", isOwner: false, teams: [], ...overrides };
}
const owner = access({ userId: 1, role: "admin", isOwner: true });
const admin = access({ userId: 2, role: "admin" });
const leadA = access({ userId: 3, teams: [{ teamId: TEAM_A, role: "lead" }] });
const memberA = access({ userId: 4, teams: [{ teamId: TEAM_A, role: "member" }] });
const memberB = access({ userId: 5, teams: [{ teamId: TEAM_B, role: "member" }] });
const plainMember = access({ userId: 6 });

function note(overrides: Partial<NoteResource> = {}): NoteResource {
  return { id: 1, userId: memberA.userId, workspaceId: WS, teamId: TEAM_A, visibility: "team", ...overrides };
}
const privateNote = note({ visibility: "private" });
const teamNote = note();

describe("canReadNote", () => {
  it("lets only the owner read a private note: not other members, team leads or admins", () => {
    expect(canReadNote(memberA, privateNote)).toBe(true);
    for (const caller of [owner, admin, leadA, memberB, plainMember]) {
      expect(canReadNote(caller, privateNote)).toBe(false);
    }
  });

  it("lets the owner, the note's team and admins read a team note", () => {
    for (const caller of [memberA, leadA, admin, owner]) expect(canReadNote(caller, teamNote)).toBe(true);
    for (const caller of [memberB, plainMember]) expect(canReadNote(caller, teamNote)).toBe(false);
  });

  it("refuses a note from another workspace, even to its owner or an admin", () => {
    const elsewhere = note({ workspaceId: OTHER_WS });
    expect(canReadNote(memberA, elsewhere)).toBe(false);
    expect(canReadNote(admin, elsewhere)).toBe(false);
  });

  it("keeps a team note whose team was deleted readable by the owner and admins only", () => {
    const orphan = note({ teamId: null });
    expect(canReadNote(memberA, orphan)).toBe(true);
    expect(canReadNote(admin, orphan)).toBe(true);
    expect(canReadNote(leadA, orphan)).toBe(false);
  });
});

describe("canEditNote and canDeleteNote", () => {
  it("allow the owner, and admins only on team notes", () => {
    for (const policy of [canEditNote, canDeleteNote]) {
      expect(policy(memberA, privateNote)).toBe(true);
      expect(policy(memberA, teamNote)).toBe(true);
      expect(policy(admin, teamNote)).toBe(true);
      expect(policy(admin, privateNote)).toBe(false);
      expect(policy(leadA, teamNote)).toBe(false);
      expect(policy(memberB, teamNote)).toBe(false);
      expect(policy(memberA, note({ workspaceId: OTHER_WS }))).toBe(false);
    }
  });
});

describe("canShareNoteWithTeam", () => {
  const ownPrivate = note({ visibility: "private", teamId: null });
  it("lets the owner share with a team of the same workspace they belong to", () => {
    expect(canShareNoteWithTeam(memberA, ownPrivate, { id: TEAM_A, workspaceId: WS })).toBe(true);
  });
  it("refuses a team the owner is not in, a team of another workspace, and other callers", () => {
    expect(canShareNoteWithTeam(memberA, ownPrivate, { id: TEAM_B, workspaceId: WS })).toBe(false);
    expect(canShareNoteWithTeam(memberA, ownPrivate, { id: TEAM_A, workspaceId: OTHER_WS })).toBe(false);
    expect(canShareNoteWithTeam(admin, ownPrivate, { id: TEAM_A, workspaceId: WS })).toBe(false);
    expect(canShareNoteWithTeam(leadA, ownPrivate, { id: TEAM_A, workspaceId: WS })).toBe(false);
  });
  it("is never possible in a personal workspace", () => {
    const personal = { ...memberA, type: "personal" as const, role: "admin" as const, isOwner: true };
    expect(canShareNoteWithTeam(personal, ownPrivate, { id: TEAM_A, workspaceId: WS })).toBe(false);
  });
});

describe("workspace administration", () => {
  it("is admin only", () => {
    for (const policy of [canManageMembers, canManageTeams, canInvite, canManageWorkspaceSettings, canViewAuditLog]) {
      expect(policy(owner)).toBe(true);
      expect(policy(admin)).toBe(true);
      expect(policy(leadA)).toBe(false);
      expect(policy(plainMember)).toBe(false);
    }
  });

  it("the activity log: admins of a team workspace only, never in a Personal space", () => {
    expect(canViewAuditLog(access({ type: "personal", role: "admin", isOwner: true }))).toBe(false);
    expect(canViewAuditLog(admin)).toBe(true);
    expect(canViewAuditLog(plainMember)).toBe(false);
  });

  it("account activity: the user's own account events only", () => {
    expect(canViewAccountActivity(7, { userId: 7, workspaceId: null })).toBe(true);
    expect(canViewAccountActivity(8, { userId: 7, workspaceId: null })).toBe(false);
    expect(canViewAccountActivity(7, { userId: 7, workspaceId: 3 })).toBe(false);
  });

  it("gives no member, team or invitation permissions in a personal workspace", () => {
    const personalOwner = access({ type: "personal", role: "admin", isOwner: true });
    expect(canManageMembers(personalOwner)).toBe(false);
    expect(canManageTeams(personalOwner)).toBe(false);
    expect(canInvite(personalOwner)).toBe(false);
    expect(canManageWorkspaceSettings(personalOwner)).toBe(true);
  });

  it("never lets the owner be demoted or removed", () => {
    const ownerMember = { userId: owner.userId, workspaceId: WS, role: "admin" as const, isOwner: true };
    const someone = { userId: plainMember.userId, workspaceId: WS, role: "member" as const, isOwner: false };
    for (const caller of [owner, admin]) {
      expect(canChangeMemberRole(caller, ownerMember)).toBe(false);
      expect(canRemoveMember(caller, ownerMember)).toBe(false);
      expect(canChangeMemberRole(caller, someone)).toBe(true);
      expect(canRemoveMember(caller, someone)).toBe(true);
    }
    expect(canRemoveMember(leadA, someone)).toBe(false);
    expect(canRemoveMember(admin, { ...someone, workspaceId: OTHER_WS })).toBe(false);
  });
});

describe("canUpdateWorkspace and canDeleteWorkspace", () => {
  const personalOwner = access({ type: "personal", role: "admin", isOwner: true });

  it("canUpdateWorkspace: admins of a team workspace, never in a personal one", () => {
    expect(canUpdateWorkspace(owner)).toBe(true);
    expect(canUpdateWorkspace(admin)).toBe(true);
    for (const caller of [leadA, memberA, plainMember, personalOwner]) {
      expect(canUpdateWorkspace(caller)).toBe(false);
    }
  });

  it("canDeleteWorkspace: the owner of a team workspace only", () => {
    expect(canDeleteWorkspace(owner)).toBe(true);
    for (const caller of [admin, leadA, memberA, plainMember, personalOwner]) {
      expect(canDeleteWorkspace(caller)).toBe(false);
    }
  });
});

describe("members", () => {
  const personalOwner = access({ type: "personal", role: "admin", isOwner: true });
  const ownerMember = { userId: owner.userId, workspaceId: WS, role: "admin" as const, isOwner: true };
  const adminMember = { userId: admin.userId, workspaceId: WS, role: "admin" as const, isOwner: false };
  const someone = { userId: plainMember.userId, workspaceId: WS, role: "member" as const, isOwner: false };

  it("canViewMembers: any member of a team workspace, not in a personal one", () => {
    for (const caller of [owner, admin, leadA, plainMember]) expect(canViewMembers(caller)).toBe(true);
    expect(canViewMembers(personalOwner)).toBe(false);
  });

  it("role changes and removal: admins, never the owner, never themselves, never elsewhere", () => {
    for (const policy of [canChangeMemberRole, canRemoveMember]) {
      expect(policy(owner, someone)).toBe(true);
      expect(policy(admin, someone)).toBe(true);
      expect(policy(owner, adminMember)).toBe(true);
      expect(policy(admin, ownerMember)).toBe(false);
      expect(policy(admin, adminMember)).toBe(false); // themselves
      expect(policy(leadA, someone)).toBe(false);
      expect(policy(plainMember, someone)).toBe(false);
      expect(policy(admin, { ...someone, workspaceId: OTHER_WS })).toBe(false);
    }
  });

  it("canLeaveWorkspace: every member of a team workspace except the owner", () => {
    for (const caller of [admin, leadA, plainMember]) expect(canLeaveWorkspace(caller)).toBe(true);
    expect(canLeaveWorkspace(owner)).toBe(false);
    expect(canLeaveWorkspace(personalOwner)).toBe(false);
  });

  it("canTransferOwnership: the owner of a team workspace only", () => {
    expect(canTransferOwnership(owner)).toBe(true);
    for (const caller of [admin, leadA, plainMember, personalOwner]) expect(canTransferOwnership(caller)).toBe(false);
  });
});

describe("team members", () => {
  const leadOfA = (userId: number) => ({ teamId: TEAM_A, workspaceId: WS, userId, role: "lead" as const });
  const memberOfA = (userId: number) => ({ teamId: TEAM_A, workspaceId: WS, userId, role: "member" as const });
  const otherLeadA = access({ userId: 7, teams: [{ teamId: TEAM_A, role: "lead" }] });

  it("canManageTeamMembers: admins, and the lead of that team only", () => {
    expect(canManageTeamMembers(admin, TEAM_A)).toBe(true);
    expect(canManageTeamMembers(leadA, TEAM_A)).toBe(true);
    expect(canManageTeamMembers(leadA, TEAM_B)).toBe(false);
    expect(canManageTeamMembers(memberA, TEAM_A)).toBe(false);
    expect(canManageTeamMembers(access({ type: "personal", role: "admin", isOwner: true }), TEAM_A)).toBe(false);
  });

  it("canAddTeamMember: only admins add a lead; a lead adds plain members", () => {
    expect(canAddTeamMember(admin, TEAM_A, "lead")).toBe(true);
    expect(canAddTeamMember(admin, TEAM_A, "member")).toBe(true);
    expect(canAddTeamMember(leadA, TEAM_A, "member")).toBe(true);
    expect(canAddTeamMember(leadA, TEAM_A, "lead")).toBe(false);
    expect(canAddTeamMember(leadA, TEAM_B, "member")).toBe(false);
    expect(canAddTeamMember(memberA, TEAM_A, "member")).toBe(false);
  });

  it("canChangeTeamMemberRole: workspace admins only", () => {
    expect(canChangeTeamMemberRole(admin)).toBe(true);
    expect(canChangeTeamMemberRole(leadA)).toBe(false);
    expect(canChangeTeamMemberRole(memberA)).toBe(false);
  });

  it("canRemoveTeamMember: admins anyone, a lead plain members, anyone themselves", () => {
    expect(canRemoveTeamMember(admin, leadOfA(leadA.userId))).toBe(true);
    expect(canRemoveTeamMember(leadA, memberOfA(memberA.userId))).toBe(true);
    expect(canRemoveTeamMember(leadA, leadOfA(otherLeadA.userId))).toBe(false);
    expect(canRemoveTeamMember(otherLeadA, leadOfA(leadA.userId))).toBe(false);
    expect(canRemoveTeamMember(memberA, memberOfA(memberA.userId))).toBe(true);
    expect(canRemoveTeamMember(leadA, leadOfA(leadA.userId))).toBe(true);
    expect(canRemoveTeamMember(memberA, memberOfA(99))).toBe(false);
    expect(canRemoveTeamMember(memberB, memberOfA(memberA.userId))).toBe(false);
    expect(canRemoveTeamMember(admin, { ...memberOfA(memberA.userId), workspaceId: OTHER_WS })).toBe(false);
  });
});

describe("invitations", () => {
  const personalOwner = access({ type: "personal", role: "admin", isOwner: true });

  it("canInvite / canInviteWithRole: admins of a team workspace, any role", () => {
    for (const caller of [owner, admin]) {
      expect(canInvite(caller)).toBe(true);
      expect(canInviteWithRole(caller, "admin")).toBe(true);
      expect(canInviteWithRole(caller, "member")).toBe(true);
    }
    for (const caller of [leadA, plainMember, personalOwner]) {
      expect(canInvite(caller)).toBe(false);
      expect(canInviteWithRole(caller, "member")).toBe(false);
      expect(canInviteWithRole(caller, "admin")).toBe(false);
    }
  });

  it("canRespondToInvitation: only the invited address, whatever its case", () => {
    expect(canRespondToInvitation("sam@example.com", "sam@example.com")).toBe(true);
    expect(canRespondToInvitation("Sam@Example.com", " sam@example.com")).toBe(true);
    expect(canRespondToInvitation("sam@example.com", "sam@example.org")).toBe(false);
    expect(canRespondToInvitation("sam+x@example.com", "sam@example.com")).toBe(false);
  });
});

describe("tasks", () => {
  // An assignee is described by their own access to the workspace (null: not a member).
  const assignee = (who: WorkspaceAccess): TaskAssignee => ({ userId: who.userId, access: who });
  const nonMember = (userId: number): TaskAssignee => ({ userId, access: null });
  const self = assignee;

  it("canCreateTask: anyone who can read the note, in their own workspace", () => {
    expect(canCreateTask(memberA, teamNote)).toBe(true); // the owner
    expect(canCreateTask(memberA, privateNote)).toBe(true);
    expect(canCreateTask(leadA, teamNote)).toBe(true);
    expect(canCreateTask(admin, teamNote)).toBe(true);
    expect(canCreateTask(memberB, teamNote)).toBe(false);
    expect(canCreateTask(admin, privateNote)).toBe(false);
    expect(canCreateTask(memberA, note({ workspaceId: OTHER_WS }))).toBe(false);
  });

  it("self-assignment is allowed whenever creating the task is", () => {
    expect(canAssignTask(memberA, teamNote, self(memberA))).toBe(true);
    expect(canAssignTask(memberA, privateNote, self(memberA))).toBe(true);
    expect(canAssignTask(memberB, teamNote, self(memberB))).toBe(false);
    expect(canAssignTask(admin, privateNote, self(admin))).toBe(false);
  });

  it("assigning to someone else: admins and the lead of the note's team only", () => {
    expect(canAssignTask(admin, teamNote, assignee(leadA))).toBe(true);
    expect(canAssignTask(leadA, teamNote, assignee(memberA))).toBe(true);
    expect(canAssignTask(memberA, teamNote, assignee(leadA))).toBe(false); // owner, not lead or admin
    const leadB = access({ userId: 7, teams: [{ teamId: TEAM_B, role: "lead" }] });
    expect(canAssignTask(leadB, teamNote, assignee(memberA))).toBe(false); // lead of another team
  });

  it("the assignee must be able to read the note: its author, its team, or an admin", () => {
    expect(canAssignTask(leadA, teamNote, assignee(memberA))).toBe(true); // author and team member
    const teammate = access({ userId: 8, teams: [{ teamId: TEAM_A, role: "member" }] });
    expect(canAssignTask(leadA, teamNote, assignee(teammate))).toBe(true);
    expect(canAssignTask(leadA, teamNote, assignee(admin))).toBe(true);
    expect(canAssignTask(leadA, teamNote, assignee(owner))).toBe(true);
    expect(canAssignTask(leadA, teamNote, assignee(plainMember))).toBe(false); // in no team
    expect(canAssignTask(admin, teamNote, assignee(memberB))).toBe(false); // in another team
  });

  it("the assignee must be a member of the workspace", () => {
    expect(canAssignTask(admin, teamNote, nonMember(999))).toBe(false);
    const elsewhere = access({ userId: 999, workspaceId: OTHER_WS, teams: [{ teamId: TEAM_A, role: "member" }] });
    expect(canAssignTask(admin, teamNote, assignee(elsewhere))).toBe(false);
    // The access must really be the assignee's.
    expect(canAssignTask(admin, teamNote, { userId: 999, access: memberA })).toBe(false);
  });

  it("on a private note, nobody but its owner can be assigned, and admins cannot act on it", () => {
    expect(canAssignTask(memberA, privateNote, assignee(plainMember))).toBe(false);
    expect(canAssignTask(admin, privateNote, assignee(memberA))).toBe(false);
    expect(canAssignTask(leadA, privateNote, assignee(memberA))).toBe(false);
    const ownerAdmin = { ...memberA, role: "admin" as const };
    expect(canAssignTask(ownerAdmin, privateNote, assignee(admin))).toBe(false);
  });

  it("canCompleteTask: the assignee, the note owner, or an admin who can read the note", () => {
    const task = (n: NoteResource, assignedToId: number | null): TaskResource => ({
      id: 1,
      assignedToId,
      status: "open",
      note: n,
    });
    expect(canCompleteTask(memberB, task(teamNote, memberB.userId))).toBe(true);
    expect(canCompleteTask(memberA, task(teamNote, memberB.userId))).toBe(true);
    expect(canCompleteTask(admin, task(teamNote, memberB.userId))).toBe(true);
    expect(canCompleteTask(leadA, task(teamNote, memberB.userId))).toBe(false);
    expect(canCompleteTask(admin, task(privateNote, null))).toBe(false);
    expect(canCompleteTask(memberB, task(note({ workspaceId: OTHER_WS }), memberB.userId))).toBe(false);
  });
});

describe("account policies (Settings)", () => {
  const ws = (id: number, type: "personal" | "team", memberCount: number) => ({ id, name: `W${id}`, type, memberCount });

  it("deactivation is blocked only by owned team workspaces with other members", () => {
    const owned = [ws(1, "personal", 1), ws(2, "team", 1), ws(3, "team", 2), ws(4, "team", 5)];
    expect(deactivationBlockers(owned).map((w) => w.id)).toEqual([3, 4]);
    expect(canDeactivateAccount(owned)).toBe(false);
    expect(canDeactivateAccount([ws(1, "personal", 1), ws(2, "team", 1)])).toBe(true);
    expect(canDeactivateAccount([])).toBe(true);
  });

  it("only a self-deactivated account can be reactivated by its owner", () => {
    expect(canReactivateAccount({ isActive: false, deactivatedBy: "user" })).toBe(true);
    expect(canReactivateAccount({ isActive: false, deactivatedBy: null })).toBe(true);
    expect(canReactivateAccount({ isActive: false, deactivatedBy: "admin" })).toBe(false);
    expect(canReactivateAccount({ isActive: true, deactivatedBy: null })).toBe(false);
  });

  it("a deactivated account gets no new work, and can't be a task assignee", () => {
    expect(canReceiveNewWork({ isActive: true })).toBe(true);
    expect(canReceiveNewWork({ isActive: false })).toBe(false);
  });
});

describe("notification policies", () => {
  it("only team workspaces produce notifications", () => {
    expect(canNotifyAbout("team")).toBe(true);
    expect(canNotifyAbout("personal")).toBe(false);
  });

  it("recipients: each person once, never the actor", () => {
    expect(notificationRecipients([1, 2, 2, 3], 2)).toEqual([1, 3]);
    expect(notificationRecipients([5], 5)).toEqual([]);
    expect(notificationRecipients([5, 6], null)).toEqual([5, 6]);
  });

  it("a notification is visible to its user only", () => {
    expect(canSeeNotification(7, { userId: 7 })).toBe(true);
    expect(canSeeNotification(8, { userId: 7 })).toBe(false);
  });
});

