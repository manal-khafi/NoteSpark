import type { Request, Response } from "express";
import { parseId } from "../services/accessService";
import {
  NOTIFICATION_NOT_FOUND,
  countUnread,
  dismiss,
  listNotifications,
  markAllRead,
  markRead,
} from "../services/notificationService";
import { HttpError } from "../utils/errorUtils";
import { listNotificationsQuery } from "../validators/notificationValidator";

function userId(req: Request): number {
  if (!req.user) throw new HttpError(401, "Please log in to continue.");
  return req.user.id;
}

// A malformed id gets the same 404 as a missing one.
function notificationId(req: Request): number {
  const id = parseId(req.params.id);
  if (!id) throw new HttpError(404, NOTIFICATION_NOT_FOUND);
  return id;
}

export async function getNotifications(req: Request, res: Response) {
  const query = listNotificationsQuery.safeParse(req.query);
  if (!query.success) throw new HttpError(400, query.error.issues[0]?.message ?? "Invalid request.");
  res.json(await listNotifications(userId(req), query.data));
}

export async function getUnreadCount(req: Request, res: Response) {
  res.json({ count: await countUnread(userId(req)) });
}

export async function postRead(req: Request, res: Response) {
  await markRead(userId(req), notificationId(req));
  res.status(204).end();
}

export async function postReadAll(req: Request, res: Response) {
  res.json({ updated: await markAllRead(userId(req)) });
}

export async function deleteNotification(req: Request, res: Response) {
  await dismiss(userId(req), notificationId(req));
  res.status(204).end();
}
