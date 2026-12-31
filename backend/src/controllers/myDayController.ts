import type { Request, Response } from "express";
import type { ZodType } from "zod";
import { getMyDay, getMyDaySection } from "../services/myDayService";
import { HttpError } from "../utils/errorUtils";
import { myDayMoreQuery, myDayQuery, myDaySection } from "../validators/myDayValidator";

function parse<T>(schema: ZodType<T>, value: unknown, status = 400): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(status, result.error.issues[0]?.message ?? "Invalid request.");
  return result.data;
}

function userIdOf(req: Request): number {
  if (!req.user) throw new HttpError(401, "Please log in to continue.");
  return req.user.id;
}

export async function getMyDayPage(req: Request, res: Response) {
  const userId = userIdOf(req);
  res.json(await getMyDay(userId, parse(myDayQuery, req.query).today));
}

export async function getMoreOfMyDay(req: Request, res: Response) {
  const userId = userIdOf(req);
  const section = parse(myDaySection, req.params.section, 404);
  const { today, cursor } = parse(myDayMoreQuery, req.query);
  res.json(await getMyDaySection(userId, section, today, cursor));
}
