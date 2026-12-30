import { Router } from "express";
import { getMyActivity } from "../controllers/auditController";
import { getDeletionPreview, getMe, patchMe, postDeactivate, postDelete, postExport, postPassword } from "../controllers/userController";
import {
  getTwoFactor,
  postCancelReset,
  postDisable,
  postEnable,
  postRecoveryCodes,
  postSetup,
} from "../controllers/twoFactorController";
import { requireAuth } from "../middlewares/authMiddleware";
import { auditReadLimiter, changePasswordLimiter, deactivateLimiter, deleteAccountLimiter, exportLimiter, twoFactorSettingsLimiter } from "../middlewares/rateLimitMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import { twoFactorCodeSchema } from "../validators/authValidator";
import { changePasswordSchema, confirmIdentitySchema, deactivateSchema, deleteAccountSchema, updateProfileSchema } from "../validators/userValidator";

// The logged-in user's own account (Settings). Every route needs a session.
export const userRoutes = Router();

userRoutes.get("/me", requireAuth, getMe);
userRoutes.patch("/me", requireAuth, validateBody(updateProfileSchema), patchMe);
// The limiters run after requireAuth, so they count per user.
userRoutes.post("/me/password", requireAuth, changePasswordLimiter, validateBody(changePasswordSchema), postPassword);
userRoutes.post("/me/deactivate", requireAuth, deactivateLimiter, validateBody(deactivateSchema), postDeactivate);
// "Download my data" and permanent deletion (ACCOUNT_DATA.md): both confirm the identity again.
userRoutes.post("/me/export", requireAuth, exportLimiter, validateBody(confirmIdentitySchema), postExport);
userRoutes.get("/me/deletion-preview", requireAuth, auditReadLimiter, getDeletionPreview);
userRoutes.post("/me/delete", requireAuth, deleteAccountLimiter, validateBody(deleteAccountSchema), postDelete);
// Two-factor authentication (TWO_FACTOR.md).
userRoutes.get("/me/two-factor", requireAuth, auditReadLimiter, getTwoFactor);
userRoutes.post("/me/two-factor/setup", requireAuth, twoFactorSettingsLimiter, validateBody(confirmIdentitySchema), postSetup);
userRoutes.post("/me/two-factor/enable", requireAuth, twoFactorSettingsLimiter, validateBody(twoFactorCodeSchema), postEnable);
userRoutes.post("/me/two-factor/disable", requireAuth, twoFactorSettingsLimiter, validateBody(confirmIdentitySchema), postDisable);
userRoutes.post("/me/two-factor/recovery-codes", requireAuth, twoFactorSettingsLimiter, validateBody(confirmIdentitySchema), postRecoveryCodes);
userRoutes.post("/me/two-factor/cancel-reset", requireAuth, twoFactorSettingsLimiter, postCancelReset);
// The caller's own account events (sign-up, verification, passwords, deactivation...).
userRoutes.get("/me/activity", requireAuth, auditReadLimiter, getMyActivity);
