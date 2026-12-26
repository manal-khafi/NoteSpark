"use client";

import dynamic from "next/dynamic";

// Every route renders the same browser-only app (pass 1 of the Next.js migration): nothing of
// it runs on the server, so no window, document or storage access happens there. Screens are
// still chosen inside the app; the entry routes only exist so their links load it.
const Root = dynamic(() => import("../../Root"), { ssr: false });

export default function ClientApp() {
  return <Root />;
}
