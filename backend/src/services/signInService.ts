import jwt from "jsonwebtoken";
import { envConfig } from "../config/envConfig";
import { prisma } from "../lib/prismaClient";
import { canReactivateAccount } from "../policies/accessPolicies";
import type { AuthUser } from "../types/authTypes";
import type { PendingSignIn } from "../types/twoFactorTypes";
import { HttpError } from "../utils/errorUtils";
import { authUserSelect, createSessionToken, linkGoogleAccount, reactivate, sameVersion, sessionVersion } from "./authService";
import { completeReset } from "./twoFactorResetService";
import { TwoFactorRequired, useCode } from "./twoFactorService";

// The second step of a sign-in. Between the two steps the browser holds a short-lived signed
// token that is not a session: requireAuth refuses it, and only this file accepts it.

export const CHALLENGE_TTL_MS = 10 * 60 * 1000;
const AUDIENCE = "two-factor";
export const SIGN_IN_EXPIRED = "Your sign-in timed out. Please log in again.";

const versionSelect = { passwordHash: true, twoFactor: { select: { enabledAt: true } } } as const;

// The only way a sign-in gets a session: refused while the account needs a code.
export async function createSignInSession(userId: number): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: versionSelect });
  if (user.twoFactor?.enabledAt) throw new TwoFactorRequired({ userId });
  // Made from what was just read: if two-factor is turned on at this moment, it doesn't work.
  return createSessionToken(userId, user.passwordHash, null);
}

export async function createChallenge({ userId, ...todo }: PendingSignIn): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: versionSelect });
  return jwt.sign(
    { ...todo, version: sessionVersion(user.passwordHash, user.twoFactor?.enabledAt ?? null) },
    envConfig.jwtSecret,
    { algorithm: "HS256", audience: AUDIENCE, subject: String(userId), expiresIn: CHALLENGE_TTL_MS / 1000 },
  );
}

// The pending sign-in, if the password and two-factor settings are still the same.
export async function readChallenge(token: unknown): Promise<PendingSignIn> {
  const expired = () => new HttpError(401, SIGN_IN_EXPIRED, "TWO_FACTOR_SIGN_IN_EXPIRED");
  if (typeof token !== "string") throw expired();
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, envConfig.jwtSecret, { algorithms: ["HS256"], audience: AUDIENCE }) as jwt.JwtPayload;
  } catch {
    throw expired();
  }
  const userId = Number(payload.sub);
  const user = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null, emailVerifiedAt: { not: null } },
    select: { ...versionSelect, isActive: true, deactivatedBy: true },
  });
  if (!user?.twoFactor?.enabledAt || typeof payload.version !== "string") throw expired();
  if (!sameVersion(sessionVersion(user.passwordHash, user.twoFactor.enabledAt), payload.version)) throw expired();
  const { reactivate: method, link } = payload as Omit<PendingSignIn, "userId">;
  if (!user.isActive && (!method || !canReactivateAccount(user))) throw expired();
  return { userId, reactivate: method, link };
}

export type FinishedSignIn = { user: AuthUser; token: string; reactivated: boolean };

// With a code, or with a reset whose 7 days are over. Only then is the account reactivated or
// Google linked, if this sign-in was about that.
export async function finishSignIn(
  pending: PendingSignIn,
  proof: { code: string } | { reset: true },
): Promise<FinishedSignIn> {
  const { userId } = pending;
  if ("code" in proof) await useCode(userId, proof.code);
  else await completeReset(userId);

  const { isActive } = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { isActive: true } });
  if (pending.reactivate && !isActive) await reactivate(userId, pending.reactivate);
  if (pending.link) await linkGoogleAccount(userId, pending.link);
  const row = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { ...authUserSelect, ...versionSelect } });
  const { passwordHash, twoFactor, ...user } = row;
  return {
    user,
    token: createSessionToken(userId, passwordHash, twoFactor?.enabledAt ?? null),
    reactivated: !!pending.reactivate && !isActive,
  };
}
