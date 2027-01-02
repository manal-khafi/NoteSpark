import type { NextConfig } from "next";

// The browser calls the API on this site's own origin (/api/...), and Next forwards it to the
// Express backend. The session cookie is then first-party, so SameSite=Lax works even when the
// backend lives on another domain (for example Vercel in front, Render behind).
// API_PROXY_TARGET is read on the server only: http://backend:4000 in Docker Compose, the
// backend's public URL on Vercel (read when the app is built). Without it: http://localhost:4000.
const apiProxyTarget = (process.env.API_PROXY_TARGET || "http://localhost:4000").replace(/\/+$/, "");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

// The app, account and email-link pages stay out of search results (the app's layout also says so in
// its metadata). / is not listed: without a session cookie it is the public English landing page
// (src/proxy.ts).
const noindexRoutes = "/:path(login|register|verify-email|reset-password|forgot-password|invitation|two-factor-reset|two-factor-cancel|dashboard|my-day|notes|tasks|calendar|tags|notifications|workspace|settings)";
const noindexItems = "/:path(notes|tasks)/:item";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // next dev would otherwise rewrite AGENTS.md with its own agent instructions.
  agentRules: false,
  // globalNotFound: one 404 page for the two root layouts (src/app/global-not-found.tsx).
  experimental: { agentUpgrade: false, globalNotFound: true },
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${apiProxyTarget}/api/:path*` },
      // One note or task: the same static page as the list; the app reads the number. Any other
      // address under /notes and /tasks is a 404.
      { source: "/notes/:item(new|\\d+)", destination: "/notes" },
      { source: "/tasks/:item(\\d+)", destination: "/tasks" },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The service worker and its offline page: always checked for a new version.
      { source: "/(sw.js|offline.html)", headers: [{ key: "Cache-Control", value: "no-cache" }] },
      ...[noindexRoutes, noindexItems].map((source) => ({ source, headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] })),
    ];
  },
};

export default nextConfig;
