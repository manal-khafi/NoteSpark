import bcrypt from "bcryptjs";
import type { Prisma } from "@prisma/client";
import { envConfig } from "../config/envConfig";
import { prisma } from "../lib/prismaClient";
import { canDeactivateAccount, deactivationBlockers } from "../policies/accessPolicies";
import { passwordUpdatedEmail } from "../templates/emailTemplates";
import type { BlockingWorkspace, UserProfile } from "../types/userTypes";
import { HttpError } from "../utils/errorUtils";
import type { ChangePasswordInput, DeactivateInput, UpdateProfileInput } from "../validators/userValidator";
import { record } from "./auditService";
import { SALT_ROUNDS, createSessionForUser, passwordMatches } from "./authService";
import { sendEmail } from "./emailService";

export const INVALID_CURRENT_PASSWORD = "The current password is incorrect.";
export const NO_PASSWORD_SET = "Your account has no password yet. Use the emailed link to set one.";
export const SAME_PASSWORD = "Choose a new password that is different from your current one.";
export const INCORRECT_PASSWORD = "The password is incorrect. Please try again.";
export const CONFIRM_EMAIL_MISMATCH = "Type your email address exactly as shown to confirm.";
export const OWNERSHIP_TRANSFER_REQUIRED =
  "Transfer ownership of your team workspaces that have other members, or remove those members, before deactivating your account.";
const PASSWORD_CHANGED_ELSEWHERE = "Your password was just changed. Please try again.";

const profileSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  avatarUrl: true,
  preferredLanguage: true,
  aiLevel: true,
  emailVerifiedAt: true,
  passwordHash: true,
  googleId: true,
  twoFactor: { select: { enabledAt: true } },
} satisfies Prisma.UserSelect;

type ProfileRow = Prisma.UserGetPayload<{ select: typeof profileSelect }>;

// Turns the row into the response: the hash and the Google id only become booleans.
function toProfile({ passwordHash, googleId, twoFactor, ...user }: ProfileRow): UserProfile {
  return {
    ...user,
    emailVerified: user.emailVerifiedAt !== null,
    hasPassword: passwordHash !== null,
    hasGoogle: googleId !== null,
    twoFactorEnabled: !!twoFactor?.enabledAt,
  };
}

export async function getProfile(userId: number): Promise<UserProfile> {
  return toProfile(await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: profileSelect }));
}

// Only the name, the language and the AI level: the validator refuses every other field.
export async function updateProfile(userId: number, input: UpdateProfileInput): Promise<UserProfile> {
  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
      ...(input.lastName !== undefined ? { lastName: input.lastName } : {}),
      ...(input.preferredLanguage !== undefined ? { preferredLanguage: input.preferredLanguage } : {}),
      ...(input.aiLevel !== undefined ? { aiLevel: input.aiLevel } : {}),
    },
    select: profileSelect,
  });
  return toProfile(updated);
}

// Checks the current password, saves the new one and returns a new session token for this
// device. Every other session stops working, because session tokens carry a fingerprint of the
// password hash (see sessionVersion in authService). Unused reset links are removed too.
export async function changePassword(userId: number, input: ChangePasswordInput): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { passwordHash: true, email: true, firstName: true, preferredLanguage: true },
  });
  if (!user.passwordHash) throw new HttpError(400, NO_PASSWORD_SET, "NO_PASSWORD_SET");
  if (!input.currentPassword || !(await passwordMatches(input.currentPassword, user.passwordHash))) {
    throw new HttpError(400, INVALID_CURRENT_PASSWORD, "INVALID_CURRENT_PASSWORD");
  }
  if (await bcrypt.compare(input.newPassword, user.passwordHash)) {
    throw new HttpError(400, SAME_PASSWORD, "SAME_PASSWORD");
  }

  const passwordHash = await bcrypt.hash(input.newPassword, SALT_ROUNDS);
  await prisma.$transaction(async (tx) => {
    // Only if the password is still the one that was checked (two changes at once).
    const changed = await tx.user.updateMany({
      where: { id: userId, passwordHash: user.passwordHash },
      data: { passwordHash },
    });
    if (changed.count !== 1) throw new HttpError(409, PASSWORD_CHANGED_ELSEWHERE);
    await tx.passwordResetToken.deleteMany({ where: { userId, usedAt: null } });
    await record({ actorId: userId, action: "PASSWORD_CHANGED", entityType: "user", entityId: userId }, tx);
  });
  void sendPasswordUpdatedEmailInBackground(user);
  return createSessionForUser(userId);
}

// Never throws; a failure is logged without any details (no address or link).
function sendPasswordUpdatedEmailInBackground(user: {
  email: string;
  firstName: string;
  preferredLanguage: UserProfile["preferredLanguage"];
}): Promise<void> {
  return (async () => {
    const forgotUrl = new URL("/forgot-password", envConfig.frontendUrl).toString();
    const { subject, html, text } = passwordUpdatedEmail(user.preferredLanguage, user.firstName, forgotUrl);
    await sendEmail(user.email, subject, html, text);
  })().catch((error: unknown) => {
    console.error("Password updated email could not be sent:", error instanceof Error ? error.name : typeof error);
  });
}

// Confirms with the password (or, for a Google-only account, the typed email address), then
// deactivates the account. Nothing is deleted: notes, tasks and memberships stay. Every session
// stops working, because requireAuth only accepts active accounts.
// Refused (409 OWNERSHIP_TRANSFER_REQUIRED) while the user owns a team workspace that still has
// other members; the response lists those workspaces.
export async function deactivateAccount(userId: number, input: DeactivateInput): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { passwordHash: true, email: true },
  });
  if (user.passwordHash) {
    if (!input.password || !(await passwordMatches(input.password, user.passwordHash))) {
      throw new HttpError(400, INCORRECT_PASSWORD, "PASSWORD_INCORRECT");
    }
  } else if (!input.confirmEmail || input.confirmEmail !== user.email.toLowerCase()) {
    throw new HttpError(400, CONFIRM_EMAIL_MISMATCH, "CONFIRM_EMAIL_MISMATCH");
  }

  await prisma.$transaction(async (tx) => {
    // Locks the team workspaces the user owns, so nobody joins one between the check and the
    // update (accepting an invitation locks the same row).
    await tx.$queryRaw`
      SELECT w.id FROM workspaces w
      JOIN workspace_members m ON m.workspace_id = w.id
      WHERE m.user_id = ${userId} AND m.is_owner = true AND w.type = 'team'
      FOR UPDATE OF w`;
    const owned = await tx.workspaceMember.findMany({
      where: { userId, isOwner: true },
      select: { workspace: { select: { id: true, name: true, type: true, _count: { select: { members: true } } } } },
      orderBy: { workspace: { name: "asc" } },
    });
    const workspaces = owned.map(({ workspace }) => ({
      id: workspace.id,
      name: workspace.name,
      type: workspace.type,
      memberCount: workspace._count.members,
    }));
    if (!canDeactivateAccount(workspaces)) {
      const blocking: BlockingWorkspace[] = deactivationBlockers(workspaces).map(({ id, name }) => ({ id, name }));
      throw new HttpError(409, OWNERSHIP_TRANSFER_REQUIRED, "OWNERSHIP_TRANSFER_REQUIRED", { workspaces: blocking });
    }
    await tx.user.update({
      where: { id: userId },
      data: { isActive: false, deactivatedAt: new Date(), deactivatedBy: "user" },
    });
    await record({ actorId: userId, action: "ACCOUNT_DEACTIVATED", entityType: "user", entityId: userId }, tx);
  });
}
