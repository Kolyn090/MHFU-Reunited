import { createContext, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown, Globe } from "lucide-react";

import { SITE_LANGUAGES, UNREVIEWED, chooseLanguage, saveLanguage, savedLanguage, type SiteLanguage } from "./language";
import { TEXTS, fill, type Message, type TextKey } from "./text";

interface Site {
  language: SiteLanguage;
  choose: (language: SiteLanguage) => void;
  t: (key: TextKey, values?: Message["values"]) => string;
  number: (value: number, options?: Intl.NumberFormatOptions) => string;
}
const Context = createContext<Site | null>(null);

export function useSite(): Site {
  const site = useContext(Context);
  if (!site) throw new Error("No website language");
  return site;
}

const linked = () => new URLSearchParams(window.location.search).get("lang");

export function SiteLanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(() => chooseLanguage(linked(), savedLanguage(), navigator.languages));
  const site = useMemo<Site>(() => {
    const number: Site["number"] = (value, options) => new Intl.NumberFormat(language, options).format(value);
    return {
      language,
      number,
      t: (key, values = {}) => fill(TEXTS[language][key], Object.fromEntries(Object.entries(values).map(([name, value]) =>
        [name, typeof value === "number" ? number(value) : value]))),
      choose: (next) => {
        setLanguage(next);
        saveLanguage(next);
        // Otherwise an old link would win over this choice when the page is loaded again.
        if (linked() !== null) {
          const url = new URL(window.location.href);
          url.searchParams.delete("lang");
          window.history.replaceState(null, "", url);
        }
      },
    };
  }, [language]);
  useEffect(() => {
    document.documentElement.lang = language;
    document.title = TEXTS[language]["page.title"];
  }, [language]);
  return <Context.Provider value={site}>{children}</Context.Provider>;
}

/** The menu for the website language, a small globe in the corner of the header. It is always there, also while the patcher works. */
export function LanguageMenu() {
  const { language, choose, t } = useSite();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const current = SITE_LANGUAGES.findIndex(({ code }) => code === language);

  useEffect(() => {
    if (!open) return;
    items.current[current]?.focus();
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
    // Only opening moves the focus.
  }, [open]);

  const close = () => { setOpen(false); button.current?.focus(); };
  const move = (event: KeyboardEvent) => {
    const at = items.current.indexOf(document.activeElement as HTMLButtonElement), count = SITE_LANGUAGES.length;
    const to = { ArrowDown: (at + 1) % count, ArrowUp: (at - 1 + count) % count, Home: 0, End: count - 1 }[event.key];
    if (to !== undefined) items.current[to]?.focus();
    else if (event.key === "Escape") close();
    else return;
    event.preventDefault();
  };

  return (
    <div
      ref={root}
      className="guild-language"
      onBlur={(event) => { if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false); }}
    >
      <button
        ref={button}
        type="button"
        data-testid="site-language"
        className="guild-language-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? "site-language-menu" : undefined}
        aria-label={`${t("site.language")}: ${SITE_LANGUAGES[current].name}`}
        title={t("site.language")}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(true); } else if (event.key === "Escape") setOpen(false); }}
      >
        <Globe className="size-5" aria-hidden="true" />
        <ChevronDown className="size-3" aria-hidden="true" />
      </button>
      {open && (
        <div className="guild-language-panel">
          <div id="site-language-menu" role="menu" aria-label={t("site.language")} aria-describedby="site-language-note" onKeyDown={move}>
            {SITE_LANGUAGES.map(({ code, name }, index) => (
              <button
                key={code}
                ref={(element) => { items.current[index] = element; }}
                type="button"
                role="menuitemradio"
                aria-checked={code === language}
                tabIndex={-1}
                lang={code}
                onClick={() => { choose(code); close(); }}
              >
                <span>{name}</span>
                {code === language && <Check className="size-4" aria-hidden="true" />}
              </button>
            ))}
          </div>
          <p id="site-language-note">{t("site.language.note")}</p>
        </div>
      )}
    </div>
  );
}

/** Says that a translation is not reviewed yet. */
export function LanguageStatus() {
  const { language, t } = useSite();
  return UNREVIEWED.includes(language) ? <p data-testid="site-assisted" className="guild-language-status">{t("site.assisted")}</p> : null;
}
