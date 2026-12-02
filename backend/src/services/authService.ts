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
import { sendVerificationEmail } from "./emailVerificationService";
import { sendWelcomeEmailInBackground } from "./welcomeEmailService";
import type { GoogleInput, LoginInput, RegisterInput } from "../validators/authValidator";

export const SALT_ROUNDS = 12;
const INVALID_LOGIN = "Incorrect email or password. Please try again.";
const DEACTIVATED = "This account is deactivated.";
const GOOGLE_FAILED = "Google sign-in failed. Please try again.";
const NOT_VERIFIED = "Please verify your email address before logging in.";

// Compared against when the email is unknown, so both cases take about as long.
const DUMMY_HASH = bcrypt.hashSync(randomUUID(), SALT_ROUNDS);

const authUserSelect = {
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
export function passwordVersion(passwordHash: string | null): string {
  return createHmac("sha256", envConfig.jwtSecret)
    .update(`password-version:${passwordHash ?? ""}`)
    .digest("base64url")
    .slice(0, 22);
}

export function createSessionToken(userId: number, passwordHash: string | null): string {
  const payload: SessionPayload = { sub: String(userId), pwv: passwordVersion(passwordHash) };
  return jwt.sign(payload, envConfig.jwtSecret, {
    algorithm: "HS256",
    expiresIn: `${SESSION_DAYS}d`,
  });
}

// Reads the current password hash, so the session matches the password at this moment.
export async function createSessionForUser(userId: number): Promise<string> {
  const { passwordHash } = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { passwordHash: true },
  });
  return createSessionToken(userId, passwordHash);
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

function sameVersion(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Used by requireAuth: only active users with a verified email, whose password has not changed
// since the session was issued, have a usable session.
export async function findSessionUser(id: number, pwv: string): Promise<AuthUser | null> {
  const user = await prisma.user.findFirst({
    where: { id, isActive: true, emailVerifiedAt: { not: null } },
    select: { ...authUserSelect, passwordHash: true },
  });
  if (!user || !sameVersion(passwordVersion(user.passwordHash), pwv)) return null;
  const { passwordHash: _hash, ...authUser } = user;
  return authUser;
}

// Creates an unverified account and emails a verification link. No session is started.
export async function registerUser(input: RegisterInput): Promise<AuthUser> {
  const existing = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (existing) throw new HttpError(409, "An account with this email already exists.");

  const passwordHash = await bcrypt.hash(input.password, SALT_ROUNDS);
  let user: AuthUser;
  try {
    user = await createUserWithPersonalWorkspace({
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email,
      passwordHash,
      preferredLanguage: input.language ?? "en",
      emailVerifiedAt: null,
    });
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

// Creates the user, their Personal workspace and their owner membership in one transaction.
function createUserWithPersonalWorkspace(data: Prisma.UserCreateInput): Promise<AuthUser> {
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({ data, select: authUserSelect });
    await tx.workspace.create({
      data: {
        name: "Personal",
        type: "personal",
        members: { create: { userId: user.id, role: "admin", isOwner: true } },
      },
    });
    return user;
  });
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function loginUser(input: LoginInput): Promise<AuthUser> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { ...authUserSelect, passwordHash: true, isActive: true },
  });
  const valid = await bcrypt.compare(input.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !user.passwordHash || !valid) throw new HttpError(401, INVALID_LOGIN);
  if (!user.isActive) throw new HttpError(403, DEACTIVATED);
  // Only reached with the right password, so it does not reveal which emails exist.
  if (!user.emailVerifiedAt) throw new HttpError(403, NOT_VERIFIED, "EMAIL_NOT_VERIFIED");

  const { passwordHash: _hash, isActive: _active, ...authUser } = user;
  return authUser;
}

type GoogleProfile = {
  googleId: string;
  email: string;
  givenName?: string;
  familyName?: string;
  picture?: string;
};

// Checks the ID token's signature, expiry, issuer and audience with Google's library.
// The credential is never logged or stored.
async function verifyGoogleCredential(credential: string): Promise<GoogleProfile> {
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
    email: payload.email.trim().toLowerCase(),
    givenName: payload.given_name,
    familyName: payload.family_name,
    picture: payload.picture,
  };
}

export async function loginWithGoogle(input: GoogleInput): Promise<AuthUser> {
  const google = await verifyGoogleCredential(input.credential);
  const select = { ...authUserSelect, isActive: true } satisfies Prisma.UserSelect;

  // Google has verified the address (email_verified is checked above).
  const now = new Date();

  // 1. This Google account is already linked.
  const linked = await prisma.user.findUnique({ where: { googleId: google.googleId }, select });
  if (linked) {
    const user = activeUser(linked);
    if (user.emailVerifiedAt) return user;
    return prisma.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: now },
      select: authUserSelect,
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
    if (!sameEmail.isActive) throw new HttpError(403, DEACTIVATED);
    const becomesVerified = !sameEmail.emailVerifiedAt;
    const linkedUser = await prisma.$transaction(async (tx) => {
      // Only one sign-in can link the account (and send the welcome email), even if two
      // arrive at the same moment.
      const claimed = await tx.user.updateMany({
        where: { id: sameEmail.id, googleId: null },
        data: {
          googleId: google.googleId,
          ...(becomesVerified ? { passwordHash: null, emailVerifiedAt: now } : {}),
          ...(!sameEmail.avatarUrl && google.picture ? { avatarUrl: google.picture } : {}),
        },
      });
      if (claimed.count !== 1) throw new HttpError(409, GOOGLE_FAILED);
      return tx.user.findUniqueOrThrow({ where: { id: sameEmail.id }, select: authUserSelect });
    });
    if (becomesVerified) void sendWelcomeEmailInBackground(linkedUser);
    return linkedUser;
  }

  // 3. New user, created the same way as register, without a password. Already verified,
  //    so they get the welcome email straight away (not on linking or later logins).
  const emailPrefix = google.email.split("@")[0];
  try {
    const user = await createUserWithPersonalWorkspace({
      firstName: (google.givenName?.trim() || emailPrefix).slice(0, 100),
      lastName: (google.familyName?.trim() || "").slice(0, 100),
      email: google.email,
      googleId: google.googleId,
      avatarUrl: google.picture || null,
      preferredLanguage: input.language ?? "en",
      emailVerifiedAt: now,
    });
    void sendWelcomeEmailInBackground(user);
    return user;
  } catch (error) {
    // The same Google account signing in twice at the same moment.
    if (isUniqueViolation(error)) throw new HttpError(409, GOOGLE_FAILED);
    throw error;
  }
}

function activeUser<T extends AuthUser & { isActive: boolean }>(user: T): AuthUser {
  if (!user.isActive) throw new HttpError(403, DEACTIVATED);
  const { isActive: _active, ...authUser } = user;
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
