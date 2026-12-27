import { de } from './de.ts'
import { en, type EditorTexts } from './en.ts'
import { es } from './es.ts'
import { fr } from './fr.ts'
import { it } from './it.ts'
import { ja } from './ja.ts'
import { zhHans } from './zh-Hans.ts'
import { zhHant } from './zh-Hant.ts'

/** The codes are language tags, the same as those of the website. */
export const TEXTS = { en, de, fr, es, it, ja, 'zh-Hans': zhHans, 'zh-Hant': zhHant } satisfies Record<string, EditorTexts>
export type EditorLanguage = keyof typeof TEXTS
export type TextKey = keyof EditorTexts
export type Values = Readonly<Record<string, string | number>>
/** Writes a text in one language. Numbers are written as that language writes them. */
export type Translate = (key: TextKey, values?: Values) => string

export const translator = (language: EditorLanguage): Translate => {
  const number = new Intl.NumberFormat(language)
  return (key, values = {}) => TEXTS[language][key].replace(/\{(\w+)\}/g, (name, id: string) => {
    const value = values[id]
    return value === undefined ? name : typeof value === 'number' ? number.format(value) : value
  })
}
