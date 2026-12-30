import type { AiLevel } from "./aiTypes";
import type { Language } from "./authTypes";

// The logged-in user's own account, from GET /api/users/me.
export type UserProfile = {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  avatarUrl: string | null;
  preferredLanguage: Language;
  aiLevel: AiLevel;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  // false for a Google-only account (no password yet).
  hasPassword: boolean;
  hasGoogle: boolean;
  twoFactorEnabled: boolean;
};

export type ProfileChanges = Partial<Pick<UserProfile, "firstName" | "lastName" | "preferredLanguage" | "aiLevel">>;

// A team workspace that stops the deactivation (409 OWNERSHIP_TRANSFER_REQUIRED).
export type BlockingWorkspace = { id: number; name: string };

// Password accounts confirm with their password; Google-only accounts type their email.
export type DeactivateInput = { password: string } | { confirmEmail: string };

// Exporting or deleting: the password, or a fresh Google credential for an account without one.
// code: an app code or a recovery code, needed when two-factor is on.
export type IdentityInput = { password?: string; credential?: string; code?: string };

// What deleting the account would do, from GET /api/users/me/deletion-preview.
export type DeletionPreview = {
  blockingWorkspaces: BlockingWorkspace[];
  deletedWorkspaces: { id: number; name: string; otherPeoplesNotes: number }[];
  privateNotesDeleted: number;
  teamNotesKept: number;
  tasksDeleted: number;
  tasksKept: number;
  commentsDeleted: number;
  commentsKept: number;
};
