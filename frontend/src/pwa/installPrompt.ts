// Installing NoteSpark as an app: the browser's install offer, which help Settings > Account
// shows, and the service worker. No React or Next.js import, so `node --test` can load it.

export type InstallState = "installed" | "prompt" | "ios" | "other";

// "prompt": the browser gave us an install offer (Chrome, Edge, Android). iPhone and iPad have no
// such offer, only the Share menu; an iPad says it is a Mac, but a Mac has no touch screen.
export function installState(env: { standalone: boolean; hasPrompt: boolean; userAgent: string; touchPoints: number }): InstallState {
  if (env.standalone) return "installed";
  if (env.hasPrompt) return "prompt";
  if (/iPhone|iPad|iPod/.test(env.userAgent) || (/Macintosh/.test(env.userAgent) && env.touchPoints > 1)) return "ios";
  return "other";
}

export type InstallPromptEvent = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

declare global {
  interface Window {
    __notesparkInstall?: InstallPromptEvent | null;
  }
}

export const INSTALL_CHANGE = "notespark-install-change";

// Inline in the app's <head>: the browser makes its offer once, often before the app has loaded.
// Keeping it also stops the browser's own banner; the offer is used only from Settings.
export const installPromptScript = `addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__notesparkInstall=e;dispatchEvent(new Event("${INSTALL_CHANGE}"))});`;

// public/sw.js only shows public/offline.html when a page can't be opened. Production builds
// only, so it never gets between next dev and the browser.
export function registerOfflinePage(): void {
  if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
    /* The app works the same without it, only with the browser's own offline page. */
  });
}
