// One activity log entry from the API. The app builds the sentence from the action and the
// metadata (see auditText.ts); no text is stored on the server.
export type AuditMetadata = Record<string, string | number | boolean | null>;

export type AuditEntry = {
  id: number;
  action: string;
  actor: { id: number; name: string };
  target: { type: string; id: number | null; name: string | null };
  metadata: AuditMetadata;
  createdAt: string;
};

export type AuditPage = { entries: AuditEntry[]; nextCursor: number | null };

// The categories the Activity filter offers (the server accepts them as `action`).
export const AUDIT_FILTER_CATEGORIES = ["workspace", "members", "teams", "invitations", "notes", "tasks"] as const;
export type AuditFilterCategory = (typeof AUDIT_FILTER_CATEGORIES)[number];

export type AuditFilters = {
  category: AuditFilterCategory | "";
  actorId: number | null;
  // Local dates (YYYY-MM-DD) from the date inputs.
  from: string;
  to: string;
};
