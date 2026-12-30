import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { Prisma } from "@prisma/client";
import { SESSION_DAYS } from "../config/authConfig";
import { envConfig } from "../config/envConfig";
import { googleClient } from "../lib/googleClient";
import { prisma } from "../lib/prismaClient";
import type { AuthUser, AuthWorkspace, SessionPayload } from "../types/authTypes";
import { HttpError } from "../utils/errorUtils";
import { record } from "./auditService";
import { sendVerificationEmail } from "./emailVerificationService";
import { TwoFactorRequired, isTwoFactorOn } from "./twoFactorService";
import { sendWelcomeEmailInBackground } from "./welcomeEmailService";
import { canReactivateAccount } from "../policies/accessPolicies";
import type { GoogleInput, LoginInput, ReactivateInput, RegisterInput } from "../validators/authValidator";

export const SALT_ROUNDS = 12;
const INVALID_LOGIN = "Incorrect email or password. Please try again.";
const DEACTIVATED = "This account is deactivated.";
const DEACTIVATED_BY_ADMIN = "This account was deactivated by an administrator. Contact them to restore access.";
const GOOGLE_AGAIN = "Please continue with Google again to confirm it’s you.";
// A Google sign-in used to reactivate an account must be this recent.
export const GOOGLE_REAUTH_MAX_AGE_MS = 10 * 60 * 1000;
const GOOGLE_FAILED = "Google sign-in failed. Please try again.";
const NOT_VERIFIED = "Please verify your email address before logging in.";

// Compared against when the email is unknown, so both cases take about as long.
const DUMMY_HASH = bcrypt.hashSync(randomUUID(), SALT_ROUNDS);

// True only when there is a hash and the password matches it. Without a hash it still runs a
// comparison, so accounts with and without a password take about as long.
export async function passwordMatches(password: string, passwordHash: string | null | undefined): Promise<boolean> {
  const valid = await bcrypt.compare(password, passwordHash ?? DUMMY_HASH);
  return valid && !!passwordHash;
}

// Sent only after the credentials were checked, so it never reveals that an account exists.
// canReactivate is false when an administrator deactivated the account.
function deactivatedError(deactivatedBy: "user" | "admin" | null): HttpError {
  return new HttpError(403, DEACTIVATED, "ACCOUNT_DEACTIVATED", { canReactivate: deactivatedBy !== "admin" });
}

export const authUserSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  avatarUrl: true,
  preferredLanguage: true,
  emailVerifiedAt: true,
} satisfies Prisma.UserSelect;

// A short fingerprint of the current password hash, kept in the session token. Changing the
// password changes it, so every session issued before the change stops working (no schema
// change needed). It is an HMAC with the JWT secret, so the token reveals nothing about the hash.
// Accounts without a password (Google only) have a fingerprint too, so setting a first password
// also ends their earlier sessions.
//
// With two-factor on, the moment it was turned on is part of it: turning it on or off ends the
// other sessions too. Without it the value is the same as before two-factor existed.
export function sessionVersion(passwordHash: string | null, twoFactorEnabledAt: Date | null = null): string {
  const twoFactor = twoFactorEnabledAt ? `:two-factor:${twoFactorEnabledAt.getTime()}` : "";
  return createHmac("sha256", envConfig.jwtSecret)
    .update(`password-version:${passwordHash ?? ""}${twoFactor}`)
    .digest("base64url")
    .slice(0, 22);
}

export function createSessionToken(userId: number, passwordHash: string | null, twoFactorEnabledAt: Date | null = null): string {
  const payload: SessionPayload = { sub: String(userId), pwv: sessionVersion(passwordHash, twoFactorEnabledAt) };
  return jwt.sign(payload, envConfig.jwtSecret, {
    algorithm: "HS256",
    expiresIn: `${SESSION_DAYS}d`,
  });
}

// Renews the session of someone who is already logged in. A sign-in goes through
// createSignInSession (signInService.ts) instead, which asks for a two-factor code first.
export async function createSessionForUser(userId: number): Promise<string> {
  const { passwordHash, twoFactor } = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { passwordHash: true, twoFactor: { select: { enabledAt: true } } },
  });
  return createSessionToken(userId, passwordHash, twoFactor?.enabledAt ?? null);
}

// Returns the claims, or null for a missing, invalid or expired token, or one issued before
// password versions were added (no pwv claim).
export function verifySessionToken(token: string): { userId: number; pwv: string } | null {
  try {
    const payload = jwt.verify(token, envConfig.jwtSecret, { algorithms: ["HS256"] });
    if (typeof payload !== "object") return null;
    const id = Number(payload.sub);
    const pwv: unknown = payload.pwv;
    if (!Number.isInteger(id) || id <= 0 || typeof pwv !== "string") return null;
    return { userId: id, pwv };
  } catch {
    return null;
  }
}

