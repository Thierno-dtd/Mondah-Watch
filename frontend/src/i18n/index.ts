import i18n from "i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import { initReactI18next } from "react-i18next";
import { en } from "./en";
import { fr } from "./fr";

export const LANGUAGES = [
  { code: "en", label: "EN", name: "English", locale: "en-GB" },
  { code: "fr", label: "FR", name: "Français", locale: "fr-FR" },
] as const;
export type Lang = (typeof LANGUAGES)[number]["code"];

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: { en: { translation: en }, fr: { translation: fr } },
    fallbackLng: "en",
    supportedLngs: ["en", "fr"],
    nonExplicitSupportedLngs: true,
    load: "languageOnly",
    interpolation: { escapeValue: false },
    detection: { order: ["localStorage", "navigator"], lookupLocalStorage: "mw.lang", caches: ["localStorage"] },
    returnNull: false,
  });

function syncHtmlLang(lng: string) {
  document.documentElement.lang = lng.startsWith("fr") ? "fr" : "en";
}
syncHtmlLang(i18n.language || "en");
i18n.on("languageChanged", syncHtmlLang);

export function currentLang(): Lang {
  return (i18n.resolvedLanguage ?? i18n.language ?? "en").startsWith("fr") ? "fr" : "en";
}

export function locale(): string {
  return LANGUAGES.find((l) => l.code === currentLang())!.locale;
}

export default i18n;
