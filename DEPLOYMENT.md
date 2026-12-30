# Deploying NoteSpark

Neon (PostgreSQL) + Render (Express backend and Flask AI service, on two separate Render accounts)
+ Vercel (Next.js frontend).
Follow the steps in order. Anything marked **to verify** could not be checked from this
repository: confirm it in the provider's current documentation or dashboard.

```
browser ── https://app.notespark.site ──► Vercel (Next.js)
                     /api/* rewrite ──► Render account A: backend (public URL) ──► Neon (PostgreSQL, SSL)
                                                   │
                                                   └── public HTTPS + token ──► Render account B: ai-service (public URL)
                                                   └── HTTPS ──► Resend or Brevo (email)
```

The browser only talks to the Vercel domain. `/api/*` is forwarded by Next.js to the backend
(`frontend/next.config.ts`), so the session cookie is first-party and `SameSite=Lax` works.

Keep a private note of every value you create below (a password manager, not the repository).

---

## (a) Neon: project and database

1. Create a Neon account and a project (choose the region closest to the Render region you
   will use). A database is created with it (for example `neondb`).
2. In **Connect**, choose the **direct** connection (not "pooled"; the host name of a pooled
   string contains `-pooler`). Copy the string.
3. Build `DATABASE_URL` from it:
   ```
   postgresql://<user>:<password>@<endpoint>.<region>.aws.neon.tech/<database>?sslmode=require&connection_limit=5
   ```
   - `sslmode=require`: Neon only accepts encrypted connections. Checked with this project's
     production image against a PostgreSQL server with SSL: migrations and the app connect,
     every connection uses SSL, no code change.
   - `connection_limit=5`: one backend instance needs few connections, and free plans limit them.
   - If the copied string also contains `channel_binding=require`, keep it; if `prisma migrate
     deploy` rejects the URL, remove that one parameter (**to verify**).
4. **Why the direct URL:** the pooled URL goes through PgBouncer in transaction mode. Prisma then
   needs `?pgbouncer=true` (no prepared statements), and migrations cannot run through it at all:
   they would need a second, direct URL (`directUrl` in `schema.prisma`, a schema change). With
   one backend instance and `connection_limit=5`, the direct URL is simpler and enough.
