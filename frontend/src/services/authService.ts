import { api } from "./api";
import type { ApiError } from "./api";
import type {
  AuthUser,
  CurrentUser,
  Language,
  LoginInput,
  RegisterInput,
  RegisterResult,
} from "../types/authTypes";
import type { SignInResult, TwoFactorRequired } from "../types/twoFactorTypes";

// The session lives in an httpOnly cookie set by the API; nothing is stored here.

// Creates the account and emails a verification link. It does not log in.
export async function register(input: RegisterInput): Promise<RegisterResult> {
  const { data } = await api.post<RegisterResult>("/auth/register", input);
  return data;
}

export async function verifyEmail(token: string): Promise<void> {
  await api.post("/auth/verify-email", { token });
}

// The API answers the same way whether or not the account exists.
export async function resendVerification(email: string): Promise<void> {
  await api.post("/auth/resend-verification", { email });
}

// The API answers the same way whether or not the account exists.
export async function forgotPassword(email: string, language: Language): Promise<void> {
  await api.post("/auth/forgot-password", { email, language });
}

// Sets a new password from a reset link. It does not log in.
export async function resetPassword(token: string, password: string, confirmPassword: string): Promise<void> {
  await api.post("/auth/reset-password", { token, password, confirmPassword });
}

// A right password (or Google sign-in) gives a session, or asks for a two-factor code first.
const signInResult = (data: { user: AuthUser } | TwoFactorRequired): SignInResult => ("user" in data ? data.user : data);

export async function login(input: LoginInput): Promise<SignInResult> {
  const { data } = await api.post<{ user: AuthUser } | TwoFactorRequired>("/auth/login", input);
  return signInResult(data);
}

// The credential is the ID token from Google's button; the API verifies it.
// The UI language is saved when this sign-in creates a new account.
export async function loginWithGoogle(credential: string, language: Language): Promise<SignInResult> {
  const { data } = await api.post<{ user: AuthUser } | TwoFactorRequired>("/auth/google", { credential, language });
  return signInResult(data);
}

// An account the user deactivated: the right email and password reactivate it and log in.
export async function reactivate(input: LoginInput): Promise<SignInResult> {
  const { data } = await api.post<{ user: AuthUser } | TwoFactorRequired>("/auth/reactivate", input);
  return signInResult(data);
}

// Same with a fresh Google sign-in (the credential from Google's button, a few minutes old at most).
export async function reactivateWithGoogle(credential: string, language: Language): Promise<SignInResult> {
  const { data } = await api.post<{ user: AuthUser } | TwoFactorRequired>("/auth/google/reactivate", { credential, language });
  return signInResult(data);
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
  if (status === 429) return "Too many attempts. Please wait a few minutes and try again.";
  if (status >= 500 || !message) return "Something went wrong. Please try again.";
  return message;
}

export type VerifyLinkError = "expired" | "used" | "invalid" | "network";

// True when a reset link is expired, used or invalid (the API sent a TOKEN_* code).
export function isResetLinkError(error: unknown): boolean {
  const { code } = (error ?? {}) as Partial<ApiError>;
  return code === "TOKEN_INVALID" || code === "TOKEN_EXPIRED" || code === "TOKEN_USED";
}

// For the Reset password form: a password the API refused, or a connection problem.
export function resetErrorMessage(error: unknown): string {
  const { status, message } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 429) return "Too many attempts. Please wait a few minutes and try again.";
  if (status === 400 && message) return message;
  return "Something went wrong. Please try again.";
}

// Which error screen to show for a verification link.
export function verifyLinkError(error: unknown): VerifyLinkError {
  const { status, code } = (error ?? {}) as Partial<ApiError>;
  if (!status || status >= 500 || status === 429) return "network";
  if (code === "TOKEN_EXPIRED") return "expired";
  if (code === "TOKEN_USED") return "used";
  return "invalid";
}

export function resendErrorMessage(error: unknown): string {
  const { status } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 429) return "Too many requests. Please wait a few minutes and try again.";
  if (status === 400) return "Enter a valid email address.";
  return "Something went wrong. Please try again.";
}

// True when a login (password or Google) found a deactivated account. canReactivate is false
// when an administrator deactivated it.
export function deactivatedAccount(error: unknown): { canReactivate: boolean } | null {
  const { code, details } = (error ?? {}) as Partial<ApiError>;
  if (code !== "ACCOUNT_DEACTIVATED") return null;
  return { canReactivate: details?.canReactivate !== false };
}

export function reactivateErrorMessage(error: unknown): string {
  const { status, code } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 429) return "Too many attempts. Please wait a few minutes and try again.";
  if (code === "ACCOUNT_DEACTIVATED_BY_ADMIN")
    return "This account was deactivated by an administrator. Contact them to restore access.";
  if (code === "GOOGLE_REAUTH_REQUIRED") return "Please continue with Google again to confirm it’s you.";
  if (status === 401) return "Incorrect email or password. Please try again.";
  return "Something went wrong. Please try again.";
}

// Same idea for Google sign-in, where a 401 means Google's token was not accepted.
export function googleErrorMessage(error: unknown): string {
  const { status, message } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 503) return "Google sign-in is not available right now.";
  if (status >= 500 || !message) return "Something went wrong. Please try again.";
  return message;
}