export function sameVersion(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Used by requireAuth: only active users with a verified email, whose password has not changed
// since the session was issued, have a usable session.
export async function findSessionUser(id: number, pwv: string): Promise<AuthUser | null> {
  const user = await prisma.user.findFirst({
    where: { id, isActive: true, emailVerifiedAt: { not: null } },
    select: { ...authUserSelect, passwordHash: true, twoFactor: { select: { enabledAt: true } } },
  });
  if (!user || !sameVersion(sessionVersion(user.passwordHash, user.twoFactor?.enabledAt ?? null), pwv)) return null;
  const { passwordHash: _hash, twoFactor: _twoFactor, ...authUser } = user;
  return authUser;
}

// Creates an unverified account and emails a verification link. No session is started.
export async function registerUser(input: RegisterInput): Promise<AuthUser> {
  const existing = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (existing) throw new HttpError(409, "An account with this email already exists.");

  const passwordHash = await bcrypt.hash(input.password, SALT_ROUNDS);
  let user: AuthUser;
  try {
    user = await createUserWithPersonalWorkspace(
      {
        firstName: input.firstName,
        lastName: input.lastName,
        email: input.email,
        passwordHash,
        preferredLanguage: input.language ?? "en",
        emailVerifiedAt: null,
      },
      "password",
    );
  } catch (error) {
    // Two registrations with the same email at the same moment.
    if (isUniqueViolation(error)) {
      throw new HttpError(409, "An account with this email already exists.");
    }
    throw error;
  }
  await sendVerificationEmail(user);
  return user;
}

// Creates the user, their Personal workspace and their owner membership in one transaction,
// with the USER_REGISTERED entry.
function createUserWithPersonalWorkspace(data: Prisma.UserCreateInput, method: "password" | "google"): Promise<AuthUser> {
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({ data, select: authUserSelect });
    await tx.workspace.create({
      data: {
        name: "Personal",
        type: "personal",
        members: { create: { userId: user.id, role: "admin", isOwner: true } },
      },
    });
    await record(
      {
        actorId: user.id,
        action: "USER_REGISTERED",
        entityType: "user",
        entityId: user.id,
        metadata: { method, verified: !!user.emailVerifiedAt },
      },
      tx,
    );
    return user;
  });
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function loginUser(input: LoginInput): Promise<AuthUser> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { ...authUserSelect, passwordHash: true, isActive: true, deactivatedBy: true },
  });
  if (!(await passwordMatches(input.password, user?.passwordHash)) || !user) {
    throw new HttpError(401, INVALID_LOGIN);
  }
  // Only reached with the right password, so it does not reveal which emails exist.
  if (!user.isActive) throw deactivatedError(user.deactivatedBy);
  if (!user.emailVerifiedAt) throw new HttpError(403, NOT_VERIFIED, "EMAIL_NOT_VERIFIED");

  const { passwordHash: _hash, isActive: _active, deactivatedBy: _by, ...authUser } = user;
  return authUser;
}

// Same checks as login, for an account the user deactivated themselves: the right password
// reactivates it and logs in. Wrong credentials get the login error, so nothing is revealed.
// An account that is already active simply logs in.
export async function reactivateWithPassword(input: ReactivateInput): Promise<AuthUser> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true, passwordHash: true, isActive: true, deactivatedBy: true, emailVerifiedAt: true },
  });
  if (!(await passwordMatches(input.password, user?.passwordHash)) || !user) {
    throw new HttpError(401, INVALID_LOGIN);
  }
  if (!user.isActive && !canReactivateAccount(user)) {
    throw new HttpError(403, DEACTIVATED_BY_ADMIN, "ACCOUNT_DEACTIVATED_BY_ADMIN");
  }
  if (!user.emailVerifiedAt) throw new HttpError(403, NOT_VERIFIED, "EMAIL_NOT_VERIFIED");
  // Nothing is reactivated before the code.
  if (await isTwoFactorOn(user.id)) throw new TwoFactorRequired({ userId: user.id, reactivate: "password" });
  return reactivate(user.id, "password");
}

