import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, Check, Download, FolderOpen, Loader2, Pencil, Undo2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  EQUIPMENT_TYPES, PARTS, formatPlaytime, friendshipLevel, loadSave, readHunters, saveProblem,
  type EquipmentEntry, type GuildCard, type Hunter, type ItemEntry, type ReceivedCard,
} from './model.ts'
import {
  VALUE_LIMITS, applyDrafts, draftText, exportSave, isSize, itemKey, listChanges, nameKey, quantityLimit, monsterKey, removeDraft, setDraft, valueKey,
  type Change, type CountId, type Drafts, type EditId, type EditKey, type ItemArea, type SizeId, type ValueId,
} from './edit.ts'
import { MONSTER_LIMIT, MONSTER_LIST, hunted, monsterName, type Monster, type MonsterKind } from './monsters.ts'
import { NAME_LENGTH, type NameWords } from './nameRules.ts'
import { Names, type Name, type NameTables } from './names.ts'
import { translator, type EditorLanguage, type TextKey, type Translate } from './texts/index.ts'

const TABS = ['profile', 'items', 'equipment', 'card', 'statistics'] as const
type Tab = (typeof TABS)[number]

const VALUE_LABELS = { zenny: 'save.zenny', pokkePoints: 'save.pokke', playtime: 'save.playtime' } as const satisfies Record<ValueId, TextKey>
const COUNT_LABELS = {
  monstersSlain: 'save.count.of.slain', monstersCaptured: 'save.count.of.captured', monstersLargest: 'save.count.of.largest', monstersSmallest: 'save.count.of.smallest',
} as const satisfies Record<CountId | SizeId, TextKey>
const isCount = (id: EditId): id is CountId | SizeId => id in COUNT_LABELS

interface Words {
  t: Translate
  number: (value: number) => string
  /** The name of a monster, with its form if the game has one name for several. */
  monster: (names: Names, id: number) => Name
  value: (id: EditId, value: number | string) => string
  problem: (change: Change) => string
}
function wordsFor(language: EditorLanguage): Words {
  const t = translator(language)
  const format = new Intl.NumberFormat(language)
  const number = (value: number) => format.format(value)
  const value: Words['value'] = (id, found) =>
    typeof found === 'string' ? found : id === 'playtime' ? formatPlaytime(found) : isSize(id) && found === 0 ? t('save.none') : number(found)
  return {
    t, number, value,
    monster: (names, id) => monsterName(names, id, (form, monster) => t(`save.form.${form}`, { monster })),
    problem: ({ id, problem }) => {
      if (!problem) return ''
      if ('min' in problem) return t(`save.error.${problem.kind}`, { min: value(id, problem.min), max: value(id, problem.max) })
      return t(`save.error.name.${problem.kind}`, { number: NAME_LENGTH })
    },
  }
}
const WordsContext = createContext(wordsFor('en'))
const useWords = () => useContext(WordsContext)

interface EditorState {
  slot: number
  editing: boolean
  changes: ReadonlyMap<EditKey, Change>
  drafts: Drafts
  set: (key: EditKey, text: string) => void
  revert: (key: EditKey) => void
}
const EditorContext = createContext<EditorState | null>(null)
function useEditor(): EditorState {
  const editor = useContext(EditorContext)
  if (!editor) throw new Error('No editor')
  return editor
}

