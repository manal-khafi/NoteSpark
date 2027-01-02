import { envConfig } from "../config/envConfig";
import type { WorkspaceAccess } from "../types/accessTypes";
import {
  MAX_NEW_SUGGESTED_TAGS,
  MAX_SUGGESTED_TAGS,
  MAX_TAGS_PER_NOTE,
  MAX_TAGS_PER_WORKSPACE,
  type TagSuggestion,
  type TagSuggestions,
} from "../types/tagTypes";
import { HttpError } from "../utils/errorUtils";
import { withoutEmptyHeadings } from "../utils/noteHeadings";
import { cleanTagNames, keywordTags, matchTags, sameTagName, tooShortForTags } from "../utils/tagSuggestions";
import type { SuggestTagsInput } from "../validators/tagValidator";
import { assertCanEditNote } from "./accessService";
import { AI_OFF_MESSAGE, effectiveAiLevel } from "./aiLevelService";
import { aiHeaders, capContent, classifyFetchError, logAiServiceFailure } from "./aiService";
import { getNote } from "./noteService";
import { listTags } from "./tagService";

// Tag suggestions for a note (backend/TAGS.md, Suggestions). Saves nothing: the person adds the ones
// they choose with POST /notes/:noteId/tags. Never logs titles, content, tags or suggestions.

// The external model's ideas for new tags, through the AI service: only the title and the text are
// sent, never the person's tags. The names are untrusted (cleanTagNames). null: no usable answer.
async function externalNames(title: string, rawContent: string): Promise<{ names: string[] | null; failed: boolean }> {
  const { configured, url, timeoutMs } = envConfig.aiService;
  const failed = (failure: Parameters<typeof logAiServiceFailure>[0]) => {
    logAiServiceFailure(failure);
    return { names: null, failed: true };
  };
  if (!configured) return failed({ reason: "not_configured" });
  try {
    const response = await fetch(`${url}/api/v1/notes/tags`, {
      method: "POST",
      headers: aiHeaders(),
      body: JSON.stringify({ title, rawContent, allowExternal: true }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const reason = response.status === 401 || response.status === 403 ? "unauthorized" : "bad_response";
      return failed({ reason, status: response.status });
    }
    const body = (await response.json()) as { tags?: unknown; provider?: unknown; fallbackUsed?: unknown } | null;
    // No external model is configured, or it failed: the AI service has no tag rules of its own.
    if (body?.provider !== "openai_compatible") return { names: null, failed: body?.fallbackUsed === true };
    const names = cleanTagNames(body.tags);
    return names.length ? { names, failed: false } : failed({ reason: "invalid_payload" });
  } catch (error) {
    return failed(error instanceof SyntaxError ? { reason: "invalid_payload" } : classifyFetchError(error));
  }
}

// Same access as AI on the note: not readable 404, not editable 403, AI off 403 AI_OFF, a level that
// can't be read 503. Nothing is sent outside unless the level is external, the person accepted the
// notice, and there is room for a new tag.
export async function suggestTags(access: WorkspaceAccess, noteId: number, input: SuggestTagsInput): Promise<TagSuggestions> {
  await assertCanEditNote(access, noteId);
  const note = await getNote(access, noteId);
  const { level, limitedBy } = await effectiveAiLevel(access, noteId);
  if (level === "off") throw new HttpError(403, AI_OFF_MESSAGE, "AI_OFF", { limitedBy });

  const nothing = (reason: TagSuggestions["reason"]): TagSuggestions => ({ suggestions: [], source: "local", fallbackUsed: false, reason });
  if (tooShortForTags(note.rawContent)) return nothing("too_short");
  const room = Math.min(MAX_SUGGESTED_TAGS, MAX_TAGS_PER_NOTE - note.tags.length);
  if (room <= 0) return nothing("full");

  const mine = (await listTags(access)).map(({ id, name, color }) => ({ id, name, color }));
  const onNote = new Set(note.tags.map((tag) => tag.id));
  const suggestions: TagSuggestion[] = matchTags(mine.filter((tag) => !onNote.has(tag.id)), note.title, note.rawContent)
    .slice(0, room)
    .map((tag) => ({ kind: "existing", tag }));

  let source: TagSuggestions["source"] = "local";
  let fallbackUsed = false;
  if (suggestions.length < room && mine.length < MAX_TAGS_PER_WORKSPACE) {
    let names: string[] | null = null;
    if (level === "external" && input.allowExternal) {
      const answer = await externalNames(note.title, capContent(withoutEmptyHeadings(note.rawContent)).text);
      names = answer.names;
      fallbackUsed = answer.failed;
      if (names) source = "llm";
    }
    let created = 0;
    for (const name of names ?? keywordTags(note.title, note.rawContent)) {
      if (suggestions.length >= room) break;
      // One of the person's tags under a slightly different name: that tag, never a second one.
      const same = mine.find((tag) => sameTagName(tag.name, name));
      if (same) {
        const taken = onNote.has(same.id) || suggestions.some((s) => s.kind === "existing" && s.tag.id === same.id);
        if (!taken) suggestions.push({ kind: "existing", tag: same });
      } else if (created < MAX_NEW_SUGGESTED_TAGS) {
        suggestions.push({ kind: "new", name });
        created += 1;
      }
    }
  }
  suggestions.sort((a, b) => Number(a.kind === "new") - Number(b.kind === "new"));
  return { suggestions, source, fallbackUsed, reason: suggestions.length ? null : "none" };
}
