import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { Prisma } from "@prisma/client";
import { SESSION_DAYS } from "../config/authConfig";
import { envConfig } from "../config/envConfig";
import { prisma } from "../lib/prismaClient";
import type { AuthUser, AuthWorkspace, SessionPayload } from "../types/authTypes";
import { HttpError } from "../utils/errorUtils";
import type { LoginInput, RegisterInput } from "../validators/authValidator";

const SALT_ROUNDS = 12;
const INVALID_LOGIN = "Incorrect email or password. Please try again.";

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
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          firstName: input.firstName,
          lastName: input.lastName,
          email: input.email,
          passwordHash,
        },
        select: authUserSelect,
      });
      await tx.workspace.create({
        data: {
          name: "Personal",
          type: "personal",
          members: { create: { userId: user.id, role: "admin", isOwner: true } },
        },
      });
      return user;
    });
  } catch (error) {
    // Two registrations with the same email at the same moment.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new HttpError(409, "An account with this email already exists.");
    }
    throw error;
  }
}

export async function loginUser(input: LoginInput): Promise<AuthUser> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { ...authUserSelect, passwordHash: true, isActive: true },
  });
  const valid = await bcrypt.compare(input.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !user.passwordHash || !valid) throw new HttpError(401, INVALID_LOGIN);
  if (!user.isActive) throw new HttpError(403, "This account is deactivated.");

  const { passwordHash: _hash, isActive: _active, ...authUser } = user;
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
