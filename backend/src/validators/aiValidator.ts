import { z } from "zod";
import { AI_MAX_TASKS } from "../types/aiTypes";
import { MAX_BULLETS, MAX_TAKEAWAYS, NOTE_ITEM_MAX } from "../types/noteTypes";
import { TASK_DESCRIPTION_MAX, TASK_TITLE_MAX } from "../types/taskTypes";
import { isCalendarDate } from "./taskValidator";

const chars = (value: string) => Array.from(value).length;
const noNul = (value: string) => !value.includes("\u0000");

export const structureNoteRequestSchema = z.strictObject(
  {
    expectedUpdatedAt: z.iso.datetime({ error: "Invalid expectedUpdatedAt." }).optional(),
    mode: z.enum(["append", "replace"], { error: "mode must be append or replace." }).default("append"),
    saveTasks: z.boolean({ error: "saveTasks must be true or false." }).default(false),
    language: z.enum(["en", "fr", "ar"], { error: "Unsupported language." }).optional(),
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
export type ValidatedAiResponse = z.infer<typeof aiServiceResponseSchema>;