/** A value of the save. It shows the original if it was changed, and an entry field while editing. */
function Editable({ editKey, id, value, label, max = 0 }: { editKey: EditKey; id: EditId; value: number | string; label: string; max?: number | null }) {
  const { editing, changes, drafts, set, revert } = useEditor()
  const { t, value: show, problem } = useWords()
  const change = changes.get(editKey)
  const note = change && (
    <span className="block text-[12px] text-muted-foreground">
      {change.error ? <span className="text-destructive-foreground">{problem(change)}</span> : t('save.original', { value: show(id, change.original) })}
    </span>
  )
  if (!editing || max === null) return <><span className={change ? 'font-semibold' : ''}>{show(id, value)}</span>{note}</>
  return (
    <span className="inline-flex flex-col items-end">
      <span className="flex items-center justify-end gap-1">
        {change && (
          <button type="button" aria-label={t('save.revert.of', { label })} title={t('save.revert')} className="p-1 text-muted-foreground hover:text-foreground" onClick={() => revert(editKey)}><Undo2 className="size-3.5" /></button>
        )}
        <Input
          aria-label={label}
          aria-invalid={Boolean(change?.error)}
          inputMode={id === 'playtime' || id === 'name' ? 'text' : 'numeric'}
          spellCheck={false}
          autoComplete="off"
          className={`h-8 text-right tabular-nums ${id === 'itemBox' || id === 'itemPouch' ? 'w-16' : id === 'monstersSlain' || id === 'monstersCaptured' ? 'w-16 px-2' : id === 'name' ? 'w-44' : 'w-32'} ${change ? 'border-primary' : ''}`}
          value={drafts.get(editKey) ?? draftText(id, value)}
          onChange={(event) => set(editKey, event.target.value)}
        />
      </span>
      {note}
    </span>
  )
}

function NameText({ name }: { name: Name }) {
  const { t } = useWords()
  return (
    <span className={name.known ? '' : 'text-muted-foreground italic'}>
      {name.text} <span className="text-[12px] whitespace-nowrap text-muted-foreground not-italic">{t('save.id', { number: String(name.id) })}</span>
    </span>
  )
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="mt-6 first:mt-0">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-[13px] font-semibold tracking-tight">{title}</h2>
        {note && <span className="text-[12px] text-muted-foreground">{note}</span>}
      </div>
      {children}
    </section>
  )
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-[13px] text-muted-foreground">{children}</p>

