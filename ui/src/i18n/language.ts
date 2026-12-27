/** The language of this website. It is separate from the languages of the game: `Language` in lib/languages.ts has other codes, so that the two can not be mixed up. */
export const SITE_LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'de', name: 'Deutsch' },
  { code: 'fr', name: 'Français' },
  { code: 'es', name: 'Español' },
  { code: 'it', name: 'Italiano' },
  { code: 'ja', name: '日本語' },
  { code: 'zh-Hans', name: '简体中文' },
  { code: 'zh-Hant', name: '繁體中文' },
] as const
export type SiteLanguage = (typeof SITE_LANGUAGES)[number]['code']

/** These translations have not been reviewed by a native speaker yet. The page says so. */
export const UNREVIEWED: readonly SiteLanguage[] = ['de', 'fr', 'es', 'it']

/** The website language for a language tag, or null. Regions follow their language, for example de-AT and es-MX. Chinese goes by script, then by region. */
export function matchLanguage(tag: string | null | undefined): SiteLanguage | null {
  const [language, ...parts] = (tag ?? '').toLowerCase().split(/[-_]/)
  if (language === 'zh') {
    if (parts.includes('hans')) return 'zh-Hans'
    return parts.some((part) => ['hant', 'tw', 'hk', 'mo'].includes(part)) ? 'zh-Hant' : 'zh-Hans'
  }
  return SITE_LANGUAGES.find(({ code }) => code === language)?.code ?? null
}

/** A link with ?lang= comes first, then the saved choice, then the languages of the browser, then English. */
export function chooseLanguage(link: string | null, saved: string | null, browser: readonly string[]): SiteLanguage {
  for (const tag of [link, saved, ...browser]) {
    const found = matchLanguage(tag)
    if (found) return found
  }
  return 'en'
}

const KEY = 'mhfu-reunited.language'

/** Some browsers refuse the storage. The page then works without a saved choice. */
export function savedLanguage(): string | null {
  try { return localStorage.getItem(KEY) } catch { return null }
}
export function saveLanguage(language: SiteLanguage): void {
  try { localStorage.setItem(KEY, language) } catch { /* The choice holds until the page is closed. */ }
}
