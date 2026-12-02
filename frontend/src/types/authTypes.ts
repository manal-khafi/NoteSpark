export type AuthUser = {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  avatarUrl: string | null;
  preferredLanguage: "en" | "fr" | "ar";
};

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
};

export type LoginInput = {
  email: string;
  password: string;
};

export type CurrentUser = {
  user: AuthUser;
  workspaces: AuthWorkspace[];
};
