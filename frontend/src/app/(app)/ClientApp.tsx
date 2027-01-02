"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import { registerOfflinePage } from "../../pwa/installPrompt";
import { APP_TAB_KEY } from "../../site/landingRoute";

// Every route shows the same browser-only app, rendered once by the layout: nothing of it runs
// on the server, so no window, document or storage access happens there. The app chooses the
// screen from the address (src/address.ts); the page files only make the addresses exist.
const Root = dynamic(() => import("../../Root"), { ssr: false });

export default function ClientApp() {
  // Marks this tab as one that has used the app. Without a session, / is the landing page; a
  // reload of / in a marked tab goes back to the app instead (src/site/landingRoute.ts), so a
  // pending invitation or the login screen isn't replaced by the landing page.
  useEffect(() => {
    try {
      sessionStorage.setItem(APP_TAB_KEY, "1");
    } catch {
      /* Storage blocked: a reload of / then shows the landing page. */
    }
  }, []);
  useEffect(registerOfflinePage, []);
  return <Root />;
}
