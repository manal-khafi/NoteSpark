import { api } from "./api";
import type { ApiError } from "./api";
import type { AuthUser, CurrentUser, LoginInput, RegisterInput } from "../types/authTypes";

// The session lives in an httpOnly cookie set by the API; nothing is stored here.

export async function register(input: RegisterInput): Promise<AuthUser> {
  const { data } = await api.post<{ user: AuthUser }>("/auth/register", input);
  return data.user;
}

export async function login(input: LoginInput): Promise<AuthUser> {
  const { data } = await api.post<{ user: AuthUser }>("/auth/login", input);
  return data.user;
}

export async function logout(): Promise<void> {
  await api.post("/auth/logout");
}

export async function getCurrentUser(): Promise<CurrentUser> {
  const { data } = await api.get<CurrentUser>("/auth/me");
  return data;
}

// Turns an API error into a translation key for the login and register screens.
export function authErrorMessage(error: unknown): string {
  const { status, message } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 401) return "Incorrect email or password. Please try again.";
  if (status >= 500 || !message) return "Something went wrong. Please try again.";
  return message;
}
