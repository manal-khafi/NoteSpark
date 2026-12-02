import { z } from "zod";

export const MAX_EMAILS_PER_REQUEST = 10;
const EMAILS_ERROR = `Enter between 1 and ${MAX_EMAILS_PER_REQUEST} email addresses.`;

// Trimmed, lowercased and without duplicates.
const emails = z
  .array(
    z
      .string({ error: "Enter valid email addresses." })
      .trim()
      .toLowerCase()
      .pipe(z.email({ error: "Enter valid email addresses." }).max(254, "Enter valid email addresses.")),
    { error: EMAILS_ERROR },
  )
  .min(1, EMAILS_ERROR)
  .max(MAX_EMAILS_PER_REQUEST, EMAILS_ERROR)
  .transform((list) => [...new Set(list)]);

export const createInvitationSchema = z
  .object({
    emails,
    workspaceRole: z.enum(["admin", "member"], { error: "Choose Admin or Member." }).default("member"),
    teamId: z
      .number({ error: "Choose a team of this workspace." })
      .int("Choose a team of this workspace.")
      .positive("Choose a team of this workspace.")
      .max(2_147_483_647, "Choose a team of this workspace.")
      .nullish(),
    teamRole: z.enum(["lead", "member"], { error: "Choose Team Lead or Member." }).nullish(),
    language: z.enum(["en", "fr", "ar"]).optional(),
  })
  .refine((v) => v.teamRole !== "lead" || !!v.teamId, {
    message: "A Team Lead must belong to a team. Choose a team.",
    path: ["teamRole"],
  })
  // Without a team there is no team role; with one, the default is member.
  .transform((v) => ({
    ...v,
    teamId: v.teamId ?? null,
    teamRole: v.teamId ? (v.teamRole ?? "member") : null,
  }));

// 32 random bytes in base64url are 43 characters; anything else is simply invalid.
export const invitationTokenSchema = z.object({ token: z.string({ error: "This invitation link is invalid." }) });

export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
