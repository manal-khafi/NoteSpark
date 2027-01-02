# AI: "Structure with AI"

A note's rough text (`rawContent`) can be turned into bullets, key takeaways and suggested
tasks. Nothing is saved by surprise: the app first shows a **preview**, the person unticks what
they don't want, picks "add" or "replace", and only **Apply** writes anything. `rawContent` is
never changed.

## Pieces

| Piece | Where | Role |
| --- | --- | --- |
| AI service (Python, Flask) | `ai-service/` | Builds suggestions from text: an external model (OpenAI-compatible API) if one is configured and allowed, otherwise its own rules (the heuristic). Saves nothing, knows nothing about users. |
| Backend | `src/services/aiService.ts`, `aiController.ts`, `aiValidator.ts`, `aiTypes.ts`, `routes/aiRoutes.ts`, `routes/noteRoutes.ts` | Access checks, calls the AI service, falls back to its own basic rules, writes the applied suggestions in one transaction. |
| Frontend | `notes/NoteEditor.tsx` ("Structure with AI"), `notes/AiPreviewDialog.tsx` | The notice, the preview dialog, Apply. |

## The flow

1. **Status** (`GET /api/ai/status`): `{ mode: "local" | "external" }`. The backend asks the AI
   service's `/health` (`external: true` when an external model is configured) and keeps the
   answer for 30 seconds. Unreachable: `local`. The client never sees the provider, model, URL
   or key.
2. **Notice** (external mode only): before anything is sent, the editor shows "Your note's title
   and text will be sent to an external AI provider to build suggestions." with Continue and
   Cancel. Continue sends `allowExternal: true`. In local mode there is no notice and
   `allowExternal` is false.
3. **Preview** (`POST /api/workspaces/:workspaceId/notes/:noteId/structure`): needs
   `canEditNote` (404 if the caller can't read the note, 403 if they can't edit it). Pending
   edits are saved first by the editor. The backend sends the title, the note type and at most
   the first **20,000 characters** of `rawContent` (`truncated: true` tells the person) to the AI
   service. The answer is validated (Zod) and returned as suggestions; **the note is not
   changed**:
   - `source`: `llm` (the external model), `ai-service-heuristic` (the AI service's rules: no
     model configured, not allowed, or the model failed) or `backend-fallback` (the AI service
     was unreachable, slow, refused the token or answered something invalid: the backend's own
     basic rules built it).
   - `fallbackUsed`: true when the intended path failed (`backend-fallback`, or a configured
     model that failed), with `fallbackReason`, a category safe to show (never a host, status or
     token). For `backend-fallback`: `not_configured` (no `AI_SERVICE_URL` in production),
     `unreachable` (DNS, connection refused or reset), `timeout`, `unauthorized` (401/403: the
     tokens differ), `bad_response` (any other non-2xx) or `invalid_payload` (not JSON, or not
     the expected shape). For `ai-service-heuristic`: `llm_fallback` (the model failed). The
     preview banner names the reason, in English, French and Arabic.
   - The backend's basic rules are used **only** when the AI service did not give a valid
     answer; any answer from the AI service (model or its own rules) is shown as it is.
   - Suggested tasks already on the note (same title, ignoring case and spaces) are left out
     (`skippedDuplicateTasks`); a due date is kept only if that date is written in the note.
   - `noteUpdatedAt` (sent back by Apply) and `linkedTasksByTakeaway` (for the replace warning).
4. **Apply** (`POST .../notes/:noteId/structure/apply`): the kept bullets, takeaways and tasks,
   `mode` (`append` or `replace`), `expectedUpdatedAt` and, in replace mode, `confirmReplace`.
   **One transaction**, all-or-nothing:
   - the note is locked with the same checks as an update (404 / 403 / 409 `NOTE_CONFLICT` if
     it changed since the preview);
   - `append` keeps the current items (and their ids, so task links hold) and adds the new ones
     that aren't there yet; `replace` makes the lists the kept items, but a new item with the
     same text as a current one keeps that one's id (and its links);
   - if takeaways with linked tasks would go and `confirmReplace` isn't true: 409
     `AI_REPLACE_CONFIRMATION_REQUIRED` with `linkedTasks`; the dialog shows the number and a
     required "I understand" box. Confirmed, the links are removed (the tasks stay);
   - each kept task goes through the task service's own rules (`createTaskIn`: note access,
     assignee, the 500 open-task limit, the `TASK_CREATED` audit entry for team notes). The
     first that fails stops everything: its usual error plus `failedTaskIndex`;
   - past 200 bullets or 50 takeaways: 400 `AI_TOO_MANY_ITEMS`.
   After the commit, assignees get `TASK_ASSIGNED` as for any new task.

A failed or timed-out AI call never changes the note: the preview never writes, and Apply only
writes what the person confirmed.

## Headings

A heading is a line of at most four words that ends with a colon and has nothing after it
("Decisions:", "Décisions :", "القرارات:"), from a template or typed. `src/utils/noteHeadings.ts`:

