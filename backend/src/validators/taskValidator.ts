import { z } from "zod";
import {
  SUBTASK_TITLE_MAX,
  TASK_COLUMNS,
  TASK_DESCRIPTION_MAX,
  TASK_PAGE_DEFAULT,
  TASK_PAGE_MAX,
  TASK_PRIORITIES,
  TASK_REPEATS,
  TASK_SORTS,
  TASK_TITLE_MAX,
} from "../types/taskTypes";
import { isCalendarDate } from "../utils/calendarDate";
import { foldText } from "../utils/searchText";
import { NOTE_SEARCH_MAX, NOTE_SEARCH_MAX_WORDS, NOTE_SEARCH_MIN } from "../types/noteTypes";
import { SEARCH_LENGTH_ERROR, SEARCH_WORDS_ERROR } from "./noteValidator";

// Plain text only, stored as given (trimmed). The bodies are strict: createdById, workspaceId,
// completedAt and timestamps are refused (400), the server sets them.

export const TASK_TITLE_ERROR = `Use a title between 1 and ${TASK_TITLE_MAX} characters.`;
export const TASK_DESCRIPTION_ERROR = `A description can be up to ${TASK_DESCRIPTION_MAX.toLocaleString("en-US")} characters.`;
export const SUBTASK_TITLE_ERROR = `Use between 1 and ${SUBTASK_TITLE_MAX} characters for a subtask.`;
export const DUE_DATE_ERROR = "Use a due date like 2026-03-18.";
export const TAKEAWAY_NEEDS_NOTE = "A takeaway can only be linked with its note.";
export const TASK_UPDATE_EMPTY = "Nothing to change.";
export const COLUMN_ERROR = "column must be todo, doing or done.";
export const PRIORITY_ERROR = "priority must be low, medium, high or null.";
export const REPEAT_ERROR = "repeat must be daily, weekly, monthly or null.";
export const REPEAT_NEEDS_DATE = "A repeating task needs a due date.";
export const COLUMN_OR_STATUS = "Send column or status, not both.";

const chars = (value: string) => Array.from(value).length;
const noNul = (value: string) => !value.includes("\u0000");
const id = (message: string) =>
  z.number({ error: message }).int(message).positive(message).max(2_147_483_647, message);
const numericId = (message: string) =>
  z.string({ error: message }).regex(/^[1-9]\d{0,9}$/, message).transform(Number).pipe(id(message));

const title = z
  .string({ error: TASK_TITLE_ERROR })
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .refine((value) => value.length > 0 && chars(value) <= TASK_TITLE_MAX && noNul(value), TASK_TITLE_ERROR);

// Empty (after trimming) means no description.
const description = z
  .string({ error: TASK_DESCRIPTION_ERROR })
  .transform((value) => value.trim())
  .refine((value) => chars(value) <= TASK_DESCRIPTION_MAX && noNul(value), TASK_DESCRIPTION_ERROR)
  .transform((value) => value || null);

// A calendar date without time (YYYY-MM-DD) that exists, between 2000 and 2100.
export { isCalendarDate };
const dateOnly = (message: string) => z.string({ error: message }).refine(isCalendarDate, message);

// null: no priority.
const priority = z.enum(TASK_PRIORITIES, { error: PRIORITY_ERROR }).nullable().optional();
// null: it doesn't repeat.
const repeat = z.enum(TASK_REPEATS, { error: REPEAT_ERROR }).nullable().optional();

export const createTaskSchema = z
  .strictObject(
    {
      title,
      description: description.nullable().optional(),
      priority,
      repeat,
      dueDate: dateOnly(DUE_DATE_ERROR).nullable().optional(),
      assignedToId: id("Choose a member of this workspace.").nullable().optional(),
      noteId: id("Note not found.").optional(),
      takeawayId: id("Unknown takeaway.").optional(),
    },
    { error: "Invalid request." },
  )
  .refine((body) => !body.takeawayId || body.noteId, TAKEAWAY_NEEDS_NOTE)
  .refine((body) => !body.repeat || body.dueDate, REPEAT_NEEDS_DATE);

// A task suggested by the AI and accepted in the apply step: the same fields and limits as a
// new task, except a priority (people choose it, the AI doesn't); the note is the one being structured.
export const suggestedTaskSchema = z.strictObject(
  {
    title,
    description: description.nullable().optional(),
    dueDate: dateOnly(DUE_DATE_ERROR).nullable().optional(),
    assignedToId: id("Choose a member of this workspace.").nullable().optional(),
  },
  { error: "Invalid task." },
);

