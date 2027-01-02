// /login and /register are real addresses (Next.js routes) that open the app on that screen.
// Read once when this module loads, like the email link readers. The address stays, with the
// page to open after logging in (?next=, src/appRoutes.ts). Signed-in users simply get the app.
function readAuthPageLink(): "Login" | "Register" | null {
  try {
    const path = window.location.pathname.replace(/\/+$/, "");
    const page = path.endsWith("/register") ? "Register" : path.endsWith("/login") ? "Login" : null;
    return page;
  } catch {
    return null;
  }
}

export const openedAuthPage = readAuthPageLink();
