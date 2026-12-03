import { randomBytes } from "node:crypto";
import type { Language, Prisma, TeamRole, WorkspaceRole } from "@prisma/client";
import { envConfig } from "../config/envConfig";
import { prisma } from "../lib/prismaClient";
import { canInvite, canInviteWithRole, canRespondToInvitation } from "../policies/accessPolicies";
import type { AuthUser } from "../types/authTypes";
import type { WorkspaceAccess } from "../types/accessTypes";
import type {
  AcceptedInvitation,
  InvitationEmailStatus,
  InvitationPreview,
  InvitationResult,
  InvitationSummary,
} from "../types/invitationTypes";
import { invitationEmail } from "../templates/emailTemplates";
import { HttpError } from "../utils/errorUtils";
import { record } from "./auditService";
import {
  notifyInvitationAccepted,
  notifyInvitationDeclined,
  notifyInvitationReceived,
  notifySafely,
  resolveInvitationNotifications,
} from "./notificationService";
import type { InvitationNotice } from "./notificationService";
import type { MyInvitation } from "../types/notificationTypes";
import type { CreateInvitationInput } from "../validators/invitationValidator";
import { FORBIDDEN, TEAM_NOT_FOUND, findTeamInWorkspace, lockWorkspaceAccess } from "./accessService";
import { sendEmail } from "./emailService";
import { hashToken } from "./emailVerificationService";
import { toWorkspace, workspaceSelect } from "./workspaceService";

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_BYTES = 32;
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;
// How long a request waits for each email before reporting it as failed (it may still arrive;
// the admin can resend).
const SEND_TIMEOUT_MS = 8_000;

export const PERSONAL_NO_INVITATIONS = "Your Personal space can’t have invitations.";
export const INVITATION_NOT_FOUND = "Invitation not found.";
export const INVITATION_NOT_PENDING = "This invitation is no longer pending.";
// Errors for the invitee. Generic on purpose: they say nothing about the workspace or the address.
export const TOKEN_INVALID = "This invitation link is invalid.";
export const TOKEN_EXPIRED = "This invitation has expired. Ask the person who invited you to send a new one.";
export const INVITATION_CANCELLED = "This invitation was cancelled.";
export const INVITATION_ACCEPTED = "This invitation has already been accepted.";
export const INVITATION_DECLINED = "This invitation was declined.";
export const WRONG_ACCOUNT =
  "This invitation was sent to a different email address. Log in with the invited account to accept it.";

const summarySelect = {
  id: true,
  email: true,
  workspaceRole: true,
  teamRole: true,
  createdAt: true,
  expiresAt: true,
  team: { select: { id: true, name: true } },
  invitedBy: { select: { firstName: true, lastName: true } },
} as const;

type SelectedInvitation = Prisma.InvitationGetPayload<{ select: typeof summarySelect }>;

const isExpired = (expiresAt: Date) => expiresAt.getTime() <= Date.now();

function toSummary(invitation: SelectedInvitation): InvitationSummary {
  return { ...invitation, status: isExpired(invitation.expiresAt) ? "expired" : "pending" };
}

function newToken() {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  return { token, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + INVITATION_TTL_MS) };
}

export function invitationLink(token: string): string {
  const url = new URL("/invitation", envConfig.frontendUrl);
  url.searchParams.set("token", token);
  return url.toString();
}

function assertCanInvite(access: WorkspaceAccess) {
  if (access.type === "personal") throw new HttpError(403, PERSONAL_NO_INVITATIONS);
  if (!canInvite(access)) throw new HttpError(403, FORBIDDEN);
}

// The invitee's saved language if they already have an account; otherwise the inviter's choice.
async function recipientLanguages(emails: string[], requested?: Language): Promise<Map<string, Language>> {
  const users = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { email: true, preferredLanguage: true },
  });
  const saved = new Map(users.map((u) => [u.email, u.preferredLanguage]));
  return new Map(emails.map((email) => [email, saved.get(email) ?? requested ?? "en"]));
}