function Values({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="divide-y divide-border rounded-lg border border-border text-[13px]">
      {rows.map(([label, value], index) => (
        <div key={index} className="flex items-baseline justify-between gap-4 px-3 py-2">
          <dt className="shrink-0 text-muted-foreground">{label}</dt>
          <dd className="min-w-0 text-right break-words tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** The columns from `right` on are aligned to the right. */
function Table({ head, rows, right = head.length - 1 }: { head: string[]; rows: { key: number; cells: ReactNode[] }[]; right?: number }) {
  return (
    <div className="max-h-[420px] overflow-auto rounded-lg border border-border">
      <table className="w-full text-[13px]">
        <thead className="sticky top-0 bg-background text-left text-[12px] text-muted-foreground">
          <tr>{head.map((label, index) => <th key={index} scope="col" className={`px-2 py-1.5 font-medium sm:px-3 ${index >= right ? 'text-right' : ''}`}>{label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={row.key}>
              {row.cells.map((cell, index) => <td key={index} className={`px-2 py-1.5 align-top sm:px-3 tabular-nums ${index >= right ? 'text-right' : ''}`}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Search does not depend on case, accents or full-width letters. Japanese voice marks do count. */
const searchable = (text: string) => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFKC').toLowerCase()

/** Filters a list by name or id. */
function useFilter<T>(entries: T[], nameOf: (entry: T) => Name) {
  const [text, setText] = useState('')
  const { t } = useWords()
  const wanted = searchable(text.trim())
  const shown = wanted ? entries.filter((entry) => {
    const name = nameOf(entry)
    return searchable(name.text).includes(wanted) || String(name.id) === wanted
  }) : entries
  const field = (label: string) => (
    <Input type="search" aria-label={label} placeholder={t('save.search')} value={text} className="mb-2 h-8" onChange={(event) => setText(event.target.value)} />
  )
  return { shown, field }
}

const itemRows = (t: Translate, slot: number, area: ItemArea, entries: ItemEntry[], names: Names) => entries.map((entry) => ({
  key: entry.position,
  cells: [entry.position, <NameText name={names.item(entry.id)} />, (
    <Editable
      editKey={itemKey(slot, area, entry.position)} id={area} value={entry.quantity} max={quantityLimit(area, entry.id)}
      label={t(area === 'itemPouch' ? 'save.quantity.of.pouch' : 'save.quantity.of.box', { item: names.item(entry.id).text, number: entry.position })}
    />
  )],
}))

function Items({ hunter, names }: { hunter: Hunter; names: Names }) {
  const { shown, field } = useFilter(hunter.itemBox, (entry) => names.item(entry.id))
  const { slot } = useEditor()
  const { t } = useWords()
  const head = [t('save.position'), t('save.item'), t('save.quantity')]
  return (
    <>
      <Section title={t('save.pouch')}>{hunter.pouch.length ? <Table head={head} rows={itemRows(t, slot, 'itemPouch', hunter.pouch, names)} /> : <Empty>{t('save.pouch.empty')}</Empty>}</Section>
      <Section title={t('save.box')} note={t('save.used', { number: hunter.itemBox.length })}>
        {hunter.itemBox.length ? <>{field(t('save.box.find'))}{shown.length ? <Table head={head} rows={itemRows(t, slot, 'itemBox', shown, names)} /> : <Empty>{t('save.nothing')}</Empty>}</> : <Empty>{t('save.box.empty')}</Empty>}
      </Section>
    </>
  )
}

function Parts({ parts, names }: { parts: ({ type: number; id: number } | null)[]; names: Names }) {
  const { t } = useWords()
  return <Values rows={PARTS.map((name, part) => {
    const label = t(`save.part.${name}`)
    const entry = parts[part]
    return [label, entry && entry.id !== 0 ? <NameText name={names.equipment(entry.type, entry.id)} /> : <span className="text-muted-foreground">{t('save.none')}</span>]
  })} />
}

function Equipment({ hunter, names }: { hunter: Hunter; names: Names }) {
  const { t } = useWords()
  const nameOf = (entry: EquipmentEntry) => names.equipment(entry.type, entry.id)
  const { shown, field } = useFilter(hunter.equipmentBox, nameOf)
  return (
    <>
      <Section title={t('save.equipped')}><Parts parts={hunter.equipped} names={names} /></Section>
      <Section title={t('save.equipbox')} note={t('save.used', { number: hunter.equipmentBox.length })}>
        {hunter.equipmentBox.length ? <>{field(t('save.equipbox.find'))}{shown.length ? (
          <Table head={[t('save.position'), t('save.tab.equipment'), t('save.type')]} rows={shown.map((entry) => ({
            key: entry.position,
            cells: [entry.position, <NameText name={nameOf(entry)} />, entry.type in EQUIPMENT_TYPES ? t(`save.${EQUIPMENT_TYPES[entry.type]}`) : t('save.type.unknown', { number: entry.type })],
          }))} />
        ) : <Empty>{t('save.nothing')}</Empty>}</> : <Empty>{t('save.box.empty')}</Empty>}
      </Section>
      <Section title={t('save.sets')}>
        {hunter.equipmentSets.length ? hunter.equipmentSets.map((set) => (
          <details key={set.position} className="mb-1.5">
            <summary className="cursor-pointer py-1 text-[13px]">{t('save.set', { number: set.position })}</summary>
            <Parts parts={set.parts} names={names} />
          </details>
        )) : <Empty>{t('save.sets.none')}</Empty>}
      </Section>
    </>
  )
}

function CardDetails({ card, names, more = [] }: { card: GuildCard; names: Names; more?: [string, ReactNode][] }) {
  const { t, number } = useWords()
  return (
    <div className="space-y-3">
      <Values rows={[
        [t('save.name'), card.name], ...more,
        [t('save.greeting'), card.greeting ? <span className="whitespace-pre-line">{card.greeting}</span> : <span className="text-muted-foreground">{t('save.none')}</span>],
        [t('save.unity'), number(friendshipLevel(card.unity))], [t('save.quests'), number(card.questsCompleted)],
        [t('save.comrades.given'), number(card.comradesGiven)], [t('save.comrades.received'), number(card.comradesReceived)],
      ]} />
      <Parts parts={card.equipment} names={names} />
    </div>
  )
}

function Cards({ hunter, names }: { hunter: Hunter; names: Names }) {
  const { t, number } = useWords()
  return (
    <>
      <Section title={t('save.card.own')}><CardDetails card={hunter.card} names={names} /></Section>
      <Section title={t('save.card.received')} note={t('save.card.count', { number: hunter.receivedCards.length })}>
        {hunter.receivedCards.length ? hunter.receivedCards.map((card: ReceivedCard) => (
          <details key={card.position} className="mb-1.5">
            <summary className="cursor-pointer py-1 text-[13px]">{card.name}</summary>
            <CardDetails card={card} names={names} more={[[t('save.friendship'), number(card.friendship)]]} />
          </details>
        )) : <Empty>{t('save.card.none')}</Empty>}
      </Section>
    </>
  )
}

type MonsterFilter = 'recorded' | 'all' | Exclude<MonsterKind, 'locked'>
const MONSTER_FILTERS = {
  recorded: 'save.filter.recorded', all: 'save.filter.all', capturable: 'save.filter.capturable', slainOnly: 'save.filter.slain', small: 'save.filter.small',
} as const satisfies Record<MonsterFilter, TextKey>

/** The first words of a text, up to its first colon, in bold. */
function Emphasis({ text }: { text: string }) {
  const end = text.search(/[:：]/) + 1
  return <><strong className="font-semibold text-foreground">{text.slice(0, end)}</strong>{text.slice(end)}</>
}

function MonsterRecords({ hunter, names }: { hunter: Hunter; names: Names }) {
  const { slot, editing, changes } = useEditor()
  const { t, monster: named } = useWords()
  const [chosen, setChosen] = useState<MonsterFilter | null>(null)
  const filter = chosen ?? (editing ? 'all' : 'recorded')
  const recorded = new Map(hunter.monsters.map((entry) => [entry.id, entry]))
  const changed = (id: number) => changes.has(monsterKey(slot, 'monstersSlain', id)) || changes.has(monsterKey(slot, 'monstersCaptured', id))
  const { shown, field } = useFilter(
    MONSTER_LIST.filter(({ id, kind }) => filter === 'all' || (filter === 'recorded' ? recorded.has(id) || changed(id) : kind === filter)),
    ({ id }) => named(names, id),
  )
  const count = ({ id: monster, kind }: Monster, id: CountId, value: number) => {
    const possible = id === 'monstersSlain' ? kind !== 'locked' : kind === 'capturable'
    // An unusual number in the save is shown, but it can not be changed.
    if (!possible && value === 0) return <span className="text-[12px] text-muted-foreground">{t(kind === 'locked' ? 'save.locked' : 'save.impossible')}</span>
    return <Editable editKey={monsterKey(slot, id, monster)} id={id} value={value} max={possible ? MONSTER_LIMIT : null} label={t(COUNT_LABELS[id], { monster: named(names, monster).text })} />
  }
  return (
    <Section title={t('save.records')} note={t('save.records.count', { number: hunter.monsters.length })}>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">{field(t('save.records.find'))}</div>
        <select aria-label={t('save.records.show')} className="h-8 max-w-[45%] rounded-md border border-input bg-background px-2 text-[13px] text-foreground" value={filter} onChange={(event) => setChosen(event.target.value as MonsterFilter)}>
          {Object.entries(MONSTER_FILTERS).map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
        </select>
      </div>
      {shown.length ? <Table head={[t('save.monster'), t('save.slain'), t('save.captured')]} right={1} rows={shown.map((monster) => {
        const { slain, captured } = recorded.get(monster.id) ?? { slain: 0, captured: 0 }
        return {
          key: monster.id,
          cells: [
            <><NameText name={named(names, monster.id)} /><span className="block text-[12px] text-muted-foreground">{t('save.hunted', { number: hunted(slain, captured) })}</span></>,
            count(monster, 'monstersSlain', slain), count(monster, 'monstersCaptured', captured),
          ],
        }
      })} /> : <Empty>{t(filter === 'recorded' && !recorded.size ? 'save.records.none' : 'save.nothing')}</Empty>}
      {(editing || [...changes.values()].some(({ id }) => isCount(id))) && (
        <div className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-muted-foreground">
          <p>{t('save.records.note1', { rathian: names.monster(1).text, pink: names.monster(37).text, gold: names.monster(42).text })}</p>
          <p><Emphasis text={t('save.records.note2')} /></p>
          <p>{t('save.records.note3')}</p>
        </div>
      )}
    </Section>
  )
}

function Statistics({ hunter, names }: { hunter: Hunter; names: Names }) {
  const { t, number } = useWords()
  return (
    <>
      <MonsterRecords hunter={hunter} names={names} />
      <Section title={t('save.weapons')}>
        <Values rows={hunter.card.weaponUse.map((count, id) => [names.weaponClass(id).text, number(count)])} />
      </Section>
      <Section title={t('save.awards')} note={t('save.awards.count', { number: hunter.card.awards.length })}>
        {hunter.card.awards.length ? (
          <ul className="grid gap-x-4 gap-y-1 text-[13px] sm:grid-cols-2">
            {hunter.card.awards.map((id) => <li key={id}><NameText name={names.award(id)} /></li>)}
          </ul>
        ) : <Empty>{t('save.awards.none')}</Empty>}
      </Section>
    </>
  )
}

function Details({ hunter, tab, names }: { hunter: Hunter; tab: Tab; names: Names }) {
  if (tab === 'items') return <Items hunter={hunter} names={names} />
  if (tab === 'equipment') return <Equipment hunter={hunter} names={names} />
  if (tab === 'card') return <Cards hunter={hunter} names={names} />
  if (tab === 'statistics') return <Statistics hunter={hunter} names={names} />
  return <Profile hunter={hunter} />
}

function Profile({ hunter }: { hunter: Hunter }) {
  const { slot, editing, changes } = useEditor()
  const { t, number } = useWords()
  const value = (id: ValueId): [string, ReactNode] => [t(VALUE_LABELS[id]), (
    <Editable editKey={valueKey(slot, id)} id={id} value={hunter[id]} label={t(VALUE_LABELS[id])} max={VALUE_LIMITS[id]} />
  )]
  return (
    <Section title={t('save.tab.profile')}>
      <Values rows={[
        [t('save.name'), <Editable editKey={nameKey(slot)} id="name" value={hunter.name} label={t('save.name')} />],
        value('playtime'), value('zenny'), value('pokkePoints'), [t('save.guild'), number(hunter.guildPoints)],
      ]} />
      {(editing || changes.has(nameKey(slot))) && (
        <p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">
          {t('save.name.note')}
        </p>
      )}
    </Section>
  )
}

function Summary({ changes, hunters, names, onRevert, onDiscard, onExport, busy }: {
  changes: Change[]; hunters: (Hunter | null)[]; names: Names; onRevert: (key: EditKey) => void; onDiscard: () => void; onExport: () => void; busy: boolean
}) {
  const { t, value: show, monster: named } = useWords()
  const label = ({ id, itemId, position = 0 }: Change): string => {
    if (isCount(id)) return t(COUNT_LABELS[id], { monster: named(names, position).text })
    if (id === 'itemPouch' || id === 'itemBox') return t(id === 'itemPouch' ? 'save.change.item.pouch' : 'save.change.item.box', { item: names.item(itemId ?? 0).text, number: position })
    return t(id === 'name' ? 'save.name' : VALUE_LABELS[id])
  }
  const invalid = changes.filter(({ error }) => error).length
  return (
    <section aria-label={t('save.pending.region')} className="mt-7 rounded-lg border border-input p-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[13px] font-semibold tracking-tight">{t('save.pending', { number: changes.length })}</h2>
        <Button variant="ghost" size="sm" onClick={onDiscard}><Undo2 />{t('save.discard')}</Button>
      </div>
      <ul className="mt-1 max-h-[320px] divide-y divide-border overflow-auto text-[13px]">
        {changes.map((change) => (
          <li key={change.key} className="flex items-center justify-between gap-3 py-1.5">
            <span className="min-w-0">
              <span className="block text-[12px] text-muted-foreground">{t('save.change.place', { number: change.slot + 1, hunter: hunters[change.slot]?.name ?? '' })}</span>
              {label(change)}
              {change.automatic && <span className="block text-[12px] text-muted-foreground">{t('save.change.auto')}</span>}
            </span>
            <span className="flex shrink-0 items-center gap-1 text-right tabular-nums">
              <span className="text-muted-foreground line-through">{show(change.id, change.original)}</span>
              {change.value === null ? <span className="ml-1 text-destructive-foreground">{t('save.invalid')}</span> : <span className="ml-1 font-semibold">{show(change.id, change.value)}</span>}
              {change.automatic ? <span className="w-[22px]" /> : <button type="button" aria-label={t('save.revert.slot', { label: label(change), number: change.slot + 1 })} title={t('save.revert')} className="p-1 text-muted-foreground hover:text-foreground" onClick={() => onRevert(change.key)}><X className="size-3.5" /></button>}
            </span>
          </li>
        ))}
      </ul>
      <Button className="guild-primary mt-3 w-full" disabled={invalid > 0 || busy} onClick={onExport}>
        {busy ? <Loader2 className="animate-spin" /> : <Download />}
        {t('save.export')}
      </Button>
      <p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">
        {t(invalid > 0 ? 'save.export.fix' : 'save.export.note')}
      </p>
    </section>
  )
}

/** Offers a file made in this tab as a download. */
function offerDownload(file: Uint8Array) {
  const url = URL.createObjectURL(new Blob([file as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'savedata.dat'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export interface EditorProps {
  language: EditorLanguage
  /** The names of the game, in any language. */
  tables: NameTables | undefined
  /** The words that a new hunter name must not contain. */
  words: NameWords | null
  /** Shown above the file. */
  children?: ReactNode
}

/** The whole editor. A new language or new names change only what is written on the page: the open save and the pending changes stay as they are. */
export function Editor({ language, tables, words, children }: EditorProps) {
  const [fileName, setFileName] = useState('')
  const [body, setBody] = useState<Uint8Array | null>(null)
  const [drafts, setDrafts] = useState<Drafts>(new Map())
  const [editing, setEditing] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exported, setExported] = useState(0)
  const [selected, setSelected] = useState(0)
  const [tab, setTab] = useState<Tab>('profile')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<TextKey | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  const texts = useMemo(() => wordsFor(language), [language])
  const { t } = texts
  const names = useMemo(() => new Names(tables, (kind, number) => t(`save.unknown.${kind}`, { number: String(number) })), [tables, t])
  const changes = useMemo(() => (body ? listChanges(body, drafts, words) : []), [body, drafts, words])
  // The original stays in `body`. The page shows a copy with the valid changes.
  const hunters = useMemo(() => (body ? readHunters(applyDrafts(body, drafts, words)) : null), [body, drafts, words])
  const hunter = hunters?.[selected] ?? null
  const pending = changes.length > 0

  useEffect(() => {
    if (!pending) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [pending])

  const update = (next: Drafts) => {
    setDrafts(next)
    setExported(0)
    setError(null)
  }
  const mayLeave = () => !pending || window.confirm(t('save.discard.ask'))

  const close = () => {
    request.current++
    setBody(null)
    setDrafts(new Map())
    setEditing(false)
    setExporting(false)
    setExported(0)
    setFileName('')
    setError(null)
    setBusy(false)
  }

  const open = async (file: File) => {
    close()
    const own = request.current
    setFileName(file.name)
    setBusy(true)
    try {
      const decoded = await loadSave(file)
      if (own !== request.current) return
      setBody(decoded)
      setSelected(Math.max(0, readHunters(decoded).findIndex((entry) => entry !== null)))
      setTab('profile')
    } catch (reason) {
      if (own === request.current) setError(`save.error.${saveProblem(reason)}`)
    } finally {
      if (own === request.current) setBusy(false)
    }
  }

  const save = async () => {
    if (!body) return
    const own = request.current
    setExporting(true)
    setError(null)
    try {
      const file = await exportSave(body, drafts, words)
      if (own !== request.current) return
      offerDownload(file)
      setExported(changes.length)
    } catch {
      if (own === request.current) setError('save.export.failed')
    } finally {
      if (own === request.current) setExporting(false)
    }
  }

  const alert = error && (
    <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-border bg-background px-3 py-2.5 text-[13px] leading-relaxed text-foreground">
      <AlertCircle className="mt-px size-4 shrink-0" />
      <span>{t(error)}</span>
    </div>
  )

  const editor: EditorState = {
    slot: selected, editing, drafts,
    changes: new Map(changes.map((change) => [change.key, change])),
    set: (key, text) => { if (body) update(setDraft(body, drafts, key, text)) },
    revert: (key) => update(removeDraft(drafts, key)),
  }

  return (
    <WordsContext.Provider value={texts}>
      <div>
        <div>
          {children}
          <input
            ref={inputRef}
            data-testid="save-input"
            type="file"
            aria-label={t('save.field')}
            tabIndex={-1}
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file && mayLeave()) void open(file)
            }}
          />
          <div className="guild-file">
            <Button variant="outline" className="guild-secondary shrink-0" onClick={() => inputRef.current?.click()}>
              {busy ? <Loader2 className="animate-spin" /> : <FolderOpen />}
              {t('save.choose')}
            </Button>
            {fileName ? (
              <div className="flex min-w-0 flex-1 items-center gap-1 text-[13px]">
                <span className="truncate">{fileName}</span>
                <button type="button" aria-label={t('save.close')} className="ml-1 shrink-0 p-1 text-muted-foreground hover:text-foreground" onClick={() => { if (mayLeave()) close() }}><X className="size-3.5" /></button>
              </div>
            ) : <span className="text-[12px] text-muted-foreground">{t('file.none')}</span>}
          </div>

          {!body && alert}

          {hunters && (
            <>
              <div className="mt-5 grid grid-cols-3 gap-1.5" role="group" aria-label={t('save.slots')}>
                {hunters.map((entry, index) => (
                  <Button
                    key={index}
                    variant="outline"
                    aria-pressed={index === selected}
                    className="guild-profile guild-slot"
                    onClick={() => setSelected(index)}
                  >
                    <span className="text-[12px] font-normal opacity-60">{t('save.slot', { number: index + 1 })}</span>
                    <span className="max-w-full truncate text-[12px]">{entry ? entry.name : t('save.slot.empty')}</span>
                  </Button>
                ))}
              </div>
              <nav className="mt-4 mb-5 flex gap-1 overflow-x-auto border-b border-border" aria-label={t('save.contents')}>
                {TABS.map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-current={name === tab ? 'page' : undefined}
                    className={`shrink-0 border-b-2 px-1.5 py-2 sm:px-2.5 text-[13px] ${name === tab ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                    onClick={() => setTab(name)}
                  >
                    {t(`save.tab.${name}`)}
                  </button>
                ))}
              </nav>
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="text-[12px] text-muted-foreground">
                  {t(editing ? 'save.edit.note' : 'save.view')}
                </p>
                <Button variant="outline" className="guild-profile guild-edit" aria-pressed={editing} onClick={() => setEditing(!editing)}>
                  {editing ? <Check /> : <Pencil />}{t(editing ? 'save.done' : 'save.edit')}
                </Button>
              </div>
              <div>
                <EditorContext.Provider value={editor}>
                  {hunter ? <Details key={`${selected}-${tab}`} hunter={hunter} tab={tab} names={names} /> : <Empty>{t('save.slot.none')}</Empty>}
                </EditorContext.Provider>
              </div>
              {pending && <Summary changes={changes} hunters={hunters} names={names} busy={exporting} onRevert={editor.revert} onDiscard={() => update(new Map())} onExport={() => void save()} />}
              {alert}
              {exported > 0 && <p role="status" className="mt-3 flex items-start gap-2 text-[13px]"><Check className="mt-0.5 size-4 shrink-0" />{t(new Intl.PluralRules(language).select(exported) === 'one' ? 'save.exported.one' : 'save.exported.other', { number: exported })}</p>}
            </>
          )}

          <p className="mt-6 text-[12px] leading-relaxed text-muted-foreground">
            {t('save.privacy')}
          </p>
        </div>
      </div>
    </WordsContext.Provider>
  )
}
