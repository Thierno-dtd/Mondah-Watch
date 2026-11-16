import { useTranslation } from "react-i18next";
import { LANGUAGES, currentLang } from "../i18n";

export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  const cur = currentLang();
  return (
    <div className="lang" role="radiogroup" aria-label={t("lang.label")}>
      {LANGUAGES.map((l) => (
        <button key={l.code} role="radio" aria-checked={cur === l.code} lang={l.code} title={l.name}
          className={cur === l.code ? "is-on" : ""} onClick={() => void i18n.changeLanguage(l.code)}>
          {l.label}
        </button>
      ))}
    </div>
  );
}
