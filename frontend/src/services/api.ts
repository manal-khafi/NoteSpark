import axios from "axios";

export type ApiError = {
  status: number; // 0 when the server could not be reached
  message: string;
  code?: string; // machine-readable, e.g. EMAIL_NOT_VERIFIED
};

function toApiError(error: unknown): ApiError {
  if (!axios.isAxiosError<{ message?: unknown; code?: unknown } | null>(error)) {
    return { status: 0, message: "Unexpected error" };
  }

  const serverMessage = error.response?.data?.message;
  const serverCode = error.response?.data?.code;
  return {
    status: error.response?.status ?? 0,
    message: typeof serverMessage === "string" ? serverMessage : error.message,
    ...(typeof serverCode === "string" ? { code: serverCode } : {}),
  };
}

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:4000/api",
  withCredentials: true,
  timeout: 10_000,
});

api.interceptors.response.use(
  (response) => response,
  (error: unknown) => Promise.reject(toApiError(error)),
);
