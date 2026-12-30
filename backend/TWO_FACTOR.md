# Two-factor authentication

Optional, per account, with any authenticator app (TOTP: SHA-1, 6 digits, 30 seconds). Nobody
else, workspace admins included, sees who uses it.

| File | Holds |
| --- | --- |
| `src/services/twoFactorService.ts` | setup, checking codes, recovery codes, turning it off |
| `src/services/signInService.ts` | the second step of a login |
| `src/services/twoFactorResetService.ts`, `twoFactorResetState.ts` | the 7-day reset and its dates |
| `src/utils/totp.ts`, `src/utils/secretBox.ts` | the code algorithm, the encryption |

## What is stored

| What | How |
| --- | --- |
| The authenticator secret | AES-256-GCM with `TWO_FACTOR_KEY`, bound to the user id. It can't be a hash: checking a code needs it |
| Recovery codes | SHA-256 only; 80 random bits each |
| Reset and cancel links | SHA-256 only; 256 random bits each |

`TWO_FACTOR_KEY` is 64 hexadecimal characters (`openssl rand -hex 32`), never in the database.
Never print or log it, a secret, or a code.

| Key | Effect |
| --- | --- |
| Malformed | the server refuses to start (the message doesn't contain it) |
| Missing | the server starts; two-factor can't be turned on. Accounts that use it: app codes get 503 `TWO_FACTOR_UNAVAILABLE`, recovery codes and the reset work. **They are never let in without a second step.** A warning is logged at startup |
| Not the one the secrets were encrypted with | the same, with its own warning |

**Never change the key** once accounts use two-factor: there is no re-encryption.

## Logging in

1. `POST /api/auth/login`, `/google`, `/reactivate` or `/google/reactivate` with the right
   password or Google account answers `{ twoFactorRequired: true, reset }` and **no session**, only
   an httpOnly cookie (`notespark_two_factor`, 10 minutes). It is a signed token that `requireAuth`
   refuses, and it stops working if the password or two-factor changes.
2. `POST /api/auth/two-factor` with `{ code }` gives the session. Only now is the account
   reactivated, or Google linked to it, if the login was about that.

Every way to log in goes through `signIn` (authController) and `createSignInSession`; a new one
must too. Google's own second step doesn't count. A password reset doesn't turn two-factor off.

## Codes

- **Clock:** the current code and the ones just before and after it (30 seconds each way).
- **Once:** a code is refused after it, or a later one, was used (400 `TWO_FACTOR_CODE_REUSED`).
- **Wrong codes:** 5 lock app codes for 15 minutes, and 20 in 24 hours lock them until the 24 hours are
  over (429 `TWO_FACTOR_LOCKED`), counted in the database for logins and Settings together. Only
  someone past the password step can cause this. **Recovery codes work while locked**, so knowing
  the password isn't enough to lock the owner out. Also 20 per 15 minutes per IP.
- **Recovery codes:** 10, each works once; new ones replace all the old ones. Spaces, dashes and
  case don't matter.

## Settings (`/api/users/me/two-factor`)

| Route | Needs |
| --- | --- |
| `GET /` | a session: on or off, since when, recovery codes left, a running reset |
| `POST /setup` | password or fresh Google sign-in. Returns the secret, not in use yet (15 minutes) |
| `POST /enable` | a code from it. Returns the recovery codes, the only time |
| `POST /recovery-codes`, `POST /disable` | password or Google, and a code |
| `POST /cancel-reset` | a session |

Turning it on or off ends every other session. Export and account deletion also need a code (see
`ACCOUNT_DATA.md`).

## Lost phone and recovery codes: the 7-day reset

1. After the password or Google step: `POST /api/auth/two-factor/reset/request` emails a link (1
   hour, once). At most 3 per 24 hours and 5 minutes apart per account, kept in the database, also
   after a cancellation (429 `TWO_FACTOR_RESET_LIMIT`).
2. The link's page starts the wait (`/reset/start`). Asking again meanwhile sends nothing and
   returns the same date.
3. Emails: at the start, halfway and the day before (hourly job), each with its own cancel link
   (`/reset/cancel`, no login). Any right code and Settings cancel too.
4. From 7 days on, for 7 days: the password or Google step, then `/reset/complete` turns two-factor
   off and logs in.

The reset can't finish until 24 hours after the last reminder was accepted by the email provider.
If email or the server is down, the wait gets longer, never shorter.

**Its limit:** someone who controls the person's mailbox can go through it and delete the
reminders. The 7 days, the notice in Settings and the owner's own logins are the protection.

To test it without waiting (local database only):
`docker compose exec backend npx tsx scripts/skipResetDays.ts person@example.test 4`