type EmailJob = {
  email: string;
  language: Language;
  link: string;
  workspaceName: string;
  inviterName: string;
  workspaceRole: WorkspaceRole;
  team: { name: string; role: TeamRole } | null;
};

// Sends one invitation email. Never throws and logs nothing about the address or the link.
async function sendInvitation(job: EmailJob): Promise<InvitationEmailStatus> {
  const { subject, html, text } = invitationEmail(
    job.language,
    {
      inviterName: job.inviterName,
      workspaceName: job.workspaceName,
      workspaceRole: job.workspaceRole,
      team: job.team,
    },
    job.link,
  );
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      sendEmail(job.email, subject, html, text),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), SEND_TIMEOUT_MS);
      }),
    ]);
    return "sent";
  } catch {
    console.error("Invitation email could not be sent.");
    return "failed";
  } finally {
    clearTimeout(timer);
  }
}

// Workspace admins of a team workspace. Each address gets its own result: alreadyMember,
// alreadyInvited (a pending, unexpired invitation exists), or an invitation that was sent or
// whose email failed (it still exists, and can be resent).
export async function createInvitations(
  access: WorkspaceAccess,
  input: CreateInvitationInput,
): Promise<InvitationResult[]> {
  assertCanInvite(access);
  const created = await prisma.$transaction(async (tx) => {
    const fresh = await lockWorkspaceAccess(tx, access);
    assertCanInvite(fresh);
    if (!canInviteWithRole(fresh, input.workspaceRole)) throw new HttpError(403, FORBIDDEN);
    const team = input.teamId ? await findTeamInWorkspace(fresh, input.teamId, tx) : null;
    if (input.teamId && !team) throw new HttpError(404, TEAM_NOT_FOUND);

    const members = await tx.workspaceMember.findMany({
      where: { workspaceId: fresh.workspaceId, user: { email: { in: input.emails } } },
      select: { user: { select: { email: true } } },
    });
    const memberEmails = new Set(members.map((m) => m.user.email));
    const pending = await tx.invitation.findMany({
      where: { workspaceId: fresh.workspaceId, email: { in: input.emails }, status: "pending" },
      select: { email: true, expiresAt: true },
    });
    const invitedEmails = new Set(pending.filter((p) => !isExpired(p.expiresAt)).map((p) => p.email));

    const results: (InvitationResult | { email: string; token: string; invitation: SelectedInvitation })[] = [];
    for (const email of input.emails) {
      if (memberEmails.has(email)) {
        results.push({ email, status: "alreadyMember" });
        continue;
      }
      if (invitedEmails.has(email)) {
        results.push({ email, status: "alreadyInvited" });
        continue;
      }
      // An expired invitation to the same address is replaced by the new one.
      await tx.invitation.updateMany({
        where: { workspaceId: fresh.workspaceId, email, status: "pending" },
        data: { status: "cancelled" },
      });
      const { token, tokenHash, expiresAt } = newToken();
      const invitation = await tx.invitation.create({
        data: {
          workspaceId: fresh.workspaceId,
          invitedById: fresh.userId,
          email,
          workspaceRole: input.workspaceRole,
          teamId: team?.id ?? null,
          teamRole: team ? input.teamRole : null,
          tokenHash,
          expiresAt,
        },
        select: summarySelect,
      });
      // The invited address is kept: the admins already see it in the invitations list.
      await record(
        {
          workspaceId: fresh.workspaceId,
          actorId: fresh.userId,
          action: "INVITATION_CREATED",
          entityType: "invitation",
          entityId: invitation.id,
          metadata: invitationMetadata(invitation),
        },
        tx,
      );
      results.push({ email, token, invitation });
    }
    const workspace = await tx.workspace.findUniqueOrThrow({
      where: { id: fresh.workspaceId },
      select: { name: true },
    });
    return { results, workspaceName: workspace.name };
  });

  // The invitations are saved; the emails go out in parallel, after the transaction.
  const toSend = created.results.filter((r): r is { email: string; token: string; invitation: SelectedInvitation } =>
    "token" in r,
  );
  const languages = await recipientLanguages(
    toSend.map((r) => r.email),
    input.language,
  );
  const results = await Promise.all(
    created.results.map(async (result): Promise<InvitationResult> => {
      if (!("token" in result)) return result;
      const { invitation, token } = result;
      const link = invitationLink(token);
      const status = await sendInvitation({
        email: result.email,
        language: languages.get(result.email) ?? "en",
        link,
        workspaceName: created.workspaceName,
        inviterName: `${invitation.invitedBy.firstName} ${invitation.invitedBy.lastName}`.trim(),
        workspaceRole: invitation.workspaceRole,
        team: invitation.team && invitation.teamRole ? { name: invitation.team.name, role: invitation.teamRole } : null,
      });
      return { email: result.email, status, invitation: toSummary(invitation), link };
    }),
  );
  // People who already have an account also see it in the app.
  await notifySafely(() =>
    notifyInvitationReceived(toSend.map((r) => invitationNotice(access.workspaceId, access.userId, r.invitation))),
  );
  return results;
}

