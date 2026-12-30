// One notification from GET /api/notifications. The payload holds ids and names only; the app
// turns the type and payload into text (see notificationText.ts).
export type NotificationPayload = Record<string, string | number | boolean | null>;

export type AppNotification = {
  id: number;
  type: string;
  payload: NotificationPayload;
  isRead: boolean;
  createdAt: string;
  noteId: number | null;
  taskId: number | null;
  commentId: number | null;
};

export type NotificationPage = { notifications: AppNotification[]; nextCursor: number | null };

// One of the user's pending invitations, from GET /api/invitations/mine.
export type MyInvitation = {
  id: number;
  workspaceId: number;
  workspaceName: string;
  inviterFirstName: string;
  workspaceRole: "admin" | "member";
  team: { name: string; role: "lead" | "member" } | null;
  expiresAt: string;
};
