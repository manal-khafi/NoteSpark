import { z } from "zod";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "../services/notificationService";

// GET /api/notifications?unreadOnly=&limit=&cursor= (query strings).
export const listNotificationsQuery = z.strictObject(
  {
    unreadOnly: z
      .enum(["true", "false", "1", "0"], { error: "unreadOnly must be true or false." })
      .optional()
      .transform((value) => value === "true" || value === "1"),
    limit: z.coerce
      .number({ error: `limit must be a number from 1 to ${MAX_PAGE_SIZE}.` })
      .int(`limit must be a number from 1 to ${MAX_PAGE_SIZE}.`)
      .min(1, `limit must be a number from 1 to ${MAX_PAGE_SIZE}.`)
      .max(MAX_PAGE_SIZE, `limit must be a number from 1 to ${MAX_PAGE_SIZE}.`)
      .default(DEFAULT_PAGE_SIZE),
    // The id of the last notification of the previous page.
    cursor: z.coerce
      .number({ error: "Invalid cursor." })
      .int("Invalid cursor.")
      .positive("Invalid cursor.")
      .max(2_147_483_647, "Invalid cursor.")
      .optional()
      .transform((value) => value ?? null),
  },
  { error: "Invalid request." },
);

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuery>;
