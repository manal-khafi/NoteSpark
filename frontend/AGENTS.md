# NoteSpark frontend

Next.js 16 (App Router) with React 19, TypeScript and Tailwind CSS 4. The backend is a separate
Express API (`../backend`); this app only renders the UI and calls it.

## How it is built

- `src/app/` holds the App Router files: `layout.tsx` (metadata, fonts, global CSS),
  `page.tsx`, the entry routes (`login`, `register`, `verify-email`, `reset-password`,
  `forgot-password`, `invitation`) and `not-found.tsx`.
- Every route renders `src/app/ClientApp.tsx` (`"use client"`), which loads `src/Root.tsx` (the
  whole app: `I18nProvider`, `App`, `ArabicKeyboard`) with `next/dynamic` and `ssr: false`. Nothing
  of the app runs on the server. Screens are still chosen inside `App.tsx` (no per-screen URLs yet).
- The email link readers (`verifyEmailLink.ts`, `resetPasswordLink.ts`, `forgotPasswordLink.ts`,
  `invitationLink.ts`, `authPageLink.ts`) read the address once when they load, then clean it with
  `history.replaceState(null, "", "/")`.
- Global CSS is imported only in `src/app/layout.tsx`, in a fixed order; do not import CSS from
  components. Tailwind 4 runs through `postcss.config.mjs` (`@import "tailwindcss"` in `index.css`).
- Fonts come from `next/font/google` in `layout.tsx` (Inter as `--font-inter`, Noto Sans Arabic as
  `--font-noto-sans-arabic`), served by the app itself. Do not add Google Fonts `@import`s.

## API and cookies

- The browser calls `/api/...` on this site's own origin. `next.config.ts` rewrites
  `/api/:path*` to `${API_PROXY_TARGET}/api/:path*`, so the session cookie stays first-party.
- `src/services/api.ts` is the only Axios instance (`withCredentials`, 10 s timeout; AI calls 20 s).
- `next.config.ts` also sets the security headers and `poweredByHeader: false`.

## Environment variables

| Name | Where | Meaning |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | browser | API base. Default `/api` (the rewrite); a full URL also works. |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | browser | Google sign-in. Empty = no Google button. |
| `API_PROXY_TARGET` | server | Where `/api` is forwarded. Default `http://localhost:4000`; `http://backend:4000` in Docker Compose. |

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
  Google script) lives in client components, under the `ClientApp` shell. Server files in
  `src/app/` (layouts, pages) must not touch them.
- Use npm (`package-lock.json`).
- Translations are in `src/locales/{en,fr,ar}.json`, all with the same keys; Arabic is right to left.