- Headings with nothing under them are left out of the copy that is analysed, whoever analyses it.
  **The note never changes**, and a line with text after the colon ("Decisions: we launch Monday")
  is content and always kept.
- A note with only headings is a 400 `NOTE_EMPTY`: nothing is sent.
- A suggestion that is only a heading of the note is dropped, whoever made it.
- What is under "Questions" is never a task.

The templates are in the app only (`frontend/src/notes/noteTemplates.ts`): nothing is stored about
them. A new heading needs at most four words, without digits or "/".

## Privacy controls: the AI level

Each user (Settings, "AI & privacy") and each team workspace (Workspace settings, admins only) has
an `aiLevel`. Existing and new rows start as `external`.

| Level | Shown as | Effect |
| --- | --- | --- |
| `off` | AI off | No suggestions: the button is hidden and the preview answers 403 `AI_OFF`. |
| `local` | NoteSpark only | NoteSpark's own rules, on NoteSpark's servers. Never an external provider. (Not "on the device": the UI must not suggest that.) |
| `external` | External AI allowed | An external provider may be used, still only after the notice. |

- **The strictest wins** between the caller, the workspace and the note's author
  (`services/aiLevelService.ts`). The author counts because admins can edit team notes.
- **Enforced in the backend**, read right before sending: below `external`, `allowExternal` is
  forced to false whatever the browser sent.
- **Fails closed**: a level that is missing, unknown or can't be read is a 503
  `AI_LEVEL_UNAVAILABLE` and nothing is sent. It never counts as `external`.
- `GET /api/workspaces/:workspaceId/notes/:noteId/ai-level` (people who can edit the note), and
  `GET /api/workspaces/:workspaceId/ai-level` for a note that isn't saved yet:
  `{ level, limitedBy: "you" | "workspace" | "author" | null }`, nothing else. On a tie the author is
  named last. When it is `author`, the level shown is necessarily the author's own.
- Changed with `PATCH /api/users/me` and `PATCH /api/workspaces/:workspaceId` (`aiLevel`).
- Apply still works when AI is off: it only saves suggestions already previewed and calls no AI.
- Someone who can read a team note can duplicate it. The copy is theirs, so their own level applies.
- "Suggest tags" follows the same level and consent (TAGS.md, Suggestions). Its endpoint on the AI
  service, `POST /api/v1/notes/tags`, only ever asks the external model; the built-in rules are in the
  backend.

## Audit and notifications

No new audit action. The note audit actions (`NOTE_CREATED`, `NOTE_VISIBILITY_CHANGED`,
`NOTE_DELETED`) don't fit, and ordinary edits of bullets and takeaways aren't audited either, so
applying suggestions records nothing for the note. Tasks created by Apply follow the task rules:
`TASK_CREATED` for tasks of team notes only (never for private notes) and `TASK_ASSIGNED`
notifications.

## Limits and logs

- Rate limits per user: 15 previews a minute, 30 applies a minute, 60 status checks a minute.
- Content sent to the AI service: at most 20,000 characters (cut at a character, never in the
  middle of one). The AI service itself refuses over 100,000 and bodies over 512 KB.
- Timeouts, in order: the AI service waits at most `LLM_TIMEOUT_SECONDS` (default 8, a **total**
  deadline for the whole model call) then uses its rules; the backend waits `AI_SERVICE_TIMEOUT_MS`
  (default 12,000 ms, at most 18,000) then uses its own fallback; the browser waits 20 s.
- The model writes at most `LLM_MAX_TOKENS` tokens (default 2048). No retries: a failed call falls
  back at once (the person can run it again).
- The AI service logs one startup line with its mode (model and host, never the key) and, on each
  fallback, only a category: `rate_limited` (with Retry-After), `timeout`, `unreachable`,
  `auth_failed`, `not_found`, `too_large`, `http_<status>`, `http_5xx`, `invalid_response`,
  `invalid_json`, `invalid_shape`, `truncated`, `empty`, `error (<type>)`.
- The backend logs **one** JSON line per failed AI service call, for example
  `{"level":"warn","event":"ai_service_call_failed","reason":"unauthorized","status":401,"target":"<ai-service>.onrender.com"}`
  (`code` such as `ECONNREFUSED` or `ENOTFOUND` for `unreachable`). Only the category, the
  status or system code and `host:port`.
- At startup the backend logs `Features: ... AI service <state> ...`, where the state is
  `not configured`, `not reachable`, or `reachable, token accepted|REJECTED|not checked, mode heuristic|llm`.
- Logs hold only the fallback reason or an error type: never titles, content, suggestions,
  tokens or keys (backend and AI service; tested).

## Diagnosis: `GET /api/health/ai`

