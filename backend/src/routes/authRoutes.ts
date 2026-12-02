import { Router } from "express";
import {
  forgotPassword,
  google,
  login,
  logout,
  me,
  register,
  resendVerification,
  resetPassword,
  verifyEmail,
} from "../controllers/authController";
import { requireAuth } from "../middlewares/authMiddleware";
import {
  forgotPasswordEmailLimiter,
  forgotPasswordIpLimiter,
  googleLimiter,
  loginLimiter,
  registerLimiter,
  resendEmailLimiter,
  resendIpLimiter,
  resetPasswordLimiter,
  verifyEmailLimiter,
} from "../middlewares/rateLimitMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import {
  forgotPasswordSchema,
  googleSchema,
  loginSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from "../validators/authValidator";

export const authRoutes = Router();

authRoutes.post("/register", registerLimiter, validateBody(registerSchema), register);
authRoutes.post("/login", loginLimiter, validateBody(loginSchema), login);
authRoutes.post("/google", googleLimiter, validateBody(googleSchema), google);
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
authRoutes.post("/logout", logout);
authRoutes.get("/me", requireAuth, me);
