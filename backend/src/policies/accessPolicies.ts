import type { CommentParent } from "../types/commentTypes";
import type { WorkspaceRole, WorkspaceType } from "@prisma/client";
import type {
  AccountStatus,
  MemberResource,
  NoteResource,
  OwnedWorkspace,
  TagResource,
  TaskAssignee,
  TaskResource,
  TeamMemberResource,
  TeamResource,
  WorkspaceAccess,
} from "../types/accessTypes";

// Pure access rules: no database, no request. Each takes the caller's access to a workspace
// (from loadWorkspaceAccess) and the resource. A resource from another workspace is always
// refused. See backend/ACCESS_RULES.md for the same rules as a table.

const isAdmin = (access: WorkspaceAccess) => access.role === "admin";
const isTeamWorkspace = (access: WorkspaceAccess) => access.type === "team";
const inWorkspace = (access: WorkspaceAccess, resource: { workspaceId: number }) =>
  resource.workspaceId === access.workspaceId;

export function teamRoleOf(access: WorkspaceAccess, teamId: number | null) {
  if (teamId === null) return null;
  return access.teams.find((team) => team.teamId === teamId)?.role ?? null;
}

const ownsNote = (access: WorkspaceAccess, note: NoteResource) => note.userId === access.userId;

// ---------------------------------------------------------------------------
// Notes

// Private: the owner only (never admins or team leads).
// Team: the owner, members of the note's team, and workspace admins.
export function canReadNote(access: WorkspaceAccess, note: NoteResource): boolean {
  if (!inWorkspace(access, note)) return false;
  if (ownsNote(access, note)) return true;
  if (note.visibility !== "team") return false;
  return isAdmin(access) || teamRoleOf(access, note.teamId) !== null;
}

// The owner; workspace admins too, but only for team notes.
export function canEditNote(access: WorkspaceAccess, note: NoteResource): boolean {
  if (!inWorkspace(access, note)) return false;
  return ownsNote(access, note) || (note.visibility === "team" && isAdmin(access));
}

export function canDeleteNote(access: WorkspaceAccess, note: NoteResource): boolean {
  return canEditNote(access, note);
}

// Sharing a note with a team or making it private again: its author only (never admins, even
// though they can edit team notes). Where it may go is canShareNoteWithTeam below.
export function canChangeNoteVisibility(access: WorkspaceAccess, note: NoteResource): boolean {
  return inWorkspace(access, note) && ownsNote(access, note);
}

// The owner, with a team of the same workspace that the owner belongs to.
// Never in a personal workspace (it has no teams).
export function canShareNoteWithTeam(
  access: WorkspaceAccess,
  note: NoteResource,
  team: TeamResource,
): boolean {
  if (!isTeamWorkspace(access)) return false;
  if (!inWorkspace(access, note) || !inWorkspace(access, team)) return false;
  return ownsNote(access, note) && teamRoleOf(access, team.id) !== null;
}

// ---------------------------------------------------------------------------
// Tags (personal: one user in one workspace)

// Seeing, renaming, recoloring, deleting or attaching a tag: its owner only, in the tag's own
// workspace. Never admins or team leads, and in a Personal workspace too.
export function canManageTag(access: WorkspaceAccess, tag: TagResource): boolean {
  return inWorkspace(access, tag) && tag.userId === access.userId;
}

// Putting your own tags on a note: anyone who can read the note. It changes nothing on the note
// itself, and nobody else ever sees these tags.
export function canTagNote(access: WorkspaceAccess, note: NoteResource): boolean {
  return canReadNote(access, note);
}

// ---------------------------------------------------------------------------
// Workspace administration

// Admins of a team workspace. A personal workspace has no other members to manage, so this is
// false there even for its owner (the member routes refuse personal workspaces too).
export function canManageMembers(access: WorkspaceAccess): boolean {
  return isTeamWorkspace(access) && isAdmin(access);
}

export function canManageTeams(access: WorkspaceAccess): boolean {
  return isAdmin(access) && isTeamWorkspace(access);
}

// Inviting people, and listing, resending and cancelling invitations: admins of a team workspace.
export function canInvite(access: WorkspaceAccess): boolean {
  return isAdmin(access) && isTeamWorkspace(access);
}

// Inviting someone as admin needs the caller to be an admin (every inviter is one today; kept
// separate so the rule stays explicit if members are ever allowed to invite).
export function canInviteWithRole(access: WorkspaceAccess, role: WorkspaceRole): boolean {
  return canInvite(access) && (role === "member" || isAdmin(access));
}

// Accepting or declining: only the account whose email the invitation was sent to.
export function canRespondToInvitation(userEmail: string, invitedEmail: string): boolean {
  return userEmail.trim().toLowerCase() === invitedEmail.trim().toLowerCase();
}

export function canManageWorkspaceSettings(access: WorkspaceAccess): boolean {
  return isAdmin(access);
}

