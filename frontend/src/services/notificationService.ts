import { api } from "./api";
import type { AcceptedInvitation } from "../types/invitationTypes";
import type { MyInvitation, NotificationPage } from "../types/notificationTypes";

// The logged-in user's notifications and pending invitations. The session cookie identifies them.

export async function listNotifications(cursor: number | null = null, limit = 20): Promise<NotificationPage> {
  const { data } = await api.get<NotificationPage>("/notifications", {
    params: { limit, ...(cursor ? { cursor } : {}) },
  });
  return data;
}

export async function unreadCount(): Promise<number> {
  const { data } = await api.get<{ count: number }>("/notifications/unread-count");
  return data.count;
}

export async function markRead(id: number): Promise<void> {
  await api.post(`/notifications/${id}/read`);
}

export async function markAllRead(): Promise<void> {
  await api.post("/notifications/read-all");
}

export async function dismiss(id: number): Promise<void> {
  await api.delete(`/notifications/${id}`);
}

export async function myInvitations(): Promise<MyInvitation[]> {
  const { data } = await api.get<{ invitations: MyInvitation[] }>("/invitations/mine");
  return data.invitations;
}

export async function acceptInvitation(invitationId: number): Promise<AcceptedInvitation> {
  const { data } = await api.post<AcceptedInvitation>(`/invitations/${invitationId}/accept`);
  return data;
}

export async function declineInvitation(invitationId: number): Promise<void> {
  await api.post(`/invitations/${invitationId}/decline`);
}
