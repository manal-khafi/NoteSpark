import { z } from "zod";
import { AUDIT_MAX_PAGE_SIZE, AUDIT_DEFAULT_PAGE_SIZE } from "../services/auditService";
import { WORKSPACE_AUDIT_ACTIONS, WORKSPACE_AUDIT_CATEGORIES } from "../types/auditTypes";

const LIMIT_ERROR = `limit must be a number from 1 to ${AUDIT_MAX_PAGE_SIZE}.`;
const limit = z.coerce
  .number({ error: LIMIT_ERROR })
  .int(LIMIT_ERROR)
  .min(1, LIMIT_ERROR)
  .max(AUDIT_MAX_PAGE_SIZE, LIMIT_ERROR)
  .default(AUDIT_DEFAULT_PAGE_SIZE);
// The id of the last entry of the previous page.
const cursor = z.coerce
  .number({ error: "Invalid cursor." })
  .int("Invalid cursor.")
  .positive("Invalid cursor.")
  .max(2_147_483_647, "Invalid cursor.")
  .optional()
  .transform((value) => value ?? null);
// An ISO date (2026-03-18) or date and time (2026-03-18T09:30:00.000Z).
const date = (label: string) =>
  z
    .string({ error: `Invalid ${label} date.` })
    .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/, `Invalid ${label} date.`)
    .transform((value) => new Date(value))
    .refine((value) => !Number.isNaN(value.getTime()), `Invalid ${label} date.`)
    .optional()
    .transform((value) => value ?? null);

// GET /api/workspaces/:workspaceId/audit-logs?action=&actorId=&from=&to=&limit=&cursor=
// `action` is one workspace action name or a category (workspace, members, teams, invitations).
export const workspaceAuditQuery = z
  .strictObject(
    {
      action: z
        .enum([...WORKSPACE_AUDIT_ACTIONS, ...WORKSPACE_AUDIT_CATEGORIES] as [string, ...string[]], {
          error: "Unknown action.",
        })
        .optional()
        .transform((value) => value ?? null),
      actorId: z.coerce
        .number({ error: "Invalid actorId." })
        .int("Invalid actorId.")
        .positive("Invalid actorId.")
        .max(2_147_483_647, "Invalid actorId.")
        .optional()
        .transform((value) => value ?? null),
      from: date("from"),
      to: date("to"),
      limit,
      cursor,
    },
    { error: "Invalid request." },
  )
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: "from must be before to." });

// GET /api/users/me/activity?limit=&cursor=
export const activityQuery = z.strictObject({ limit, cursor }, { error: "Invalid request." });
