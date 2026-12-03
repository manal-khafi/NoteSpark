import { Router } from "express";
import { getMyActivity } from "../controllers/auditController";
import { getMe, patchMe, postDeactivate, postPassword } from "../controllers/userController";
import { requireAuth } from "../middlewares/authMiddleware";
import { auditReadLimiter, changePasswordLimiter, deactivateLimiter } from "../middlewares/rateLimitMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import { changePasswordSchema, deactivateSchema, updateProfileSchema } from "../validators/userValidator";

// The logged-in user's own account (Settings). Every route needs a session.
export const userRoutes = Router();

userRoutes.get("/me", requireAuth, getMe);
userRoutes.patch("/me", requireAuth, validateBody(updateProfileSchema), patchMe);
// The limiters run after requireAuth, so they count per user.
userRoutes.post("/me/password", requireAuth, changePasswordLimiter, validateBody(changePasswordSchema), postPassword);
userRoutes.post("/me/deactivate", requireAuth, deactivateLimiter, validateBody(deactivateSchema), postDeactivate);
// The caller's own account events (sign-up, verification, passwords, deactivation...).
userRoutes.get("/me/activity", requireAuth, auditReadLimiter, getMyActivity);
