import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Request, Response } from "express";
import { SESSION_COOKIE, SESSION_MAX_AGE_MS, sessionCookieOptions } from "../config/authConfig";
import { deleteAccount, previewDeletion } from "../services/accountDeletionService";
import { exportAccount } from "../services/accountExportService";
import { confirmIdentity } from "../services/identityService";
import { changePassword, deactivateAccount, getProfile, updateProfile } from "../services/userService";
import { HttpError } from "../utils/errorUtils";

function userId(req: Request): number {
  if (!req.user) throw new HttpError(401, "Please log in to continue.");
  return req.user.id;
}

export async function getMe(req: Request, res: Response) {
  res.json({ user: await getProfile(userId(req)) });
}

export async function patchMe(req: Request, res: Response) {
  res.json({ user: await updateProfile(userId(req), req.body) });
}

// The current device gets a new session cookie and stays logged in; every other session ends.
export async function postPassword(req: Request, res: Response) {
  const token = await changePassword(userId(req), req.body);
  res.cookie(SESSION_COOKIE, token, { ...sessionCookieOptions, maxAge: SESSION_MAX_AGE_MS });
  res.json({ changed: true, message: "Your password was changed." });
}

export async function postDeactivate(req: Request, res: Response) {
  await deactivateAccount(userId(req), req.body);
  res.clearCookie(SESSION_COOKIE, sessionCookieOptions);
  res.status(204).end();
}

// One JSON file. Its first piece is made before the headers go out, so an early failure is a
// normal error; a later one cuts the connection, so a partial file never looks complete.
export async function postExport(req: Request, res: Response) {
  const id = userId(req);
  await confirmIdentity(id, req.body);
  const pieces = exportAccount(id);
  const first = await pieces.next();
  res.set({
    "Content-Type": "application/json; charset=utf-8",
    "Content-Disposition": `attachment; filename="notespark-export-${new Date().toISOString().slice(0, 10)}.json"`,
    "Cache-Control": "no-store",
  });
  async function* all() {
    if (!first.done) yield first.value;
    yield* pieces;
  }
  try {
    await pipeline(Readable.from(all()), res);
  } catch (error) {
    console.error("Export stopped:", error instanceof Error ? error.name : typeof error);
    res.destroy();
  }
}

export async function getDeletionPreview(req: Request, res: Response) {
  res.json(await previewDeletion(userId(req)));
}

export async function postDelete(req: Request, res: Response) {
  await deleteAccount(userId(req), req.body);
  res.clearCookie(SESSION_COOKIE, sessionCookieOptions);
  res.status(204).end();
}
