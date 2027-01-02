# NoteSpark

> A bootcamp project.

NoteSpark is a web app for capturing notes from lectures, team meetings and study sessions, and
turning them into something you can act on: bullets, key takeaways and tasks with due dates. It
works for one person (a personal workspace) or a group (team workspaces with members, teams and
invitations). An optional "Structure with AI" step suggests bullets, takeaways and tasks from a
note's rough text. Nothing is saved until the person reviews and applies the suggestions.

The interface is available in English, French and Arabic (right-to-left, with an on-screen Arabic
keyboard).

## Features

- **Accounts:** email and password sign-up with email verification, password reset and change,
  optional Google sign-in, account deactivation and reactivation, a JSON export of
  your data, and permanent account deletion, optional
  two-factor authentication with an authenticator app. The session is a cookie.
- **Workspaces:** a personal workspace, plus team workspaces with admin and member roles, teams
  (lead and member), and email invitations that can be accepted or declined.
- **Notes:** note types (lecture, team meeting, study session, general), raw text, bullets and
  takeaways, private or team visibility, a note date, search across titles, text, bullets, takeaways and tags (accent-insensitive,
  Arabic-aware), and conflict detection
  when two people save the same note.
- **Tags:** personal, colored tags on notes, with optional suggestions you review first.
- **Tasks:** tasks that can link to a note and one of its takeaways, with assignees, due dates,
  optional priorities, a simple checklist, daily, weekly or monthly repeats, open/completed status, a To do / Doing / Done board, and
  hourly reminders for tasks due today or tomorrow.
