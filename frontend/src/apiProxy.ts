// What src/proxy.ts adds to the API requests forwarded to the backend. No Next.js import, so
// `node --test` can load it.

export const PROXY_SECRET_HEADER = "x-notespark-proxy-secret"; // backend/src/middlewares/proxySecretMiddleware.ts

// A copy of the visitor's headers with our secret. A value the visitor sent is always dropped.
export function withProxySecret(headers: Headers, secret: string | undefined): Headers {
  const forwarded = new Headers(headers);
  forwarded.delete(PROXY_SECRET_HEADER);
  const value = secret?.trim();
  if (value) forwarded.set(PROXY_SECRET_HEADER, value);
  return forwarded;
}
