/**
 * The names of items, equipment, monsters and awards in the language of the page. The patcher has no list of them except in English.
 * Japanese and Chinese names come from the language packages of the patcher. German, French, Spanish and Italian names come from the player's own IPA.
 * They are kept only while the page is open. Every file is checked before it is read.
 */
import { unzipSync } from 'fflate'
import { sha256Hex } from '../../lib/engine'
import { loadTextPackage, type Language } from '../../lib/languages'
import { findEntry, readIndex, readMember, type RandomAccess } from '../../lib/zip'
import type { NameTables } from './names.ts'
import type { EditorLanguage } from './texts/index.ts'

const APP = 'Payload/MH Unite.app/'
const PACKAGES: Partial<Record<EditorLanguage, Language>> = { ja: 'ja', 'zh-Hans': 'zh', 'zh-Hant': 'tw' }
const IPA_FILES: Partial<Record<EditorLanguage, string>> = { de: 'g', fr: 'f', es: 's', it: 'i' }
/** These languages need the player's IPA. */
export const needsIpa = (language: EditorLanguage): boolean => language in IPA_FILES

/** Where the names are in the game's text file. The first section holds several groups. */
const ITEMS = 1
const EQUIPMENT: Readonly<Record<string, number>> = { 0: 15, 1: 7, 2: 9, 3: 11, 4: 13, 5: 3, 6: 5 }
const MONSTERS = 106
const FORMS = 196
/** Positions of the monster counters without an entry among the names with colours. */
const WITHOUT_FORM = [18, 29, 32, 72]
/** Full names of the weapon classes, in the order of the counters. */
const WEAPONS = [1519, 1527, 1521, 1523, 1517, 1525, 1529, 1531, 1533, 1535, 1537]
const AWARDS = 1306

/** The texts of a text file of the game, by section and number. */
export function readSections(file: Uint8Array): string[][] {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength), decoder = new TextDecoder('utf-8', { fatal: true })
  const starts = Array.from({ length: view.getUint32(0, true) }, (_, section) => view.getUint32(8 + 4 * section, true))
  return starts.map((start) => {
    const texts: string[] = []
    for (let at = start, from = view.getUint32(at, true); from !== 0xffffffff; at += 4, from = view.getUint32(at, true)) {
      const end = file.indexOf(0, start + from)
      if (end < 0) throw new RangeError('A text has no end')
      texts.push(decoder.decode(file.subarray(start + from, end)))
    }
    return texts
  })
}

/** A name of Restored Content: section, number and text. The original files have no name there. */
export type RestoredName = readonly [section: number, id: number, text: string]

/** Only ids with an English name get a name, so that every language shows the same ones. */
export function nameTables(sections: string[][], english: NameTables, restored: readonly RestoredName[] = []): NameTables {
  const added = new Map(restored.map(([section, id, text]) => [`${section}/${id}`, text]))
  const list = (known: (string | null)[], section: number, place: (id: number) => number = (id) => id) => known.map((name, id) => {
    if (name === null) return null
    const text = (added.get(`${section}/${place(id)}`) ?? sections[section]?.[place(id)])?.trim()
    if (!text) throw new Error(`No name in section ${section} for ${id}`)
    return text
  })
  return {
    items: list(english.items, ITEMS),
    equipment: Object.fromEntries(Object.entries(english.equipment).map(([type, known]) => [type, list(known, EQUIPMENT[type])])),
    monsters: list(english.monsters, 0, (id) => WITHOUT_FORM.includes(id) ? MONSTERS + id : FORMS + id - WITHOUT_FORM.filter((skipped) => skipped < id).length),
    weaponClasses: list(english.weaponClasses, 0, (id) => WEAPONS[id]),
    awards: list(english.awards, 0, (id) => AWARDS + id),
  }
}

const CODES: Partial<Record<EditorLanguage, string>> = { 'zh-Hans': 'zh', 'zh-Hant': 'tw' }

/** Reads the names from an IPA, or from the package if the language has one. Throws for any file that is not one of the known ones. */
export async function loadNames(language: EditorLanguage, english: NameTables, ipa?: RandomAccess): Promise<NameTables> {
  const { restoredTexts, knownTexts } = await import('../../restored-content/restored')
  const packed = PACKAGES[language]
  let file: Uint8Array | undefined
  if (packed) {
    const path = `loc/${packed}/message_eur/str_tbl_e.pac`
    file = unzipSync(await loadTextPackage(packed), { filter: ({ name }) => name === path })[path]
  } else {
    const path = `message_eur/str_tbl_${IPA_FILES[language]}.pac`
    if (!ipa || !needsIpa(language)) throw new Error('No source for the names')
    const entry = findEntry(await readIndex(ipa), APP + path)
    if (!entry || entry.usize > 1024 * 1024) throw new Error('The IPA has no known text file')
    file = await readMember(ipa, entry)
    if (!knownTexts(path).includes(await sha256Hex(file))) throw new Error('The text file of the IPA is not a known one')
  }
  if (!file) throw new Error('The package has no text file')
  return nameTables(readSections(file), english, restoredTexts('str_tbl', CODES[language] ?? language))
}
