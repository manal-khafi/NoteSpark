import { prisma } from "../lib/prismaClient";
import { HttpError } from "../utils/errorUtils";
import type { ConfirmIdentityInput } from "../validators/userValidator";
import { GOOGLE_REAUTH_MAX_AGE_MS, passwordMatches, verifyGoogleCredential } from "./authService";
import { isTwoFactorOn, useCode } from "./twoFactorService";

// Also asks for a two-factor code when it is on. Asked again before exporting the data or deleting the account: the password or, for an account
// without one, a fresh Google sign-in with the connected Google account. Never a 401, which
// would tell the app that the session ended.

export const INCORRECT_PASSWORD = "The password is incorrect. Please try again.";
export const GOOGLE_AGAIN = "Please continue with Google again to confirm it’s you.";
export const GOOGLE_MISMATCH = "Choose the Google account that is connected to your NoteSpark account.";

export async function confirmIdentity(userId: number, input: ConfirmIdentityInput): Promise<void> {
  await confirmFirstStep(userId, input);
  // Last, so a wrong password never uses up a code.
  if (await isTwoFactorOn(userId)) await useCode(userId, input.code);
}

async function confirmFirstStep(userId: number, input: ConfirmIdentityInput): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { passwordHash: true, googleId: true },
  });
  if (user.passwordHash) {
    if (!input.password || !(await passwordMatches(input.password, user.passwordHash))) {
      throw new HttpError(400, INCORRECT_PASSWORD, "PASSWORD_INCORRECT");
    }
    return;
  }
  if (!input.credential) throw new HttpError(400, GOOGLE_AGAIN, "GOOGLE_REAUTH_REQUIRED");
  const google = await verifyGoogleCredential(input.credential).catch((error: unknown) => {
    if (error instanceof HttpError && error.status === 401) {
      throw new HttpError(400, GOOGLE_AGAIN, "GOOGLE_REAUTH_REQUIRED");
    }
    throw error;
  });
  if (!google.issuedAt || Date.now() - google.issuedAt > GOOGLE_REAUTH_MAX_AGE_MS) {
    throw new HttpError(400, GOOGLE_AGAIN, "GOOGLE_REAUTH_REQUIRED");
  }
  if (!user.googleId || google.googleId !== user.googleId) {
    throw new HttpError(400, GOOGLE_MISMATCH, "GOOGLE_ACCOUNT_MISMATCH");
  }
}
