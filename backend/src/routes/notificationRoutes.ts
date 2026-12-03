import { Router } from "express";
import {
  deleteNotification,
  getNotifications,
  getUnreadCount,
  postRead,
  postReadAll,
} from "../controllers/notificationController";
import { requireAuth } from "../middlewares/authMiddleware";
import { notificationReadLimiter, notificationWriteLimiter } from "../middlewares/rateLimitMiddleware";

// Mounted at /api/notifications: the logged-in user's own notifications only.
export const notificationRoutes = Router();
notificationRoutes.use(requireAuth);

notificationRoutes.get("/", notificationReadLimiter, getNotifications);
notificationRoutes.get("/unread-count", notificationReadLimiter, getUnreadCount);
notificationRoutes.post("/read-all", notificationWriteLimiter, postReadAll);
notificationRoutes.post("/:id/read", notificationWriteLimiter, postRead);
notificationRoutes.delete("/:id", notificationWriteLimiter, deleteNotification);
