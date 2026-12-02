import { Router } from "express";
import {
  google,
  login,
  logout,
  me,
  register,
  resendVerification,
  verifyEmail,
} from "../controllers/authController";
import { requireAuth } from "../middlewares/authMiddleware";
import {
  googleLimiter,
  loginLimiter,
  registerLimiter,
  resendEmailLimiter,
  resendIpLimiter,
  verifyEmailLimiter,
} from "../middlewares/rateLimitMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import {
  googleSchema,
  loginSchema,
  registerSchema,
  resendVerificationSchema,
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
authRoutes.post("/logout", logout);
authRoutes.get("/me", requireAuth, me);
