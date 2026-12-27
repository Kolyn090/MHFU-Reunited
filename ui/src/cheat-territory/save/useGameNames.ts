import { useEffect, useState } from 'react'
import type { RandomAccess } from '../../lib/zip'
import { loadNames, needsIpa } from './gameNames.ts'
import type { NameTables } from './names.ts'
import type { EditorLanguage } from './texts/index.ts'

export type NamesState = 'english' | 'choose' | 'reading' | 'ready' | 'reused' | 'incompatible' | 'package' | 'loaded'

const access = (file: File): RandomAccess => ({
  size: file.size,
  read: async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
})

interface Found { tables: NameTables; own: boolean }
interface Try { language: EditorLanguage; own: File | null; ipa: File | null }

/**
 * The names for a language: English until others are read. `ipa` is the file of the patcher, `own` one that was chosen only for the names.
 * Both are only read. Names that were read stay until the page is closed, also if the file is removed.
 */
export function useGameNames(language: EditorLanguage, english: NameTables, ipa: File | null) {
  const [own, setOwn] = useState<File | null>(null)
  const [found, setFound] = useState<Partial<Record<EditorLanguage, Found>>>({})
  const [failed, setFailed] = useState<Try | null>(null)
  const ready = found[language]
  const sources = needsIpa(language)

  useEffect(() => {
    if (language === 'en' || ready || (sources && !own && !ipa)) return
    let current = true
    const run = async () => {
      // The file that was chosen for the names comes first.
      for (const file of sources ? [own, ipa] : [null]) {
        if (sources && !file) continue
        try {
          const tables = await loadNames(language, english, file ? access(file) : undefined)
          if (current) setFound((old) => ({ ...old, [language]: { tables, own: file === own } }))
          return
        } catch { /* The next file, or English. */ }
      }
      if (current) setFailed({ language, own, ipa })
    }
    void run()
    return () => { current = false }
  }, [language, english, ready, sources, own, ipa])

  const refused = failed?.language === language && (!sources || (failed.own === own && failed.ipa === ipa))
  const state: NamesState = language === 'en' ? 'english' : ready ? (!sources ? 'loaded' : ready.own ? 'ready' : 'reused') :
    sources && !own && !ipa ? 'choose' : !refused ? 'reading' : sources ? 'incompatible' : 'package'
  return { tables: ready?.tables ?? english, state, choose: setOwn }
}