function invitationMetadata(invitation: {
  id: number;
  email: string;
  workspaceRole: WorkspaceRole;
  teamRole: TeamRole | null;
  team: { name: string } | null;
}) {
  return {
    invitationId: invitation.id,
    email: invitation.email,
    role: invitation.workspaceRole,
    teamName: invitation.team?.name ?? null,
    teamRole: invitation.team ? invitation.teamRole : null,
  };
}

function invitationNotice(workspaceId: number, invitedById: number, invitation: SelectedInvitation): InvitationNotice {
  return {
    invitationId: invitation.id,
    email: invitation.email,
    workspaceId,
    invitedById,
    workspaceRole: invitation.workspaceRole,
    team: invitation.team && invitation.teamRole ? { name: invitation.team.name, role: invitation.teamRole } : null,
  };
}

// Pending invitations, newest first; those past their expiry are marked expired.
export async function listInvitations(access: WorkspaceAccess): Promise<InvitationSummary[]> {
  assertCanInvite(access);
  const invitations = await prisma.invitation.findMany({
    where: { workspaceId: access.workspaceId, status: "pending" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: summarySelect,
  });
  return invitations.map(toSummary);
}

// A pending invitation of this workspace (expired or not), else 404 / 409.
async function pendingInvitation(tx: Prisma.TransactionClient, access: WorkspaceAccess, invitationId: number) {
  const invitation = await tx.invitation.findFirst({
    where: { id: invitationId, workspaceId: access.workspaceId },
    select: { status: true },
  });
  if (!invitation) throw new HttpError(404, INVITATION_NOT_FOUND);
  if (invitation.status !== "pending") throw new HttpError(409, INVITATION_NOT_PENDING, "INVITATION_NOT_PENDING");
}

// A new token and expiry: the old link stops working at once. The email is sent again.
export async function resendInvitation(
  access: WorkspaceAccess,
  invitationId: number,
): Promise<{ status: InvitationEmailStatus; invitation: InvitationSummary; link: string }> {
  assertCanInvite(access);
  const { token, tokenHash, expiresAt } = newToken();
  const { invitation, workspaceName } = await prisma.$transaction(async (tx) => {
    const fresh = await lockWorkspaceAccess(tx, access);
    assertCanInvite(fresh);
    await pendingInvitation(tx, fresh, invitationId);
    const updated = await tx.invitation.update({
      where: { id: invitationId },
      data: { tokenHash, expiresAt },
      select: { ...summarySelect, workspace: { select: { name: true } } },
    });
    const { workspace, ...rest } = updated;
    await record(
      {
        workspaceId: fresh.workspaceId,
        actorId: fresh.userId,
        action: "INVITATION_RESENT",
        entityType: "invitation",
        entityId: invitationId,
        metadata: invitationMetadata(rest),
      },
      tx,
    );
    return { invitation: rest, workspaceName: workspace.name };
  });
  const link = invitationLink(token);
  const [language] = (await recipientLanguages([invitation.email])).values();
  const status = await sendInvitation({
    email: invitation.email,
    language,
    link,
    workspaceName,
    inviterName: `${invitation.invitedBy.firstName} ${invitation.invitedBy.lastName}`.trim(),
    workspaceRole: invitation.workspaceRole,
    team: invitation.team && invitation.teamRole ? { name: invitation.team.name, role: invitation.teamRole } : null,
  });
  // Refreshes the in-app notification (one per invitation, unread again).
  await notifySafely(() => notifyInvitationReceived([invitationNotice(access.workspaceId, access.userId, invitation)]));
  return { status, invitation: toSummary(invitation), link };
}

// The link stops working at once.
export async function cancelInvitation(access: WorkspaceAccess, invitationId: number): Promise<void> {
  assertCanInvite(access);
  await prisma.$transaction(async (tx) => {
    const fresh = await lockWorkspaceAccess(tx, access);
    assertCanInvite(fresh);
    await pendingInvitation(tx, fresh, invitationId);
    const cancelled = await tx.invitation.update({
      where: { id: invitationId },
      data: { status: "cancelled" },
      select: { id: true, email: true, workspaceRole: true, teamRole: true, team: { select: { name: true } } },
    });
    await record(
      {
        workspaceId: fresh.workspaceId,
        actorId: fresh.userId,
        action: "INVITATION_CANCELLED",
        entityType: "invitation",
        entityId: invitationId,
        metadata: invitationMetadata(cancelled),
      },
      tx,
    );
  });
  await notifySafely(() => resolveInvitationNotifications([invitationId]));
}

// ---------------------------------------------------------------------------
// The invitee

const tokenSelect = {
  id: true,
  email: true,
  status: true,
  expiresAt: true,
  workspaceId: true,
  invitedById: true,
  workspaceRole: true,
  teamId: true,
  teamRole: true,
  team: { select: { name: true } },
  workspace: { select: { name: true } },
  invitedBy: { select: { firstName: true } },
} as const;

// A usable invitation for this token, or one generic error per case. Pass `lock` inside a
// transaction to lock the invitation row first (accept and decline).
async function findUsable(token: string, db: Prisma.TransactionClient = prisma, lock = false) {
  if (!TOKEN_FORMAT.test(token)) throw new HttpError(400, TOKEN_INVALID, "TOKEN_INVALID");
  const tokenHash = hashToken(token);
  if (lock) await db.$queryRaw`SELECT id FROM invitations WHERE token_hash = ${tokenHash} FOR UPDATE`;
  const invitation = await db.invitation.findUnique({ where: { tokenHash }, select: tokenSelect });
  if (!invitation) throw new HttpError(400, TOKEN_INVALID, "TOKEN_INVALID");
  return assertUsable(invitation);
}

type UsableInvitation = Prisma.InvitationGetPayload<{ select: typeof tokenSelect }>;

// The same answers for the link and for the in-app (by id) flow.
function assertUsable(invitation: UsableInvitation): UsableInvitation {
  if (invitation.status === "cancelled") throw new HttpError(410, INVITATION_CANCELLED, "INVITATION_CANCELLED");
  if (invitation.status === "accepted") throw new HttpError(409, INVITATION_ACCEPTED, "INVITATION_ACCEPTED");
  if (invitation.status === "declined") throw new HttpError(409, INVITATION_DECLINED, "INVITATION_DECLINED");
  if (isExpired(invitation.expiresAt)) throw new HttpError(410, TOKEN_EXPIRED, "TOKEN_EXPIRED");
  return invitation;
}

// No login needed: the token itself is the proof.
export async function previewInvitation(token: string): Promise<InvitationPreview> {
  const invitation = await findUsable(token);
  return {
    workspaceName: invitation.workspace.name,
    inviterFirstName: invitation.invitedBy.firstName,
    email: invitation.email,
    workspaceRole: invitation.workspaceRole,
    team: invitation.team && invitation.teamRole ? { name: invitation.team.name, role: invitation.teamRole } : null,
    expiresAt: invitation.expiresAt,
  };
}

function assertInvitee(user: AuthUser, invitedEmail: string) {
  if (!canRespondToInvitation(user.email, invitedEmail)) throw new HttpError(403, WRONG_ACCOUNT, "WRONG_ACCOUNT");
}

// The invitation must be the caller's (their email). One transaction: the workspace membership,
// the team membership (if the team still exists) and the accepted status. Joining is not
// limited: the 10-workspace limit is about owning workspaces.
async function acceptLocked(
  tx: Prisma.TransactionClient,
  user: AuthUser,
  invitation: UsableInvitation,
): Promise<AcceptedInvitation> {
  // Serialises with member changes in the same workspace.
  await tx.$queryRaw`SELECT id FROM workspaces WHERE id = ${invitation.workspaceId} FOR UPDATE`;

  const existing = await tx.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: invitation.workspaceId, userId: user.id } },
    select: { userId: true },
  });
  const teamRemoved = invitation.teamRole !== null && invitation.teamId === null;
  if (!existing) {
    await tx.workspaceMember.create({
      data: { workspaceId: invitation.workspaceId, userId: user.id, role: invitation.workspaceRole },
    });
    if (invitation.teamId && invitation.teamRole) {
      await tx.teamMember.upsert({
        where: { teamId_userId: { teamId: invitation.teamId, userId: user.id } },
        create: { teamId: invitation.teamId, userId: user.id, role: invitation.teamRole },
        update: {},
      });
    }
  }
  await tx.invitation.update({
    where: { id: invitation.id },
    data: { status: "accepted", acceptedAt: new Date() },
  });
  const metadata = invitationMetadata({ ...invitation, team: invitation.teamId ? invitation.team : null });
  await record(
    {
      workspaceId: invitation.workspaceId,
      actorId: user.id,
      action: "INVITATION_ACCEPTED",
      entityType: "invitation",
      entityId: invitation.id,
      metadata: { ...metadata, alreadyMember: !!existing },
    },
    tx,
  );
  // Someone who was already a member did not join anything.
  if (!existing) {
    await record(
      {
        workspaceId: invitation.workspaceId,
        actorId: user.id,
        action: "MEMBER_JOINED",
        entityType: "member",
        entityId: user.id,
        metadata: {
          invitationId: invitation.id,
          role: invitation.workspaceRole,
          teamName: invitation.teamId && invitation.team ? invitation.team.name : null,
          teamRole: invitation.teamId ? invitation.teamRole : null,
        },
      },
      tx,
    );
  }
  const membership = await tx.workspaceMember.findUniqueOrThrow({
    where: { workspaceId_userId: { workspaceId: invitation.workspaceId, userId: user.id } },
    select: { role: true, isOwner: true, workspace: { select: workspaceSelect } },
  });
  return {
    workspace: { ...toWorkspace(membership.workspace), role: membership.role, isOwner: membership.isOwner },
    alreadyMember: !!existing,
    teamRemoved: !existing && teamRemoved,
  };
}