5. Free plan behaviour (**to verify** in Neon's pricing page): the compute suspends after a few
   minutes without activity; the first request after that is slower. `/api/health/ready` wakes it.

## (b) Email: Resend (recommended), Brevo as an alternative

Render blocks outbound SMTP (ports 25, 465 and 587) on free web services, so the backend
sends through an HTTP API: `EMAIL_PROVIDER=resend-api` (recommended) or `brevo-api`. Both use
one HTTPS request per email, a 10 second timeout and no retry (a retry could send an email
twice). The backend never logs recipients, subjects, API keys or the provider's responses; a
failure is logged as `... email could not be sent: EmailSendError` and the request that
triggered it (registration, invitation, ...) still succeeds.

NoteSpark sends: email verification, welcome, password reset and change, workspace invitations.

### Resend (recommended)

You need a domain you control (DNS access). Resend only sends from **verified domains**: until
yours is verified you can only send test emails to your own Resend account address
(**to verify** in Resend's documentation).

1. Create a Resend account.
2. **Domains → Add domain.** Use a **subdomain** such as `mail.<domain>` (recommended): it keeps
   the app's sending reputation and DNS records apart from your main domain's mail. Choose the
   region closest to Render's (**to verify** which regions are offered).
3. Add the DNS records Resend shows, exactly as shown (names and values come from the dashboard;
   the ones below are typical, **to verify**):
   - **DKIM:** a `TXT` record such as `resend._domainkey.mail.<domain>` with Resend's public key.
   - **SPF:** an `MX` and a `TXT` (`v=spf1 include:amazonses.com ~all`) record on the bounce
     subdomain Resend gives (for example `send.mail.<domain>`). They cover the return path, not
     your main domain's own SPF record: do not merge them into it.
   - **DMARC (optional, recommended):** a `TXT` record at `_dmarc.<domain>` (or
     `_dmarc.mail.<domain>`), starting in monitoring mode:
     `v=DMARC1; p=none; rua=mailto:dmarc-reports@<domain>`. Once real emails pass, consider
     `p=quarantine`.
   - Some DNS providers append the domain to the name automatically: enter `resend._domainkey.mail`,
     not the full name, if yours does.
4. Click **Verify DNS records** and wait until the domain shows **Verified** (minutes to hours,
   depending on DNS propagation).
5. **API Keys → Create API key**, permission **Sending access** (optionally limited to this
   domain). Copy it once: this is `RESEND_API_KEY` (it starts with `re_`).
6. Render, service `backend` → Environment:
   ```
   EMAIL_PROVIDER=resend-api
   RESEND_API_KEY=<the key>
   EMAIL_FROM=NoteSpark <noreply@mail.<domain>>
   ```
   The address in `EMAIL_FROM` must be on the verified domain. Production refuses to start
   without `RESEND_API_KEY` or `EMAIL_FROM`.
7. Limits (**to verify** on Resend's pricing page): the free plan has been about 3,000 emails per
   month and 100 per day, with one domain; paid plans start at a monthly price. A request rate
   limit also applies per API key.

**SMTP instead of the HTTP API** (only on a paid Render instance: free ones block
ports 465 and 587):
`EMAIL_PROVIDER=smtp`, `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=465` (TLS from the start),
`SMTP_USER=resend`, `SMTP_PASS=<the API key>`, same `EMAIL_FROM`.

### Brevo (alternative)

No domain of your own is strictly needed, but delivery is better with one.

1. Create a Brevo account (free plan) and complete the activation Brevo asks for (**to verify**:
   Brevo may review new accounts before transactional sending is allowed).
2. **Senders, domains & dedicated IPs → Senders → Add a sender**: the name `NoteSpark` and an
   address you can read; confirm the code Brevo sends to it. Authenticating a domain (DKIM, DMARC
   records Brevo gives you) improves delivery; mail "from" a free webmail address (Gmail,
   Outlook) is more likely to land in spam (**to verify**).
3. **SMTP & API → API keys → Generate a new API key**: this is `BREVO_API_KEY`. (The SMTP key on
   the same page is only for `EMAIL_PROVIDER=smtp` with `smtp-relay.brevo.com`, port 587.)
4. Render (backend): `EMAIL_PROVIDER=brevo-api`, `BREVO_API_KEY`, and `EMAIL_FROM=NoteSpark <the-verified-address>`
   (exactly the verified sender).
5. Free plan limit: about 300 emails per day (**to verify** on Brevo's pricing page).

### Testing a real send from the deployed backend

There is no test-email endpoint; use the app's own flows with an address you can read.

1. After the deploy, the backend log shows `Features: ... email resend-api; ...`.
2. Open `https://app.notespark.site`, **Forgot password**, and enter the address of an account you
   created (or register a new account with a real address). The page always answers the same
   way, whether or not an email was sent.
3. The email should arrive within a minute. In Resend → **Emails** (or Brevo → transactional
   logs) the message appears as delivered, bounced or failed.
4. If nothing arrives: look in the backend log for `email could not be sent: EmailSendError`
   (wrong or missing key, `EMAIL_FROM` not on the verified domain, a limit reached); then the
   provider's log; then the spam folder.
5. Open the link in the email: it must start with your `FRONTEND_URL`.

### If emails land in spam

Open the received email's original source ("Show original" in Gmail, "View source" elsewhere)
and look at the `Authentication-Results` header:

- **SPF** must be `pass`. The checked domain is the return path (Resend's bounce subdomain,
  e.g. `send.mail.<domain>`). A fail means the `MX`/`TXT` records of step 3 are missing or wrong.
- **DKIM** must be `pass` with `d=mail.<domain>` (your domain, not the provider's). A fail means
  the `_domainkey` record is missing, mistyped or not propagated yet.
- **DMARC** must be `pass`. It passes only when SPF or DKIM passes **and is aligned**: the domain
  in `EMAIL_FROM` must match the DKIM `d=` domain or the SPF return-path domain (an
  organizational match is enough: `send.mail.<domain>` aligns with `mail.<domain>` under the
  default relaxed alignment). With Resend this holds when `EMAIL_FROM` uses the verified domain.
  An `EMAIL_FROM` on another domain (or a Gmail address) breaks alignment.
- Other causes: a brand new domain with no sending history (it improves with volume and few
  complaints), no DMARC record at all, or test emails with near-empty content. Tools such as
  mail-tester.com score a single message (**to verify** the tool's current terms).

## (c) Optional: an external model for the AI service

Without it the AI service uses its own rules (offline, nothing leaves the server): a summary
(key points, with decisions first), bullets without section headings, and tasks with the owner
and the deadline written in the note. The chosen hosted model is **Groq, `openai/gpt-oss-20b`**
(open weights), with OpenRouter as the documented alternative. Check the
provider's current limits and data terms (retention, no training on the data) before turning it on.

**Rule: synthetic data only.** While testing a provider (free tiers in particular), use made-up
notes only: no real person's notes, names, emails or other personal data.

Enabling Groq, step by step (variable names only; values come from your Groq account):

1. Create a Groq API key in the Groq console (free tier). Keep it out of the repository, chats and
   screenshots.
2. Render (the AI service's account) → `ai-service` → Environment: set `LLM_PROVIDER` (`openai_compatible`),
   `LLM_API_KEY` (the key), `LLM_BASE_URL` (`https://api.groq.com/openai/v1`)
   and `LLM_MODEL` (`openai/gpt-oss-20b`). Optional: `LLM_TIMEOUT_SECONDS` (default 8, at most
   10), `LLM_MAX_TOKENS`, `LLM_REASONING_EFFORT` (`low`). Nothing changes on the backend.
3. Redeploy `ai-service`. In production it refuses to start if one of the four is missing or
   `LLM_BASE_URL` is not a hosted `https://` address; the deploy log names the variable. A good
   start logs `AI mode: external model ...` (model and host, never the key).
4. Confirm: open `https://<backend>.onrender.com/api/health/ai`. Expected:
   `{"configured":true,"reachable":true,"authOk":true,"mode":"llm"}`.
5. In the app, with a made-up note: "Structure with AI" shows the external-provider notice;
   Continue; the preview says "Generated by AI".
6. If the preview says "the AI model was not available", the AI service reached Groq but the
   call failed (rate limit, timeout, key, invalid answer) and its own rules answered (still a
   200 for the backend). The `ai-service` log has `LLM fallback to heuristic: <category>`
   (`auth_failed`: the key; `rate_limited`: wait or lower usage; `timeout`; `invalid_json`).

To turn it off: remove `LLM_PROVIDER` (or set it to `heuristic`) and redeploy; `/api/health/ai`
then shows `"mode":"heuristic"`.

## (d) Render: backend and ai-service

The two services live on **two separate Render accounts**, so Render's private network can't
connect them. The backend calls the AI service at its **public HTTPS address**, and
`AI_SERVICE_TOKEN` is what keeps everyone else out: use a long random value, only over
`https://`.

By default Render deploys each service when a push to the linked branch changes files under its
root directory.

### Service `ai-service` (create it first: the backend needs its address)

| Setting | Value |
| --- | --- |
| Type | Web service, with a public address (`https://<ai-service>.onrender.com`) |
| Root directory | `ai-service` |
| Runtime | Docker (`ai-service/Dockerfile`; its own command starts gunicorn on `$PORT`, so no start command is set) |
| Plan | Free (see "Free instances fall asleep") |
| Health check path | `/health` |

Variables:

| Name | Value |
| --- | --- |
| `AI_SERVICE_ENV` | `production` (the service refuses to start without a token) |
| `AI_SERVICE_TOKEN` | a long random value, e.g. `openssl rand -hex 32`; the same value goes to the backend |
| `LLM_*` | only if you chose (c) |

Leave `PORT` to Render and `BIND` empty: the service must listen on `0.0.0.0`.

`/health` answers without the token, but it only says that the service runs and whether a model
is configured. Every address that handles a note needs the token.

### Service `backend`

| Setting | Value |
| --- | --- |
| Type | Web service, with a public address (`https://<backend>.onrender.com`): Vercel's rewrite needs it |
| Root directory | `backend` |
| Node.js version | 22 or later (`engines` in `backend/package.json`) |
| Build command | `npm ci --include=dev && npx prisma generate && npm run build && npm run db:deploy` |
| Start command | `npm start` (runs `node dist/server.js`) |
| Health check path | `/api/health` (the server answers; it does not check the database, `/api/health/ready` does) |
| Plan | Free (see "Free instances fall asleep") |
| Instances | **1**. The rate limiters are in memory (each instance would count separately) and the cleanup and reminder jobs run in every instance. |

**`npm ci`, not `npm install`:** `backend/package-lock.json` is committed and matches
`package.json`. `npm ci` installs exactly those versions and fails if the two files disagree.
The build needs the development dependencies (TypeScript). `NODE_ENV=production` is set by hand in
**Environment**, so it also applies to the build, and `npm ci` alone would leave them out: keep
`--include=dev`.

**Migrations run during the build** (`npm run db:deploy`, that is `prisma migrate deploy`),
while the previous version is still serving. So:

- `db:deploy` stays **last** in the build command: a failed build then never changes the database.
- The old code runs for a moment on the new tables. A migration must only **add** things (new
  tables, optional columns). Remove or rename in a later deploy, once no running code uses it.
- If the start-up fails after the build, the migration is already applied.
- Read every new migration before pushing to `main`: the push applies it to production.

Variables (table in (g)): `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL`,
`TRUST_PROXY`, `EMAIL_PROVIDER`, `EMAIL_FROM`, `RESEND_API_KEY` (or `BREVO_API_KEY`), `AI_SERVICE_URL`,
`AI_SERVICE_TOKEN`, optional `GOOGLE_CLIENT_ID`.

- `AI_SERVICE_URL=https://<ai-service>.onrender.com` (no port, no trailing path).
- `PORT` is set by Render; the server reads it.
- With missing or development values the server **refuses to start** and the deploy log lists
  each problem by variable name (never the value). Fix them and redeploy.
- A successful start logs one line such as
  `Features: Google sign-in on; email resend-api; AI service reachable, token accepted, mode heuristic; trust proxy 4; proxy secret on; two-factor on; IP debug off.`
- SIGTERM (redeploys) lets requests in flight finish for up to 10 seconds, then disconnects
  from the database and exits.

### Free instances fall asleep

Both services are on Render's free plan. A free web service stops after 15 minutes without traffic
and needs about a minute to start again:

- **Backend asleep:** the first visit is slow or fails, and the hourly reminder and cleanup jobs
  don't run while it sleeps.
- **AI service asleep:** the backend waits 12 seconds at most, so the first "Structure with AI"
  usually shows the backend's basic rules ("took too long to answer"). Trying again a minute later works.

## (e) Vercel: frontend

1. **Add New → Project**, import the repository.
2. **Root Directory:** `frontend`. Framework: Next.js (detected). Node.js: 22 (from
   `engines` in `frontend/package.json`; check it in the project settings).
3. Environment variables (Production, and Preview if you use previews):

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_API_URL` | `/api` |
   | `API_PROXY_TARGET` | `https://<backend>.onrender.com` (no trailing slash, no `/api`) |
   | `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | your Google client ID (optional) |

   `API_PROXY_TARGET` and the `NEXT_PUBLIC_` values are read **when the app is built**: they must
   be set before the build, and changing them needs a **redeploy**.
4. Deploy. Set the production address (`https://app.notespark.site`) as the backend's
   `FRONTEND_URL` on Render (exactly, `https://`, no trailing slash), then redeploy the backend.
5. Preview deployments get other domains. API calls still work through the rewrite, but email
   links always point to `FRONTEND_URL` (production).

## (f) Google sign-in (optional)

Google Cloud Console → **APIs & Services → Credentials →** your OAuth 2.0 Web client:

- **Authorized JavaScript origins:** add `https://app.notespark.site` (and keep
  `http://localhost:5173` for development; the local stack currently reports it as missing).
- No redirect URI is needed (the button uses Google Identity Services in the page).
- The same client ID goes to the backend (`GOOGLE_CLIENT_ID`) and the frontend
  (`NEXT_PUBLIC_GOOGLE_CLIENT_ID`). Changes can take a few minutes to apply.

## (g) Variables

### Backend (Render service `backend`)

| Name | Required in production | Example (no real secret) | Used for |
| --- | --- | --- | --- |
| `NODE_ENV` | yes | `production` | Secure cookie, production checks |
| `PORT` | set by Render | `10000` | Listening port |
| `DATABASE_URL` | yes | `postgresql://u:***@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require&connection_limit=5` | Prisma |
| `JWT_SECRET` | yes, ≥ 32 characters | output of `openssl rand -hex 32` | Session tokens |
| `FRONTEND_URL` | yes, `https://` | `https://app.notespark.site` | CORS, links in emails |
| `TRUST_PROXY` | yes (a number) | `4` (see (h)) | Client address for rate limits |
| `PROXY_SECRET` | recommended, ≥ 32 characters | output of `openssl rand -hex 32` | Same value as on Vercel; refuses requests that skip the website (see (h)) |
| `TWO_FACTOR_KEY` | for two-factor, exactly 64 hex characters | output of `openssl rand -hex 32` | Encrypts authenticator secrets (`backend/TWO_FACTOR.md`). Set it **before** the first deploy with two-factor, a different one than locally, save it in the password manager, and never change it: app codes of every account would stop working |
| `ENABLE_IP_DEBUG` | no (off) | `true` briefly | `GET /api/health/client-ip` |
| `EMAIL_PROVIDER` | no (`smtp`) | `resend-api` (or `brevo-api`) | Email transport |
| `EMAIL_FROM` | yes | `NoteSpark <noreply@mail.example.com>` | Sender (verified domain or sender) |
| `RESEND_API_KEY` | with `resend-api` | `re_***` | Resend HTTP API |
| `BREVO_API_KEY` | with `brevo-api` | `xkeysib-***` | Brevo HTTP API |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | with `smtp` | `smtp.resend.com` / `465` / `resend` / API key | SMTP (587 requires STARTTLS in production, 465 is TLS) |
| `AI_SERVICE_URL` | no (AI off without it) | `https://<ai-service>.onrender.com` | AI service |
| `AI_SERVICE_TOKEN` | with `AI_SERVICE_URL` | same value as the AI service | Bearer token |
| `AI_SERVICE_TIMEOUT_MS` | no (12000) | `12000` | How long the backend waits for the AI service, 1000–18000 ms. Keep the order: AI service model deadline 8 s < backend 12 s < browser 20 s. |
| `GOOGLE_CLIENT_ID` | no | `123-abc.apps.googleusercontent.com` | Google sign-in |

### AI service (Render service `ai-service`)

| Name | Required | Example | Used for |
| --- | --- | --- | --- |
| `AI_SERVICE_ENV` | yes | `production` | Requires the token |
| `AI_SERVICE_TOKEN` | yes | same as the backend | Bearer check |
| `PORT` | set by Render | `10000` | gunicorn port |
| `BIND` | no (leave empty) | | gunicorn address (default `0.0.0.0`) |
| `LLM_PROVIDER` / `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL` / `LLM_TIMEOUT_SECONDS` | no | see (c) | External model (off by default) |

### Frontend (Vercel)

| Name | Required | Example | Used for |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | yes | `/api` | API base in the browser |
| `API_PROXY_TARGET` | yes (at build time) | `https://<backend>.onrender.com` | `/api` rewrite target |
| `PROXY_SECRET` | with the backend's | same value as the backend | Added to `/api` requests on the server (see (h)) |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | no | `123-abc.apps.googleusercontent.com` | Google button |

## (h) Choosing TRUST_PROXY

The rate limiters (login, register, password reset, ...) count per client address. Behind
proxies, Express takes that address from `X-Forwarded-For`, trusting exactly `TRUST_PROXY` hops.
Too low: everyone shares one counter (lockouts). Too high: a client can choose its own address.

**Production uses `TRUST_PROXY=4`**, measured on 2026-12-27: through the site
`X-Forwarded-For` holds 4 addresses (Vercel adds 1, Render's side 3), and 3 when the
`onrender.com` address is called directly. Checked from two networks: the API saw each one's real
address, and forged headers sent through the site were discarded by Vercel. Measure again with the
steps below if the hosting changes (another host, a CDN, a custom domain on Render).

1. On Render (backend): `TRUST_PROXY=0` and `ENABLE_IP_DEBUG=true`. Redeploy.
2. From **two different networks** (for example a laptop on Wi-Fi and a phone on mobile data,
   Wi-Fi off), open `https://app.notespark.site/api/health/client-ip`. Note
   `forwardedForEntries` and `ip`, and your real public address on each network (any "what is my
   IP" page).
3. Set `TRUST_PROXY` to the `forwardedForEntries` you saw (4 in the current setup). Redeploy, open
   the page again from both networks: `ip` must now be **your real public address** on each, and
   differ between them.
4. Check that a forged header changes nothing:
   `curl -H "X-Forwarded-For: 1.2.3.4" https://app.notespark.site/api/health/client-ip` must still
   show your real address, not `1.2.3.4`. If it shows `1.2.3.4`, lower `TRUST_PROXY` by one.
5. Set `ENABLE_IP_DEBUG` back to empty and redeploy. The page must answer 404 again.

### PROXY_SECRET: only the website may call the API

Render keeps a forged `X-Forwarded-For` entry when it is called directly, so someone who knows the
`onrender.com` address could choose their own address and get around the per-address limits.
`PROXY_SECRET` closes that: the website adds it to every `/api` request (on Vercel's servers, never
in the browser) and the backend answers 403 `PROXY_REQUIRED` without it. `/api/health`, including
`/ready` and `/ai`, stays open for Render and uptime monitors.

Set it in this order, or the site stops working in between:

1. Deploy the code on both sides. Nothing changes while the variable is empty.
2. Vercel: `PROXY_SECRET` = output of `openssl rand -hex 32` (Production, marked Sensitive, **never**
   a `NEXT_PUBLIC_` name). Redeploy.
3. Render (backend): the same value. Redeploy. The `Features:` line shows `proxy secret on`.
4. Check: `https://app.notespark.site/api/auth/me` while logged out → 401;
   `https://<backend>.onrender.com/api/auth/me` → 403; `/api/health` → 200 on both.

If the site answers 403 everywhere, the two values differ or Vercel was not redeployed: delete the
variable on Render to turn the check off. To change the secret, delete it on Render, change it on
Vercel and redeploy, then set the new value on Render.

Locally (Docker Compose) `TRUST_PROXY=0`: the Next.js dev server does not add the client address.

## (i) After deploying: checklist

- [ ] `https://<backend>.onrender.com/api/health` → `{"status":"ok"}`; `/api/health/ready` → 200.
- [ ] Backend deploy log: the `Features:` line (email `resend-api`, AI service `reachable, token accepted`).
- [ ] `https://<backend>.onrender.com/api/health/ai` → `configured`, `reachable` and `authOk` all `true`.
- [ ] `https://app.notespark.site` shows the login screen; no errors in the browser console.
- [ ] Register with a real address you can read; the verification email arrives (check spam);
      its link opens `https://app.notespark.site/verify-email?...` and verifies.
- [ ] Log in. In the browser's developer tools the `notespark_session` cookie belongs to the
      Vercel domain, is `HttpOnly`, `Secure`, `SameSite=Lax`. Reload: still logged in.
- [ ] Create a note, tag it, run "Structure with AI" (preview, then apply).
- [ ] Create a task with a due date; it shows on the calendar and the dashboard.
- [ ] Create a team workspace, invite a second address; the invitation email arrives and its
      link opens the invitation; accept it as a new user.
- [ ] Forgot password: the email arrives, the reset link works.
- [ ] Switch the language to Arabic: right to left, Arabic font.
- [ ] Rate limits per network: (h) done, `ENABLE_IP_DEBUG` off again.
- [ ] Log out; the cookie is gone.

## (j) Rollback and troubleshooting

**Rollback.** Render: the service → Rollback next to a previous deploy. Vercel:
Deployments → a previous deployment → Promote to production. Database migrations only go
forward: a rollback of the code keeps the newer tables, which older code ignores as long as a
migration only added things. Before a risky migration, create a Neon branch (a copy of the
database) or check Neon's restore window (**to verify** for the free plan).

| Problem | Likely cause and fix |
| --- | --- |
| Backend never becomes healthy | Deploy log: the list of refused settings (fix each variable). If it is healthy but nothing loads, open `/api/health/ready`: `DATABASE_URL` wrong, `sslmode=require` missing, Neon suspended and slow to wake (retry). |
| Build fails at `db:deploy` | Wrong `DATABASE_URL`, a pooled (`-pooler`) URL, or a migration that conflicts with existing data. The previous version keeps running. Fix and redeploy; never edit the `_prisma_migrations` table by hand. |
| 401 right after a successful login | The browser is calling the Render URL directly: `NEXT_PUBLIC_API_URL` must be `/api`. Or `API_PROXY_TARGET` was missing at build time: set it and redeploy Vercel. |
| CORS error in the console | Same cause: calls must go to `/api` on the Vercel domain. (`FRONTEND_URL` must also be the exact Vercel domain.) |
| Cookie not kept / logged out on reload | `NODE_ENV` is not `production` on Render, or the site is opened over `http://`. |
| Emails not arriving | Log line `... email could not be sent: EmailSendError`: the API key wrong, `EMAIL_FROM` not on the verified domain (Resend) or not the verified sender (Brevo), or a limit reached (provider's email log). No error but nothing received: spam folder, see (b) "If emails land in spam". With `smtp`: outbound SMTP blocked by the plan, use `resend-api`. |
| Links in emails point to the wrong site | `FRONTEND_URL` on Render. |
| AI preview says "Basic automatic structure (...)" | See "AI troubleshooting" below. |
| Everyone gets "Too many attempts" | `TRUST_PROXY` too low (all clients share one address): see (h). |
| Google button error "origin is not allowed" | (f): add the Vercel domain to the authorized JavaScript origins. |

### AI troubleshooting

Start with `https://<backend>.onrender.com/api/health/ai` (no login), then the backend log
line `ai_service_call_failed` (one per failed call, with `reason`, `status` or `code`, and
`target` = host:port; never the token or the note). The preview banner names the same reason.

| Symptom (banner / `/api/health/ai` / log) | Likely cause | Fix |
| --- | --- | --- |
| "AI service is not configured" / `configured:false` / `reason":"not_configured"` | `AI_SERVICE_URL` missing on the backend. | Set it on the `backend` service: `https://<ai-service>.onrender.com`; redeploy. |
| "AI service is unreachable" / `reachable:false` / `reason":"unreachable","code":"ENOTFOUND"` (or `EAI_AGAIN`) | The address in `AI_SERVICE_URL` is wrong, or the service was renamed or deleted. | Copy the public address from the AI service's Render account (`https://`, no port). An `.internal` or private name never works: the two services are on different accounts. |
| Same, with `code":"ECONNREFUSED"` (or `ECONNRESET`, `ETIMEDOUT`) | The AI service crashed or is restarting. | Its Render log must show gunicorn `Listening at:`. Redeploy `ai-service`. |
| "AI service rejected the token" / `authOk:false` / `reason":"unauthorized","status":401` | `AI_SERVICE_TOKEN` differs between the two services (a typo, extra quotes, an old value after a rotation). | Set the same value in both Render accounts; redeploy both. `/api/health/ai` then shows `authOk:true`. |
| `authOk:null` while `reachable:true` | The AI service is older than its `/api/v1/auth-check` endpoint. | Redeploy `ai-service` from the current `main`. |
| "AI service took too long to answer" / `reason":"timeout"` | A sleeping free instance (about a minute to start, see (d)), an overloaded AI service, or a slow model call. | Retry after a minute; check the `ai-service` metrics. `AI_SERVICE_TIMEOUT_MS` (backend, default 12000, at most 18000) must stay above `LLM_TIMEOUT_SECONDS` (AI service, at most 10 s). |
| "AI service returned an error" / `reason":"bad_response","status":5xx` | The AI service crashed on this request (its log has the error type). | `ai-service` log; redeploy. A 413 means a note bigger than the AI service accepts. |
| "AI service sent an invalid answer" / `reason":"invalid_payload"` | `AI_SERVICE_URL` points to something else (another service, a proxy page), or the two services run versions that do not match. | Check the URL; deploy both from the same commit. |
| "the AI model was not available" | The AI service is fine; the external model failed and its rules answered. | (c) step 6. |
| "no AI model is configured" | Expected without (c): the AI service's own rules. | Nothing, or (c). |

The AI service is reachable from the internet, so its token is its only protection. `/health` has
no token check, so "reachable" alone does not prove the token: use `authOk`. `/api/health/ready`
never depends on the AI service.

## (k) Never commit

- Any `.env` file (only the `.env.example` files are tracked).
- `DATABASE_URL` (contains the database password), `JWT_SECRET`, `PROXY_SECRET`, `TWO_FACTOR_KEY`, `AI_SERVICE_TOKEN`,
  `RESEND_API_KEY`, `BREVO_API_KEY`, `SMTP_PASS`, `LLM_API_KEY`, `POSTGRES_PASSWORD`.
- Exports of production data, Neon connection strings, screenshots of variables pages.

These live only in the Render (both accounts) and Vercel environment pages and your password manager. If one
leaks: rotate it at the provider, update the variable, redeploy (a new `JWT_SECRET` logs everyone
out; a new `TWO_FACTOR_KEY` stops app codes, so people need a recovery code or the 7-day reset).

## Local checks before deploying

- CI (`.github/workflows/ci.yml`) runs the backend tests against a fresh PostgreSQL, the
  frontend type check, tests and build, and the AI service tests, on every push to `main`.
- Production images locally:
  ```sh
  docker build -f backend/Dockerfile.prod -t notespark-backend backend
  docker build -t notespark-ai ai-service
  ```
