import { Router } from "express";
import { getComments, getMentionable, patchComment, postComment, removeComment } from "../controllers/commentController";
import { loadWorkspaceContext } from "../middlewares/accessMiddleware";
import { requireAuth } from "../middlewares/authMiddleware";
import { commentReadLimiter, commentWriteLimiter } from "../middlewares/rateLimitMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import { commentSchema } from "../validators/commentValidator";

// Mounted at /api/workspaces/:workspaceId. The same routes under a note and under a task;
// commentService decides from the note or task (COMMENTS.md).
export const commentRoutes = Router({ mergeParams: true });
const read = [requireAuth, loadWorkspaceContext, commentReadLimiter];
const write = [requireAuth, loadWorkspaceContext, commentWriteLimiter];

for (const parent of ["/notes/:noteId", "/tasks/:taskId"]) {
  commentRoutes.get(`${parent}/comments`, ...read, getComments);
  commentRoutes.get(`${parent}/mentionable`, ...read, getMentionable);
  commentRoutes.post(`${parent}/comments`, ...write, validateBody(commentSchema), postComment);
  commentRoutes.patch(`${parent}/comments/:commentId`, ...write, validateBody(commentSchema), patchComment);
  commentRoutes.delete(`${parent}/comments/:commentId`, ...write, removeComment);
}
