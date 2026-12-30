import { Router } from "express";
import {
  forgotPassword,
  google,
  login,
  logout,
  reactivate,
  reactivateGoogle,
  me,
  register,
  resendVerification,
  resetPassword,
  verifyEmail,
} from "../controllers/authController";
import {
  postResetCancelLink,
  postResetComplete,
  postResetRequest,
  postResetStart,
  postSignInCode,
} from "../controllers/twoFactorController";
import { requireAuth } from "../middlewares/authMiddleware";
import {
  forgotPasswordEmailLimiter,
  forgotPasswordIpLimiter,
  googleLimiter,
  googleReactivateLimiter,
  loginLimiter,
  reactivateLimiter,
  registerLimiter,
  resendEmailLimiter,
  resendIpLimiter,
  resetPasswordLimiter,
  twoFactorLinkLimiter,
  twoFactorResetLimiter,
  twoFactorSignInLimiter,
  verifyEmailLimiter,
} from "../middlewares/rateLimitMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import {
  forgotPasswordSchema,
  googleSchema,
  loginSchema,
  reactivateSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  twoFactorCodeSchema,
  twoFactorLinkSchema,
  verifyEmailSchema,
} from "../validators/authValidator";

export const authRoutes = Router();

authRoutes.post("/register", registerLimiter, validateBody(registerSchema), register);
authRoutes.post("/login", loginLimiter, validateBody(loginSchema), login);
authRoutes.post("/google", googleLimiter, validateBody(googleSchema), google);
// An account the user deactivated: the right credentials reactivate it and log in.
authRoutes.post("/reactivate", reactivateLimiter, validateBody(reactivateSchema), reactivate);
authRoutes.post("/google/reactivate", googleReactivateLimiter, validateBody(googleSchema), reactivateGoogle);
authRoutes.post("/verify-email", verifyEmailLimiter, validateBody(verifyEmailSchema), verifyEmail);
// Validated first, so the per-email limit counts the normalized address.
authRoutes.post(
  "/resend-verification",
  resendIpLimiter,
  validateBody(resendVerificationSchema),
  resendEmailLimiter,
  resendVerification,
);
authRoutes.post(
  "/forgot-password",
  forgotPasswordIpLimiter,
  validateBody(forgotPasswordSchema),
  forgotPasswordEmailLimiter,
  forgotPassword,
);
authRoutes.post("/reset-password", resetPasswordLimiter, validateBody(resetPasswordSchema), resetPassword);
// The second step, after a login answered twoFactorRequired (TWO_FACTOR.md).
authRoutes.post("/two-factor", twoFactorSignInLimiter, validateBody(twoFactorCodeSchema), postSignInCode);
authRoutes.post("/two-factor/reset/request", twoFactorResetLimiter, postResetRequest);
authRoutes.post("/two-factor/reset/complete", twoFactorResetLimiter, postResetComplete);
authRoutes.post("/two-factor/reset/start", twoFactorLinkLimiter, validateBody(twoFactorLinkSchema), postResetStart);
authRoutes.post("/two-factor/reset/cancel", twoFactorLinkLimiter, validateBody(twoFactorLinkSchema), postResetCancelLink);
authRoutes.post("/logout", logout);
authRoutes.get("/me", requireAuth, me);
