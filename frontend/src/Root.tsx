import React from "react";
import App from "./App";
import I18nProvider from "./i18n";
import ArabicKeyboard from "./ArabicKeyboard";

// The whole app, exactly as the old Vite entry (main.tsx) rendered it. It runs in the browser
// only: app/ClientApp.tsx loads it with ssr: false, because several modules read window,
// localStorage or sessionStorage as soon as they load (the email link readers, i18n).
export default function Root() {
  return (
    <React.StrictMode>
      <I18nProvider>
        <App />
        <ArabicKeyboard />
      </I18nProvider>
    </React.StrictMode>
  );
}
