import { z } from "zod";
import { aiLevelSchema } from "./aiValidator";

const NAME_ERROR = "Use a workspace name between 2 and 60 characters.";
const DESCRIPTION_ERROR = "Keep the description to 300 characters or fewer.";

const name = z.string({ error: NAME_ERROR }).trim().min(2, NAME_ERROR).max(60, NAME_ERROR);

// Optional; an empty description is stored as null.
const description = z
  .string({ error: DESCRIPTION_ERROR })
  .trim()
  .max(300, DESCRIPTION_ERROR)
  .transform((value) => value || null);

// Unknown fields (such as type) are dropped: every workspace created here is a team workspace.
export const createWorkspaceSchema = z.object({
  name,
  description: description.optional(),
});

export const updateWorkspaceSchema = z
  .object({ name: name.optional(), description: description.optional(), aiLevel: aiLevelSchema.optional() })
  .refine((data) => data.name !== undefined || data.description !== undefined || data.aiLevel !== undefined, {
    message: "Nothing to update.",
  });

// Not trimmed: it must match the workspace name exactly.
export const deleteWorkspaceSchema = z.object({
  confirmName: z
    .string({ error: "Type the workspace name to confirm." })
    .min(1, "Type the workspace name to confirm.")
    .max(200, "Type the workspace name exactly to confirm."),
});

export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;
export type DeleteWorkspaceInput = z.infer<typeof deleteWorkspaceSchema>;