// Sets the account active again and clears who deactivated it and when. Only an account the
// user deactivated themselves changes (checked again in the update).
export async function reactivate(userId: number, method: "password" | "google"): Promise<AuthUser> {
  await prisma.$transaction(async (tx) => {
    const reactivated = await tx.user.updateMany({
      where: { id: userId, isActive: false, deletedAt: null, NOT: { deactivatedBy: "admin" } },
      data: { isActive: true, deactivatedAt: null, deactivatedBy: null },
    });
    // Only when the account was really deactivated.
    if (reactivated.count === 1) {
      await record(
        { actorId: userId, action: "ACCOUNT_REACTIVATED", entityType: "user", entityId: userId, metadata: { method } },
        tx,
      );
    }
  });
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { ...authUserSelect, isActive: true, deactivatedBy: true },
  });
  if (!user.isActive) throw deactivatedError(user.deactivatedBy);
  const { isActive: _active, deactivatedBy: _by, ...authUser } = user;
  return authUser;
}

type GoogleProfile = {
  googleId: string;
  // When Google issued the ID token (ms), if it says.
  issuedAt?: number;
  email: string;
  givenName?: string;
  familyName?: string;
  picture?: string;
};

// Checks the ID token's signature, expiry, issuer and audience with Google's library.
// The credential is never logged or stored.
export async function verifyGoogleCredential(credential: string): Promise<GoogleProfile> {
  const audience = envConfig.googleClientId;
  if (!audience) throw new HttpError(503, "Google sign-in is not available right now.");

  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({ idToken: credential, audience });
    payload = ticket.getPayload();
  } catch {
    throw new HttpError(401, GOOGLE_FAILED);
  }
  if (!payload?.sub || !payload.email) throw new HttpError(401, GOOGLE_FAILED);
  if (payload.email_verified !== true) {
    throw new HttpError(401, "Your Google email address is not verified.");
  }
  return {
    googleId: payload.sub,
    issuedAt: typeof payload.iat === "number" ? payload.iat * 1000 : undefined,
    email: payload.email.trim().toLowerCase(),
    givenName: payload.given_name,
    familyName: payload.family_name,
    picture: payload.picture,
  };
}

export async function loginWithGoogle(input: GoogleInput): Promise<AuthUser> {
  return loginWithGoogleProfile(await verifyGoogleCredential(input.credential), input.language);
}

// Reactivates an account the user deactivated themselves, after a fresh Google sign-in (an ID
// token issued in the last 10 minutes, verified with Google again here), then logs in exactly
// like loginWithGoogle. The account is the one linked to this Google account or, if none is,
// the one with the same (Google-verified) email address, which then gets linked as usual.
export async function reactivateWithGoogle(input: GoogleInput): Promise<AuthUser> {
  const google = await verifyGoogleCredential(input.credential);
  if (!google.issuedAt || Date.now() - google.issuedAt > GOOGLE_REAUTH_MAX_AGE_MS) {
    throw new HttpError(401, GOOGLE_AGAIN, "GOOGLE_REAUTH_REQUIRED");
  }
  const select = { id: true, isActive: true, deactivatedBy: true } satisfies Prisma.UserSelect;
  const linked = await prisma.user.findUnique({ where: { googleId: google.googleId }, select });
  const account = linked ?? (await prisma.user.findFirst({ where: { email: google.email, googleId: null }, select }));
  if (account && !account.isActive) {
    if (!canReactivateAccount(account)) {
      throw new HttpError(403, DEACTIVATED_BY_ADMIN, "ACCOUNT_DEACTIVATED_BY_ADMIN");
    }
    if (await isTwoFactorOn(account.id)) {
      throw new TwoFactorRequired({ userId: account.id, reactivate: "google", ...(linked ? {} : { link: linkOf(google) }) });
    }
    await reactivate(account.id, "google");
  }
  return loginWithGoogleProfile(google, input.language);
}

type GoogleLink = { googleId: string; picture?: string };
const linkOf = ({ googleId, picture }: GoogleProfile): GoogleLink => ({
  googleId,
  // Kept in a cookie while a code is needed, so never a huge one.
  ...(picture && picture.length <= 500 ? { picture } : {}),
});

