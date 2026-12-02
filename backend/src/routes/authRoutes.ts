import { Router } from "express";
import { google, login, logout, me, register } from "../controllers/authController";
import { requireAuth } from "../middlewares/authMiddleware";
import { googleLimiter, loginLimiter, registerLimiter } from "../middlewares/rateLimitMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import { googleSchema, loginSchema, registerSchema } from "../validators/authValidator";

export const authRoutes = Router();

authRoutes.post("/register", registerLimiter, validateBody(registerSchema), register);
authRoutes.post("/login", loginLimiter, validateBody(loginSchema), login);
authRoutes.post("/google", googleLimiter, validateBody(googleSchema), google);
authRoutes.post("/logout", logout);
authRoutes.get("/me", requireAuth, me);
