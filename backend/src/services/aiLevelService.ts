import { prisma } from "../lib/prismaClient";
import type { WorkspaceAccess } from "../types/accessTypes";
import { AI_LEVELS, type AiLevel, type AiLevelSource, type EffectiveAiLevel } from "../types/aiTypes";
import { HttpError } from "../utils/errorUtils";
import { NOTE_NOT_FOUND, assertCanEditNote } from "./accessService";

// AI privacy controls (see backend/AI.md): how much AI may be used on a note. The strictest of
// the caller's own level, the workspace's and the note author's applies.

export const AI_OFF_MESSAGE = "AI is turned off for this note.";
export const AI_LEVEL_UNAVAILABLE_MESSAGE = "We couldn’t check your AI settings, so nothing was sent. Please try again.";

const unavailable = () => new HttpError(503, AI_LEVEL_UNAVAILABLE_MESSAGE, "AI_LEVEL_UNAVAILABLE");

// A missing or unknown value is an error, never a default: it must not count as external.
function strictness(level: unknown): number {
  const index = AI_LEVELS.indexOf(level as AiLevel);
  if (index === -1) throw unavailable();
  return index;
}

// On a tie the caller's own setting is named first and the author's last, so the author's
// setting is only mentioned when nothing else explains the result.
export function strictestAiLevel(levels: { you: unknown; workspace: unknown; author?: unknown }): EffectiveAiLevel {
  const candidates: [AiLevelSource, unknown][] = [
    ["you", levels.you],
    ["workspace", levels.workspace],
    ...("author" in levels ? [["author", levels.author] as [AiLevelSource, unknown]] : []),
  ];
  // Every value is checked, also when an earlier one is already the strictest.
  const ranked = candidates.map(([source, level]) => ({ source, rank: strictness(level) }));
  const strictest = ranked.reduce((best, next) => (next.rank < best.rank ? next : best));
  const level = AI_LEVELS[strictest.rank];
  return { level, limitedBy: level === "external" ? null : strictest.source };
}

// The level for a note, or (noteId null) for a note that isn't saved yet. Any failure to read a
// level is a 503: the caller must not go on. Callers check first that the note may be edited.
export async function effectiveAiLevel(access: WorkspaceAccess, noteId: number | null): Promise<EffectiveAiLevel> {
  let you, workspace, note;
  try {
    [you, workspace, note] = await Promise.all([
      prisma.user.findUnique({ where: { id: access.userId }, select: { aiLevel: true } }),
      prisma.workspace.findUnique({ where: { id: access.workspaceId }, select: { aiLevel: true } }),
      noteId === null
        ? null
        : prisma.note.findFirst({
            where: { id: noteId, workspaceId: access.workspaceId },
            select: { userId: true, user: { select: { aiLevel: true } } },
          }),
    ]);
  } catch {
    throw unavailable();
  }
  if (noteId !== null && !note) throw new HttpError(404, NOTE_NOT_FOUND);
  return strictestAiLevel({
    you: you?.aiLevel,
    workspace: workspace?.aiLevel,
    ...(note && note.userId !== access.userId ? { author: note.user?.aiLevel } : {}),
  });
}

// For the editor. Only for people who can edit the note (404 / 403 otherwise), so the author's
// setting is never shown to someone who couldn't use AI on the note anyway.
export async function getNoteAiLevel(access: WorkspaceAccess, noteId: number): Promise<EffectiveAiLevel> {
  await assertCanEditNote(access, noteId);
  return effectiveAiLevel(access, noteId);
}
