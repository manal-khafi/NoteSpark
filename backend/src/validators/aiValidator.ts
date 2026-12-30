import { z } from "zod";
import { AI_LEVELS, AI_MAX_TASKS } from "../types/aiTypes";
import { MAX_BULLETS, MAX_TAKEAWAYS, NOTE_ITEM_MAX } from "../types/noteTypes";
import { TASK_DESCRIPTION_MAX, TASK_TITLE_MAX } from "../types/taskTypes";
import { BULLETS_ERROR, ITEM_ERROR, TAKEAWAYS_ERROR } from "./noteValidator";
import { isCalendarDate, suggestedTaskSchema } from "./taskValidator";

// A user's or a workspace's AI level (Settings, Workspace settings).
export const aiLevelSchema = z.enum(AI_LEVELS, { error: "Choose one of the AI levels." });

const chars = (value: string) => Array.from(value).length;
const noNul = (value: string) => !value.includes("\u0000");

// POST .../structure: builds a preview only. allowExternal: the person saw the external-provider
// notice and agreed; without it the AI service never calls an external model.
export const structureNoteRequestSchema = z.strictObject(
  {
    language: z.enum(["en", "fr", "ar"], { error: "Unsupported language." }).optional(),
    allowExternal: z.boolean({ error: "allowExternal must be true or false." }).default(false),
  },
  { error: "Invalid request." },
);

const appliedItem = z
  .string({ error: ITEM_ERROR })
  .transform((value) => value.trim())
  .refine((value) => value.length > 0 && chars(value) <= NOTE_ITEM_MAX && noNul(value), ITEM_ERROR);

// POST .../structure/apply: the suggestions the person kept, written all-or-nothing.
// confirmReplace: required in replace mode when takeaways with linked tasks would go.
export const applyStructureRequestSchema = z.strictObject(
  {
    mode: z.enum(["append", "replace"], { error: "mode must be append or replace." }),
    expectedUpdatedAt: z.iso.datetime({ error: "Invalid expectedUpdatedAt." }),
    bullets: z.array(appliedItem).max(MAX_BULLETS, BULLETS_ERROR).default([]),
    takeaways: z.array(appliedItem).max(MAX_TAKEAWAYS, TAKEAWAYS_ERROR).default([]),
    tasks: z.array(suggestedTaskSchema).max(AI_MAX_TASKS, `Add up to ${AI_MAX_TASKS} suggested tasks at once.`).default([]),
    confirmReplace: z.boolean({ error: "confirmReplace must be true or false." }).default(false),
  },
  { error: "Invalid request." },
);

const aiItem = z
  .string()
  .transform((value) => value.trim())
  .refine((value) => value.length > 0 && chars(value) <= NOTE_ITEM_MAX && noNul(value), "Invalid AI item.");

const aiTaskTitle = z
  .string()
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .refine((value) => value.length > 0 && chars(value) <= TASK_TITLE_MAX && noNul(value), "Invalid AI task title.");

const aiTaskDescription = z
  .string()
  .transform((value) => value.trim())
  .refine((value) => chars(value) <= TASK_DESCRIPTION_MAX && noNul(value), "Invalid AI task description.")
  .transform((value) => value || null);

const aiDueDate = z
  .string()
  .refine((value) => value === "" || isCalendarDate(value), "Invalid AI due date.")
  .transform((value) => value || null);

const aiTaskSchema = z.strictObject({
  title: aiTaskTitle,
  description: aiTaskDescription.nullable().optional().transform((v) => v ?? null),
  dueDate: aiDueDate.nullable().optional().transform((v) => v ?? null),
});

const aiMetaSchema = z.strictObject({
  provider: z.enum(["openai_compatible", "heuristic"]),
  model: z.string().nullable().optional().transform((v) => v ?? null),
  fallbackUsed: z.boolean().default(false),
  language: z.enum(["en", "fr", "ar"]).optional(),
});

// Validates the Flask AI service JSON strictly before any database write.
export const aiServiceResponseSchema = z.strictObject({
  bullets: z.array(aiItem).max(MAX_BULLETS),
  takeaways: z.array(aiItem).max(MAX_TAKEAWAYS),
  tasks: z.array(aiTaskSchema).max(AI_MAX_TASKS),
  meta: aiMetaSchema.optional(),
});

export type StructureNoteInput = z.infer<typeof structureNoteRequestSchema>;
export type ApplyStructureInput = z.infer<typeof applyStructureRequestSchema>;
export type ValidatedAiResponse = z.infer<typeof aiServiceResponseSchema>;