// After an accept: the bell notification goes, the inviter and the admins are told.
async function afterAccept(user: AuthUser, invitation: UsableInvitation, result: AcceptedInvitation) {
  await notifySafely(() =>
    notifyInvitationAccepted({
      invitationId: invitation.id,
      workspaceId: invitation.workspaceId,
      invitedById: invitation.invitedById,
      userId: user.id,
      joined: !result.alreadyMember,
    }),
  );
  return result;
}

// From the emailed link (the token is the proof), for the logged-in invitee.
export async function acceptInvitation(user: AuthUser, token: string): Promise<AcceptedInvitation> {
  const { invitation, result } = await prisma.$transaction(async (tx) => {
    const found = await findUsable(token, tx, true);
    assertInvitee(user, found.email);
    return { invitation: found, result: await acceptLocked(tx, user, found) };
  });
  return afterAccept(user, invitation, result);
}

// From the bell: the invitation id, for the user it was sent to.
export async function acceptInvitationById(user: AuthUser, invitationId: number): Promise<AcceptedInvitation> {
  const { invitation, result } = await prisma.$transaction(async (tx) => {
    const found = await findUsableById(tx, user, invitationId);
    return { invitation: found, result: await acceptLocked(tx, user, found) };
  });
  return afterAccept(user, invitation, result);
}

