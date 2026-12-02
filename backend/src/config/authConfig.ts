import type { CookieOptions } from "express";
import { envConfig } from "./envConfig";

export const SESSION_COOKIE = "notespark_session";
export const SESSION_DAYS = 7;
export const SESSION_MAX_AGE_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;

export const sessionCookieOptions: CookieOptions = {
  httpOnly: true,
  sameSite: "lax",
  secure: envConfig.isProduction,
  path: "/",
};