No login, no sensitive data: `{ "configured": bool, "reachable": bool, "authOk": bool | null, "mode": "heuristic" | "llm" | null }`.
The backend calls the AI service's open `/health` (mode) and its authenticated
`GET /api/v1/auth-check` (the token, without sending any note), 2 s timeout each, answer cached
10 s, 30 requests a minute per IP. `authOk: null` means not checked (unreachable, or an AI service
from before `auth-check`). `mode: "llm"` means a model is configured; a note still goes to it only
after the person accepts the notice. It is **not** part of `/api/health/ready`: the app works
without the AI service (basic fallback), so a broken AI service never stops a deploy. Symptoms
and fixes: DEPLOYMENT.md, "AI troubleshooting".

## Privacy

With no external model configured (the default in every example file), nothing leaves our
servers: the AI service runs inside Docker and uses its own rules. With an external model
(`LLM_PROVIDER=openai_compatible` with `LLM_API_KEY`, `LLM_BASE_URL` and `LLM_MODEL`), the **title and the first 20,000
characters of the note's text** are sent to that provider, and only after the person accepted
the notice for that request (`allowExternal`), and only if the AI level in effect is `external`. The AI service never calls the model without it,
even if the status was stale. Choose a provider whose data terms fit (no training on the data,
retention) before turning it on.

## Environment variables

All optional. Under Docker Compose they come from the **root `.env`** (next to
`docker-compose.yml`, documented in the root `.env.example`), which Compose reads on its own;
unset means the default.

| Variable | Used by | Default | Meaning |
| --- | --- | --- | --- |
| `AI_SERVICE_TOKEN` | backend + AI service | empty | Shared secret: the backend sends `Authorization: Bearer <token>`; the AI service compares it in constant time and answers 401 otherwise. Empty: no check (development only). |
| `AI_SERVICE_ENV` | AI service | `development` | `production` (or `NODE_ENV=production`): the AI service **refuses to start** without `AI_SERVICE_TOKEN`, or with a model setting that is incomplete, not `https`, or local/private (Ollama, localhost). |
| `LLM_PROVIDER` | AI service | empty (heuristic) | `openai_compatible` to use an external model (with the next three). |
| `LLM_API_KEY` | AI service | empty | The provider's key (secret). |
| `LLM_BASE_URL` | AI service | empty | OpenAI-compatible base URL, with or without `/chat/completions`. Groq: `https://api.groq.com/openai/v1`. |
| `LLM_MODEL` | AI service | empty | Groq: `openai/gpt-oss-20b`. |
| `LLM_TIMEOUT_SECONDS` | AI service | `8` | Total deadline for one model call (1 to 10; larger values are lowered to 10, below the backend's 12 s). |
| `LLM_MAX_TOKENS` | AI service | `2048` | Most tokens the model may write (256 to 16384). |
| `LLM_REASONING_EFFORT` | AI service | empty (not sent) | `low`, `medium` or `high` for reasoning models such as gpt-oss. |
| `AI_SERVICE_URL` | backend | `http://localhost:5000` | Compose sets `http://ai-service:5000`. |
| `AI_SERVICE_TIMEOUT_MS` | backend | `12000` | From `backend/.env` (1000 to 18000). |

Compose sets `AI_SERVICE_URL` and `AI_SERVICE_TOKEN` for the backend itself, so values for those
two in `backend/.env` are overridden. Keys never go in `docker-compose.yml` or any example file.

## Running it

- **With the stack:** `docker compose up --build -d` starts `ai-service` with no published port
  (only the backend reaches it, at `http://ai-service:5000`) and a health check on `/health`.
  The stack starts with no AI variable at all.
- **Alone** (for development of the service):
  ```sh
  cd ai-service
  python -m venv .venv && . .venv/bin/activate
  pip install -r requirements-dev.txt   # runtime (requirements.txt) + test tools
  python app.py                 # http://localhost:5000, settings from the environment
  python -m pytest -q           # the service's tests (the external model is always mocked)
  ```
  Run the backend outside Docker with `AI_SERVICE_URL=http://localhost:5000` to use it.
- **Tests in the container:** `docker compose exec -T ai-service python -m pytest -q` (the local
  image installs `requirements-dev.txt`; the production image only `requirements.txt`).
- **Tests:** the backend tests (`tests/aiRoutes.test.ts`) replace the AI service with a stubbed
  `fetch`; the AI service tests mock the model's HTTP calls. No test calls a real provider.

## Deployment

Step by step (Render, the token, the hosted Groq model): `DEPLOYMENT.md` at the repository root.

- Set `AI_SERVICE_ENV=production` and a long random `AI_SERVICE_TOKEN` (same value for the
  backend); the AI service won't start without it.
- In production the AI service has a public address (the two Render accounts share no private
  network), so the token is its only protection: call it over `https://` only.
  Run it with gunicorn as in its Dockerfile (2 workers, 30 s timeout); scale workers with load.
- If an external model is turned on: put the key in the platform's secret store, review the
  provider's data terms, and keep the in-app notice.
- The status is cached per backend process for 30 seconds: after changing the AI service's
  configuration, allow that long (or restart the backend).