// The Activity log: admins of a team workspace (a Personal workspace has none).
export function canViewAuditLog(access: WorkspaceAccess): boolean {
  return isAdmin(access) && isTeamWorkspace(access);
}

// The dashboard's admin sections (people, invitations, activity): admins of a team workspace,
// the same people who can open the Members, Invitations and Activity screens.
export function canViewWorkspaceInsights(access: WorkspaceAccess): boolean {
  return canManageMembers(access) && canInvite(access) && canViewAuditLog(access);
}

// Account events (no workspace) are only ever shown to the user they belong to.
export function canViewAccountActivity(userId: number, entry: { userId: number; workspaceId: number | null }): boolean {
  return entry.workspaceId === null && entry.userId === userId;
}

// Renaming or editing the description: admins of a team workspace. A personal workspace keeps
// its name and description.
export function canUpdateWorkspace(access: WorkspaceAccess): boolean {
  return isAdmin(access) && isTeamWorkspace(access);
}

// Deleting a workspace and everything in it: the owner of a team workspace only, never other
// admins. A personal workspace can never be deleted.
export function canDeleteWorkspace(access: WorkspaceAccess): boolean {
  return access.isOwner && isAdmin(access) && isTeamWorkspace(access);
}

// ---------------------------------------------------------------------------
// Members (team workspaces only: a personal workspace has just its owner)

// Any member of a team workspace (admins also see emails, decided by the service).
export function canViewMembers(access: WorkspaceAccess): boolean {
  return isTeamWorkspace(access);
}

const isSelf = (access: WorkspaceAccess, member: { userId: number }) => member.userId === access.userId;

// Admins only, never on the workspace owner (who always stays an admin), never on themselves.
export function canChangeMemberRole(access: WorkspaceAccess, member: MemberResource): boolean {
  return (
    inWorkspace(access, member) && isTeamWorkspace(access) && isAdmin(access) && !member.isOwner && !isSelf(access, member)
  );
}

// Admins only; the owner can never be removed, and nobody removes themselves (they leave).
export function canRemoveMember(access: WorkspaceAccess, member: MemberResource): boolean {
  return (
    inWorkspace(access, member) && isTeamWorkspace(access) && isAdmin(access) && !member.isOwner && !isSelf(access, member)
  );
}

// Any member of a team workspace except its owner, who must transfer ownership first.
export function canLeaveWorkspace(access: WorkspaceAccess): boolean {
  return isTeamWorkspace(access) && !access.isOwner;
}

// The owner of a team workspace only.
export function canTransferOwnership(access: WorkspaceAccess): boolean {
  return isTeamWorkspace(access) && access.isOwner && isAdmin(access);
}

// ---------------------------------------------------------------------------
// Team members

// Opening the add / remove controls of a team: workspace admins and the team's lead(s).
export function canManageTeamMembers(access: WorkspaceAccess, teamId: number): boolean {
  return isTeamWorkspace(access) && (isAdmin(access) || teamRoleOf(access, teamId) === "lead");
}

// Admins add anyone with any role; a lead adds plain members only.
export function canAddTeamMember(access: WorkspaceAccess, teamId: number, role: TeamMemberResource["role"]): boolean {
  return canManageTeamMembers(access, teamId) && (isAdmin(access) || role === "member");
}

// Making someone lead or member: workspace admins only.
export function canChangeTeamMemberRole(access: WorkspaceAccess): boolean {
  return canManageTeams(access);
}

// Admins remove anyone; a lead removes plain members of their own team (not another lead);
// anyone can remove themselves.
export function canRemoveTeamMember(access: WorkspaceAccess, member: TeamMemberResource): boolean {
  if (!inWorkspace(access, member) || !isTeamWorkspace(access)) return false;
  if (isAdmin(access) || isSelf(access, member)) return true;
  return teamRoleOf(access, member.teamId) === "lead" && member.role === "member";
}

// ---------------------------------------------------------------------------
// Tasks (in a workspace; optionally from a note and one of its takeaways)
//
// A task is never more visible than its people and its note: its creator and its assignee
// always read it, and so does anyone who can read its source note. Seeing a task never means
// seeing its note: the note is only shown to people who can read it (canReadNote).

const isCreator = (access: WorkspaceAccess, task: TaskResource) => task.createdById === access.userId;
const isAssignee = (access: WorkspaceAccess, task: TaskResource) => task.assignedToId === access.userId;

// The creator, the assignee, and anyone who can read the source note. A task without a note:
// its creator and assignee only. Admins read tasks of team notes through the note rule only.
export function canReadTask(access: WorkspaceAccess, task: TaskResource): boolean {
  if (!inWorkspace(access, task)) return false;
  if (isCreator(access, task) || isAssignee(access, task)) return true;
  return task.note !== null && canReadNote(access, task.note);
}

// Any member of the workspace; from a note, only one they can read. (Membership is the
// access itself: loadWorkspaceContext gives 404 to anyone else.)
export function canCreateTask(access: WorkspaceAccess, note: NoteResource | null): boolean {
  return note === null || canReadNote(access, note);
}

