import axios from "axios";

export type ApiError = {
  status: number; // 0 when the server could not be reached
  message: string;
  code?: string; // machine-readable, e.g. EMAIL_NOT_VERIFIED
  // Any other fields of the error body, such as the workspaces that block a deactivation.
  details?: Record<string, unknown>;
};

function toApiError(error: unknown): ApiError {
  if (!axios.isAxiosError<({ message?: unknown; code?: unknown } & Record<string, unknown>) | null>(error)) {
    return { status: 0, message: "Unexpected error" };
  }

  const serverMessage = error.response?.data?.message;
  const serverCode = error.response?.data?.code;
  const { message: _message, code: _code, ...details } =
    error.response?.data && typeof error.response.data === "object" ? error.response.data : {};
  return {
    status: error.response?.status ?? 0,
    message: typeof serverMessage === "string" ? serverMessage : error.message,
    ...(typeof serverCode === "string" ? { code: serverCode } : {}),
    ...(Object.keys(details).length ? { details } : {}),
  };
}

// NEXT_PUBLIC_API_URL: "/api" (the default) goes through this site's own origin, which Next
// forwards to the backend (next.config.ts), so the session cookie is first-party. A full URL
// such as http://localhost:4000/api still works (the backend allows FRONTEND_URL with CORS).
export const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || "/api",
  withCredentials: true,
  timeout: 10_000,
});

api.interceptors.response.use(
  (response) => response,
  (error: unknown) => Promise.reject(toApiError(error)),
);
