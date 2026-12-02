import { z } from "zod";

const userId = z
  .number({ error: "Choose a member of this workspace." })
  .int("Choose a member of this workspace.")
  .positive("Choose a member of this workspace.")
  .max(2_147_483_647, "Choose a member of this workspace.");

export const changeMemberRoleSchema = z.object({
  role: z.enum(["admin", "member"], { error: "Choose Admin or Member." }),
});

// The password is checked only for accounts that have one (Google-only accounts have none).
export const transferOwnershipSchema = z.object({
  userId,
  password: z.string({ error: "Enter your password." }).max(1024).optional(),
});

export type ChangeMemberRoleInput = z.infer<typeof changeMemberRoleSchema>;
export type TransferOwnershipInput = z.infer<typeof transferOwnershipSchema>;
