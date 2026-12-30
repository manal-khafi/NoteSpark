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
};

export type ProfileChanges = Partial<Pick<UserProfile, "firstName" | "lastName" | "preferredLanguage" | "aiLevel">>;

// A team workspace that stops the deactivation (409 OWNERSHIP_TRANSFER_REQUIRED).
export type BlockingWorkspace = { id: number; name: string };

// Password accounts confirm with their password; Google-only accounts type their email.
export type DeactivateInput = { password: string } | { confirmEmail: string };
