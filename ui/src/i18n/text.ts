import type { SiteLanguage } from './language.ts'
import { de } from './de.ts'
import { en, type PageTexts } from './en.ts'
import { es } from './es.ts'
import { fr } from './fr.ts'
import { it } from './it.ts'
import { ja } from './ja.ts'
import { zhHans } from './zh-Hans.ts'
import { zhHant } from './zh-Hant.ts'

export const TEXTS: Readonly<Record<SiteLanguage, PageTexts>> = { en, de, fr, es, it, ja, 'zh-Hans': zhHans, 'zh-Hant': zhHant }
export type TextKey = keyof PageTexts
export type Values = Readonly<Record<string, string>>
/** A text that is chosen now and written in the language of the moment when it is shown. Numbers in `values` are formatted then. */
export interface Message { key: TextKey; values?: Readonly<Record<string, string | number>> }

/** Puts the values in place of their names in braces. */
export const fill = (text: string, values: Values = {}): string => text.replace(/\{(\w+)\}/g, (name, key: string) => values[key] ?? name)
