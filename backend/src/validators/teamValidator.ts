import { z } from "zod";

const NAME_ERROR = "Use a team name between 2 and 60 characters.";

export const teamNameSchema = z.object({
  name: z.string({ error: NAME_ERROR }).trim().min(2, NAME_ERROR).max(60, NAME_ERROR),
});

const teamRole = z.enum(["lead", "member"], { error: "Choose Team Lead or Member." });

export const addTeamMemberSchema = z.object({
  userId: z
    .number({ error: "Choose a member of this workspace." })
    .int("Choose a member of this workspace.")
    .positive("Choose a member of this workspace.")
    .max(2_147_483_647, "Choose a member of this workspace."),
  role: teamRole.default("member"),
});

export const changeTeamMemberRoleSchema = z.object({ role: teamRole });

export type TeamNameInput = z.infer<typeof teamNameSchema>;
export type AddTeamMemberInput = z.infer<typeof addTeamMemberSchema>;
