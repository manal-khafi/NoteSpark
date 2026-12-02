import { rateLimit } from "express-rate-limit";
import { envConfig } from "../config/envConfig";

// 10 attempts per 15 minutes per IP, separately for login, register and Google sign-in.
function authAttemptLimiter() {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => envConfig.isTest,
    handler: (_req, res) => {
      res.status(429).json({ message: "Too many attempts. Please wait a few minutes and try again." });
    },
  });
}

export const loginLimiter = authAttemptLimiter();
export const registerLimiter = authAttemptLimiter();
export const googleLimiter = authAttemptLimiter();
