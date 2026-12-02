import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";

// Official "Sign in with Google" button from Google Identity Services.
// Google returns an ID token (credential) that the backend verifies; no client secret is used.

type GoogleIdentity = {
  initialize(options: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    ux_mode?: "popup" | "redirect";
    auto_select?: boolean;
    context?: "signin" | "signup" | "use";
  }): void;
  renderButton(
    parent: HTMLElement,
    options: {
      type: "standard" | "icon";
      theme?: "outline" | "filled_blue" | "filled_black";
      size?: "large" | "medium" | "small";
      text?: "signin_with" | "signup_with" | "continue_with" | "signin";
      shape?: "rectangular" | "pill" | "circle" | "square";
      logo_alignment?: "left" | "center";
      width?: number;
      locale?: string;
    },
  ): void;
};

declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdentity } };
  }
}

export const googleClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || "";

const SCRIPT_SRC = "https://accounts.google.com/gsi/client";
let scriptPromise: Promise<GoogleIdentity> | null = null;
let initializedFor = "";
// Google only allows one callback per page, so it forwards to the button on screen.
let currentHandler: ((credential: string) => void) | null = null;

function loadGoogleIdentity(): Promise<GoogleIdentity> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  scriptPromise ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () =>
      window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error());
    script.onerror = () => {
      script.remove();
      scriptPromise = null; // allow a retry on the next render
      reject(new Error());
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export default function GoogleSignInButton({
  onCredential,
  onLoadError,
  busy = false,
}: {
  onCredential: (credential: string) => void;
  onLoadError: () => void;
  busy?: boolean;
}) {
  const { language } = useI18n();
  const container = useRef<HTMLDivElement>(null);
  const [identity, setIdentity] = useState<GoogleIdentity | null>(null);
  const [width, setWidth] = useState(0);

  currentHandler = onCredential;
  useEffect(
    () => () => {
      if (currentHandler === onCredential) currentHandler = null;
    },
    [onCredential],
  );

  useEffect(() => {
    let cancelled = false;
    loadGoogleIdentity()
      .then((id) => {
        if (cancelled) return;
        if (initializedFor !== googleClientId) {
          id.initialize({
            client_id: googleClientId,
            ux_mode: "popup",
            auto_select: false,
            callback: ({ credential }) => {
              if (credential) currentHandler?.(credential);
            },
          });
          initializedFor = googleClientId;
        }
        setIdentity(id);
      })
      .catch(() => {
        if (!cancelled) onLoadError();
      });
    return () => {
      cancelled = true;
    };
  }, [onLoadError]);

  // Match the width of the form's main button (Google allows 200 to 400 px).
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const update = () => setWidth(Math.round(element.getBoundingClientRect().width));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = container.current;
    if (!identity || !element || !width) return;
    element.replaceChildren();
    identity.renderButton(element, {
      type: "standard",
      theme: "outline",
      size: "large",
      text: "continue_with",
      shape: "rectangular",
      logo_alignment: "left",
      width: Math.min(400, Math.max(200, width)),
      locale: language,
    });
  }, [identity, language, width]);

  return (
    <div
      ref={container}
      className="google-official-button"
      aria-busy={busy}
      style={{
        display: "flex",
        justifyContent: "center",
        minHeight: 40,
        opacity: busy ? 0.6 : undefined,
        pointerEvents: busy ? "none" : undefined,
      }}
    />
  );
}
