import { Router } from "express";
import { getMoreOfMyDay, getMyDayPage } from "../controllers/myDayController";
import { requireAuth } from "../middlewares/authMiddleware";
import { myDayReadLimiter } from "../middlewares/rateLimitMiddleware";

// Mounted at /api/my-day: the logged-in user's own day, in all their workspaces. Read-only
// (ACCESS_RULES.md, My day; MY_DAY.md).
export const myDayRoutes = Router();
myDayRoutes.use(requireAuth);

myDayRoutes.get("/", myDayReadLimiter, getMyDayPage);
myDayRoutes.get("/:section", myDayReadLimiter, getMoreOfMyDay);
