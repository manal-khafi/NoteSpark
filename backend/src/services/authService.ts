import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { Prisma } from "@prisma/client";
import { SESSION_DAYS } from "../config/authConfig";
import { envConfig } from "../config/envConfig";
import { googleClient } from "../lib/googleClient";
import { prisma } from "../lib/prismaClient";
import type { AuthUser, AuthWorkspace, SessionPayload } from "../types/authTypes";
import { HttpError } from "../utils/errorUtils";
import type { GoogleInput, LoginInput, RegisterInput } from "../validators/authValidator";

const SALT_ROUNDS = 12;
const INVALID_LOGIN = "Incorrect email or password. Please try again.";
const DEACTIVATED = "This account is deactivated.";
const GOOGLE_FAILED = "Google sign-in failed. Please try again.";

// Compared against when the email is unknown, so both cases take about as long.
const DUMMY_HASH = bcrypt.hashSync(randomUUID(), SALT_ROUNDS);

const authUserSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  avatarUrl: true,
  preferredLanguage: true,
} satisfies Prisma.UserSelect;

export function createSessionToken(userId: number): string {
  const payload: SessionPayload = { sub: String(userId) };
  return jwt.sign(payload, envConfig.jwtSecret, {
    algorithm: "HS256",
    expiresIn: `${SESSION_DAYS}d`,
  });
}

// Returns the user id, or null for a missing, invalid or expired token.
export function verifySessionToken(token: string): number | null {
  try {
    const payload = jwt.verify(token, envConfig.jwtSecret, { algorithms: ["HS256"] });
    const id = typeof payload === "object" ? Number(payload.sub) : NaN;
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

export async function findActiveUser(id: number): Promise<AuthUser | null> {
  return prisma.user.findFirst({ where: { id, isActive: true }, select: authUserSelect });
}

export async function registerUser(input: RegisterInput): Promise<AuthUser> {
  const existing = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (existing) throw new HttpError(409, "An account with this email already exists.");

  const passwordHash = await bcrypt.hash(input.password, SALT_ROUNDS);
  try {
    return await createUserWithPersonalWorkspace({
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email,
      passwordHash,
    });
  } catch (error) {
    // Two registrations with the same email at the same moment.
    if (isUniqueViolation(error)) {
      throw new HttpError(409, "An account with this email already exists.");
    }
    throw error;
  }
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

  // 1. This Google account is already linked.
  const linked = await prisma.user.findUnique({ where: { googleId: google.googleId }, select });
  if (linked) return activeUser(linked);

  // 2. An account with the same email exists and has no Google link yet: link it. Clearing the password means a
  //    password set before the link (possibly by someone else) stops working.
  const sameEmail = await prisma.user.findUnique({
    where: { email: google.email },
    select: { ...select, googleId: true },
  });
  if (sameEmail) {
    // Already linked to another Google account: refuse, and keep the stored link.
    if (sameEmail.googleId) throw new HttpError(401, GOOGLE_FAILED);
    if (!sameEmail.isActive) throw new HttpError(403, DEACTIVATED);
    return prisma.user.update({
      where: { id: sameEmail.id },
      data: {
        googleId: google.googleId,
        passwordHash: null,
        ...(!sameEmail.avatarUrl && google.picture ? { avatarUrl: google.picture } : {}),
      },
      select: authUserSelect,
    });
  }

  // 3. New user, created the same way as register, without a password.
  const emailPrefix = google.email.split("@")[0];
  try {
    return await createUserWithPersonalWorkspace({
      firstName: (google.givenName?.trim() || emailPrefix).slice(0, 100),
      lastName: (google.familyName?.trim() || "").slice(0, 100),
      email: google.email,
      googleId: google.googleId,
      avatarUrl: google.picture || null,
    });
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
