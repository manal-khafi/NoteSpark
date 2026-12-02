import type { AuthUser } from "./authTypes";

declare global {
  namespace Express {
    interface Request {
      // Set by requireAuth for every authenticated request.
      user?: AuthUser;
    }
  }
}

export {};