// Links a Google account whose verified address is this account's.
export async function linkGoogleAccount(userId: number, google: GoogleLink): Promise<AuthUser> {
  const account = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, googleId: true, emailVerifiedAt: true, avatarUrl: true },
  });
  // Already linked to another Google account: refuse, and keep the stored link.
  if (account.googleId) throw new HttpError(401, GOOGLE_FAILED);
  const now = new Date();
  const becomesVerified = !account.emailVerifiedAt;
  const linkedUser = await prisma.$transaction(async (tx) => {
    // Only one sign-in can link the account (and send the welcome email), even if two
    // arrive at the same moment.
    const claimed = await tx.user.updateMany({
      where: { id: account.id, googleId: null },
      data: {
        googleId: google.googleId,
        ...(becomesVerified ? { passwordHash: null, emailVerifiedAt: now } : {}),
        ...(!account.avatarUrl && google.picture ? { avatarUrl: google.picture } : {}),
      },
    });
    if (claimed.count !== 1) throw new HttpError(409, GOOGLE_FAILED);
    await record(
      {
        actorId: account.id,
        action: "GOOGLE_LINKED",
        entityType: "user",
        entityId: account.id,
        metadata: { googleOnly: becomesVerified },
      },
      tx,
    );
    if (becomesVerified) {
      await record(
        {
          actorId: account.id,
          action: "EMAIL_VERIFIED",
          entityType: "user",
          entityId: account.id,
          metadata: { method: "google" },
        },
        tx,
      );
    }
    return tx.user.findUniqueOrThrow({ where: { id: account.id }, select: authUserSelect });
  });
  if (becomesVerified) void sendWelcomeEmailInBackground(linkedUser);
  return linkedUser;
}

async function loginWithGoogleProfile(google: GoogleProfile, language: GoogleInput["language"]): Promise<AuthUser> {
  const select = { ...authUserSelect, isActive: true, deactivatedBy: true } satisfies Prisma.UserSelect;

  // Google has verified the address (email_verified is checked above).
  const now = new Date();

  // 1. This Google account is already linked.
  const linked = await prisma.user.findUnique({ where: { googleId: google.googleId }, select });
  if (linked) {
    const user = activeUser(linked);
    if (user.emailVerifiedAt) return user;
    return prisma.$transaction(async (tx) => {
      const verified = await tx.user.update({
        where: { id: user.id },
        data: { emailVerifiedAt: now },
        select: authUserSelect,
      });
      await record(
        { actorId: user.id, action: "EMAIL_VERIFIED", entityType: "user", entityId: user.id, metadata: { method: "google" } },
        tx,
      );
      return verified;
    });
  }

  // 2. An account with the same email exists and has no Google link yet: link it.
  //    - Already verified: the owner proved the address, so their password keeps working.
  //    - Not verified: anyone could have registered it, so the password is cleared and only
  //      Google (which proves the address) can be used until a new password is set. This is
  //      the moment the account first becomes verified, so it gets the welcome email (in its
  //      saved language; the language sent with this request only applies to new accounts).
  const sameEmail = await prisma.user.findUnique({
    where: { email: google.email },
    select: { ...select, googleId: true },
  });
  if (sameEmail) {
    // Already linked to another Google account: refuse, and keep the stored link.
    if (sameEmail.googleId) throw new HttpError(401, GOOGLE_FAILED);
    if (!sameEmail.isActive) throw deactivatedError(sameEmail.deactivatedBy);
    // Google is linked only after the code.
    if (await isTwoFactorOn(sameEmail.id)) throw new TwoFactorRequired({ userId: sameEmail.id, link: linkOf(google) });
    return linkGoogleAccount(sameEmail.id, linkOf(google));
  }

  // 3. New user, created the same way as register, without a password. Already verified,
  //    so they get the welcome email straight away (not on linking or later logins).
  const emailPrefix = google.email.split("@")[0];
  try {
    const user = await createUserWithPersonalWorkspace(
      {
        firstName: (google.givenName?.trim() || emailPrefix).slice(0, 100),
        lastName: (google.familyName?.trim() || "").slice(0, 100),
        email: google.email,
        googleId: google.googleId,
        avatarUrl: google.picture || null,
        preferredLanguage: language ?? "en",
        emailVerifiedAt: now,
      },
      "google",
    );
    void sendWelcomeEmailInBackground(user);
    return user;
  } catch (error) {
    // The same Google account signing in twice at the same moment.
    if (isUniqueViolation(error)) throw new HttpError(409, GOOGLE_FAILED);
    throw error;
  }
}

function activeUser<T extends AuthUser & { isActive: boolean; deactivatedBy: "user" | "admin" | null }>(
  user: T,
): AuthUser {
  if (!user.isActive) throw deactivatedError(user.deactivatedBy);
  const { isActive: _active, deactivatedBy: _by, ...authUser } = user;
  return authUser;
}

export async function listWorkspaces(userId: number): Promise<AuthWorkspace[]> {
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId },
    orderBy: { joinedAt: "asc" },
    select: {
      role: true,
      isOwner: true,
      workspace: { select: { id: true, name: true, type: true } },
    },
  });
  return memberships.map(({ workspace, role, isOwner }) => ({ ...workspace, role, isOwner }));
}
