import { Router } from "express";
import {
  completeTask,
  getNoteTasks,
  getOneTask,
  getTasks,
  patchSubtask,
  patchTask,
  postSubtask,
  postTask,
  removeSubtask,
  removeTask,
  reopenTask,
} from "../controllers/taskController";
import { loadWorkspaceContext } from "../middlewares/accessMiddleware";
import { requireAuth } from "../middlewares/authMiddleware";
import { taskReadLimiter, taskWriteLimiter } from "../middlewares/rateLimitMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import { createSubtaskSchema, createTaskSchema, updateSubtaskSchema, updateTaskSchema } from "../validators/taskValidator";

// Mounted at /api/workspaces/:workspaceId. Any member (Personal workspaces too); what each one
// can do is decided per task by the access policies (ACCESS_RULES.md, Tasks).
export const taskRoutes = Router({ mergeParams: true });
const read = [requireAuth, loadWorkspaceContext, taskReadLimiter];
const write = [requireAuth, loadWorkspaceContext, taskWriteLimiter];

taskRoutes.get("/tasks", ...read, getTasks);
taskRoutes.post("/tasks", ...write, validateBody(createTaskSchema), postTask);
taskRoutes.get("/tasks/:taskId", ...read, getOneTask);
taskRoutes.patch("/tasks/:taskId", ...write, validateBody(updateTaskSchema), patchTask);
taskRoutes.post("/tasks/:taskId/complete", ...write, completeTask);
taskRoutes.post("/tasks/:taskId/reopen", ...write, reopenTask);
taskRoutes.delete("/tasks/:taskId", ...write, removeTask);
taskRoutes.post("/tasks/:taskId/subtasks", ...write, validateBody(createSubtaskSchema), postSubtask);
taskRoutes.patch("/tasks/:taskId/subtasks/:subtaskId", ...write, validateBody(updateSubtaskSchema), patchSubtask);
taskRoutes.delete("/tasks/:taskId/subtasks/:subtaskId", ...write, removeSubtask);
taskRoutes.get("/notes/:noteId/tasks", ...read, getNoteTasks);
