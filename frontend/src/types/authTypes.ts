export type AuthUser = {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  avatarUrl: string | null;
  preferredLanguage: Language;
  // ISO date, or null until the user verifies their email address.
  emailVerifiedAt: string | null;
  // From GET /auth/me only: false for Google-only accounts, which have no password.
  hasPassword?: boolean;
  // From GET /auth/me only.
  hasGoogle?: boolean;
  emailVerified?: boolean;
};

export type Language = "en" | "fr" | "ar";

export type AuthWorkspace = {
  id: number;
  name: string;
  type: "personal" | "team";
  role: "admin" | "member";
  isOwner: boolean;
};

export type RegisterInput = {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  confirmPassword: string;
  // The UI language, used for the verification email.
  language: Language;
};

export type RegisterResult = {
  requiresVerification: true;
  email: string;
};

export type LoginInput = {
  email: string;
  password: string;
};

export type CurrentUser = {
  user: AuthUser;
  workspaces: AuthWorkspace[];
};