// Locks the invitation, then the same checks as the link. Someone else's invitation (another
// email) gets the same 404 as a missing one.
async function findUsableById(tx: Prisma.TransactionClient, user: AuthUser, invitationId: number) {
  await tx.$queryRaw`SELECT id FROM invitations WHERE id = ${invitationId} FOR UPDATE`;
  const invitation = await tx.invitation.findUnique({ where: { id: invitationId }, select: tokenSelect });
  if (!invitation || !canRespondToInvitation(user.email, invitation.email)) {
    throw new HttpError(404, INVITATION_NOT_FOUND);
  }
  return assertUsable(invitation);
}

// The caller's pending, unexpired invitations (matched by their email), newest first.
export async function listMyInvitations(user: AuthUser): Promise<MyInvitation[]> {
  const invitations = await prisma.invitation.findMany({
    where: { email: user.email.trim().toLowerCase(), status: "pending", expiresAt: { gt: new Date() } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      workspaceId: true,
      workspaceRole: true,
      teamRole: true,
      expiresAt: true,
      team: { select: { name: true } },
      workspace: { select: { name: true } },
      invitedBy: { select: { firstName: true } },
    },
  });
  return invitations.map((i) => ({
    id: i.id,
    workspaceId: i.workspaceId,
    workspaceName: i.workspace.name,
    inviterFirstName: i.invitedBy.firstName,
    workspaceRole: i.workspaceRole,
    team: i.team && i.teamRole ? { name: i.team.name, role: i.teamRole } : null,
    expiresAt: i.expiresAt,
  }));
}

