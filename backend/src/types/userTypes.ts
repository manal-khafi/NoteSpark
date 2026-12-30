import type { AiLevel, Language } from "@prisma/client";

// The logged-in user's own account, from GET /api/users/me (and the user in GET /api/auth/me).
// Never includes a password hash, a Google id or any token.
export type UserProfile = {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  avatarUrl: string | null;
  preferredLanguage: Language;
  aiLevel: AiLevel;
  emailVerified: boolean;
  // ISO date of the verification, kept for the existing /auth/me clients.
  emailVerifiedAt: Date | null;
  // false for a Google-only account (no password set yet).
  hasPassword: boolean;
  hasGoogle: boolean;
};

// A team workspace that stops the deactivation (409 OWNERSHIP_TRANSFER_REQUIRED).
export type BlockingWorkspace = { id: number; name: string };
