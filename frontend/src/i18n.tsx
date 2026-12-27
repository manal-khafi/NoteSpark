import { createContext, useContext, useLayoutEffect, useState } from "react";
import type { ReactNode } from "react";
import en from "./locales/en.json";
import fr from "./locales/fr.json";
import ar from "./locales/ar.json";

type Language = "en" | "fr" | "ar";
const catalogs: Record<Language, Record<string, string>> = { en, fr, ar };
const templatePatterns = Object.keys(en)
  .filter((key) => /\{\w+\}/.test(key))
  .map((key) => {
    const names: string[] = [];
    const pattern = key
      .split(/(\{\w+\})/)
      .map((part) => {
        if (/^\{\w+\}$/.test(part)) {
          names.push(part.slice(1, -1));
          return "(.+?)";
        }
        return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      })
      .join("");
    return { key, names, pattern: new RegExp(`^${pattern}$`) };
  });
let current: Language = (() => {
  try {
    const saved = localStorage.getItem("notespark-language");
    return saved === "fr" || saved === "ar" ? saved : "en";
  } catch {
    return "en";
  }
})();
export const getLocale = () => ({ en: "en-US", fr: "fr-FR", ar: "ar" })[current];
export function t(key: string, values: Record<string, string | number> = {}) {
  if (!key) return key;
  const normalized = key.trim();
  let lookup = normalized;
  let params = values;
  if (!(lookup in catalogs.en) && Object.keys(values).length === 0) {
    for (const template of templatePatterns) {
      const match = template.pattern.exec(normalized);
      if (match) {
        lookup = template.key;
        params = Object.fromEntries(template.names.map((name, i) => [name, match[i + 1]]));
        break;
      }
    }
  }
  const text = catalogs[current][lookup] ?? catalogs.en[lookup] ?? normalized;
  const translated = text.replace(/\{(\w+)\}/g, (_, name: string) =>
    String(params[name] ?? `{${name}}`),
  );
  return (
    key.slice(0, key.length - key.trimStart().length) + translated + key.slice(key.trimEnd().length)
  );
}
export function localNumber(value: number) {
  return new Intl.NumberFormat(getLocale()).format(value);
}
export function localDate(
  value: string | number | Date,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium" },
) {
  const date =
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(`${value}T12:00:00`)
      : new Date(value);
  return Number.isNaN(date.getTime())
    ? t(String(value))
    : new Intl.DateTimeFormat(getLocale(), options).format(date);
}
const LanguageContext = createContext<{
  language: Language;
  setLanguage: (value: Language) => void;
}>({ language: current, setLanguage: () => {} });
export default function I18nProvider({ children }: { children: ReactNode }) {
  const [language, updateLanguage] = useState<Language>(current);
  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
    document.querySelector('link[rel="manifest"]')?.setAttribute("href", `/pwa/${language}.webmanifest`);
    document.title = t("NoteSpark · A little more organized");
  }, [language]);
  return (
    <LanguageContext.Provider
      value={{
        language,
        setLanguage: (value) => {
          current = value;
          updateLanguage(value);
          try {
            localStorage.setItem("notespark-language", value);
          } catch {
            /* Language still applies when browser storage is unavailable. */
          }
        },
      }}
    >
      {children}
    </LanguageContext.Provider>
  );
}
export function useI18n() {
  return useContext(LanguageContext);
}
export function LanguageSelector({ compact = false }: { compact?: boolean }) {
  const { language, setLanguage } = useI18n();
  return (
    <label className={`language-selector ${compact ? "compact" : ""}`}>
      <svg
        width="17"
        height="17"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <ellipse cx="12" cy="12" rx="4" ry="9" />
        <path d="M3 12h18" />
      </svg>
      <span className="sr-only">{t("Language")}</span>
      <select
        aria-label={t("Language")}
        value={language}
        onChange={(e) => setLanguage(e.target.value as Language)}
      >
        <option value="en">English</option>
        <option value="fr">Français</option>
        <option value="ar">العربية</option>
      </select>
    </label>
  );
}