export const updateTaskSchema = z
  .strictObject(
    {
      title: title.optional(),
      description: description.nullable().optional(),
      priority,
      repeat,
      dueDate: dateOnly(DUE_DATE_ERROR).nullable().optional(),
      // null: unassigned.
      assignedToId: id("Choose a member of this workspace.").nullable().optional(),
      // null: no takeaway (the note stays).
      takeawayId: id("Unknown takeaway.").nullable().optional(),
      status: z.enum(["open", "completed"], { error: "status must be open or completed." }).optional(),
      // The board: a move to another column (done completes the task).
      column: z.enum(TASK_COLUMNS, { error: COLUMN_ERROR }).optional(),
    },
    { error: "Invalid request." },
  )
  .refine((body) => Object.values(body).some((value) => value !== undefined), TASK_UPDATE_EMPTY)
  .refine((body) => body.column === undefined || body.status === undefined, COLUMN_OR_STATUS);

// A checklist item: plain text on one line, trimmed. Invisible characters alone are empty too.
const subtaskTitle = z
  .string({ error: SUBTASK_TITLE_ERROR })
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .refine((value) => /[^\p{Z}\p{C}]/u.test(value) && chars(value) <= SUBTASK_TITLE_MAX && noNul(value), SUBTASK_TITLE_ERROR);

export const createSubtaskSchema = z.strictObject({ title: subtaskTitle }, { error: "Invalid request." });
export const updateSubtaskSchema = z
  .strictObject(
    { title: subtaskTitle.optional(), done: z.boolean({ error: "done must be true or false." }).optional() },
    { error: "Invalid request." },
  )
  .refine((body) => Object.values(body).some((value) => value !== undefined), TASK_UPDATE_EMPTY);

const bool = (name: string) =>
  z.enum(["true", "false"], { error: `${name} must be true or false.` }).transform((value) => value === "true");

export const listTasksQuery = z
  .strictObject(
    {
      status: z.enum(["open", "completed", "all"], { error: "status must be open, completed or all." }).default("open"),
      // One column of the board; status is then ignored.
      column: z.enum(TASK_COLUMNS, { error: COLUMN_ERROR }).optional(),
      // me, unassigned, or a member's id.
      assignee: z.union([z.literal("me"), z.literal("unassigned"), numericId("Invalid assignee.")]).optional(),
      creator: z.union([z.literal("me"), numericId("Invalid creator.")]).optional(),
      noteId: numericId("Invalid noteId.").optional(),
      takeawayId: numericId("Invalid takeawayId.").optional(),
      priority: z.enum([...TASK_PRIORITIES, "none"], { error: "priority must be low, medium, high or none." }).optional(),
      dueFrom: dateOnly("Invalid dueFrom date.").optional(),
      dueTo: dateOnly("Invalid dueTo date.").optional(),
      overdue: bool("overdue").optional(),
      dueToday: bool("dueToday").optional(),
      hasDueDate: bool("hasDueDate").optional(),
      // The caller's own date (YYYY-MM-DD), for "overdue" and "today" in their time zone.
      // Within a day of the server's UTC date; the server's UTC date when missing.
      today: dateOnly("Invalid today date.").optional(),
      q: z
        .string({ error: SEARCH_LENGTH_ERROR })
        .transform((value) => value.normalize("NFC").replace(/\s+/g, " ").trim())
        .refine((value) => chars(value) >= NOTE_SEARCH_MIN && chars(value) <= NOTE_SEARCH_MAX && noNul(value), SEARCH_LENGTH_ERROR)
        .optional(),
      sort: z.enum(TASK_SORTS, { error: "sort must be dueDate, priority, createdAt, title or completedAt." }).default("dueDate"),
      order: z.enum(["asc", "desc"], { error: "order must be asc or desc." }).optional(),
      limit: z.coerce
        .number({ error: `limit must be 1 to ${TASK_PAGE_MAX}.` })
        .int()
        .min(1, `limit must be 1 to ${TASK_PAGE_MAX}.`)
        .max(TASK_PAGE_MAX, `limit must be 1 to ${TASK_PAGE_MAX}.`)
        .default(TASK_PAGE_DEFAULT),
      cursor: z.string().max(500, "Invalid cursor.").optional(),
    },
    { error: "Unknown filter." },
  )
  .transform(({ q, ...rest }, ctx) => {
    const words = q ? [...new Set(q.split(" ").map(foldText).filter(Boolean))] : [];
    if (q && !words.length) {
      ctx.addIssue({ code: "custom", message: SEARCH_LENGTH_ERROR });
      return z.NEVER;
    }
    if (words.length > NOTE_SEARCH_MAX_WORDS) {
      ctx.addIssue({ code: "custom", message: SEARCH_WORDS_ERROR });
      return z.NEVER;
    }
    // Default: soonest due first, highest priority first, newest first, A to Z, most recently completed first.
    const order = rest.order ?? (rest.sort === "dueDate" || rest.sort === "title" ? "asc" : "desc");
    return { ...rest, order, words };
  });

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type CreateSubtaskInput = z.infer<typeof createSubtaskSchema>;
export type UpdateSubtaskInput = z.infer<typeof updateSubtaskSchema>;
export type ListTasksQuery = z.infer<typeof listTasksQuery>;
