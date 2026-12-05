import { z } from "zod";
import { CALENDAR_INCLUDES, CALENDAR_MAX_DAYS } from "../types/calendarTypes";
import { NOTE_SEARCH_MAX, NOTE_SEARCH_MIN, NOTE_TYPES } from "../types/noteTypes";
import { isCalendarDate } from "../utils/calendarDate";
import { foldText } from "../utils/searchText";
import { SEARCH_LENGTH_ERROR } from "./noteValidator";
import { tagFilterQuery } from "./tagValidator";

// GET /api/workspaces/:workspaceId/calendar. Unknown parameters are refused.

export const CALENDAR_RANGE_TOO_LARGE = `Choose a range of up to ${CALENDAR_MAX_DAYS} days.`;
export const CALENDAR_RANGE_ORDER = "from must be on or before to.";

const DAY_MS = 86_400_000;
const chars = (value: string) => Array.from(value).length;
const date = (name: string) =>
  z.string({ error: `${name} is required (YYYY-MM-DD).` }).refine(isCalendarDate, `Invalid ${name} date (YYYY-MM-DD).`);
const numericId = (message: string) =>
  z
    .string({ error: message })
    .regex(/^[1-9]\d{0,9}$/, message)
    .transform(Number)
    .pipe(z.number().max(2_147_483_647, message));

export const calendarQuery = z
  .strictObject(
    {
      from: date("from"),
      to: date("to"),
      // tasks,notes (default both).
      include: z
        .string({ error: "include must be tasks, notes or tasks,notes." })
        .transform((value) => [...new Set(value.split(",").map((part) => part.trim()))])
        .refine(
          (parts) => parts.length > 0 && parts.every((part) => (CALENDAR_INCLUDES as readonly string[]).includes(part)),
          "include must be tasks, notes or tasks,notes.",
        )
        .optional(),
      // Notes
      noteType: z.enum(NOTE_TYPES, { error: "Choose a note type." }).optional(),
      archived: z.enum(["false", "true", "all"], { error: "archived must be false, true or all." }).default("false"),
      tagId: z.string().optional(),
      tagIds: z.string().optional(),
      tagMatch: z.string().optional(),
      // Tasks: me, unassigned, any (default) or a member's id; open, completed or all (default).
      assignee: z.union([z.literal("me"), z.literal("unassigned"), z.literal("any"), numericId("Invalid assignee.")]).default("any"),
      taskStatus: z.enum(["open", "completed", "all"], { error: "taskStatus must be open, completed or all." }).default("all"),
      // The caller's own date, for isOverdue (within a day of the server's UTC date).
      today: date("today").optional(),
      // Titles containing this text, ignoring case and accents.
      q: z
        .string({ error: SEARCH_LENGTH_ERROR })
        .transform((value) => value.normalize("NFC").replace(/\s+/g, " ").trim())
        .refine((value) => chars(value) >= NOTE_SEARCH_MIN && chars(value) <= NOTE_SEARCH_MAX && !value.includes("\u0000"), SEARCH_LENGTH_ERROR)
        .optional(),
    },
    { error: "Unknown filter." },
  )
  .transform(({ tagId, tagIds, tagMatch, include, q, ...rest }, ctx) => {
    const span = (Date.parse(`${rest.to}T00:00:00Z`) - Date.parse(`${rest.from}T00:00:00Z`)) / DAY_MS + 1;
    if (span < 1) {
      ctx.addIssue({ code: "custom", message: CALENDAR_RANGE_ORDER });
      return z.NEVER;
    }
    if (span > CALENDAR_MAX_DAYS) {
      ctx.addIssue({ code: "custom", message: CALENDAR_RANGE_TOO_LARGE, params: { code: "CALENDAR_RANGE_TOO_LARGE" } });
      return z.NEVER;
    }
    const tags = tagFilterQuery.safeParse({ tagId, tagIds, tagMatch });
    if (!tags.success) {
      ctx.addIssue({ code: "custom", message: tags.error.issues[0]?.message ?? "Invalid tag filter." });
      return z.NEVER;
    }
    // One folded substring (spaces kept): "plain substring" on titles.
    const search = q ? foldText(q) : "";
    if (q && !search.trim()) {
      ctx.addIssue({ code: "custom", message: SEARCH_LENGTH_ERROR });
      return z.NEVER;
    }
    return {
      ...rest,
      include: new Set(include ?? CALENDAR_INCLUDES),
      tags: tags.data,
      search,
    };
  });

export type CalendarQuery = z.infer<typeof calendarQuery>;
