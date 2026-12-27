import { useEffect, useState } from "react";
import { t } from "../i18n";
import { INSTALL_CHANGE, installState } from "./installPrompt";

const readState = () =>
  installState({
    standalone:
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
    hasPrompt: !!window.__notesparkInstall,
    userAgent: navigator.userAgent,
    touchPoints: navigator.maxTouchPoints,
  });

// Settings > Account: installs the app where the browser allows a button, explains it elsewhere.
export default function InstallApp() {
  const [state, setState] = useState(readState);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const update = () => setState(readState());
    const installed = () => {
      window.__notesparkInstall = null;
      setDone(true);
    };
    update();
    window.addEventListener(INSTALL_CHANGE, update);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener(INSTALL_CHANGE, update);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);

  const install = async () => {
    const offer = window.__notesparkInstall;
    if (!offer) return;
    // An offer works once; the browser may send a new one later.
    window.__notesparkInstall = null;
    try {
      await offer.prompt();
      if ((await offer.userChoice).outcome === "accepted") setDone(true);
    } catch {
      /* The browser refused to show its dialog: the menu instructions appear instead. */
    }
    setState(readState());
  };

  return (
    <section className="settings-install" aria-labelledby="settings-install-title">
      <h3 id="settings-install-title">{t("Install NoteSpark")}</h3>
      <p>
        {t("Open NoteSpark from your home screen or desktop, in its own window. You still need an internet connection.")}
      </p>
      <div role="status">
        {state === "installed" ? (
          <p>{t("You’re using the installed app.")}</p>
        ) : done ? (
          <p>{t("NoteSpark is installed. You can open it from your home screen or your list of apps.")}</p>
        ) : null}
      </div>
      {!done && state === "prompt" && (
        <button type="button" className="button primary" onClick={() => void install()}>
          {t("Install the app")}
        </button>
      )}
      {!done && state === "ios" && (
        <ol>
          <li>{t("Open the Share menu in your browser.")}</li>
          <li>{t("Choose “Add to Home Screen”.")}</li>
          <li>{t("Tap “Add”. You may need to log in again in the installed app.")}</li>
        </ol>
      )}
      {!done && state === "other" && (
        <p>{t("If your browser can install apps, look for “Install” or “Add to Home Screen” in its menu.")}</p>
      )}
    </section>
  );
}
