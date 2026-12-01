import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canViewNote,
  invitationStatus,
  resolveRole,
  validateInvitations,
} from "./workspaceAccess.ts";
import type { Note } from "./App";

const note: Note = {
  id: 1,
  title: "Private research",
  type: "General",
  date: "2026-03-18",
  raw: "Only mine",
  author: "alex@example.com",
  teamId: "design",
  shared: false,
  tags: [],
  pinned: false,
  archived: false,
  bullets: [],
  takeaways: [],
};
const team = { id: "design", members: ["alex@example.com", "maya@example.com"] };

test("private notes are visible only to their author, including without a selected team", () => {
  assert.equal(canViewNote(note, "alex@example.com", false), true);
  assert.equal(canViewNote(note, "maya@example.com", false, team), false);
  assert.equal(canViewNote(note, "owner@example.com", false, team), false);
});
test("shared notes require selected-team membership and cannot be shared into Personal", () => {
  const shared = { ...note, shared: true };
  assert.equal(canViewNote(shared, "maya@example.com", false, team), true);
  assert.equal(canViewNote(shared, "outsider@example.com", false, team), false);
  assert.equal(canViewNote(shared, "alex@example.com", false, { ...team, id: "product" }), false);
  assert.equal(canViewNote(shared, "alex@example.com", true, team), false);
  assert.equal(canViewNote(shared, "alex@example.com", false), false);
});
test("workspace and team roles are separate and context-dependent", () => {
  assert.equal(resolveRole("Admin", "maya@example.com", "alex@example.com"), "Admin");
  assert.equal(resolveRole("Member", "alex@example.com", "alex@example.com"), "Team Lead");
  assert.equal(resolveRole("Member", "maya@example.com", "alex@example.com"), "Member");
});
test("invitation states distinguish expired, cancelled, accepted and invalid links", () => {
  assert.equal(invitationStatus(undefined, 100), "invalid");
  assert.equal(invitationStatus({ status: "pending", expires: 101 }, 100), "pending");
  assert.equal(invitationStatus({ status: "pending", expires: 100 }, 100), "expired");
  assert.equal(invitationStatus({ status: "cancelled", expires: 50 }, 100), "cancelled");
  assert.equal(invitationStatus({ status: "accepted", expires: 50 }, 100), "accepted");
});
const invitationInput = {
  entries: ["new@example.com"],
  members: [{ email: "member@example.com" }],
  invitations: [
    { email: "pending@example.com", workspaceId: "one", status: "pending", expires: 200 },
  ],
  workspaceId: "one",
  teamId: "",
  teamRole: "Member",
  now: 100,
};
test("invitations reject malformed emails, members, repeated emails, and live duplicates", () => {
  assert.match(
    validateInvitations({ ...invitationInput, entries: ["not-an-email"] }),
    /valid email/,
  );
  assert.match(
    validateInvitations({ ...invitationInput, entries: ["member@example.com"] }),
    /already a member/,
  );
  assert.match(
    validateInvitations({ ...invitationInput, entries: ["new@example.com", "new@example.com"] }),
    /only appear once/,
  );
  assert.match(
    validateInvitations({ ...invitationInput, entries: ["pending@example.com"] }),
    /pending invitation/,
  );
});
test("expired or other-workspace invitations do not block new invitations", () => {
  assert.equal(
    validateInvitations({ ...invitationInput, entries: ["pending@example.com"], now: 201 }),
    "",
  );
  assert.equal(
    validateInvitations({
      ...invitationInput,
      entries: ["pending@example.com"],
      workspaceId: "two",
    }),
    "",
  );
  assert.equal(validateInvitations(invitationInput), "");
});
test("Team Lead invitations require a team and a single recipient", () => {
  assert.match(validateInvitations({ ...invitationInput, teamRole: "Team Lead" }), /Choose a team/);
  assert.match(
    validateInvitations({
      ...invitationInput,
      teamRole: "Team Lead",
      teamId: "design",
      entries: ["one@example.com", "two@example.com"],
    }),
    /one Team Lead/,
  );
  assert.equal(
    validateInvitations({ ...invitationInput, teamRole: "Team Lead", teamId: "design" }),
    "",
  );
});
