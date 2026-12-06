import type { NextConfig } from "next";

// The browser calls the API on this site's own origin (/api/...), and Next forwards it to the
// Express backend. The session cookie is then first-party, so SameSite=Lax works even when the
// backend lives on another domain (for example Vercel in front, Railway behind).
// API_PROXY_TARGET is read on the server only: http://backend:4000 in Docker Compose, the
// backend's public URL on Vercel (read when the app is built). Without it: http://localhost:4000.
const apiProxyTarget = (process.env.API_PROXY_TARGET || "http://localhost:4000").replace(/\/+$/, "");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // next dev would otherwise rewrite AGENTS.md with its own agent instructions.
  agentRules: false,
  experimental: { agentUpgrade: false },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiProxyTarget}/api/:path*` }];
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
