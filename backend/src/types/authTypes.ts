import type { Language, WorkspaceRole, WorkspaceType } from "@prisma/client";

export type AuthUser = {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  avatarUrl: string | null;
  preferredLanguage: Language;
  emailVerifiedAt: Date | null;
};

export type AuthWorkspace = {
  id: number;
  name: string;
  type: WorkspaceType;
  role: WorkspaceRole;
  isOwner: boolean;
};

export type SessionPayload = {
  sub: string;
  // Password version: see passwordVersion() in authService.
  pwv: string;
};