async function declineLocked(tx: Prisma.TransactionClient, user: AuthUser, invitation: UsableInvitation) {
  await tx.invitation.update({ where: { id: invitation.id }, data: { status: "declined" } });
  await record(
    {
      workspaceId: invitation.workspaceId,
      actorId: user.id,
      action: "INVITATION_DECLINED",
      entityType: "invitation",
      entityId: invitation.id,
      metadata: invitationMetadata({ ...invitation, team: invitation.teamId ? invitation.team : null }),
    },
    tx,
  );
}

async function afterDecline(user: AuthUser, invitation: UsableInvitation) {
  await notifySafely(() =>
    notifyInvitationDeclined({
      invitationId: invitation.id,
      workspaceId: invitation.workspaceId,
      invitedById: invitation.invitedById,
      userId: user.id,
    }),
  );
}

export async function declineInvitation(user: AuthUser, token: string): Promise<void> {
  const invitation = await prisma.$transaction(async (tx) => {
    const found = await findUsable(token, tx, true);
    assertInvitee(user, found.email);
    await declineLocked(tx, user, found);
    return found;
  });
  await afterDecline(user, invitation);
}

export async function declineInvitationById(user: AuthUser, invitationId: number): Promise<void> {
  const invitation = await prisma.$transaction(async (tx) => {
    const found = await findUsableById(tx, user, invitationId);
    await declineLocked(tx, user, found);
    return found;
  });
  await afterDecline(user, invitation);
}