// Title, description, due date and takeaway: the creator and the assignee.
export function canEditTask(access: WorkspaceAccess, task: TaskResource): boolean {
  return canReadTask(access, task) && (isCreator(access, task) || isAssignee(access, task));
}

// Completing or reopening: the creator and the assignee.
export function canChangeTaskStatus(access: WorkspaceAccess, task: TaskResource): boolean {
  return canEditTask(access, task);
}

// Moving the due date (the calendar's drag, or the date field): the creator and the assignee,
// as any other edit. PATCH /tasks/:taskId with { dueDate } is the only way to change it.
export function canChangeTaskDueDate(access: WorkspaceAccess, task: TaskResource): boolean {
  return canEditTask(access, task);
}

// Reassigning or unassigning: the creator and workspace admins (who can read the task). Never
// the assignee alone: they can't hand it to someone else or drop it.
export function canAssignTask(access: WorkspaceAccess, task: TaskResource): boolean {
  return canReadTask(access, task) && (isCreator(access, task) || isAdmin(access));
}

// The creator, and workspace admins who can read the source note (so never a task without a
// note, or one from a note the admin can't read, unless they created it). Once the creator has
// deleted their account: also the assignee and the source note's author, or nobody could.
export function canDeleteTask(access: WorkspaceAccess, task: TaskResource): boolean {
  if (!canReadTask(access, task)) return false;
  if (task.creatorDeleted && (isAssignee(access, task) || (task.note !== null && ownsNote(access, task.note)))) return true;
  return isCreator(access, task) || (isAdmin(access) && task.note !== null && canReadNote(access, task.note));
}

// Whether the task's source note is shown to the caller (else: sourceNote null, noteHidden).
export function canSeeTaskNote(access: WorkspaceAccess, task: TaskResource): boolean {
  return task.note !== null && canReadNote(access, task.note);
}

// The assignee: an active member of the task's workspace (assignee.access is their own access to
// that workspace). In a Personal workspace, only its owner. Whether they can read the source
// note does not matter: if they can't, they see the task without the note.
export function canBeTaskAssignee(workspaceId: number, assignee: TaskAssignee): boolean {
  const target = assignee.access;
  if (!target || target.userId !== assignee.userId || target.workspaceId !== workspaceId) return false;
  if (assignee.isActive === false) return false;
  return target.type !== "personal" || target.isOwner;
}

// ---------------------------------------------------------------------------
// Comments (on a note or a task). Nobody reads or writes a comment on something they can't read.

export function canReadCommentParent(access: WorkspaceAccess, parent: CommentParent): boolean {
  return parent.kind === "note" ? canReadNote(access, parent.note) : canReadTask(access, parent.task);
}

// Its author only, while they can still read the note or task.
export function canEditComment(access: WorkspaceAccess, parent: CommentParent, comment: { authorId: number }): boolean {
  return canReadCommentParent(access, parent) && comment.authorId === access.userId;
}

// Its author, whoever manages the note or task (its author or creator), and workspace admins who
// can read it (so never on someone else's private note).
export function canDeleteComment(access: WorkspaceAccess, parent: CommentParent, comment: { authorId: number }): boolean {
  if (!canReadCommentParent(access, parent)) return false;
  if (comment.authorId === access.userId || isAdmin(access)) return true;
  return parent.kind === "note" ? ownsNote(access, parent.note) : canDeleteTask(access, parent.task);
}

// ---------------------------------------------------------------------------
// Accounts (Settings)

// A deactivated account keeps its memberships, but can't be added to a team, be given a task or
// receive ownership of a workspace.
export function canReceiveNewWork(account: AccountStatus): boolean {
  return account.isActive;
}

// Team workspaces that stop the user from deactivating their account: the ones they own that
// still have other members (active or deactivated). Their Personal space never blocks.
export function deactivationBlockers<T extends OwnedWorkspace>(owned: T[]): T[] {
  return owned.filter((workspace) => workspace.type === "team" && workspace.memberCount > 1);
}

export function canDeactivateAccount(owned: OwnedWorkspace[]): boolean {
  return deactivationBlockers(owned).length === 0;
}

// Only an account the user deactivated themselves can be reactivated by its owner.
export function canReactivateAccount(account: { isActive: boolean; deactivatedBy: "user" | "admin" | null }): boolean {
  return !account.isActive && account.deactivatedBy !== "admin";
}

// ---------------------------------------------------------------------------
// Notifications

// Personal workspaces never produce notifications (they have no other people).
export function canNotifyAbout(workspaceType: WorkspaceType): boolean {
  return workspaceType === "team";
}

// Who gets a notification for an event: each person once, never the person who did it.
export function notificationRecipients(userIds: number[], actorId: number | null): number[] {
  return [...new Set(userIds)].filter((id) => id !== actorId);
}

// A notification belongs to one user: anyone else gets the same 404 as for a missing one.
export function canSeeNotification(userId: number, notification: { userId: number }): boolean {
  return notification.userId === userId;
}

