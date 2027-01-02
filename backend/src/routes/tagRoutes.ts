import { Router } from "express";
import { getTags, patchTag, postNoteTag, postSuggestTags, postTag, putNoteTags, removeTag } from "../controllers/tagController";
import { loadWorkspaceContext } from "../middlewares/accessMiddleware";
import { requireAuth } from "../middlewares/authMiddleware";
import { tagSuggestLimiter, tagWriteLimiter } from "../middlewares/rateLimitMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import { attachTagByNameSchema, createTagSchema, replaceNoteTagsSchema, suggestTagsSchema, updateTagSchema } from "../validators/tagValidator";

// Mounted at /api/workspaces/:workspaceId. Any member (Personal workspaces too), and only ever
// the caller's own tags: a tag of another user or workspace is always 404 Tag not found.
// The /notes/:noteId/tags routes are the only note routes here; the rest of the notes API
// belongs to the notes module. See backend/TAGS.md and ACCESS_RULES.md (Tags).
export const tagRoutes = Router({ mergeParams: true });
const member = [requireAuth, loadWorkspaceContext];
const write = [...member, tagWriteLimiter];

tagRoutes.get("/tags", ...member, getTags);
tagRoutes.post("/tags", ...write, validateBody(createTagSchema), postTag);
tagRoutes.patch("/tags/:tagId", ...write, validateBody(updateTagSchema), patchTag);
tagRoutes.delete("/tags/:tagId", ...write, removeTag);
tagRoutes.put("/notes/:noteId/tags", ...write, validateBody(replaceNoteTagsSchema), putNoteTags);
tagRoutes.post("/notes/:noteId/tags", ...write, validateBody(attachTagByNameSchema), postNoteTag);
// Tag suggestions, for people who can edit the note (as for all AI on a note). Saves nothing.
tagRoutes.post("/notes/:noteId/tags/suggest", ...member, tagSuggestLimiter, validateBody(suggestTagsSchema), postSuggestTags);
