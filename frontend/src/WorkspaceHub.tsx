import { createContext, useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { Note, Task, Notice } from "./App";
import "./workspaces.css";
import { resolveRole, invitationStatus, validateInvitations } from "./workspaceAccess";
import { ownerBlockers, passwordDigest, strongPassword } from "./accountSecurity";
import type { Account } from "./accountSecurity";
import { LanguageSelector, t as tr, getLocale } from "./i18n";
import * as authService from "./services/authService";
import type { AuthUser } from "./types/authTypes";

export type DemoUser = {
  name: string;
  email: string;
  photo?: string;
  provider?: "google" | "password";
  password?: string;
};
export type AuthCandidate = DemoUser & {
  intent?: "login" | "register";
  firstName?: string;
  lastName?: string;
  confirmPassword?: string;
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
type Hub = {
  user: DemoUser;
  space: Space;
  spaces: Space[];
  team: Team | undefined;
  teamId: string;
  setTeamId: (id: string) => void;
  role: string;
  workspaceRole: string;
  authMode: string | null;
  setAuthMode: (mode: string | null) => void;
  invitedEmail: string;
  authenticate: (user: AuthCandidate) => Promise<string>;
  signOut: () => Promise<void>;
  switchSpace: (id: string) => void;
  updateSpace: (fn: (space: Space) => Space) => void;
  createSpace: (name: string, description: string) => void;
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
  const [user, setUser] = useState<DemoUser>(ALEX);
  const [signedIn, setSignedIn] = useState(true);
  const [authMode, setAuth] = useState<string | null>(null);
  // True when the user is logged in through the API (session cookie), not a demo account.
  const [serverSession, setServerSession] = useState(false);
  const [sessionChecked, setSessionChecked] = useState(false);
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
  const [pendingLogin, setPendingLogin] = useState<DemoUser | null>(null);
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
  const workspaceRole = space.personal
    ? "Admin"
    : space.members.find((m) => m.email === user.email && m.active)?.role || "Member";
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
  const switchSpace = (id: string) => {
    const next = spaces.find(
      (s) =>
        s.id === id &&
        (s.personal
          ? s.owner === user.email
          : s.members.some((m) => m.email === user.email && m.active)),
    );
    if (!next) return;
    setSpaceId(id);
    setTeamId(next.teams.find((t) => t.members.includes(user.email))?.id || "");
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
  const completeLogin = (candidate: DemoUser) => {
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
    setSpaceId(`personal-${normalized.email}`);
    setTeamId("");
    if (pendingId) setInviteId(pendingId);
  };
  const startServerSession = async (serverUser: AuthUser, password?: string) => {
    const name = `${serverUser.firstName} ${serverUser.lastName}`.trim();
    const photo = serverUser.avatarUrl || "";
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
    completeLogin({ name, email: serverUser.email, photo });
  };
  useEffect(() => {
    let cancelled = false;
    authService
      .getCurrentUser()
      .then(({ user: serverUser }) => {
        if (!cancelled) return startServerSession(serverUser);
      })
      // No valid session: start on the Login screen. The demo stays one click away.
      .catch(() => {
        if (cancelled) return;
        setAuth("Login");
        setSignedIn(false);
      })
      .finally(() => {
        if (!cancelled) setSessionChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const authenticate = async (candidate: AuthCandidate) => {
    const email = candidate.email.trim().toLowerCase();
    if (candidate.provider === "password") {
      try {
        const password = candidate.password || "";
        const serverUser =
          candidate.intent === "register"
            ? await authService.register({
                firstName: candidate.firstName || "",
                lastName: candidate.lastName || "",
                email,
                password,
                confirmPassword: candidate.confirmPassword || "",
              })
            : await authService.login({ email, password });
        await startServerSession(serverUser, password);
        return "";
      } catch (error) {
        return authService.authErrorMessage(error);
      }
    }
    const record = accounts[email];
    if (record && record.status !== "active") {
      setPendingLogin({ ...candidate, email, password: undefined });
      return "";
    }
    const next = record || initialAccount(candidate.name, true);
    setAccounts((all) => ({
      ...all,
      [email]: {
        ...next,
        googleConnected: next.googleConnected || candidate.provider === "google",
      },
    }));
    completeLogin(candidate);
    return "";
  };
  const updateSpace = (fn: (s: Space) => Space) =>
    setSpaces((all) => all.map((s) => (s.id === space.id ? fn(s) : s)));
  const ctx: Hub = {
    user,
    space,
    spaces,
    team,
    teamId,
    setTeamId,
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
        setUser(ALEX);
        setSpaceId(`personal-${ALEX.email}`);
        setTeamId("");
      }
      setAuth("Login");
      setSignedIn(false);
    },
    invitedEmail: invitations.find((i) => i.id === pendingId)?.email || "",
    authenticate,
    switchSpace,
    updateSpace,
    createSpace: (name, description) => {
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
      {pendingLogin && (
        <div className="modal-backdrop">
          <section
            className="modal hub-stack"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reactivate-title"
          >
            <h2 id="reactivate-title">
              {tr(
                accounts[pendingLogin.email]?.status === "admin-deactivated"
                  ? "An administrator paused this account."
                  : "Welcome back. Ready to return?",
              )}
            </h2>
            <p>
              {tr(
                accounts[pendingLogin.email]?.status === "admin-deactivated"
                  ? "This account was deactivated by an administrator. Only an administrator can restore access. Contact your workspace administrator."
                  : "Your account is deactivated. Reactivate it to return to your Personal space and your notes.",
              )}
            </p>
            <div className="modal-actions">
              <button className="button" onClick={() => setPendingLogin(null)}>
                {tr("Back to login")}
              </button>
              {accounts[pendingLogin.email]?.status === "self-deactivated" && (
                <button
                  className="button primary"
                  onClick={() => {
                    setAccounts((all) => ({
                      ...all,
                      [pendingLogin.email]: { ...all[pendingLogin.email], status: "active" },
                    }));
                    completeLogin(pendingLogin);
                    setPendingLogin(null);
                  }}
                >
                  {tr("Reactivate account")}
                </button>
              )}
            </div>
          </section>
        </div>
      )}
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
              {signedIn && (
                <button
                  className="text-button"
                  disabled={inviteBusy}
                  onClick={() => setSignedIn(false)}
                >
                  {tr("Demo: view while logged out")}
                </button>
              )}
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

export function WorkspaceSwitcher() {
  const hub = useWorkspace();
  const [open, setOpen] = useState(false);
  const [create, setCreate] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const options = hub.spaces.filter((s) =>
    s.personal
      ? s.owner === hub.user.email
      : s.members.some((m) => m.email === hub.user.email && m.active),
  );
  return (
    <div className="hub-switcher">
      <button
        className="sidebar-workspace hub-switch-trigger"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="workspace-monogram">
          {hub.space.personal ? tr("P") : hub.space.name[0]}
          <span />
        </span>
        <div>
          <strong>{hub.space.personal ? tr("Personal") : hub.space.name}</strong>
          <span>
            {hub.space.personal
              ? tr("Only you · Private")
              : `${hub.space.owner === hub.user.email ? tr("Owner · ") : ""}${tr(hub.workspaceRole)}`}
          </span>
        </div>
        <span aria-hidden="true">⌄</span>
      </button>
      {open && (
        <div className="hub-workspace-list">
          <span className="eyebrow">{tr("YOUR SPACES")}</span>
          {options.map((s) => (
            <button
              key={s.id}
              onClick={() => {
                hub.switchSpace(s.id);
                setOpen(false);
              }}
              aria-current={s.id === hub.space.id ? "true" : undefined}
            >
              <span>
                <strong>{s.personal ? tr("Personal") : s.name}</strong>
                <small>
                  {s.personal
                    ? tr("Only you")
                    : `${s.owner === hub.user.email ? tr("Owner · ") : ""}${tr(s.members.find((m) => m.email === hub.user.email)?.role || "Member")}`}
                </small>
              </span>
              {s.id === hub.space.id && <span aria-label={tr("Current workspace")}>✓</span>}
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
      {create &&
        createPortal(
          <div className="modal-backdrop">
            <form
              className="modal hub-stack"
              role="dialog"
              aria-modal="true"
              aria-labelledby="create-workspace-title"
              onSubmit={(e) => {
                e.preventDefault();
                if (!name.trim() || busy) return;
                setBusy(true);
                window.setTimeout(() => {
                  hub.createSpace(name.trim(), description.trim());
                  setCreate(false);
                  setBusy(false);
                }, 600);
              }}
            >
              <h2 id="create-workspace-title">{tr("Make room for your people.")}</h2>
              <p>{tr("Create a workspace. You’ll be its Owner and Admin.")}</p>
              <label>
                {tr("Workspace name")}
                <input
                  dir="auto"
                  required
                  maxLength={60}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={tr("e.g. The Bright Ideas Club")}
                />
              </label>
              <label>
                {tr("Description")}
                <textarea
                  dir="auto"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={tr("What will you think about together?")}
                />
              </label>
              <div className="modal-actions">
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() => setCreate(false)}
                >
                  {tr("Cancel")}
                </button>
                <button className="button primary" type="submit" disabled={!name.trim() || busy}>
                  {busy ? tr("Creating workspace...") : tr("Create workspace")}
                </button>
              </div>
            </form>
          </div>,
          document.body,
        )}
    </div>
  );
}

export function TeamScope() {
  const { space, user, teamId, setTeamId, role, openInvite } = useWorkspace();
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
      <button className="text-button" onClick={() => openInvite()}>
        {tr("Demo: open invitation")}
      </button>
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

export function WorkspaceAdmin({
  onNotify,
  onTags,
}: {
  onNotify: (text: string) => void;
  onTags: () => void;
}) {
  const hub = useWorkspace();
  const { space, user, updateSpace, invitations, setInvitations, workspaceRole } = hub;
  const [name, setName] = useState(space.name);
  const [description, setDescription] = useState(space.description);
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
  if (space.personal || workspaceRole !== "Admin") return null;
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
      <section className="panel workspace-settings">
        <h2>{tr("Workspace settings")}</h2>
        <p className="subtle">{tr("The details that make this space yours.")}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            updateSpace((s) => ({ ...s, name: name.trim(), description }));
            onNotify("Workspace settings saved");
          }}
        >
          <label>
            {tr("Workspace name")}
            <input dir="auto" required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            {tr("Description")}
            <textarea
              dir="auto"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <button className="button teal" disabled={!name.trim()}>
            {tr("Save changes")}
          </button>
        </form>
      </section>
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
