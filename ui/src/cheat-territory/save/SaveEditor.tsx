import { useMemo, useRef } from 'react'
import { Loader2, Upload } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Editor } from './Editor.tsx'
import english from './names.en.json'
import fingerprints from './nameFingerprints.json'
import { nameWords } from './nameRules.ts'
import words from './nameWords.json'
import { translator, type EditorLanguage, type TextKey } from './texts/index.ts'
import { useGameNames, type NamesState } from './useGameNames.ts'

const HUNTER_WORDS = nameWords(words, fingerprints)
const NOTES: Partial<Record<NamesState, TextKey>> = {
  choose: 'names.english', reading: 'names.reading', ready: 'names.ready', reused: 'names.reused', incompatible: 'names.incompatible', package: 'names.package',
}

/** The Save Editor of Cheat Territory. Everything stays in this browser tab. `ipa` is the file of the patcher. It is only read for names. */
export default function SaveEditor({ label, language, ipa }: { label: string; language: EditorLanguage; ipa: File | null }) {
  const t = useMemo(() => translator(language), [language])
  const { tables, state, choose } = useGameNames(language, english, ipa)
  const input = useRef<HTMLInputElement>(null)
  const note = NOTES[state], asks = state === 'choose' || state === 'incompatible'
  return (
    <section className="guild-section" aria-label={label}>
      <Editor language={language} tables={tables} words={HUNTER_WORDS}>
        {note && (
          <div className="guild-names" data-testid="names" data-state={state}>
            <p className="guild-muted" role="status">
              {state === 'reading' && <Loader2 className="guild-spinner inline size-4" aria-hidden="true" />} {t(note)}
            </p>
            {asks && (
              <>
                <Button variant="outline" className="guild-secondary" onClick={() => input.current?.click()}><Upload />{t('names.choose')}</Button>
                <p className="guild-muted">{t('names.privacy')}</p>
              </>
            )}
            <input
              ref={input}
              data-testid="names-input"
              type="file"
              accept=".ipa,application/octet-stream"
              className="sr-only"
              tabIndex={-1}
              aria-label={t('names.choose')}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) choose(file)
              }}
            />
          </div>
        )}
      </Editor>
    </section>
  )
}
