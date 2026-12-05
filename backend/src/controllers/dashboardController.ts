import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import { getDashboard } from "../services/dashboardService";
import { HttpError } from "../utils/errorUtils";
import { dashboardQuery } from "../validators/dashboardValidator";

export async function getWorkspaceDashboard(req: Request, res: Response) {
  if (!req.user) throw new HttpError(401, "Please log in to continue.");
  const query = dashboardQuery.safeParse(req.query);
  if (!query.success) throw new HttpError(400, query.error.issues[0]?.message ?? "Invalid request.");
  res.json(await getDashboard(workspaceAccessOf(req), req.user, query.data));
}
