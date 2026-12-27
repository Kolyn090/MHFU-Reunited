/**
 * The rules for a new hunter name in the Save Editor. A name is refused, never cut or converted. Everything runs in this browser tab.
 *
 * nameWords.json holds the words. To change them, edit that file and run `node --test tools/test_name_rules.mjs`.
 *   always      Refused anywhere in a name, also inside other words.
 *   words       The same, except inside one of the `exceptions`.
 *   exceptions  Ordinary words in which an entry of `words` does not count, such as "class".
 * Write every entry in its simplified form: small letters without accents, hiragana instead of katakana, no spaces. Signs stay only
 * where they stand for letters, as in "a$$".
 * nameFingerprints.json holds 232 more entries of `always` and `words` as hashes, see `fingerprint`. They come from the word lists of the game (Capcom),
 * see THIRD_PARTY_NOTICES.md. The rest works without them.
 */
export const NAME_LENGTH = 8

export interface WordLists<T> { always: T[]; words: T[] }
export interface NameWords {
  always: ReadonlySet<string>
  words: ReadonlySet<string>
  exceptions: readonly string[]
  alwaysPrints: ReadonlySet<number>
  wordPrints: ReadonlySet<number>
}
export const nameWords = (lists: WordLists<string> & { exceptions: string[] }, prints: WordLists<number> = { always: [], words: [] }): NameWords => ({
  always: new Set(lists.always), words: new Set(lists.words), exceptions: lists.exceptions, alwaysPrints: new Set(prints.always), wordPrints: new Set(prints.words),
})

/** The characters that the game can show in a name: Latin letters without accents, digits, signs, kana, Japanese and Chinese characters. */
const RANGES = [
  [0x20, 0x7e], [0xa3, 0xa3], [0xa5, 0xa5], [0xa7, 0xa7], [0xb7, 0xb7], [0x20ac, 0x20ac], [0x3000, 0x3000], [0x3005, 0x3007], [0x3041, 0x3094],
  [0x309d, 0x309e], [0x30a1, 0x30f6], [0x30fb, 0x30fe], [0x4e00, 0x9fa5], [0xff01, 0xff5e], [0xff61, 0xff9f],
] as const
export const nameCharacter = (unit: number): boolean => RANGES.some(([first, last]) => unit >= first && unit <= last)

export type NameStatus = 'ok' | 'empty' | 'unsupported' | 'too_long' | 'blank'
export function checkCharacters(name: string): NameStatus {
  const units = Array.from({ length: name.length }, (_, at) => name.charCodeAt(at))
  if (units.length === 0) return 'empty'
  if (!units.every(nameCharacter)) return 'unsupported'
  if (units.length > NAME_LENGTH) return 'too_long'
  return units.every((unit) => unit === 0x20 || unit === 0x3000) ? 'blank' : 'ok'
}

/** Signs that stand for letters in some entries. */
export const SIGNS = '$@#*+!|<>()[]{}^%=\\&£¥€'
const HALF_WIDTH = 'ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン' // U+FF66 to U+FF9D
const NOT_LETTER = /[\p{Z}\p{P}\p{S}\p{M}\p{C}]/u

/** The simplified copy that is compared with the words. Only for names that passed checkCharacters. */
export function simplify(name: string, signs = ''): string {
  let out = ''
  for (let char of name) {
    if (char === 'ﾞ' || char === 'ﾟ') {
      // A half-width voice mark belongs to the kana before it.
      const joined = (out.slice(-1) + (char === 'ﾞ' ? '\u3099' : '\u309a')).normalize('NFC')
      if (out && joined.length === 1) out = out.slice(0, -1) + joined
      continue
    }
    let code = char.charCodeAt(0)
    if (code >= 0xff01 && code <= 0xff5e) code -= 0xfee0
    if (code >= 0xff66 && code <= 0xff9d) code = HALF_WIDTH.charCodeAt(code - 0xff66)
    if ((code >= 0x30a1 && code <= 0x30f6) || code === 0x30fd || code === 0x30fe) code -= 0x60
    if (code >= 0x41 && code <= 0x5a) code += 0x20
    char = String.fromCharCode(code)
    if (!NOT_LETTER.test(char) || signs.includes(char)) out += char
  }
  return out
}

/** A 53-bit hash of an entry, made of two FNV-1a variants, without salt. It is not cryptographic and protects nothing: the words are short, so trying words finds them. */
export function fingerprint(entry: string): number {
  let [high, low] = [0x811c9dc5, 0x9747b28c]
  for (let at = 0; at < entry.length; at++) {
    high = Math.imul(high ^ entry.charCodeAt(at), 0x01000193)
    low = Math.imul(low ^ entry.charCodeAt(at), 0x01000193) ^ (low >>> 15)
  }
  return ((high >>> 0) & 0x1fffff) * 2 ** 32 + (low >>> 0)
}

export function isProhibited(name: string, words: NameWords): boolean {
  const found = (text: string, signed: boolean): boolean => {
    const excepted = (start: number, end: number) => words.exceptions.some((word) => {
      for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) if (at <= start && at + word.length >= end) return true
      return false
    })
    for (let start = 0; start < text.length; start++) {
      for (let end = start + 1; end <= text.length; end++) {
        const part = text.slice(start, end)
        // Parts without signs were already compared in the text without signs.
        if (signed && simplify(part) === part) continue
        const print = fingerprint(part)
        if (words.always.has(part) || words.alwaysPrints.has(print)) return true
        if ((words.words.has(part) || words.wordPrints.has(print)) && !excepted(start, end)) return true
      }
    }
    return false
  }
  return found(simplify(name), false) || found(simplify(name, SIGNS), true)
}

export type NameProblem = 'empty' | 'characters' | 'long' | 'blank' | 'rules' | 'word'
const PROBLEMS: Record<Exclude<NameStatus, 'ok'>, NameProblem> = { empty: 'empty', unsupported: 'characters', too_long: 'long', blank: 'blank' }
const MESSAGES: Record<NameProblem, string> = {
  empty: 'Enter a name.',
  characters: 'One of these characters is not supported. Use Latin letters without accents, Japanese or Chinese.',
  long: `Use at most ${NAME_LENGTH} characters.`,
  blank: 'A name needs more than spaces.',
  rules: 'The name rules are not available, so names can not be changed.',
  word: 'This name contains a word that is not allowed.',
}

/** Why a new name is refused, or null. Without the words every name is refused. */
export function nameProblem(name: string, words: NameWords | null): NameProblem | null {
  const status = checkCharacters(name)
  if (status !== 'ok') return PROBLEMS[status]
  if (!words) return 'rules'
  return isProhibited(name, words) ? 'word' : null
}
/** The same as an English text, which is empty for an accepted name. */
export function nameError(name: string, words: NameWords | null): string {
  const problem = nameProblem(name, words)
  return problem ? MESSAGES[problem] : ''
}
