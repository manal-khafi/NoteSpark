import { twoFactorLink } from "./twoFactorLink";
import type { FinishedSignIn, ResetStatus, SignInResult } from "./types/twoFactorTypes";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Dispatch, KeyboardEvent as ReactKeyboardEvent, ReactNode, SetStateAction } from "react";
import type { Note, Task, Notice } from "./App";
import { resolveRole, invitationStatus, validateInvitations } from "./workspaceAccess";
import { ownerBlockers, passwordDigest, strongPassword } from "./accountSecurity";
import type { Account } from "./accountSecurity";
import { LanguageSelector, t as tr, getLocale, useI18n } from "./i18n";
import * as authService from "./services/authService";
import type { AuthUser } from "./types/authTypes";
import { parseAiLevel } from "./aiLevel";
import AiLevelForm from "./components/AiLevelForm";
import type { AiLevel } from "./types/aiTypes";
import * as workspaceService from "./services/workspaceService";
import type { Workspace, WorkspaceAccess } from "./types/workspaceTypes";
import { verifyEmailToken } from "./verifyEmailLink";
import { resetPasswordToken } from "./resetPasswordLink";
import { openedFromForgotPasswordLink } from "./forgotPasswordLink";
import { openedAuthPage } from "./authPageLink";
import * as userService from "./services/userService";
import { authScreenHere, showLoginPath, useAddress, wantedAddress } from "./address";
import type { LeaveGuard } from "./address";
import { showsWorkspace } from "./appRoutes";
import type { Address } from "./appRoutes";
import { forgetInvitationToken, initialInvitationToken } from "./invitationLink";

export type DemoUser = {
  name: string;
  email: string;
  photo?: string;
  password?: string;
};
export type AuthCandidate = DemoUser & {
  intent?: "login" | "register";
  firstName?: string;
  lastName?: string;
  confirmPassword?: string;
};
// Result of a login or register attempt from the auth screens.
export type AuthOutcome = {
  error?: string;
  code?: string; // e.g. EMAIL_NOT_VERIFIED, ACCOUNT_DEACTIVATED
  // With ACCOUNT_DEACTIVATED: false when an administrator deactivated the account.
  canReactivate?: boolean;
  verificationSentTo?: string; // set after register: the "Check your email" screen follows
};
type Member = DemoUser & { role: "Admin" | "Member"; active: boolean };
type Team = { id: string; name: string; members: string[]; lead: string };
type Invitation = {
  id: string;
  workspaceId: string;
  email: string;
  inviter: string;
  role: "Admin" | "Member";
  teamId: string;
  teamRole: "Team Lead" | "Member";
  expires: number;
  status: "pending" | "accepted" | "cancelled" | "declined";
};
type Audit = { user: string; action: string; type: string; item: string; date: string };
type Space = {
  id: string;
  name: string;
  description: string;
  personal: boolean;
  owner: string;
  // Set for workspaces that come from the API (logged in through the server): their id there,
  // and the user's role in them. Demo workspaces have none.
  serverId?: number;
  serverRole?: "admin" | "member";
  isOwner?: boolean;
  // Server workspaces: the most AI allowed on its notes; null when it couldn't be read.
  aiLevel?: AiLevel | null;
  members: Member[];
  teams: Team[];
  notes: Note[];
  tasks: Task[];
  tags: string[];
  notices: Notice[];
  audit: Audit[];
};
const ALEX = { name: "Alex Morgan", email: "alex@notespark.demo" };
const MAYA = { name: "Maya Chen", email: "maya@notespark.demo" };
const JORDAN = { name: "Jordan Lee", email: "jordan@notespark.demo" };
const WEEK = 7 * 24 * 60 * 60 * 1000;
const uid = () => crypto.randomUUID();
const personalSpace = (user: DemoUser): Space => ({
  id: `personal-${user.email}`,
  name: "Personal",
  description: "Just you and your bright ideas.",
  personal: true,
  owner: user.email,
  members: [],
  teams: [],
  notes: [],
  tasks: [],
  tags: ["Ideas", "Learning"],
  notices: [],
  audit: [],
});
// What the menus and screens may show in the current workspace. With a server session it
// comes from GET /api/workspaces/:workspaceId/access; in the demo, from the demo roles.
export type WorkspacePermissions = {
  // The Workspace page (members and teams): every member of a team workspace.
  people: boolean;
  workspaceSettings: boolean;
  auditLog: boolean;
  deleteWorkspace: boolean;
  invite: boolean;
};
const serverSpaceId = (id: number) => `ws-${id}`;
// A workspace from the API as a Space. Notes, tasks, tags and the demo members, teams and
// invitations stay local (other features); an existing Space with the same id keeps them.
function toSpace(workspace: Workspace, user: DemoUser, existing?: Space): Space {
  const base = existing ?? personalSpace(user);
  const personal = workspace.type === "personal";
  const role = workspace.role === "admin" ? "Admin" : "Member";
  const others = (existing?.members ?? []).filter((m) => m.email !== user.email);
  return {
    ...base,
    id: serverSpaceId(workspace.id),
    serverId: workspace.id,
    serverRole: workspace.role,
    isOwner: workspace.isOwner,
    aiLevel: parseAiLevel(workspace.aiLevel),
    name: workspace.name,
    description: workspace.description ?? "",
    personal,
    owner: workspace.isOwner ? user.email : "",
    members: personal ? [] : [{ ...user, role, active: true }, ...others],
    teams: personal ? [] : (existing?.teams ?? []),
  };
}
type Hub = {
  user: DemoUser;
  space: Space;
  spaces: Space[];
  // The workspaces shown in the switcher, Personal first.
  workspaceOptions: Space[];
  serverSession: boolean;
  isOwner: boolean;
  permissions: WorkspacePermissions;
  // The logged-in user's id with a server session, else null (demo).
  userId: number | null;
  // The caller's access to the current server workspace, once loaded.
  access: WorkspaceAccess | null;
  // Reloads the workspace list and the current access (after a role or ownership change).
  refreshWorkspace: () => Promise<void>;
  // The user left or lost the current workspace: back to Personal with a notice.
  dropWorkspace: (notice: string) => void;
  // An invitation opened from an email link (token kept for this tab until it is used).
  serverInvite: { token: string | null; open: boolean };
  // Whether someone is logged in through the API (not the demo).
  loggedIn: boolean;
  // Hides the invitation and shows a login or register screen; it comes back after login.
  inviteToAuth: (mode: "Login" | "Register", email: string) => void;
  // Hides the invitation and forgets its token.
  closeInvite: () => void;
  // After accepting: reloads the workspaces and switches to the new one with a message.
  joinWorkspace: (workspace: Workspace, message: string) => Promise<void>;
  signInWithGoogleCredential: (credential: string) => Promise<string>;
  // A message to show once after a switch remounts the app (for example "Workspace deleted").
  notice: string;
  clearNotice: () => void;
  team: Team | undefined;
  teamId: string;
  setTeamId: (id: string) => void;
  role: string;
  workspaceRole: string;
  authMode: string | null;
  setAuthMode: (mode: string | null) => void;
  invitedEmail: string;
  authenticate: (user: AuthCandidate) => Promise<AuthOutcome>;
  verifyToken: string | null;
  resetToken: string | null;
  signInWithGoogle: (credential: string) => Promise<string>;
  // Like signInWithGoogle, with the error code (for a deactivated account on the login screen).
  signInWithGoogleOutcome: (credential: string) => Promise<AuthOutcome>;
  // Reactivates an account the user deactivated, then logs in. Returns "" or an error key.
  reactivate: (input: { email: string; password: string } | { credential: string }) => Promise<string>;
  // After the account was deactivated in Settings: back to the login screen with a message.
  finishDeactivation: () => void;
  finishDeletion: () => void;
  // The login waits for a two-factor code (authMode "TwoFactor").
  twoFactorReset: ResetStatus;
  finishTwoFactor: (result: FinishedSignIn) => Promise<void>;
  // A message for the login screen (for example after deactivating).
  authNotice: string;
  // Saving the interface language to the account (server sessions only).
  languageStatus: "idle" | "saving" | "saved" | "error";
  retryLanguage: () => void;
  signOut: () => Promise<void>;
  switchSpace: (id: string) => void;
  // Switches to a server workspace (if the user is in it) and opens a page there after the
  // app remounts, for example "Workspace" from a notification. Returns false if not a member.
  openWorkspacePage: (workspaceId: number, page: string) => boolean;
  // The screen on show, as in the browser's address (src/address.ts). go opens another one (in
  // the current workspace unless it names one), close goes back to a list from its note or task.
  address: Address;
  go: (address: Address, replace?: boolean) => void;
  close: (list: Address) => void;
  // Asked before Back or Forward leaves the screen; returns the function that removes it.
  guardLeaving: (guard: LeaveGuard) => () => void;
  // The address names a workspace this account isn't in (or that doesn't exist).
  addressMissing: boolean;
  updateSpace: (fn: (space: Space) => Space) => void;
  // Each returns "" on success, or a translation key for the error.
  createWorkspace: (name: string, description: string) => Promise<string>;
  updateWorkspace: (name: string, description: string) => Promise<string>;
  updateWorkspaceAiLevel: (aiLevel: AiLevel) => Promise<string>;
  deleteWorkspace: (confirmName: string) => Promise<string>;
  invitations: Invitation[];
  setInvitations: Dispatch<SetStateAction<Invitation[]>>;
  openInvite: (id?: string) => void;
  account: Account;
  saveProfile: (first: string, last: string, photo: string) => void;
  changePassword: (current: string, password: string, googleConfirmed: boolean) => Promise<string>;
  deactivateAccount: (password: string, googleConfirmed: boolean) => Promise<string>;
  adminAccountStatus: (email: string, active: boolean) => void;
};
const Context = createContext<Hub | null>(null);
export function useWorkspace() {
  const ctx = useContext(Context);
  if (!ctx) throw new Error("Workspace provider is required");
  return ctx;
}
export function useScopedState<K extends "notes" | "tasks" | "tags" | "notices" | "audit">(
  field: K,
): [Space[K], Dispatch<SetStateAction<Space[K]>>] {
  const { space, updateSpace } = useWorkspace();
  return [
    space[field],
    (value) =>
      updateSpace((s) => ({
        ...s,
        [field]:
          typeof value === "function" ? (value as (old: Space[K]) => Space[K])(s[field]) : value,
      })),
  ];
}

