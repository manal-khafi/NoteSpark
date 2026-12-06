# Deploying NoteSpark

Neon (PostgreSQL) + Railway (Express backend and Flask AI service) + Vercel (Next.js frontend).
Follow the steps in order. Anything marked **to verify** could not be checked from this
repository: confirm it in the provider's current documentation or dashboard.

```
browser ── https://<app>.vercel.app ──► Vercel (Next.js)
                     /api/* rewrite ──► Railway: backend (public URL) ──► Neon (PostgreSQL, SSL)
                                                   │
                                                   └── private network ──► Railway: ai-service (no public URL)
                                                   └── HTTPS ──► Resend or Brevo (email)
```

The browser only talks to the Vercel domain. `/api/*` is forwarded by Next.js to the backend
(`frontend/next.config.ts`), so the session cookie is first-party and `SameSite=Lax` works.

Keep a private note of every value you create below (a password manager, not the repository).

---

## (a) Neon: project and database

1. Create a Neon account and a project (choose the region closest to the Railway region you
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

Railway may block outbound SMTP on lower plans (**to verify** for your plan), so the backend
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
   region closest to Railway's (**to verify** which regions are offered).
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
6. Railway, service `backend`:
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

**SMTP instead of the HTTP API** (only if outbound SMTP is allowed on your Railway plan):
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
4. Railway: `EMAIL_PROVIDER=brevo-api`, `BREVO_API_KEY`, and `EMAIL_FROM=NoteSpark <the-verified-address>`
   (exactly the verified sender).
5. Free plan limit: about 300 emails per day (**to verify** on Brevo's pricing page).

### Testing a real send from the deployed backend

There is no test-email endpoint; use the app's own flows with an address you can read.

1. After the deploy, the backend log shows `Features: ... email resend-api; ...`.
2. Open `https://<app>.vercel.app`, **Forgot password**, and enter the address of an account you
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

Without it the AI service uses its own rules (offline, nothing leaves the server). This is the
recommended setup for the course demo. If you turn an external model on, **use only synthetic
(made-up) notes**: free tiers may keep or use what you send (read each provider's terms).

The service speaks the OpenAI-compatible API (`LLM_PROVIDER=openai_compatible`,
`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`). Options with a free tier at the time of writing
(**to verify** each: free tier, base URL, model name, data use):

| Provider | `LLM_BASE_URL` | Notes |
| --- | --- | --- |
| Groq | `https://api.groq.com/openai/v1` | Free tier with rate limits; pick a current model from its list. |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai/` | Free tier; Google may use free-tier data to improve its products. |
| OpenRouter | `https://openrouter.ai/api/v1` | Some models marked `:free`; small daily limits. |
| Mistral | `https://api.mistral.ai/v1` | Free "experiment" plan (**to verify**). |

The in-app notice appears before any note is sent; the backend's `GET /api/ai/status` reports
`external` only when a key is set.

## (d) Railway: backend and ai-service

Create a Railway project and connect the GitHub repository. Add **two services from the same
repository**.

### Service `ai-service` (create it first; the name matters for the private address)

| Setting | Value |
| --- | --- |
| Service name | `ai-service` |
| Root directory | `ai-service` |
| Builder | Dockerfile (`ai-service/Dockerfile`, found automatically in the root directory) |
| Public networking | **none** (do not generate a domain) |
| Healthcheck path | `/health` |
| Replicas | 1 |

Variables:

| Name | Value |
| --- | --- |
| `AI_SERVICE_ENV` | `production` (the service refuses to start without a token) |
| `AI_SERVICE_TOKEN` | a long random value, e.g. `openssl rand -hex 32`; the same value goes to the backend |
| `PORT` | `5000` (fixed, so the backend's internal URL is stable) |
| `BIND` | `[::]` (Railway's private network may be IPv6-only, **to verify**; `[::]` also accepts IPv4, checked) |
| `LLM_*` | only if you chose (c) |

The production image installs `requirements.txt` only (no test tools) and runs gunicorn as a
non-root user; SIGTERM stops it cleanly.

### Service `backend`

| Setting | Value |
| --- | --- |
| Service name | `backend` |
| Root directory | `backend` |
| Dockerfile path | `Dockerfile.prod` (set the service variable `RAILWAY_DOCKERFILE_PATH=Dockerfile.prod`, or the Dockerfile path in the build settings, **to verify** where your dashboard shows it; `Dockerfile` is the local development image and must not be used) |
| Pre-deploy command | `npm run db:deploy` (runs `prisma migrate deploy` with the new image before it goes live) |
| Healthcheck path | `/api/health/ready` (answers 200 only when the database answers) |
| Public networking | Generate a domain (`https://<backend>.up.railway.app`): Vercel's rewrite needs it |
| Replicas | **1**. The rate limiters are in memory (each replica would count separately) and the cleanup and reminder jobs run in every instance. |
| Restart policy | On failure |

Variables (table in (g)): `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL`,
`TRUST_PROXY`, `EMAIL_PROVIDER`, `EMAIL_FROM`, `RESEND_API_KEY` (or `BREVO_API_KEY`), `AI_SERVICE_URL`,
`AI_SERVICE_TOKEN`, optional `GOOGLE_CLIENT_ID`.

- `AI_SERVICE_URL=http://ai-service.railway.internal:5000` (private network: `<service name>.railway.internal`, plain HTTP inside Railway).
- `PORT` is set by Railway; the server reads it.
- With missing or development values the server **refuses to start** and the deploy log lists
  each problem by variable name (never the value). Fix them and redeploy.
- A successful start logs one line such as
  `Features: Google sign-in on; email resend-api; AI service reachable; trust proxy 2; IP debug off.`
- SIGTERM (redeploys) lets requests in flight finish for up to 10 seconds, then disconnects
  from the database and exits.

Deploy `ai-service` first, then `backend`. The first backend deploy creates every table
(pre-deploy migration).

## (e) Vercel: frontend

1. **Add New → Project**, import the repository.
2. **Root Directory:** `frontend`. Framework: Next.js (detected). Node.js: 22 (from
   `engines` in `frontend/package.json`; check it in the project settings).
3. Environment variables (Production, and Preview if you use previews):

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_API_URL` | `/api` |
   | `API_PROXY_TARGET` | `https://<backend>.up.railway.app` (no trailing slash, no `/api`) |
   | `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | your Google client ID (optional) |

   `API_PROXY_TARGET` and the `NEXT_PUBLIC_` values are read **when the app is built**: they must
   be set before the build, and changing them needs a **redeploy**.
4. Deploy. Note the production domain (`https://<app>.vercel.app`) and set it as the backend's
   `FRONTEND_URL` on Railway (exactly, `https://`, no trailing slash), then redeploy the backend.
5. Preview deployments get other domains. API calls still work through the rewrite, but email
   links always point to `FRONTEND_URL` (production).

## (f) Google sign-in (optional)

Google Cloud Console → **APIs & Services → Credentials →** your OAuth 2.0 Web client:

- **Authorized JavaScript origins:** add `https://<app>.vercel.app` (and keep
  `http://localhost:5173` for development; the local stack currently reports it as missing).
- No redirect URI is needed (the button uses Google Identity Services in the page).
- The same client ID goes to the backend (`GOOGLE_CLIENT_ID`) and the frontend
  (`NEXT_PUBLIC_GOOGLE_CLIENT_ID`). Changes can take a few minutes to apply.

## (g) Variables

### Backend (Railway service `backend`)

| Name | Required in production | Example (no real secret) | Used for |
| --- | --- | --- | --- |
| `NODE_ENV` | yes | `production` | Secure cookie, production checks |
| `PORT` | set by Railway | `4000` | Listening port |
| `DATABASE_URL` | yes | `postgresql://u:***@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require&connection_limit=5` | Prisma |
| `JWT_SECRET` | yes, ≥ 32 characters | output of `openssl rand -hex 32` | Session tokens |
| `FRONTEND_URL` | yes, `https://` | `https://notespark.vercel.app` | CORS, links in emails |
| `TRUST_PROXY` | yes (a number) | `2` (see (h)) | Client address for rate limits |
| `ENABLE_IP_DEBUG` | no (off) | `true` briefly | `GET /api/health/client-ip` |
| `EMAIL_PROVIDER` | no (`smtp`) | `resend-api` (or `brevo-api`) | Email transport |
| `EMAIL_FROM` | yes | `NoteSpark <noreply@mail.example.com>` | Sender (verified domain or sender) |
| `RESEND_API_KEY` | with `resend-api` | `re_***` | Resend HTTP API |
| `BREVO_API_KEY` | with `brevo-api` | `xkeysib-***` | Brevo HTTP API |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | with `smtp` | `smtp.resend.com` / `465` / `resend` / API key | SMTP (587 requires STARTTLS in production, 465 is TLS) |
| `AI_SERVICE_URL` | no (AI off without it) | `http://ai-service.railway.internal:5000` | AI service |
| `AI_SERVICE_TOKEN` | with `AI_SERVICE_URL` | same value as the AI service | Bearer token |
| `AI_SERVICE_TIMEOUT_MS` | no (8000) | `8000` | AI call timeout |
| `GOOGLE_CLIENT_ID` | no | `123-abc.apps.googleusercontent.com` | Google sign-in |

### AI service (Railway service `ai-service`)

| Name | Required | Example | Used for |
| --- | --- | --- | --- |
| `AI_SERVICE_ENV` | yes | `production` | Requires the token |
| `AI_SERVICE_TOKEN` | yes | same as the backend | Bearer check |
| `PORT` | recommended | `5000` | gunicorn port |
| `BIND` | recommended on Railway | `[::]` | gunicorn address (default `0.0.0.0`) |
| `LLM_PROVIDER` / `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL` / `LLM_TIMEOUT_SECONDS` | no | see (c) | External model (off by default) |

### Frontend (Vercel)

| Name | Required | Example | Used for |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | yes | `/api` | API base in the browser |
| `API_PROXY_TARGET` | yes (at build time) | `https://notespark-backend.up.railway.app` | `/api` rewrite target |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | no | `123-abc.apps.googleusercontent.com` | Google button |

## (h) Choosing TRUST_PROXY

The rate limiters (login, register, password reset, ...) count per client address. Behind
proxies, Express takes that address from `X-Forwarded-For`, trusting exactly `TRUST_PROXY` hops.
Too low: everyone shares one counter (lockouts). Too high: a client can choose its own address.

1. On Railway (backend): `TRUST_PROXY=0` and `ENABLE_IP_DEBUG=true`. Redeploy.
2. From **two different networks** (for example a laptop on Wi-Fi and a phone on mobile data,
   Wi-Fi off), open `https://<app>.vercel.app/api/health/client-ip`. Note
   `forwardedForEntries` and `ip`, and your real public address on each network (any "what is my
   IP" page).
3. Set `TRUST_PROXY` to the `forwardedForEntries` you saw (expected: `2`, Vercel adds your
   address and Railway adds Vercel's; **to verify**). Redeploy, open the page again from both
   networks: `ip` must now be **your real public address** on each, and differ between them.
4. Check that a forged header changes nothing:
   `curl -H "X-Forwarded-For: 1.2.3.4" https://<app>.vercel.app/api/health/client-ip` must still
   show your real address, not `1.2.3.4`. If it shows `1.2.3.4`, lower `TRUST_PROXY` by one.
5. Set `ENABLE_IP_DEBUG` back to empty and redeploy. The page must answer 404 again.

Remaining limitation: someone calling the Railway URL directly (not through Vercel) can add
hops of their own. Keep the Railway URL out of public pages; a shared secret between Vercel and
the backend would need code (follow-up).

Locally (Docker Compose) `TRUST_PROXY=0`: the Next.js dev server does not add the client address.

## (i) After deploying: checklist

- [ ] `https://<backend>.up.railway.app/api/health` → `{"status":"ok"}`; `/api/health/ready` → 200.
- [ ] Backend deploy log: the `Features:` line (email `resend-api`, AI service `reachable`).
- [ ] `https://<app>.vercel.app` shows the login screen; no errors in the browser console.
- [ ] Register with a real address you can read; the verification email arrives (check spam);
      its link opens `https://<app>.vercel.app/verify-email?...` and verifies.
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

**Rollback.** Railway: Deployments → a previous successful deployment → Redeploy. Vercel:
Deployments → a previous deployment → Promote to production. Database migrations only go
forward: a rollback of the code keeps the newer tables, which older code ignores as long as a
migration only added things. Before a risky migration, create a Neon branch (a copy of the
database) or check Neon's restore window (**to verify** for the free plan).

| Problem | Likely cause and fix |
| --- | --- |
| Backend never becomes healthy | Deploy log: the list of refused settings (fix each variable), or `/api/health/ready` failing: `DATABASE_URL` wrong, `sslmode=require` missing, Neon suspended and slow to wake (retry). |
| Pre-deploy migration fails | Wrong `DATABASE_URL`, a pooled (`-pooler`) URL, or a migration that conflicts with existing data. The previous deployment keeps running. Fix and redeploy; never edit the `_prisma_migrations` table by hand. |
| 401 right after a successful login | The browser is calling the Railway URL directly: `NEXT_PUBLIC_API_URL` must be `/api`. Or `API_PROXY_TARGET` was missing at build time: set it and redeploy Vercel. |
| CORS error in the console | Same cause: calls must go to `/api` on the Vercel domain. (`FRONTEND_URL` must also be the exact Vercel domain.) |
| Cookie not kept / logged out on reload | `NODE_ENV` is not `production` on Railway, or the site is opened over `http://`. |
| Emails not arriving | Log line `... email could not be sent: EmailSendError`: the API key wrong, `EMAIL_FROM` not on the verified domain (Resend) or not the verified sender (Brevo), or a limit reached (provider's email log). No error but nothing received: spam folder, see (b) "If emails land in spam". With `smtp`: outbound SMTP blocked by the plan, use `resend-api`. |
| Links in emails point to the wrong site | `FRONTEND_URL` on Railway. |
| AI always "local" or falls back | `Features:` line says `AI service not reachable`: the AI service is not running, `AI_SERVICE_URL` is not `http://ai-service.railway.internal:5000`, `PORT`/`BIND` on the AI service, or the tokens differ (401). |
| Everyone gets "Too many attempts" | `TRUST_PROXY` too low (all clients share one address): see (h). |
| Google button error "origin is not allowed" | (f): add the Vercel domain to the authorized JavaScript origins. |

## (k) Never commit

- Any `.env` file (only the `.env.example` files are tracked).
- `DATABASE_URL` (contains the database password), `JWT_SECRET`, `AI_SERVICE_TOKEN`,
  `RESEND_API_KEY`, `BREVO_API_KEY`, `SMTP_PASS`, `LLM_API_KEY`, `POSTGRES_PASSWORD`.
- Exports of production data, Neon connection strings, screenshots of variables pages.

These live only in the Railway and Vercel variables pages and your password manager. If one
leaks: rotate it at the provider, update the variable, redeploy (a new `JWT_SECRET` logs everyone
out).

## Local checks before deploying

- CI (`.github/workflows/ci.yml`) runs the backend tests against a fresh PostgreSQL, the
  frontend type check, tests and build, and the AI service tests, on every push to `main`.
- Production images locally:
  ```sh
  docker build -f backend/Dockerfile.prod -t notespark-backend backend
  docker build -t notespark-ai ai-service
  ```
