# NoteSpark frontend

Next.js 16 (App Router) with React 19, TypeScript and Tailwind CSS 4. The backend is a separate
Express API (`../backend`); this app only renders the UI and calls it.

## How it is built

- `src/app/` has separate root layouts for the app and the landing pages, so moving between them
  is a full page load:
  - `(app)/`: the app. `layout.tsx` (metadata with `noindex`, fonts, global CSS), `page.tsx` (`/`)
    and one page file per address (`login`, `verify-email`, `dashboard`, `notes`, ...). The pages
    render nothing: the layout renders `(app)/ClientApp.tsx` once, so a new address never restarts
    the app.
  - `(site)/[lang]/` (`en`, `fr`) and `(site)/ar/`: the public landing pages, server-rendered and
    static (`lang` and `dir` set on `<html>` on the server). Arabic has its own layout only to
    preload its font; the shared part is `src/site/siteRoot.tsx`. Text in `src/site/messages.ts`,
    components and `landing.css` in `src/site/`. All text is rendered on the server; only the
    interactive parts are client components (`AppLink`, `HeroPreview`, `MiniDemo`, `Tabs`,
    `ScrollReveal`). Without JavaScript every tab panel is shown and the demo shows its raw note.
  - Structured data (JSON-LD) is in `src/site/structuredData.ts`. The link preview images are static
    files, `public/og/{en,fr,ar}.png`: after changing a `share.tagline` in `messages.ts`, run
    `node scripts/share-images.mjs` (Node 22 and Chrome; `next/og` cannot shape Arabic).
  - Reload: a tab that used the app gets the sessionStorage marker `notespark-app-tab`
    (`ClientApp.tsx`). The landing head script (`headScript` in `landingRoute.ts`) sends a reload
    or back/forward of `/` in such a tab to `/login`, so a logged-out user returns to the app, not
    the landing page. It also adds the `js` class to `<html>`.
  - `global-not-found.tsx` (the 404 page for every layout, `experimental.globalNotFound`),
    `robots.ts`, `sitemap.ts`, `icon.png`, `apple-icon.png`.
- Installable app: `public/pwa/` (a manifest per language, icons), `src/pwa/` (install section in
  Settings > Account, tests) and `public/sw.js`, which only shows `public/offline.html` when a page
  can't be opened. **Never cache anything else** there: no API answers, pages or addresses. It is
  registered in production builds only, so test it with `npm run build && npm start`. The icons are
  drawn by `node scripts/app-icons.mjs`.
- Addresses: `/` is the app when the `notespark_session` cookie is present and the English landing
  page when it is not (`src/proxy.ts`, logic in `src/site/landingRoute.ts`); `/fr` and `/ar` are
  the French and Arabic landing pages; `/en` redirects to `/`. Canonical URLs, hreflang and the
  sitemap use `https://app.notespark.site` (`SITE_URL` overrides it at build time).
- `(app)/ClientApp.tsx` (`"use client"`) loads `src/Root.tsx` (the
  whole app: `I18nProvider`, `App`, `ArabicKeyboard`) with `next/dynamic` and `ssr: false`. Nothing
  of the app runs on the server. `App.tsx` shows the screen the address asks for.
- Screen addresses: `src/appRoutes.ts` (pure, tested) turns addresses into screens and back;
  `src/address.ts` keeps the browser history in step; `WorkspaceHub.tsx` holds the current address
  (`hub.address`, `hub.go`, `hub.close`) with the workspace, `?w=<id>`. Open a screen with
  `hub.go`, never with Next's router or `history` directly. `/notes/<id>` and `/tasks/<id>` are
  rewrites in `next.config.ts` to the list's page file. To add a screen: `PAGE_PATHS`, a page
  file, and `noindexRoutes` in `next.config.ts` (checked by `appRoutes.test.ts`).
- Logged out, a private address goes to `/login?next=...`. `nextAddress` accepts only the app's own
  addresses; never redirect to a `next` value any other way. Addresses hold screen names and
  numbers only: no titles, emails, searches or tokens. A missing item and a forbidden one show the
  same `NotFound.tsx`.
- Back and Forward ask the open note first (`hub.guardLeaving`), which saves its changes.
- The email link readers (`verifyEmailLink.ts`, `resetPasswordLink.ts`, `invitationLink.ts`,
  `twoFactorLink.ts`) read the address once when they load, then take the token out of it with
  `history.replaceState(null, "", "/login")`. `forgotPasswordLink.ts` and `authPageLink.ts` have no
  token and leave the address.
- The app's global CSS is imported only in `src/app/(app)/layout.tsx`, in a fixed order; do not
  import CSS from components. Tailwind 4 runs through `postcss.config.mjs` (`@import "tailwindcss"`
  in `index.css`). The landing pages and the 404 page load only `src/site/landing.css`.
- Fonts come from `next/font/google` in the layouts (Inter as `--font-inter`, Noto Sans Arabic as
  `--font-noto-sans-arabic`), served by the app itself. Do not add Google Fonts `@import`s.

## API and cookies

- The browser calls `/api/...` on this site's own origin. `next.config.ts` rewrites
  `/api/:path*` to `${API_PROXY_TARGET}/api/:path*`, so the session cookie stays first-party.
- `src/proxy.ts` adds `PROXY_SECRET` to the `/api` requests it forwards (`src/apiProxy.ts`), so the
  backend can refuse requests that skip this site. Server side only: never give it a
  `NEXT_PUBLIC_` name. `/api/health` and `/api/health/ready` don't need it.
- `src/services/api.ts` is the only Axios instance (`withCredentials`, 10 s timeout; AI calls 20 s).
- `next.config.ts` also sets the security headers and `poweredByHeader: false`.

## Environment variables

| Name | Where | Meaning |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | browser | API base. Default `/api` (the rewrite); a full URL also works. |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | browser | Google sign-in. Empty = no Google button. |
| `API_PROXY_TARGET` | server | Where `/api` is forwarded. Default `http://localhost:4000`; `http://backend:4000` in Docker Compose. |
| `PROXY_SECRET` | server | Same value as the backend's. Empty = not sent. |
| `SITE_URL` | build | Public address used in canonical URLs, hreflang, Open Graph, robots.txt and the sitemap. Default `https://app.notespark.site`; set it on preview deployments. |

`NEXT_PUBLIC_` values are built into the browser code: never put a secret in them. See
`.env.example`.

## Scripts

- `npm run dev`: `next dev` on port 5173 (Docker Compose runs it with `--hostname 0.0.0.0`).
- `npm run build` / `npm run start`: production build and server (Vercel builds production).
- `npm run typecheck`: `tsc --noEmit`.
- `npm test`: `node --test` on the `*.test.ts` files. It needs Node 22 (type stripping), so run it
  in the container: `docker compose exec -T frontend npm test`.

## Rules

- Browser-only code (`window`, `document`, `localStorage`, `sessionStorage`, `matchMedia`, the
  Google script) lives in client components, under the `ClientApp` shell (on the landing pages,
  the client components in `src/site/` and the inline head script). Server files in
  `src/app/` (layouts, pages) must not touch them.
- Use npm (`package-lock.json`).
- Translations are in `src/locales/{en,fr,ar}.json`, all with the same keys; Arabic is right to left.
  The landing pages' text is in `src/site/messages.ts` (same structure in every language, checked
  by `src/site/seo.test.ts`). Describe only features that exist: no testimonials, numbers or prices.