export default function WorkspaceHub({
  children,
  seedNotes,
  seedTasks,
  seedNotices,
}: {
  children: ReactNode;
  seedNotes: Note[];
  seedTasks: Task[];
  seedNotices: Notice[];
}) {
  const { language, setLanguage } = useI18n();
  const [user, setUser] = useState<DemoUser>(ALEX);
  // The language saved on the account; a different interface language is saved to it.
  const savedLanguage = useRef<string | null>(null);
  const [languageStatus, setLanguageStatus] = useState<Hub["languageStatus"]>("idle");
  const [languageAttempt, setLanguageAttempt] = useState(0);
  const [authNotice, setAuthNotice] = useState("");
  const [twoFactorReset, setTwoFactorReset] = useState<ResetStatus>({ state: "none" });
  const [signedIn, setSignedIn] = useState(true);
  const [authMode, setAuth] = useState<string | null>(null);
  // True when the user is logged in through the API (session cookie), not a demo account.
  const [serverSession, setServerSession] = useState(false);
  const [sessionChecked, setSessionChecked] = useState(false);
  // With a server session: the user's id, and their access to the current workspace.
  const [serverUserId, setServerUserId] = useState<number | null>(null);
  const [access, setAccess] = useState<WorkspaceAccess | null>(null);
  const [notice, setNotice] = useState("");
  // Hidden while a verification or reset link is handled; shown again after login.
  const [inviteToken, setInviteToken] = useState<string | null>(initialInvitationToken);
  const [inviteOpen, setInviteOpen] = useState(
    initialInvitationToken !== null && verifyEmailToken === null && resetPasswordToken === null && twoFactorLink === null,
  );
  const [inviteEmail, setInviteEmail] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const initialAccount = (name: string, google = false): Account => ({
    firstName: name.split(" ")[0],
    lastName: name.split(" ").slice(1).join(" "),
    photo: "",
    googleConnected: google,
    hasPassword: !google,
    digest: google ? "" : "a6bb82cd1380b3e10287fbb27866170449046abe1672eaa7b7b1fcdea3ea32b7",
    status: "active",
  });
  const [accounts, setAccounts] = useState<Record<string, Account>>({
    [ALEX.email]: initialAccount(ALEX.name),
    [MAYA.email]: initialAccount(MAYA.name, true),
    [JORDAN.email]: initialAccount(JORDAN.name),
    "sam@notespark.demo": initialAccount("Sam Rivera"),
  });
  const account = accounts[user.email] || initialAccount(user.name);
  const [spaces, setSpaces] = useState<Space[]>(() => {
    const personal = personalSpace(ALEX);
    personal.notes = seedNotes.filter((n) => !n.shared).map((n) => ({ ...n, author: ALEX.email }));
    personal.tasks = seedTasks
      .filter((t) => personal.notes.some((n) => n.id === t.noteId))
      .map((t) => ({ ...t, assignee: ALEX.name, creator: ALEX.name }));
    return [
      personal,
      personalSpace(MAYA),
      {
        ...personalSpace(ALEX),
        id: "collective",
        name: "The Learning Collective",
        description: "A shared space for curious minds and good ideas.",
        personal: false,
        members: [
          { ...ALEX, role: "Admin", active: true },
          { ...MAYA, role: "Member", active: true },
          { ...JORDAN, role: "Member", active: true },
        ],
        teams: [
          {
            id: "product",
            name: "Product",
            members: [ALEX.email, MAYA.email, JORDAN.email],
            lead: MAYA.email,
          },
          { id: "design", name: "Design", members: [ALEX.email, MAYA.email], lead: ALEX.email },
        ],
        notes: seedNotes.map((n) => ({
          ...n,
          author: n.id === 2 ? MAYA.email : ALEX.email,
          teamId: n.id === 3 ? "design" : "product",
        })),
        tasks: seedTasks,
        tags: [
          "Product",
          "Design",
          "Learning",
          "Planning",
          "Psychology",
          "Team",
          "Research",
          "Ideas",
        ],
        notices: seedNotices.map((n) => ({ ...n, noteId: n.id === 1 ? 1 : n.id === 3 ? 2 : 3 })),
      },
      {
        ...personalSpace(MAYA),
        id: "research",
        name: "Research Circle",
        description: "Connect the dots, together.",
        personal: false,
        members: [
          { ...MAYA, role: "Admin", active: true },
          { ...ALEX, role: "Member", active: true },
          { ...JORDAN, role: "Member", active: true },
        ],
        teams: [
          {
            id: "research-team",
            name: "Research",
            members: [MAYA.email, ALEX.email],
            lead: ALEX.email,
          },
          {
            id: "reading",
            name: "Reading group",
            members: [ALEX.email, JORDAN.email],
            lead: JORDAN.email,
          },
        ],
        notes: [
          {
            ...seedNotes[3],
            id: 104,
            title: "Research circle: a better question",
            author: MAYA.email,
            shared: true,
            teamId: "research-team",
          },
        ],
        tasks: [],
        tags: ["Research", "Learning"],
      },
      {
        ...personalSpace({ name: "Sam Rivera", email: "sam@notespark.demo" }),
        id: "studio",
        name: "Field Notes Studio",
        description: "Good work starts with a conversation.",
        personal: false,
        members: [{ name: "Sam Rivera", email: "sam@notespark.demo", role: "Admin", active: true }],
        teams: [
          {
            id: "studio-team",
            name: "Creative",
            members: ["sam@notespark.demo"],
            lead: "sam@notespark.demo",
          },
        ],
        tags: ["Ideas", "Creative"],
      },
    ];
  });
  const [spaceId, setSpaceId] = useState(`personal-${ALEX.email}`);
  const [teamId, setTeamId] = useState("");
  const [invitations, setInvitations] = useState<Invitation[]>([
    {
      id: "demo-welcome",
      workspaceId: "studio",
      email: ALEX.email,
      inviter: "Sam Rivera",
      role: "Member",
      teamId: "studio-team",
      teamRole: "Member",
      expires: Date.now() + WEEK,
      status: "pending",
    },
  ]);
  const [inviteId, setInviteId] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const space =
    spaces.find((s) => s.id === spaceId) ||
    spaces.find((s) => s.personal && s.owner === user.email)!;
  const team = space.teams.find((t) => t.id === teamId && t.members.includes(user.email));
  // Only the access of the workspace on screen counts (a switch fetches the next one).
  const serverAccess = serverSession && access?.workspaceId === space.serverId ? access : null;
  const workspaceRole = serverSession
    ? (serverAccess?.role ?? space.serverRole) === "admin"
      ? "Admin"
      : "Member"
    : space.personal
      ? "Admin"
      : space.members.find((m) => m.email === user.email && m.active)?.role || "Member";
  const isOwner = serverSession
    ? (serverAccess?.isOwner ?? space.isOwner ?? false)
    : space.owner === user.email;
  const demoAdmin = !space.personal && workspaceRole === "Admin";
  // Until the access has loaded, nothing admin-only is shown.
  const permissions: WorkspacePermissions = serverSession
    ? {
        people: !space.personal && !!serverAccess,
        workspaceSettings: !!serverAccess?.permissions.updateWorkspace,
        auditLog: !space.personal && !!serverAccess?.permissions.viewAuditLog,
        deleteWorkspace: !!serverAccess?.permissions.deleteWorkspace,
        invite: !!serverAccess?.permissions.invite,
      }
    : {
        people: demoAdmin,
        workspaceSettings: demoAdmin,
        auditLog: demoAdmin,
        deleteWorkspace: !space.personal && isOwner,
        invite: demoAdmin,
      };
  const workspaceOptions = serverSession
    ? spaces.filter((s) => s.serverId !== undefined)
    : spaces.filter((s) =>
        s.personal
          ? s.owner === user.email
          : s.members.some((m) => m.email === user.email && m.active),
      );
  const role = resolveRole(workspaceRole, team?.lead, user.email);
  useEffect(() => {
    if (!space.personal && !space.members.some((m) => m.email === user.email && m.active)) {
      setSpaceId(`personal-${user.email}`);
      setTeamId("");
    } else if (
      teamId &&
      !space.teams.some((t) => t.id === teamId && t.members.includes(user.email))
    ) {
      setTeamId("");
    }
  }, [space, user.email, teamId]);
  // The address and the workspace on screen always change together.
  const serverIdOnScreen = useRef<number | undefined>(undefined);
  serverIdOnScreen.current = serverSession ? space.serverId : undefined;
  const inWorkspace = (next: Address): Address => ({
    ...next,
    workspaceId: showsWorkspace(next.page) ? (next.workspaceId ?? serverIdOnScreen.current) : undefined,
  });
  // Back, Forward, or an address changed by hand.
  const { address, setAddress, open, close, guardLeaving } = useAddress((next) => {
    if (!signedIn) {
      // The other login screens follow the address themselves (AuthFlow).
      if (authMode === "TwoFactor" || authMode === "TwoFactorLink") setAuth(authScreenHere());
      return;
    }
    if (!next) return go({ page: "Dashboard" }, true);
    if (next.workspaceId !== undefined && next.workspaceId !== space.serverId) {
      const target = spaces.find((s) => s.serverId === next.workspaceId);
      if (target) selectSpace(target);
    }
    if (next.workspaceId === undefined && showsWorkspace(next.page)) go({ ...next, keep: true }, true);
    else setAddress({ ...next, keep: true });
  });
  const go = useCallback((next: Address, replace = false) => open(inWorkspace(next), replace), [open]);
  const closeTo = useCallback((list: Address) => close(inWorkspace(list)), [close]);
  const addressMissing =
    serverSession && address.workspaceId !== undefined && !spaces.some((s) => s.serverId === address.workspaceId);
  const selectSpace = (next: Space) => {
    setSpaceId(next.id);
    setTeamId(next.teams.find((t) => t.members.includes(user.email))?.id || "");
    if (serverUserId !== null && next.serverId !== undefined) {
      workspaceService.rememberWorkspace(serverUserId, next.serverId);
    }
  };
  const switchSpace = (id: string) => {
    const next = spaces.find(
      (s) =>
        s.id === id &&
        (s.personal
          ? s.owner === user.email
          : s.members.some((m) => m.email === user.email && m.active)),
    );
    if (!next || (next.id === space.id && !addressMissing)) return;
    selectSpace(next);
    go({ page: "Dashboard", workspaceId: next.serverId });
  };
  // Replaces the server workspaces in the list, keeping the local data of the ones that stay.
  const applyServerWorkspaces = (list: Workspace[], owner: DemoUser) =>
    setSpaces((all) => [
      ...all.filter((s) => s.serverId === undefined),
      ...list.map((w) => toSpace(w, owner, all.find((s) => s.id === serverSpaceId(w.id)))),
    ]);
  const personalServerId = () =>
    spaces.find((s) => s.serverId !== undefined && s.personal)?.id ?? `personal-${user.email}`;
  const goToPersonal = () => {
    const id = personalServerId();
    setSpaceId(id);
    setTeamId("");
    const personal = spaces.find((s) => s.id === id);
    if (serverUserId !== null && personal?.serverId !== undefined) {
      workspaceService.rememberWorkspace(serverUserId, personal.serverId);
    }
    go({ page: "Dashboard", workspaceId: personal?.serverId }, true);
  };
  // The access of the current server workspace decides the menus. A workspace that is gone
  // (deleted, or the user was removed) sends the user back to their Personal space.
  // Its teams (the user's own) also fill the team selector, so a lead sees "Team Lead".
  const [accessVersion, setAccessVersion] = useState(0);
  useEffect(() => {
    if (!serverSession || space.serverId === undefined) {
      setAccess(null);
      return;
    }
    let cancelled = false;
    const workspaceId = space.serverId;
    workspaceService
      .getWorkspaceAccess(workspaceId)
      .then((next) => {
        if (cancelled) return;
        // Just switched here: select the user's first team, as the demo does.
        if (access?.workspaceId !== next.workspaceId) {
          setTeamId(next.teams[0] ? `team-${next.teams[0].id}` : "");
        }
        setAccess(next);
        setSpaces((all) =>
          all.map((s) =>
            s.serverId === next.workspaceId
              ? {
                  ...s,
                  serverRole: next.role,
                  isOwner: next.isOwner,
                  owner: next.isOwner ? user.email : "",
                  teams: next.teams.map((t) => ({
                    id: `team-${t.id}`,
                    name: t.name,
                    members: [user.email],
                    lead: t.role === "lead" ? user.email : "",
                  })),
                }
              : s,
          ),
        );
      })
      .catch(async (error: unknown) => {
        if (cancelled || (error as { status?: number } | null)?.status !== 404) return;
        try {
          applyServerWorkspaces(await workspaceService.listWorkspaces(), user);
        } catch {
          /* The list is refreshed at the next login. */
        }
        setNotice("This workspace is no longer available.");
        goToPersonal();
      });
    return () => {
      cancelled = true;
    };
  }, [serverSession, space.serverId, accessVersion]);
  const refreshWorkspace = async () => {
    try {
      applyServerWorkspaces(await workspaceService.listWorkspaces(), user);
    } catch {
      /* The switcher keeps its current list. */
    }
    setAccessVersion((v) => v + 1);
  };
  const dropWorkspace = (message: string) => {
    const droppedId = space.serverId;
    setSpaces((all) => all.filter((s) => s.serverId === undefined || s.serverId !== droppedId));
    goToPersonal();
    setNotice(message);
    setAccess(null);
  };
  const openInvite = (id = "demo-welcome") => {
    setInviteId(id);
    setPendingId(id);
  };
  useEffect(() => {
    const readLink = () => {
      const id = new URLSearchParams(window.location.hash.slice(1)).get("invite");
      if (id) {
        setInviteId(id);
        setPendingId(id);
      }
    };
    readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, []);
  const completeLogin = (candidate: DemoUser, initialSpaceId?: string) => {
    const email = candidate.email.trim().toLowerCase();
    const profile = accounts[email];
    const normalized: DemoUser = {
      name: profile ? `${profile.firstName} ${profile.lastName}` : candidate.name,
      email,
      photo: profile?.photo || "",
    };
    setSpaces((all) =>
      all.some((s) => s.personal && s.owner === normalized.email)
        ? all
        : [...all, personalSpace(normalized)],
    );
    setUser(normalized);
    setSignedIn(true);
    setAuth(null);
    setSpaceId(initialSpaceId ?? `personal-${normalized.email}`);
    setTeamId("");
    if (pendingId) setInviteId(pendingId);
  };
  const startServerSession = async (serverUser: AuthUser, password?: string) => {
    // The account's saved language wins at login and on reload.
    savedLanguage.current = serverUser.preferredLanguage;
    setLanguageStatus("idle");
    if (serverUser.preferredLanguage !== language) setLanguage(serverUser.preferredLanguage);
    setAuthNotice("");
    const name = `${serverUser.firstName} ${serverUser.lastName}`.trim();
    const photo = serverUser.avatarUrl || "";
    const workspaces = await workspaceService.listWorkspaces();
    const digest = password ? await passwordDigest(password) : "";
    setAccounts((all) => ({
      ...all,
      [serverUser.email]: {
        ...(all[serverUser.email] || initialAccount(name)),
        firstName: serverUser.firstName,
        lastName: serverUser.lastName,
        photo,
        hasPassword: true,
        digest: digest || all[serverUser.email]?.digest || "",
        status: "active",
      },
    }));
    setServerSession(true);
    setServerUserId(serverUser.id);
    applyServerWorkspaces(workspaces, { name, email: serverUser.email, photo });
    // The workspace of the address, or the one last chosen in this browser, if the user has it;
    // otherwise Personal. An address with a workspace they aren't in shows "not found".
    const wanted = wantedAddress();
    const linked = workspaces.find((w) => w.id === wanted.workspaceId);
    const remembered = workspaceService.recallWorkspace(serverUser.id);
    const initial =
      linked ?? workspaces.find((w) => w.id === remembered) ?? workspaces.find((w) => w.type === "personal");
    if (linked) workspaceService.rememberWorkspace(serverUser.id, linked.id);
    completeLogin({ name, email: serverUser.email, photo }, initial && serverSpaceId(initial.id));
    go(showsWorkspace(wanted.page) ? { ...wanted, workspaceId: wanted.workspaceId ?? initial?.id } : wanted, true);
    // Back to the invitation this tab was opened from, if any.
    if (inviteToken !== null) setInviteOpen(true);
  };
  useEffect(() => {
    // Opened from a verification link: show that screen instead of resuming a session.
    if (verifyEmailToken !== null) {
      setAuth("VerifyEmail");
      setSignedIn(false);
      setSessionChecked(true);
      return;
    }
    // Opened from a two-factor reset email.
    if (twoFactorLink !== null) {
      setAuth("TwoFactorLink");
      setSignedIn(false);
      setSessionChecked(true);
      return;
    }
    // Opened from the "password changed" email: show the Forgot password screen.
    if (openedFromForgotPasswordLink) {
      setAuth("Forgot");
      setSignedIn(false);
      setSessionChecked(true);
      return;
    }
    // Opened from a password reset link: show the Reset password screen.
    if (resetPasswordToken !== null) {
      setAuth("ResetPassword");
      setSignedIn(false);
      setSessionChecked(true);
      return;
    }
    let cancelled = false;
    authService
      .getCurrentUser()
      .then(({ user: serverUser }) => {
        if (!cancelled) return startServerSession(serverUser);
      })
      // No valid session: start on the Login screen. The demo stays one click away.
      .catch(() => {
        if (cancelled) return;
        setAuth(openedAuthPage === "Register" ? "Register" : "Login");
        setSignedIn(false);
      })
      .finally(() => {
        if (!cancelled) setSessionChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  // A login that was right so far: into the app, or first to the code screen.
  const continueSignIn = async (result: SignInResult, password?: string): Promise<boolean> => {
    if (!("twoFactorRequired" in result)) {
      await startServerSession(result, password);
      return true;
    }
    setTwoFactorReset(result.reset);
    // An open invitation comes back after the login (startServerSession).
    setInviteOpen(false);
    setSignedIn(false);
    setAuth("TwoFactor");
    return false;
  };
  const authenticate = async (candidate: AuthCandidate): Promise<AuthOutcome> => {
    const email = candidate.email.trim().toLowerCase();
    try {
      const password = candidate.password || "";
      if (candidate.intent === "register") {
        // No session yet: the user verifies their email, then logs in.
        const result = await authService.register({
          firstName: candidate.firstName || "",
          lastName: candidate.lastName || "",
          email,
          password,
          confirmPassword: candidate.confirmPassword || "",
          language,
        });
        return { verificationSentTo: result.email };
      }
      await continueSignIn(await authService.login({ email, password }), password);
      return {};
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      const deactivated = authService.deactivatedAccount(error);
      return {
        error: authService.authErrorMessage(error),
        ...(typeof code === "string" ? { code } : {}),
        ...(deactivated ? { canReactivate: deactivated.canReactivate } : {}),
      };
    }
  };
  const signInWithGoogleOutcome = async (credential: string): Promise<AuthOutcome> => {
    try {
      await continueSignIn(await authService.loginWithGoogle(credential, language));
      return {};
    } catch (error) {
      const deactivated = authService.deactivatedAccount(error);
      return {
        error: authService.googleErrorMessage(error),
        ...(deactivated ? { code: "ACCOUNT_DEACTIVATED", canReactivate: deactivated.canReactivate } : {}),
      };
    }
  };
  const signInWithGoogle = async (credential: string) => (await signInWithGoogleOutcome(credential)).error ?? "";
  const reactivate: Hub["reactivate"] = async (input) => {
    try {
      const reactivated =
        "credential" in input
          ? await authService.reactivateWithGoogle(input.credential, language)
          : await authService.reactivate(input);
      if (await continueSignIn(reactivated, "password" in input ? input.password : undefined))
        setNotice("Welcome back! Your account is active again.");
      return "";
    } catch (error) {
      return authService.reactivateErrorMessage(error);
    }
  };
  // Saves a new interface language to the account (from Settings or the language menu).
  useEffect(() => {
    if (!serverSession || savedLanguage.current === null || language === savedLanguage.current) return;
    let cancelled = false;
    setLanguageStatus("saving");
    userService
      .updateProfile({ preferredLanguage: language })
      .then(() => {
        savedLanguage.current = language;
        if (!cancelled) setLanguageStatus("saved");
      })
      .catch(() => {
        if (!cancelled) setLanguageStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [language, serverSession, languageAttempt]);
  const updateSpace = (fn: (s: Space) => Space) =>
    setSpaces((all) => all.map((s) => (s.id === space.id ? fn(s) : s)));
  const ctx: Hub = {
    user,
    space,
    spaces,
    team,
    teamId,
    setTeamId: (id) => {
      setTeamId(id);
      go({ page: "Dashboard" });
    },
    role,
    workspaceRole,
    authMode,
    setAuthMode: (mode) => {
      const active = accounts[user.email]?.status === "active";
      setAuth(mode || (active ? null : "Login"));
      setSignedIn(!mode && active);
    },
    signOut: async () => {
      if (serverSession) {
        try {
          await authService.logout();
        } catch {
          // The cookie still expires on its own; sign out of this screen anyway.
        }
        setServerSession(false);
        setServerUserId(null);
        setAccess(null);
        savedLanguage.current = null;
        setLanguageStatus("idle");
        // A message for this user (such as "Welcome back") is not shown to the next one.
        setNotice("");
        workspaceService.forgetWorkspace();
        setSpaces((all) => all.filter((s) => s.serverId === undefined));
        setUser(ALEX);
        setSpaceId(`personal-${ALEX.email}`);
        setTeamId("");
      }
      showLoginPath();
      setAddress({ page: "Dashboard" });
      setAuth("Login");
      setSignedIn(false);
    },
    invitedEmail: inviteEmail || invitations.find((i) => i.id === pendingId)?.email || "",
    serverInvite: { token: inviteToken, open: inviteOpen && inviteToken !== null },
    loggedIn: serverSession && signedIn,
    inviteToAuth: (mode, email) => {
      setInviteEmail(email);
      setInviteOpen(false);
      // Not back to the page under the invitation: another account may log in.
      showLoginPath(mode === "Register" ? "/register" : "/login");
      setAddress({ page: "Dashboard" });
      setAuth(mode);
      setSignedIn(false);
    },
    closeInvite: () => {
      forgetInvitationToken();
      setInviteToken(null);
      setInviteOpen(false);
      setInviteEmail("");
    },
    joinWorkspace: async (workspace, message) => {
      forgetInvitationToken();
      setInviteToken(null);
      setInviteOpen(false);
      setInviteEmail("");
      try {
        applyServerWorkspaces(await workspaceService.listWorkspaces(), user);
      } catch {
        setSpaces((all) =>
          all.some((s) => s.serverId === workspace.id) ? all : [...all, toSpace(workspace, user)],
        );
      }
      setSpaceId(serverSpaceId(workspace.id));
      setTeamId("");
      if (serverUserId !== null) workspaceService.rememberWorkspace(serverUserId, workspace.id);
      go({ page: "Dashboard", workspaceId: workspace.id });
      setNotice(message);
    },
    signInWithGoogleCredential: signInWithGoogle,
    signInWithGoogleOutcome,
    reactivate,
    authNotice,
    languageStatus,
    retryLanguage: () => setLanguageAttempt((n) => n + 1),
    finishDeactivation: () => {
      void ctx.signOut().then(() =>
        setAuthNotice(
          "Your account is deactivated. Your data is kept: log in again any time to reactivate it.",
        ),
      );
    },
    finishDeletion: () => {
      void ctx.signOut().then(() => setAuthNotice("Your account was permanently deleted."));
    },
    twoFactorReset,
    finishTwoFactor: async ({ user: serverUser, reactivated }) => {
      await startServerSession(serverUser);
      if (reactivated) setNotice("Welcome back! Your account is active again.");
    },
    authenticate,
    verifyToken: verifyEmailToken,
    resetToken: resetPasswordToken,
    signInWithGoogle,
    switchSpace,
    openWorkspacePage: (workspaceId, page) => {
      const target = spaces.find((s) => s.serverId === workspaceId);
      if (!target) return false;
      if (target.id !== space.id) selectSpace(target);
      // "Tasks:<id>" or "Notes:<id>", and ":<comment id>": that task or note, at that comment.
      const item = /^(Tasks|Notes):(\d+)(?::(\d+))?$/.exec(page);
      go(
        item
          ? { page: item[1]!, itemId: Number(item[2]), commentId: item[3] ? Number(item[3]) : null, workspaceId }
          : { page, workspaceId },
      );
      return true;
    },
    address,
    go,
    close: closeTo,
    guardLeaving,
    addressMissing,
    updateSpace,
    workspaceOptions,
    serverSession,
    isOwner,
    permissions,
    userId: serverUserId,
    access: serverAccess,
    refreshWorkspace,
    dropWorkspace,
    notice,
    // The message stays for as long as a toast is shown (see the effect above), so a second
    // remount right after a switch (for example when the user's team is selected once the
    // access has loaded) shows it again instead of losing it.
    clearNotice: () => {},
    // Creates a team workspace and switches to it.
    createWorkspace: async (name, description) => {
      if (!serverSession) {
        const id = uid();
        setSpaces((all) => [
          ...all,
          {
            ...personalSpace(user),
            id,
            name,
            description,
            personal: false,
            members: [{ ...user, role: "Admin", active: true }],
            teams: [],
          },
        ]);
        setSpaceId(id);
        setTeamId("");
        go({ page: "Dashboard" });
        setNotice("Workspace created");
        return "";
      }
      try {
        const created = await workspaceService.createWorkspace({ name, description });
        try {
          // Reloaded so the switcher keeps the server's order.
          applyServerWorkspaces(await workspaceService.listWorkspaces(), user);
        } catch {
          setSpaces((all) => [...all, toSpace(created, user)]);
        }
        setSpaceId(serverSpaceId(created.id));
        setTeamId("");
        if (serverUserId !== null) workspaceService.rememberWorkspace(serverUserId, created.id);
        go({ page: "Dashboard", workspaceId: created.id });
        setNotice("Workspace created");
        return "";
      } catch (error) {
        return workspaceService.workspaceErrorMessage(error);
      }
    },
    updateWorkspace: async (name, description) => {
      if (!serverSession || space.serverId === undefined) {
        updateSpace((s) => ({ ...s, name, description }));
        return "";
      }
      try {
        const updated = await workspaceService.updateWorkspace(space.serverId, { name, description });
        setSpaces((all) =>
          all.map((s) =>
            s.serverId === updated.id
              ? { ...s, name: updated.name, description: updated.description ?? "" }
              : s,
          ),
        );
        return "";
      } catch (error) {
        return workspaceService.workspaceErrorMessage(error);
      }
    },
    updateWorkspaceAiLevel: async (aiLevel) => {
      if (space.serverId === undefined) return "Something went wrong. Please try again.";
      try {
        const updated = await workspaceService.updateWorkspace(space.serverId, { aiLevel });
        setSpaces((all) =>
          all.map((s) => (s.serverId === updated.id ? { ...s, aiLevel: parseAiLevel(updated.aiLevel) } : s)),
        );
        return "";
      } catch (error) {
        return workspaceService.workspaceErrorMessage(error);
      }
    },
    // Deletes the current workspace and switches to the Personal space.
    deleteWorkspace: async (confirmName) => {
      if (space.personal) return "Your Personal space can’t be deleted.";
      if (!serverSession || space.serverId === undefined) {
        if (confirmName !== space.name) return "Type the workspace name exactly to confirm.";
        const removed = space.id;
        setSpaces((all) => all.filter((s) => s.id !== removed));
        goToPersonal();
        setNotice("Workspace deleted");
        return "";
      }
      const removedId = space.serverId;
      try {
        await workspaceService.deleteWorkspace(removedId, confirmName);
      } catch (error) {
        return workspaceService.workspaceErrorMessage(error);
      }
      setSpaces((all) => all.filter((s) => s.serverId !== removedId));
      goToPersonal();
      setNotice("Workspace deleted");
      return "";
    },
    invitations,
    setInvitations,
    openInvite,
    account,
    saveProfile: (first, last, photo) => {
      const name = `${first} ${last}`;
      setAccounts((all) => ({
        ...all,
        [user.email]: { ...account, firstName: first, lastName: last, photo },
      }));
      setUser({ ...user, name, photo });
      setSpaces((all) =>
        all.map((s) => ({
          ...s,
          members: s.members.map((m) => (m.email === user.email ? { ...m, name, photo } : m)),
          tasks: s.tasks.map((task) => ({
            ...task,
            assignee: task.assignee === user.name ? name : task.assignee,
            creator: task.creator === user.name ? name : task.creator,
          })),
        })),
      );
    },
    changePassword: async (currentPassword, password, googleConfirmed) => {
      if (!strongPassword(password)) return "Use a password that meets all the requirements.";
      if (
        account.hasPassword
          ? (await passwordDigest(currentPassword)) !== account.digest
          : !account.googleConnected || !googleConfirmed
      )
        return account.hasPassword
          ? "The current password is incorrect."
          : "Re-confirm your Google account first.";
      const digest = await passwordDigest(password);
      setAccounts((all) => ({ ...all, [user.email]: { ...account, hasPassword: true, digest } }));
      return "";
    },
    deactivateAccount: async (password, googleConfirmed) => {
      if (ownerBlockers(spaces, user.email).length)
        return "Transfer ownership or delete your team workspaces before deactivating.";
      if (
        account.hasPassword
          ? (await passwordDigest(password)) !== account.digest
          : !account.googleConnected || !googleConfirmed
      )
        return account.hasPassword
          ? "The password is incorrect. Please try again."
          : "Re-confirm your Google account first.";
      setAccounts((all) => ({ ...all, [user.email]: { ...account, status: "self-deactivated" } }));
      setSignedIn(false);
      setAuth("Login");
      setInviteId(null);
      setPendingId(null);
      return "";
    },
    adminAccountStatus: (email, active) =>
      setAccounts((all) => {
        const member = space.members.find((m) => m.email === email);
        const record = all[email] || initialAccount(member?.name || email.split("@")[0]);
        return { ...all, [email]: { ...record, status: active ? "active" : "admin-deactivated" } };
      }),
  };
  const invitation = invitations.find((i) => i.id === inviteId);
  const invitedSpace = spaces.find((s) => s.id === invitation?.workspaceId);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState(false);
  const [failInvite, setFailInvite] = useState(false);
  const [previewStatus, setPreviewStatus] = useState("actual");
  const status = previewStatus !== "actual" ? previewStatus : invitationStatus(invitation);
  const closeInvite = () => {
    setInviteId(null);
    setPendingId(null);
    setInviteError(false);
    setPreviewStatus("actual");
    if (!signedIn) setAuth("Login");
    if (window.location.hash.startsWith("#invite="))
      history.replaceState(null, "", window.location.pathname + window.location.search);
  };
  const accept = () => {
    if (
      !invitation ||
      !invitedSpace ||
      status !== "pending" ||
      user.email !== invitation.email ||
      !signedIn
    )
      return;
    setInviteBusy(true);
    setInviteError(false);
    window.setTimeout(() => {
      setInviteBusy(false);
      if (failInvite) {
        setInviteError(true);
        return;
      }
      setSpaces((all) =>
        all.map((s) =>
          s.id !== invitedSpace.id
            ? s
            : {
                ...s,
                members: s.members.some((m) => m.email === user.email)
                  ? s.members
                  : [...s.members, { ...user, role: invitation.role, active: true }],
                teams: s.teams.map((t) =>
                  t.id !== invitation.teamId
                    ? t
                    : {
                        ...t,
                        members: [...new Set([...t.members, user.email])],
                        lead: invitation.teamRole === "Team Lead" ? user.email : t.lead,
                      },
                ),
              },
        ),
      );
      setInvitations((all) =>
        all.map((i) => (i.id === invitation.id ? { ...i, status: "accepted" } : i)),
      );
    }, 700);
  };
  if (!sessionChecked) return null;
  return (
    <Context.Provider value={ctx}>
      <div key={`${user.email}-${space.id}-${teamId}`}>{children}</div>
      {inviteId && !authMode && (
        <div className="modal-backdrop">
          <section
            className="modal invitation-page"
            role="dialog"
            aria-modal="true"
            aria-labelledby="invitation-title"
          >
            <div className="section-title">
              <LanguageSelector compact />
              <span className="eyebrow teal">{tr("A SPACE FOR YOUR IDEAS")}</span>
              <button
                className="icon-button"
                aria-label={tr("Close invitation")}
                disabled={inviteBusy}
                onClick={closeInvite}
              >
                ×
              </button>
            </div>
            <div className="invitation-language">
              <LanguageSelector />
            </div>
            <h2 id="invitation-title">
              {status === "accepted"
                ? tr("You’re already part of this.")
                : status === "pending"
                  ? tr("Good thinking, together.")
                  : tr("This invitation isn’t available.")}
            </h2>
            {invitation && invitedSpace && (
              <>
                <p>
                  <strong>{invitation.inviter}</strong>
                  {tr("invited ")}
                  <strong>{invitation.email}</strong> {tr("to join ")}
                  <strong>{invitedSpace.name}</strong>.
                </p>
                <dl className="invitation-details">
                  <div>
                    <dt>{tr("Workspace role")}</dt>
                    <dd>{tr(invitation.role)}</dd>
                  </div>
                  <div>
                    <dt>{tr("Team")}</dt>
                    <dd>
                      {invitedSpace.teams.find((t) => t.id === invitation.teamId)?.name ||
                        tr("No team")}
                    </dd>
                  </div>
                  {invitation.teamId && (
                    <div>
                      <dt>{tr("Team role")}</dt>
                      <dd>{tr(invitation.teamRole)}</dd>
                    </div>
                  )}
                  <div>
                    <dt>{tr("Expires")}</dt>
                    <dd>{new Date(invitation.expires).toLocaleDateString(getLocale())}</dd>
                  </div>
                </dl>
              </>
            )}
            {status === "pending" ? (
              !signedIn ? (
                <>
                  <p>
                    {tr("Sign in with ")}
                    <strong>{invitation?.email}</strong>
                    {tr("to respond.")}
                  </p>
                  <div className="hub-stack">
                    <button
                      className="button primary"
                      onClick={() => {
                        setInviteId(null);
                        setAuth("Login");
                      }}
                    >
                      {tr("Log in / Continue with Google")}
                    </button>
                    <button
                      className="button"
                      onClick={() => {
                        setInviteId(null);
                        setAuth("Register");
                      }}
                    >
                      {tr("Create an account")}
                    </button>
                  </div>
                </>
              ) : user.email !== invitation?.email ? (
                <div className="hub-stack">
                  <p className="hub-error" role="alert">
                    {tr("Wrong account. You’re signed in as ")}
                    {user.email}
                    {tr(". This invitation is for")} {invitation?.email}.
                  </p>
                  <button
                    className="button primary"
                    onClick={() => {
                      setInviteId(null);
                      setSignedIn(false);
                      setAuth("Login");
                    }}
                  >
                    {tr("Use the invited account")}
                  </button>
                </div>
              ) : (
                <>
                  <p className="subtle">
                    {tr("Signed in as ")}
                    {user.email}
                    {tr(". Accepting adds this workspace; your Personal space stays private.")}
                  </p>
                  {inviteError && (
                    <p className="hub-error" role="alert">
                      {tr(
                        "We couldn’t accept the invitation. Nothing changed. Turn off the demo error and retry.",
                      )}
                    </p>
                  )}
                  <div className="modal-actions">
                    <button
                      className="button"
                      disabled={inviteBusy}
                      onClick={() =>
                        setInvitations((all) =>
                          all.map((i) =>
                            i.id === invitation.id ? { ...i, status: "declined" } : i,
                          ),
                        )
                      }
                    >
                      {tr("Decline")}
                    </button>
                    <button className="button primary" disabled={inviteBusy} onClick={accept}>
                      {inviteBusy ? tr("Joining workspace...") : tr("Accept invitation")}
                    </button>
                  </div>
                  <label className="hub-checkbox">
                    <input
                      type="checkbox"
                      checked={failInvite}
                      onChange={(e) => setFailInvite(e.target.checked)}
                    />
                    {tr("Demo: simulate an error")}
                  </label>
                </>
              )
            ) : (
              <div className="hub-stack">
                <p role="status" className={status === "accepted" ? "hub-success" : "hub-error"}>
                  {
                    tr((
                      {
                        accepted: "This invitation has already been accepted.",
                        cancelled: "The inviter cancelled this invitation.",
                        declined: "You declined this invitation.",
                        expired:
                          "This invitation expired after 7 days. Ask the inviter for a new link.",
                        invalid: "This link is invalid or belongs to a different demo session.",
                      } as Record<string, string>
                    )[status])
                  }
                </p>
                {status === "accepted" &&
                  signedIn &&
                  invitedSpace?.members.some((m) => m.email === user.email && m.active) && (
                    <button
                      className="button primary"
                      onClick={() => {
                        switchSpace(invitedSpace.id);
                        closeInvite();
                      }}
                    >
                      {tr("Open workspace")}
                    </button>
                  )}
                <button className="button" onClick={closeInvite}>
                  {tr("Back to my spaces")}
                </button>
              </div>
            )}
            <div className="hub-demo-controls">
              <label>
                {tr("Demo invitation state")}
                <select
                  value={previewStatus}
                  disabled={inviteBusy}
                  onChange={(e) => setPreviewStatus(e.target.value)}
                >
                  <option value="actual">{tr("Actual invitation")}</option>
                  <option value="expired">{tr("Expired")}</option>
                  <option value="cancelled">{tr("Cancelled")}</option>
                  <option value="accepted">{tr("Already accepted")}</option>
                  <option value="invalid">{tr("Invalid link")}</option>
                </select>
              </label>
            </div>
            <p className="hub-fineprint">
              {tr("Simulated invitation. Links work only in this open demo session.")}
            </p>
          </section>
        </div>
      )}
    </Context.Provider>
  );
}

function LockIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

// The Personal space is always shown as "Personal space", whatever its stored name.
export function workspaceLabel(space: { personal: boolean; name: string }) {
  return space.personal ? tr("Personal space") : space.name;
}

function roleLabel(space: Space, role: string, isOwner: boolean) {
  if (space.personal) return tr("Only you · Private");
  return isOwner ? tr("Owner · Admin") : tr(role);
}

export function WorkspaceSwitcher() {
  const hub = useWorkspace();
  const [open, setOpen] = useState(false);
  const [create, setCreate] = useState(false);
  const listId = useId();
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const options = hub.workspaceOptions;
  const optionRole = (s: Space) => {
    if (s.id === hub.space.id) return roleLabel(s, hub.workspaceRole, hub.isOwner);
    const role =
      s.serverRole !== undefined
        ? s.serverRole === "admin"
          ? "Admin"
          : "Member"
        : s.members.find((m) => m.email === hub.user.email)?.role || "Member";
    return roleLabel(s, role, s.serverId !== undefined ? !!s.isOwner : s.owner === hub.user.email);
  };
  const close = (focusTrigger = true) => {
    setOpen(false);
    if (focusTrigger) trigger.current?.focus();
  };
  // Closes on a click outside; on open, focuses the current workspace.
  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus();
    const onPointer = (event: MouseEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [open]);
  // Escape closes; the arrow keys, Home and End move between the items.
  const onListKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const move = (next: number) => {
      event.preventDefault();
      items[(next + items.length) % items.length]?.focus();
    };
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "ArrowDown") move(index + 1);
    else if (event.key === "ArrowUp") move(index - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(items.length - 1);
  };
  return (
    <div className="hub-switcher" ref={wrapper}>
      <button
        ref={trigger}
        className="sidebar-workspace hub-switch-trigger"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={tr("Current workspace: {p0}, {p1}. Switch workspace", {
          p0: workspaceLabel(hub.space),
          p1: roleLabel(hub.space, hub.workspaceRole, hub.isOwner),
        })}
        onClick={() => setOpen(!open)}
      >
        <span className="workspace-monogram" aria-hidden="true">
          {hub.space.personal ? <LockIcon size={15} /> : hub.space.name[0]}
          <span />
        </span>
        <div>
          <strong dir="auto">{workspaceLabel(hub.space)}</strong>
          <span>{roleLabel(hub.space, hub.workspaceRole, hub.isOwner)}</span>
        </div>
        <span aria-hidden="true">⌄</span>
      </button>
      {open && (
        <div
          className="hub-workspace-list"
          id={listId}
          ref={list}
          role="group"
          aria-label={tr("YOUR SPACES")}
          onKeyDown={onListKey}
        >
          <span className="eyebrow" aria-hidden="true">
            {tr("YOUR SPACES")}
          </span>
          {options.map((s) => (
            <button
              key={s.id}
              onClick={() => {
                hub.switchSpace(s.id);
                close(false);
              }}
              aria-current={s.id === hub.space.id ? "true" : undefined}
            >
              {s.personal && (
                <span className="hub-workspace-icon">
                  <LockIcon />
                </span>
              )}
              <span>
                <strong dir="auto">{workspaceLabel(s)}</strong>
                <small>{optionRole(s)}</small>
              </span>
              {s.id === hub.space.id && (
                <span aria-hidden="true" className="hub-workspace-check">
                  ✓
                </span>
              )}
              {s.id === hub.space.id && <span className="sr-only">{tr("Current workspace")}</span>}
            </button>
          ))}
          <button
            className="hub-create-link"
            onClick={() => {
              setCreate(true);
              setOpen(false);
            }}
          >
            {tr("+ Create workspace")}
          </button>
        </div>
      )}
      {create && (
        <CreateWorkspaceDialog
          onClose={() => {
            setCreate(false);
            trigger.current?.focus();
          }}
        />
      )}
    </div>
  );
}

// Same rules as the API: name 2 to 60 characters, description up to 300.
export const NAME_ERROR = "Use a workspace name between 2 and 60 characters.";
export const DESCRIPTION_ERROR = "Keep the description to 300 characters or fewer.";
export function workspaceFieldErrors(name: string, description: string) {
  const length = name.trim().length;
  return {
    name: length < 2 || length > 60 ? NAME_ERROR : "",
    description: description.trim().length > 300 ? DESCRIPTION_ERROR : "",
  };
}

function CreateWorkspaceDialog({ onClose }: { onClose: () => void }) {
  const hub = useWorkspace();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ids = { title: useId(), name: useId(), description: useId(), error: useId() };
  const errors = workspaceFieldErrors(name, description);
  const showErrors = touched;
  return createPortal(
    <div className="modal-backdrop">
      <form
        className="modal hub-stack"
        role="dialog"
        aria-modal="true"
        aria-labelledby={ids.title}
        aria-busy={busy}
        noValidate
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy) {
            e.stopPropagation();
            onClose();
          }
        }}
        onSubmit={async (e) => {
          e.preventDefault();
          setTouched(true);
          if (busy || errors.name || errors.description) return;
          setBusy(true);
          setError("");
          const result = await hub.createWorkspace(name.trim(), description.trim());
          if (result) {
            setError(result);
            setBusy(false);
            return;
          }
          // Success: the hub has switched to the new workspace.
          onClose();
        }}
      >
        <h2 id={ids.title}>{tr("Make room for your people.")}</h2>
        <p>{tr("Create a workspace. You’ll be its Owner and Admin.")}</p>
        <label htmlFor={ids.name}>
          {tr("Workspace name")}
          <input
            id={ids.name}
            dir="auto"
            required
            autoFocus
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => name && setTouched(true)}
            placeholder={tr("e.g. The Bright Ideas Club")}
            aria-invalid={showErrors && !!errors.name}
            aria-describedby={showErrors && errors.name ? `${ids.name}-error` : undefined}
          />
          {showErrors && errors.name && (
            <span className="auth-field-error" id={`${ids.name}-error`}>
              {tr(errors.name)}
            </span>
          )}
        </label>
        <label htmlFor={ids.description}>
          {tr("Description")}
          <textarea
            id={ids.description}
            dir="auto"
            rows={3}
            maxLength={300}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={tr("What will you think about together?")}
            aria-invalid={showErrors && !!errors.description}
            aria-describedby={`${ids.description}-count`}
          />
          <span className="hub-char-count" id={`${ids.description}-count`}>
            {tr("{p0} of 300 characters", { p0: description.trim().length })}
          </span>
        </label>
        {error && (
          <p className="hub-error" role="alert" id={ids.error}>
            {tr(error)}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {tr("Cancel")}
          </button>
          <button className="button primary" type="submit" disabled={busy}>
            {busy && <span className="auth-spinner" aria-hidden="true" />}
            {busy ? tr("Creating workspace...") : tr("Create workspace")}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

export function TeamScope() {
  const { space, user, teamId, setTeamId, role, openInvite, serverSession } = useWorkspace();
  return (
    <div className="hub-team-scope">
      {space.personal ? (
        <div className="hub-personal-label">
          {tr("PERSONAL SPACE")}
          <span>{tr("Private. Always yours.")}</span>
        </div>
      ) : (
        <>
          <label>
            {tr("TEAM")}
            <select
              value={teamId}
              onChange={(e) => setTeamId(e.target.value)}
              aria-label={tr("Selected team")}
            >
              <option value="">{tr("My private notes")}</option>
              {space.teams
                .filter((t) => t.members.includes(user.email))
                .map((t) => (
                  <option value={t.id} key={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>
          </label>
          <span className="hub-role">
            {role === "Admin"
              ? tr("Workspace Admin")
              : role === "Team Lead"
                ? tr("Team Lead")
                : tr("Team Member")}
          </span>
        </>
      )}
      {!space.personal && !serverSession && (
        <button className="text-button" onClick={() => openInvite()}>
          {tr("Demo: open invitation")}
        </button>
      )}
    </div>
  );
}

export function InvitationNotifications() {
  const { invitations, user, spaces, openInvite } = useWorkspace();
  const incoming = invitations.filter(
    (i) => i.email === user.email && i.status === "pending" && i.expires > Date.now(),
  );
  return (
    <section className="panel hub-incoming">
      <div className="section-title">
        <h2>
          {tr("Workspace invitations ")}
          <span className="section-count">{incoming.length}</span>
        </h2>
        <button className="text-button" onClick={() => openInvite()}>
          {tr("Demo: open invitation")}
        </button>
      </div>
      {incoming.length ? (
        incoming.map((i) => (
          <div className="hub-incoming-row" key={i.id}>
            <span className="avatar peach">
              {i.inviter
                .split(" ")
                .map((n) => n[0])
                .join("")}
            </span>
            <div>
              <strong>
                {i.inviter}
                {tr("invited you to ")}
                {spaces.find((s) => s.id === i.workspaceId)?.name}
              </strong>
              <p>
                {tr(i.role)}
                {tr("· Expires ")}
                {new Date(i.expires).toLocaleDateString(getLocale())}
              </p>
            </div>
            <button className="button" onClick={() => openInvite(i.id)}>
              {tr("View invitation")}
            </button>
          </div>
        ))
      ) : (
        <p className="subtle">
          {tr("No pending invitations. Your next collaboration can start here.")}
        </p>
      )}
    </section>
  );
}

// Name and description, with save and cancel; and, for the owner only, the danger zone.
function WorkspaceSettingsPanel({ onNotify }: { onNotify: (text: string) => void }) {
  const hub = useWorkspace();
  const { space } = hub;
  const [name, setName] = useState(space.name);
  const [description, setDescription] = useState(space.description);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const ids = { name: useId(), description: useId(), danger: useId(), ai: useId() };
  const errors = workspaceFieldErrors(name, description);
  const changed = name.trim() !== space.name || description.trim() !== space.description;
  const cancel = () => {
    setName(space.name);
    setDescription(space.description);
    setTouched(false);
    setError("");
  };
  return (
    <>
      <section className="panel workspace-settings">
        <h2>{tr("Workspace settings")}</h2>
        <p className="subtle">{tr("The details that make this space yours.")}</p>
        <form
          noValidate
          aria-busy={busy}
          onSubmit={async (e) => {
            e.preventDefault();
            setTouched(true);
            if (busy || !changed || errors.name || errors.description) return;
            setBusy(true);
            setError("");
            const result = await hub.updateWorkspace(name.trim(), description.trim());
            setBusy(false);
            if (result) {
              setError(result);
              return;
            }
            setName(name.trim());
            setDescription(description.trim());
            setTouched(false);
            onNotify("Workspace settings saved");
          }}
        >
          <label htmlFor={ids.name}>
            {tr("Workspace name")}
            <input
              id={ids.name}
              dir="auto"
              required
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={touched && !!errors.name}
              aria-describedby={touched && errors.name ? `${ids.name}-error` : undefined}
            />
            {touched && errors.name && (
              <span className="auth-field-error" id={`${ids.name}-error`}>
                {tr(errors.name)}
              </span>
            )}
          </label>
          <label htmlFor={ids.description}>
            {tr("Description")}
            <textarea
              id={ids.description}
              dir="auto"
              rows={3}
              maxLength={300}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              aria-describedby={`${ids.description}-count`}
            />
            <span className="hub-char-count" id={`${ids.description}-count`}>
              {tr("{p0} of 300 characters", { p0: description.trim().length })}
            </span>
          </label>
          {error && (
            <p className="hub-error" role="alert">
              {tr(error)}
            </p>
          )}
          <div className="hub-form-actions">
            <button type="button" className="button" disabled={busy || !changed} onClick={cancel}>
              {tr("Cancel")}
            </button>
            <button type="submit" className="button teal" disabled={busy || !changed}>
              {busy && <span className="auth-spinner" aria-hidden="true" />}
              {busy ? tr("Saving...") : tr("Save changes")}
            </button>
          </div>
        </form>
      </section>
      {space.serverId !== undefined && (
        <section className="panel workspace-ai">
          <h2 id={ids.ai}>{tr("AI & privacy")}</h2>
          <p className="subtle">
            {tr(
              "The most AI allowed on this workspace’s notes. Members can choose a stricter setting for themselves, never a looser one.",
            )}
          </p>
          <AiLevelForm
            key={space.id}
            value={space.aiLevel ?? null}
            labelledBy={ids.ai}
            onSave={hub.updateWorkspaceAiLevel}
          />
        </section>
      )}
      {hub.permissions.deleteWorkspace && (
        <section className="panel hub-danger-zone" aria-labelledby={ids.danger}>
          <h2 id={ids.danger}>{tr("Danger zone")}</h2>
          <div className="hub-danger-row">
            <div>
              <strong>{tr("Delete workspace")}</strong>
              <p className="subtle">
                {tr(
                  "Permanently delete this workspace with all its notes, tasks, tags and teams. This can’t be undone.",
                )}
              </p>
            </div>
            <button
              ref={deleteButton}
              type="button"
              className="button danger"
              onClick={() => setDeleting(true)}
            >
              {tr("Delete workspace")}
            </button>
          </div>
        </section>
      )}
      {deleting && (
        <DeleteWorkspaceDialog
          onClose={(deleted) => {
            setDeleting(false);
            // After a deletion the app switches to the Personal space and shows the notice.
            if (!deleted) deleteButton.current?.focus();
          }}
        />
      )}
    </>
  );
}

// Explains what is deleted and asks for the exact workspace name.
function DeleteWorkspaceDialog({ onClose }: { onClose: (deleted: boolean) => void }) {
  const hub = useWorkspace();
  const workspaceName = hub.space.name;
  const [confirmName, setConfirmName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ids = { title: useId(), body: useId(), input: useId() };
  const matches = confirmName === workspaceName;
  return createPortal(
    <div className="modal-backdrop">
      <form
        className="modal hub-stack"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={ids.title}
        aria-describedby={ids.body}
        aria-busy={busy}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy) {
            e.stopPropagation();
            onClose(false);
          }
        }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || !matches) return;
          setBusy(true);
          setError("");
          const result = await hub.deleteWorkspace(confirmName);
          if (result) {
            setError(result);
            setBusy(false);
            return;
          }
          // The hub has switched to the Personal space.
          onClose(true);
        }}
      >
        <h2 id={ids.title}>{tr("Delete this workspace?")}</h2>
        <div id={ids.body} className="hub-stack">
          <p>
            {tr(
              "All notes, tasks, tags and teams in {p0} will be deleted for everyone, together with its members’ access and pending invitations. This can’t be undone.",
              { p0: workspaceName },
            )}
          </p>
          <p>{tr("Your Personal space and your other workspaces are not affected.")}</p>
        </div>
        <label htmlFor={ids.input}>
          {tr("Type {p0} to confirm", { p0: workspaceName })}
          <input
            id={ids.input}
            dir="auto"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={confirmName}
            onChange={(e) => setConfirmName(e.target.value)}
          />
        </label>
        {error && (
          <p className="hub-error" role="alert">
            {tr(error)}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button" disabled={busy} onClick={() => onClose(false)}>
            {tr("Keep workspace")}
          </button>
          <button type="submit" className="button danger" disabled={busy || !matches}>
            {busy && <span className="auth-spinner" aria-hidden="true" />}
            {busy ? tr("Deleting workspace...") : tr("Delete workspace")}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

export function WorkspaceAdmin({
  onNotify,
  onTags,
  people,
  invitationsPanel,
  activityPanel,
}: {
  onNotify: (text: string) => void;
  onTags: () => void;
  // The real members and teams screen (server sessions); the demo keeps its own sections.
  people?: ReactNode;
  // The real invitations section (server sessions, admins).
  invitationsPanel?: ReactNode;
  // The Activity section (server sessions, admins of a team workspace).
  activityPanel?: ReactNode;
}) {
  const hub = useWorkspace();
  const { space, user, updateSpace, invitations, setInvitations } = hub;
  const [emails, setEmails] = useState("");
  const [inviteRole, setInviteRole] = useState<"Admin" | "Member">("Member");
  const [inviteTeam, setInviteTeam] = useState("");
  const [teamRole, setTeamRole] = useState<"Team Lead" | "Member">("Member");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copyLink, setCopyLink] = useState("");
  const [editTeam, setEditTeam] = useState<Team | null>(null);
  const [teamError, setTeamError] = useState("");
  const [removeEmail, setRemoveEmail] = useState("");
  const [fail, setFail] = useState(false);
  // Every member of a team workspace with a server session; demo admins in the demo.
  if (!hub.permissions.people) return null;
  const real = hub.serverSession && !!people;
  const updateMember = (email: string, patch: Partial<Member>, remove = false) => {
    if (email === space.owner) {
      onNotify("The Owner cannot be removed, deactivated, or demoted.");
      return;
    }
    if (patch.active !== undefined) hub.adminAccountStatus(email, patch.active);
    updateSpace((s) => ({
      ...s,
      members: remove
        ? s.members.filter((m) => m.email !== email)
        : s.members.map((m) => (m.email === email ? { ...m, ...patch } : m)),
      teams:
        remove || patch.active === false
          ? s.teams.map((t) => ({
              ...t,
              members: t.members.filter((e) => e !== email),
              lead: t.lead === email ? "" : t.lead,
            }))
          : s.teams,
    }));
  };
  const pending = invitations.filter((i) => i.workspaceId === space.id);
  return (
    <div className="hub-admin">
      {hub.permissions.workspaceSettings && <WorkspaceSettingsPanel onNotify={onNotify} />}
      {real ? (
        people
      ) : (
      <>
      <section className="panel hub-members">
        <div className="section-title">
          <h2>
            {tr("Your people ")}
            <span className="section-count">{space.members.length}</span>
          </h2>
          <span className="subtle">{tr("Workspace roles are separate from team roles.")}</span>
        </div>
        {space.members.map((m) => (
          <div className="hub-member" key={m.email}>
            <span className="avatar">
              {m.name
                .split(" ")
                .map((n) => n[0])
                .join("")}
            </span>
            <div className="hub-member-name">
              <strong>
                {m.name}
                {m.email === user.email ? tr(" (you)") : ""}
              </strong>
              <span>{m.email}</span>
              <small>
                {space.teams
                  .filter((t) => t.members.includes(m.email))
                  .map((t) => `${t.name}${t.lead === m.email ? ` · ${tr("Team Lead")}` : ""}`)
                  .join(", ") || tr("No teams")}
              </small>
            </div>
            <span className={`type-label ${m.active ? "green" : "gray"}`}>
              {m.active ? tr("Active") : tr("Inactive")}
            </span>
            {m.email === space.owner ? (
              <span className="hub-owner">{tr("Owner · Admin")}</span>
            ) : (
              <>
                <select
                  aria-label={tr("Workspace role for {p0}", { p0: m.name })}
                  value={m.role}
                  onChange={(e) =>
                    updateMember(m.email, { role: e.target.value as Member["role"] })
                  }
                >
                  <option value="Admin">{tr("Admin")}</option>
                  <option value="Member">{tr("Member")}</option>
                </select>
                <button
                  className="text-button"
                  onClick={() => updateMember(m.email, { active: !m.active })}
                >
                  {m.active ? tr("Deactivate") : tr("Activate")}
                </button>
                <button className="text-button danger-text" onClick={() => setRemoveEmail(m.email)}>
                  {tr("Remove")}
                </button>
              </>
            )}
          </div>
        ))}
      </section>
      <section className="panel hub-teams">
        <div className="section-title">
          <h2>{tr("Teams & shared thinking")}</h2>
          <button
            className="button"
            onClick={() => {
              setEditTeam({ id: uid(), name: "", members: [], lead: "" });
              setTeamError("");
            }}
          >
            {tr("+ Create team")}
          </button>
        </div>
        <p className="subtle">
          {tr(
            "Shared notes are visible only in their selected team. Private notes stay with their author.",
          )}
        </p>
        <div className="hub-team-grid">
          {space.teams.map((t) => (
            <div key={t.id} className="hub-team-card">
              <h3>{t.name}</h3>
              <p>
                {t.members.length}
                {tr("members · Lead:")}{" "}
                {space.members.find((m) => m.email === t.lead)?.name || tr("Not assigned")}
              </p>
              <button
                className="text-button"
                onClick={() => {
                  setEditTeam({ ...t });
                  setTeamError("");
                }}
              >
                {tr("Edit team & members →")}
              </button>
            </div>
          ))}
        </div>
        {!space.teams.length && (
          <p className="hub-empty">{tr("No teams yet. Create one to start sharing notes.")}</p>
        )}
      </section>
      </>
      )}
      {real && hub.permissions.invite && invitationsPanel}
      {real && hub.permissions.auditLog && activityPanel}
      {/* The demo keeps its simulated invitations. */}
      {!real && (
      <>
      <section className="panel hub-invite-form">
        <h2>{tr("Invite people")}</h2>
        <p className="subtle">
          {tr("A new perspective makes good ideas better. Invitations expire after 7 days.")}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return;
            setError("");
            const entries = emails
              .split(/[,;\s]+/)
              .map((e) => e.trim().toLowerCase())
              .filter(Boolean);
            const validationError = validateInvitations({
              entries,
              members: space.members,
              invitations,
              workspaceId: space.id,
              teamId: inviteTeam,
              teamRole,
            });
            if (validationError) {
              setError(validationError);
              return;
            }
            setBusy(true);
            window.setTimeout(() => {
              setBusy(false);
              if (fail) {
                setError(
                  "Invitations couldn’t be sent. No invitations were created. Turn off the demo error and retry.",
                );
                return;
              }
              setInvitations((all) => [
                ...all,
                ...entries.map((email) => ({
                  id: uid(),
                  workspaceId: space.id,
                  email,
                  inviter: user.name,
                  role: inviteRole,
                  teamId: inviteTeam,
                  teamRole,
                  expires: Date.now() + WEEK,
                  status: "pending" as const,
                })),
              ]);
              setEmails("");
              onNotify(
                tr("{p0} demo invitation{p1} created. No emails sent.", {
                  p0: entries.length,
                  p1: entries.length === 1 ? "" : "s",
                }),
              );
            }, 700);
          }}
        >
          <label>
            {tr("Email addresses")}
            <textarea
              dir="auto"
              required
              rows={2}
              placeholder={tr("taylor@example.com, robin@example.com")}
              value={emails}
              onChange={(e) => setEmails(e.target.value)}
              aria-describedby={error ? "invite-error" : undefined}
            />
          </label>
          <div className="hub-invite-options">
            <label>
              {tr("Workspace role")}
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as "Admin" | "Member")}
              >
                <option value="Member">{tr("Member")}</option>
                <option value="Admin">{tr("Admin")}</option>
              </select>
            </label>
            <label>
              {tr("Team (optional)")}
              <select value={inviteTeam} onChange={(e) => setInviteTeam(e.target.value)}>
                <option value="">{tr("No team")}</option>
                {space.teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr("Team role")}
              <select
                value={teamRole}
                onChange={(e) => setTeamRole(e.target.value as "Team Lead" | "Member")}
              >
                <option value="Member">{tr("Member")}</option>
                <option value="Team Lead">{tr("Team Lead")}</option>
              </select>
            </label>
          </div>
          {teamRole === "Team Lead" && !inviteTeam && (
            <p className="hub-error">{tr("A Team Lead must belong to a team.")}</p>
          )}
          {error && (
            <p className="hub-error" id="invite-error" role="alert">
              {tr(error)}
            </p>
          )}
          <div className="section-title">
            <label className="hub-checkbox">
              <input type="checkbox" checked={fail} onChange={(e) => setFail(e.target.checked)} />
              {tr("Demo: simulate sending error")}
            </label>
            <button
              type="submit"
              className="button primary"
              disabled={busy || !emails.trim() || (teamRole === "Team Lead" && !inviteTeam)}
            >
              {busy ? tr("Creating invitations...") : tr("Invite people")}
            </button>
          </div>
        </form>
      </section>
      <section className="panel hub-pending">
        <h2>{tr("Pending invitations")}</h2>
        {!pending.length && (
          <p className="hub-empty">
            {tr("No invitations yet. Invite someone to think alongside you.")}
          </p>
        )}
        {pending.map((i) => {
          const expired = i.expires < Date.now();
          const actionable = i.status === "pending";
          return (
            <div className="hub-invitation-row" key={i.id}>
              <div>
                <strong>{i.email}</strong>
                <span>
                  {tr(i.role)} · {space.teams.find((t) => t.id === i.teamId)?.name || tr("No team")}
                  {i.teamId ? ` · ${tr(i.teamRole)}` : ""}
                </span>
                <small>
                  {i.status === "pending"
                    ? expired
                      ? tr("Expired")
                      : tr("Pending · Expires {p0}", {
                          p0: new Date(i.expires).toLocaleDateString(getLocale()),
                        })
                    : tr(i.status)}
                </small>
              </div>
              <div className="hub-inline-actions">
                {actionable && (
                  <button
                    className="text-button"
                    onClick={() => {
                      const validationError = validateInvitations({
                        entries: [i.email],
                        members: space.members,
                        invitations: invitations.filter((x) => x.id !== i.id),
                        workspaceId: space.id,
                        teamId: i.teamId,
                        teamRole: i.teamRole,
                      });
                      if (validationError) {
                        onNotify(validationError);
                        return;
                      }
                      setInvitations((all) =>
                        all.map((x) =>
                          x.id === i.id
                            ? { ...x, status: "pending", expires: Date.now() + WEEK }
                            : x,
                        ),
                      );
                      onNotify("Invitation resent in demo. Expiry renewed for 7 days.");
                    }}
                  >
                    {tr("Resend")}
                  </button>
                )}
                {i.status === "pending" && !expired && (
                  <>
                    <button
                      className="text-button"
                      onClick={async () => {
                        const link = `${window.location.origin}${window.location.pathname}#invite=${encodeURIComponent(i.id)}`;
                        try {
                          await navigator.clipboard.writeText(link);
                          onNotify("Invitation link copied. Works in this demo session.");
                        } catch {
                          setCopyLink(link);
                        }
                      }}
                    >
                      {tr("Copy invitation link")}
                    </button>
                    <button className="text-button" onClick={() => hub.openInvite(i.id)}>
                      {tr("Open demo")}
                    </button>
                    <button
                      className="text-button danger-text"
                      onClick={() =>
                        setInvitations((all) =>
                          all.map((x) => (x.id === i.id ? { ...x, status: "cancelled" } : x)),
                        )
                      }
                    >
                      {tr("Cancel")}
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
        {copyLink && (
          <label>
            {tr("Copy this session-only invitation link")}
            <input dir="auto" readOnly value={copyLink} onFocus={(e) => e.target.select()} />
          </label>
        )}
      </section>
      </>
      )}
      {hub.permissions.workspaceSettings && (
      <section className="panel standard-tags">
        <h2>{tr("Standard workspace tags")}</h2>
        <p className="subtle">{tr("A shared vocabulary for your team’s thinking.")}</p>
        <div className="tag-row">
          {space.tags.map((t) => (
            <span className="tag" key={t}>
              {t}
            </span>
          ))}
        </div>
        <button className="button" onClick={onTags}>
          {tr("Manage standard tags →")}
        </button>
      </section>
      )}
      {removeEmail && (
        <div className="modal-backdrop">
          <div
            className="modal hub-stack"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="remove-title"
          >
            <h2 id="remove-title">{tr("Remove this member?")}</h2>
            <p>
              {removeEmail}
              {tr(
                "will lose access to this workspace and its teams. Their private notes remain private.",
              )}
            </p>
            <div className="modal-actions">
              <button className="button" onClick={() => setRemoveEmail("")}>
                {tr("Keep member")}
              </button>
              <button
                className="button danger"
                onClick={() => {
                  updateMember(removeEmail, {}, true);
                  setRemoveEmail("");
                  onNotify("Member removed");
                }}
              >
                {tr("Remove member")}
              </button>
            </div>
          </div>
        </div>
      )}
      {editTeam && (
        <div className="modal-backdrop">
          <form
            className="modal hub-stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (!editTeam.name.trim()) return;
              if (editTeam.lead && !editTeam.members.includes(editTeam.lead)) {
                setTeamError("The Team Lead must be a team member.");
                return;
              }
              if (
                space.teams.some(
                  (t) =>
                    t.id !== editTeam.id &&
                    t.name.toLowerCase() === editTeam.name.trim().toLowerCase(),
                )
              ) {
                setTeamError("A team with this name already exists.");
                return;
              }
              updateSpace((s) => ({
                ...s,
                teams: s.teams.some((t) => t.id === editTeam.id)
                  ? s.teams.map((t) =>
                      t.id === editTeam.id ? { ...editTeam, name: editTeam.name.trim() } : t,
                    )
                  : [...s.teams, { ...editTeam, name: editTeam.name.trim() }],
              }));
              setEditTeam(null);
              onNotify("Team saved");
            }}
          >
            <h2>{tr("A place to think together.")}</h2>
            <label>
              {tr("Team name")}
              <input
                dir="auto"
                required
                value={editTeam.name}
                onChange={(e) => setEditTeam({ ...editTeam, name: e.target.value })}
              />
            </label>
            <fieldset>
              <legend>{tr("Team members")}</legend>
              <div className="hub-team-members">
                {space.members
                  .filter((m) => m.active)
                  .map((m) => (
                    <label className="hub-checkbox" key={m.email}>
                      <input
                        type="checkbox"
                        checked={editTeam.members.includes(m.email)}
                        onChange={(e) =>
                          setEditTeam({
                            ...editTeam,
                            members: e.target.checked
                              ? [...editTeam.members, m.email]
                              : editTeam.members.filter((email) => email !== m.email),
                            lead:
                              !e.target.checked && editTeam.lead === m.email ? "" : editTeam.lead,
                          })
                        }
                      />
                      {m.name}
                    </label>
                  ))}
              </div>
            </fieldset>
            <label>
              {tr("Team Lead")}
              <select
                value={editTeam.lead}
                onChange={(e) => setEditTeam({ ...editTeam, lead: e.target.value })}
              >
                <option value="">{tr("No lead assigned")}</option>
                {space.members
                  .filter((m) => m.active && editTeam.members.includes(m.email))
                  .map((m) => (
                    <option key={m.email} value={m.email}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>
            {teamError && (
              <p className="hub-error" role="alert">
                {tr(teamError)}
              </p>
            )}
            <div className="modal-actions">
              <button type="button" className="button" onClick={() => setEditTeam(null)}>
                {tr("Cancel")}
              </button>
              <button className="button teal" type="submit">
                {tr("Save team")}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
