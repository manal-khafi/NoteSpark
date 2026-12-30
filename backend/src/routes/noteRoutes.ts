import { Router } from "express";
import { getAiLevelForNewNote, getAiLevelForNote, postApplyStructure, postStructureNote } from "../controllers/aiController";
import { getNotes, getOneNote, patchNote, postDuplicate, postNote, removeNote } from "../controllers/noteController";
import { loadWorkspaceContext } from "../middlewares/accessMiddleware";
import { requireAuth } from "../middlewares/authMiddleware";
import { aiApplyLimiter, aiStatusLimiter, aiStructureLimiter, noteReadLimiter, noteSearchLimiter, noteWriteLimiter } from "../middlewares/rateLimitMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import { applyStructureRequestSchema, structureNoteRequestSchema } from "../validators/aiValidator";
import { createNoteSchema, duplicateNoteSchema, updateNoteSchema } from "../validators/noteValidator";

// Mounted at /api/workspaces/:workspaceId. Any member (Personal workspaces too); what each one
// can do is decided per note by the access policies (ACCESS_RULES.md, Notes). The tags of a
// note have their own routes (tagRoutes: PUT / POST /notes/:noteId/tags).
export const noteRoutes = Router({ mergeParams: true });
const read = [requireAuth, loadWorkspaceContext, noteReadLimiter];
const write = [requireAuth, loadWorkspaceContext, noteWriteLimiter];

// With q (search), the search limiter counts the request instead of the read limiter.
noteRoutes.get("/notes", ...read, noteSearchLimiter, getNotes);
noteRoutes.post("/notes", ...write, validateBody(createNoteSchema), postNote);
noteRoutes.get("/notes/:noteId", ...read, getOneNote);
noteRoutes.patch("/notes/:noteId", ...write, validateBody(updateNoteSchema), patchNote);
noteRoutes.delete("/notes/:noteId", ...write, removeNote);
noteRoutes.post("/notes/:noteId/duplicate", ...write, validateBody(duplicateNoteSchema), postDuplicate);
// AI privacy controls: the level in effect and whose setting decided it.
noteRoutes.get("/ai-level", requireAuth, loadWorkspaceContext, aiStatusLimiter, getAiLevelForNewNote);
noteRoutes.get("/notes/:noteId/ai-level", requireAuth, loadWorkspaceContext, aiStatusLimiter, getAiLevelForNote);
noteRoutes.post(
  "/notes/:noteId/structure",
  requireAuth,
  loadWorkspaceContext,
  aiStructureLimiter,
  validateBody(structureNoteRequestSchema),
  postStructureNote,
);
// Writes the suggestions the person kept (bullets, takeaways, tasks) in one transaction.
noteRoutes.post(
  "/notes/:noteId/structure/apply",
  requireAuth,
  loadWorkspaceContext,
  aiApplyLimiter,
  validateBody(applyStructureRequestSchema),
  postApplyStructure,
);