- **Export a note:** to PDF (the browser's print window) or Word (`docx`, loaded only when used), with
  its bullets, takeaways and the tasks you can see (with their checklists), never its comments. Files are made in the
  browser; nothing is sent or stored (`frontend/src/notes/noteExport.ts`).
- **Note templates:** optional headings for a lecture, a team meeting, a study session or a general
  note, in English, French and Arabic.
- **My day:** overdue tasks, tasks due today, tasks in progress and recent reminders from all your
  workspaces. See [`backend/MY_DAY.md`](backend/MY_DAY.md).
- **Comments:** on notes and tasks, with @mentions of people who can already see them. See
  [`backend/COMMENTS.md`](backend/COMMENTS.md).
- **Structure with AI:** a two-step flow, preview then apply. The suggestions come from an
  external OpenAI-compatible model if one is configured (shown only after the person accepts a
  notice), otherwise from the AI service's built-in rules, or from the backend's own basic rules
  if the AI service can't be reached. See [`backend/AI.md`](backend/AI.md).
- **Calendar:** note dates and task due dates by month, with tasks moved by date.
- **Dashboard:** a summary of activity and tasks for each workspace.
- **Notifications:** in-app notifications (for example, task assigned or due soon). Read ones
  are deleted after 90 days.
- **Activity log:** an audit log of workspace actions, kept for 365 days.
- **Public landing page:** server-rendered at `/` (English), `/fr` and `/ar` (right to left),
  with titles, descriptions, canonical and hreflang links, Open Graph and Twitter previews,
  `robots.txt` and `sitemap.xml`. Account and email-link pages are marked `noindex`.
- **Installable app:** NoteSpark can be installed from Settings → Account (or the browser's own
  menu) and shows a simple offline page without a connection. Notes can't be read or edited
  offline, and nothing private is stored for it.
- **Emails:** verification, welcome, password reset/change and invitation emails in all three
  languages, sent through SMTP, Resend or Brevo.

## Tech stack

| Part | Technology |
| --- | --- |
| Frontend (`frontend/`) | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Axios |
| Backend (`backend/`) | Node.js 22, Express 5, TypeScript, Prisma 6, Zod, JWT (cookie), bcryptjs, Helmet, express-rate-limit, Nodemailer, google-auth-library |
| Database | PostgreSQL 17 (Neon in production) |
| AI service (`ai-service/`) | Python 3.12, Flask 3, Pydantic 2, httpx, gunicorn |
| Tests | Vitest + Supertest (backend), `node --test` (frontend), pytest (AI service) |
| Local tooling | Docker Compose, Mailpit (catches development email) |
| Hosting (per `DEPLOYMENT.md`) | Vercel (frontend), Render (backend and AI service, on two separate accounts), Neon (database), Resend or Brevo (email), Groq (optional AI model) |

How the parts fit together: the browser only talks to the Next.js app. Next.js forwards `/api/*`
to the Express backend (`frontend/next.config.ts`), so the session cookie stays first-party. The
backend owns the database and calls the AI service with a shared token (over the private Docker
network locally, over public HTTPS in production).
The AI service stores nothing.

## Prerequisites

- **Docker** with Docker Compose (the recommended way to run everything locally).
- To run parts outside Docker: **Node.js 22** (see `.nvmrc`; both `package.json` files require
  `>=22`), **Python 3.12** and a **PostgreSQL** server.

## Getting started (Docker Compose)

1. **Create the environment files** from the examples:

   ```sh
   cp .env.example .env                    # used by docker-compose.yml
   cp backend/.env.example backend/.env
   cp frontend/.env.example frontend/.env  # optional
   ```

2. **Fill in the required values:**
   - `.env`: `POSTGRES_PASSWORD` (any value for local use).
   - `backend/.env`: `JWT_SECRET` (a long random string). The API won't start without it.

   Leave everything else empty for local development: email goes to Mailpit and the AI service
   uses its built-in rules, so nothing is sent outside your machine.

3. **Start the stack:**

   ```sh
   docker compose up --build -d
   ```

4. **Apply the database migrations.** The development backend image does not run them on start:

   ```sh
   docker compose exec backend npx prisma migrate deploy
   ```

5. **Open the app:**

   | Service | Address |
   | --- | --- |
   | Frontend (landing page without a session, the app with one) | http://localhost:5173 (also `/fr`, `/ar`) |
   | Backend API | http://localhost:4000/api (health: `/api/health`) |
   | Mailpit inbox (verification emails, etc.) | http://localhost:8025 |
   | PostgreSQL | `localhost:5440` (user `notespark`, database `notespark`) |

   The AI service has no published port. Only the backend reaches it, at
   `http://ai-service:5000`.

Source folders are mounted into the containers, so the backend (`tsx watch`) and the frontend
(`next dev`) reload when you edit files. If changes don't show up, restart the container:
`docker compose restart backend`.

## Running without Docker

**Backend** (needs a PostgreSQL database in `DATABASE_URL`):

```sh
cd backend
npm install
npx prisma generate
npx prisma migrate deploy   # or: npm run db:deploy
npm run dev                 # http://localhost:4000
```

**Frontend:**

```sh
cd frontend
npm install
npm run dev                 # http://localhost:5173, forwards /api to http://localhost:4000
```

**AI service:**

```sh
cd ai-service
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
python app.py               # http://localhost:5000
```

Outside Docker the backend calls the AI service at `http://localhost:5000` by default. Without
Mailpit, set real SMTP values in `backend/.env` or email sending will fail. (The request that
triggered the email still succeeds.)

## Environment variables

Each folder has a commented `.env.example`. Never commit real values.

### Root `.env` (read by `docker-compose.yml`)

| Variable | Purpose |
| --- | --- |
| `POSTGRES_PASSWORD` | Password for the `db` container and the backend's database URL. Required. |
| `TRUST_PROXY` | Proxy hop count passed to the backend (default `0`). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Override the Mailpit email defaults. |
| `AI_SERVICE_TOKEN` | Shared secret between the backend and the AI service. Empty means no check (development only). |
| `AI_SERVICE_ENV` | `development` (default) or `production`. In production the AI service won't start without a token. |
| `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` | External OpenAI-compatible model. Off unless all four are set. |
| `LLM_TIMEOUT_SECONDS`, `LLM_MAX_TOKENS`, `LLM_REASONING_EFFORT` | Model deadline, token cap and reasoning effort. |

### `backend/.env`

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | `development` (default) or `production`. Production refuses to start with missing or unsafe settings. |
| `PORT` | Port to listen on (default `4000`). |
| `FRONTEND_URL` | The site's public address, used for CORS and email links (default `http://localhost:5173`). |
| `DATABASE_URL` | PostgreSQL connection string. Docker Compose sets it. |
| `JWT_SECRET` | Signs session tokens. Required (at least 32 characters in production). |
| `TRUST_PROXY` | Number of proxies in front of the API, for rate limiting by client IP. |
| `PROXY_SECRET` | Shared with the frontend. When set, only requests that came through the website are answered (`/api/health` stays open). |
| `ENABLE_IP_DEBUG` | `true` enables `GET /api/health/client-ip` while you choose `TRUST_PROXY`. |
| `GOOGLE_CLIENT_ID` | Enables Google sign-in. Optional. |
| `EMAIL_PROVIDER` | `smtp` (default), `resend-api` or `brevo-api`. |
| `EMAIL_FROM` | Sender address. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | SMTP settings (`EMAIL_PROVIDER=smtp`). |
| `RESEND_API_KEY` / `BREVO_API_KEY` | API key for the selected HTTP email provider. |
| `AI_SERVICE_URL` | AI service address (default `http://localhost:5000`; Compose sets it). |
| `AI_SERVICE_TOKEN` | Shared secret sent to the AI service. |
| `AI_SERVICE_TIMEOUT_MS` | How long to wait for the AI service before the backend's fallback (default 12000). |

### `frontend/.env`

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | Where the browser sends API calls (default `/api`). |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Shows the Google sign-in button. Optional. This value is public. |
| `API_PROXY_TARGET` | Backend that `/api` is forwarded to (default `http://localhost:4000`). |
| `PROXY_SECRET` | Same value as the backend's, added to forwarded API requests on the server. Never public. |
| `SITE_URL` | Public address for canonical URLs, hreflang, Open Graph, robots.txt and the sitemap (default `https://app.notespark.site`). Read at build time. |

### `ai-service/.env` (only when running the service alone)

`PORT`, `BIND` (listen address for the Docker image), `AI_SERVICE_ENV`, `AI_SERVICE_TOKEN` and
the `LLM_*` variables, as described above.

## Scripts and commands

### Backend (`backend/`)

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the API with live reload (`tsx watch`). |
| `npm run build` | Compiles TypeScript to `dist/`. |
| `npm start` | Runs the compiled API (`node dist/server.js`). |
| `npm test` | Runs the Vitest suite. |
| `npm run typecheck` | Type-checks the source and the tests. |
| `npm run migration:new -- add_something` | Writes the SQL for changes in `schema.prisma` to a new migration that sorts after all the others, without applying it (local database only). Use it instead of `prisma migrate dev`: a migration named by hand or dated before the last one would run too early on a new database, and `tests/migrationOrder.test.ts` fails. |
| `npm run db:deploy` | Applies Prisma migrations (`prisma migrate deploy`). |
| `npm run emails:preview` | Renders every email template in every language to `backend/email-previews/` (sends nothing). |

### Frontend (`frontend/`)

| Command | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server on port 5173. |
| `npm run build` | Production build. |
| `npm start` | Serves the production build on port 5173. |
| `npm test` | Runs the unit tests with `node --test` (Node 22 strips the TypeScript types). |
| `npm run typecheck` | Type-checks the app. |
| `npm run format` | Formats the code with oxfmt. |

### AI service (`ai-service/`)

| Command | What it does |
| --- | --- |
| `python app.py` | Development server on port 5000. |
| `python -m pytest -q` | Runs the tests. The external model is always mocked. |

## Testing

```sh
# Backend: needs a migrated PostgreSQL database in DATABASE_URL and a JWT_SECRET
cd backend && npm run typecheck && npx vitest run --maxWorkers=2

# Frontend
cd frontend && npm run typecheck && npm test && npm run build

# AI service
cd ai-service && python -m pytest -q
```

In Docker:

```sh
docker compose exec backend npx vitest run --maxWorkers=2
docker compose exec -T ai-service python -m pytest -q
```

> **Note:** the backend tests write to the database in `DATABASE_URL`. Under Docker Compose this
> is your local development database. The tests mock email and stub every call to the AI
> service. `--maxWorkers=2` avoids timeouts on a busy machine.

CI (`.github/workflows/ci.yml`) runs these three jobs on every push and pull request to `main`,
with the backend tests running against a fresh PostgreSQL database.

## Deployment

The production setup is Neon (PostgreSQL), Render (backend and AI service, on two separate
accounts, so they talk over public HTTPS with a shared token) and Vercel (frontend), with Resend
for email (Brevo also works). Step-by-step instructions are in:

- [`DEPLOYMENT.md`](DEPLOYMENT.md): every service, variable, `TRUST_PROXY`, a post-deploy
  checklist, rollback and troubleshooting.

Production images:

```sh
docker build -f backend/Dockerfile.prod -t notespark-backend backend
docker build -t notespark-ai ai-service
```

Render builds the backend with `npm ci --include=dev`, `prisma generate`, `npm run build` and
`npm run db:deploy`, so **a push to `main` applies new migrations to the production database**.
The production images above don't run migrations. The frontend has no production Dockerfile
because Vercel builds it.

## Folder structure

```
.
├── backend/                 Express API (TypeScript)
│   ├── prisma/              Database schema and migrations
│   ├── src/
│   │   ├── config/          Environment parsing and production start-up checks
│   │   ├── routes/          Express routers, one per resource (mounted in app.ts)
│   │   ├── controllers/     HTTP handlers
│   │   ├── services/        Business logic and database access
│   │   ├── policies/        Access rules (who can read or edit what)
│   │   ├── middlewares/     Auth, access, validation, rate limiting, errors
│   │   ├── validators/      Zod request schemas
│   │   ├── templates/       Email layouts and texts (en, fr, ar)
│   │   ├── types/, utils/, lib/   Shared types, helpers, Prisma and Google clients
│   │   ├── app.ts           Express app and route mounting
│   │   └── server.ts        Entry point: checks, background jobs, graceful shutdown
│   ├── scripts/             previewEmails.ts
│   ├── tests/               Vitest + Supertest tests
│   └── *.md                 Module notes (see below)
├── frontend/                Next.js app
│   └── src/
│       ├── app/             App Router: (app) = the app and its entry routes, (site)/[lang] = landing pages
│       ├── site/            Landing page components, texts (en, fr, ar), SEO helpers
│       ├── appRoutes.ts, address.ts   Screen addresses and the browser history
│       ├── proxy.ts         Chooses landing page or app at / (session cookie)
│       ├── notes/, tasks/, calendar/, dashboard/   Feature screens
│       ├── components/      Shared UI components
│       ├── services/        API calls (one Axios instance in api.ts)
│       ├── locales/         en.json, fr.json, ar.json
│       ├── types/           Types shared with the API responses
│       └── App.tsx, Root.tsx   The main app shell (rendered client-side only)
├── ai-service/              Flask service for "Structure with AI"
│   ├── services/            Heuristic rules, LLM provider, structurer
│   ├── tests/               pytest tests
│   ├── app.py, config.py, schemas.py
├── .github/workflows/ci.yml CI: tests for all three parts
├── docker-compose.yml       Local stack: db, backend, ai-service, mailpit, frontend
└── DEPLOYMENT.md            Production deployment guide
```

### Further documentation

The backend folder has a design note for each module: [`ACCESS_RULES.md`](backend/ACCESS_RULES.md),
[`AI.md`](backend/AI.md), [`NOTES.md`](backend/NOTES.md), [`TASKS.md`](backend/TASKS.md),
[`TAGS.md`](backend/TAGS.md), [`CALENDAR.md`](backend/CALENDAR.md),
[`DASHBOARD.md`](backend/DASHBOARD.md), [`NOTIFICATIONS.md`](backend/NOTIFICATIONS.md),
[`AUDIT_LOG.md`](backend/AUDIT_LOG.md). The frontend's conventions are in
[`frontend/AGENTS.md`](frontend/AGENTS.md).

## Known limitations

- **Client-side app:** the whole app is rendered in the browser (`ssr: false`), and `App.tsx` is very
  large (about 3,100 lines). Every screen, note and task has its own address, but list filters, the
  open Settings tab and a task opened from the dashboard or calendar are not part of it.
- **Calendar:** you can't change a note's date after creating it. There are no recurring events,
  no external calendar sync (iCal/CalDAV), no times of day, and no calendar across workspaces
  (`backend/CALENDAR.md`).
- **AI:** only the first 20,000 characters of a note are sent for structuring. The AI status is
  cached for 30 seconds per backend process.
- **Placeholder files:** `frontend/src/hooks/useFeature.ts`, `frontend/src/context/FeatureContext.tsx`
  and `frontend/src/utils/featureUtils.ts` are empty templates.
- **Demo mode:** the frontend still has a client-side demo account whose notes and dashboard
  live in the browser (`App.tsx`), not in the API. It is kept on purpose for now.
- **No seed data:** a fresh database is empty. Register an account through the app and confirm
  it from the Mailpit inbox.
