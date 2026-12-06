// /login and /register are real addresses (Next.js routes) that open the app on that screen.
// Read once when this module loads, like the email link readers (see forgotPasswordLink.ts);
// the address goes back to "/" right away. Signed-in users simply get the app.
function readAuthPageLink(): "Login" | "Register" | null {
  try {
    const path = window.location.pathname.replace(/\/+$/, "");
    const page = path.endsWith("/register") ? "Register" : path.endsWith("/login") ? "Login" : null;
    if (page) history.replaceState(null, "", "/");
    return page;
  } catch {
    return null;
  }
}

export const openedAuthPage = readAuthPageLink();
