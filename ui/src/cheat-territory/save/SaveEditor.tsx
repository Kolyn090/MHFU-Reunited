import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, Check, Download, FolderOpen, Loader2, Pencil, Undo2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import english from './names.en.json'
import fingerprints from './nameFingerprints.json'
import words from './nameWords.json'
import {
  EQUIPMENT_TYPES, PARTS, errorMessage, loadSave, readHunters,
  type EquipmentEntry, type GuildCard, type Hunter, type ItemEntry, type ReceivedCard,
} from './model.ts'
import {
  VALUE_LIMITS, applyDrafts, draftText, exportSave, formatValue, itemKey, listChanges, nameKey, quantityLimit, monsterKey, removeDraft, setDraft, valueKey,
  type Change, type CountId, type Drafts, type EditId, type EditKey, type ItemArea, type SizeId, type ValueId,
} from './edit.ts'
import { MONSTER_LIMIT, MONSTER_LIST, hunted, monsterName, type Monster, type MonsterKind } from './monsters.ts'
import { nameWords } from './nameRules.ts'
import { Names, type Name } from './names.ts'

const NAMES = new Names(english)
const HUNTER_WORDS = nameWords(words, fingerprints)

const TABS = ['Profile', 'Items', 'Equipment', 'Guild Card', 'Statistics'] as const
type Tab = (typeof TABS)[number]

const number = new Intl.NumberFormat('en')
const VALUE_LABELS: Record<ValueId, string> = { zenny: 'Zenny', pokkePoints: 'Pokke Points', playtime: 'Playtime' }
const MONSTER_LABELS: Record<CountId | SizeId, string> = { monstersSlain: 'slain', monstersCaptured: 'captured', monstersLargest: 'largest size', monstersSmallest: 'smallest size' }
const AREA_LABELS: Record<ItemArea, string> = { itemPouch: 'pouch', itemBox: 'box' }

interface Editor {
  slot: number
  editing: boolean
  changes: ReadonlyMap<EditKey, Change>
  drafts: Drafts
  set: (key: EditKey, text: string) => void
  revert: (key: EditKey) => void
}
const EditorContext = createContext<Editor | null>(null)
function useEditor(): Editor {
  const editor = useContext(EditorContext)
  if (!editor) throw new Error('No editor')
  return editor
}

/** A value of the save. It shows the original if it was changed, and an entry field while editing. */
function Editable({ editKey, id, value, label, max = 0 }: { editKey: EditKey; id: EditId; value: number | string; label: string; max?: number | null }) {
  const { editing, changes, drafts, set, revert } = useEditor()
  const change = changes.get(editKey)
  const note = change && (
    <span className="block text-[12px] text-muted-foreground">
      {change.error ? <span className="text-destructive-foreground">{change.error}</span> : `Original: ${formatValue(id, change.original)}`}
    </span>
  )
  if (!editing || max === null) return <><span className={change ? 'font-semibold' : ''}>{formatValue(id, value)}</span>{note}</>
  return (
    <span className="inline-flex flex-col items-end">
      <span className="flex items-center justify-end gap-1">
        {change && (
          <button type="button" aria-label={`Revert ${label}`} title="Revert" className="p-1 text-muted-foreground hover:text-foreground" onClick={() => revert(editKey)}><Undo2 className="size-3.5" /></button>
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
  return (
    <span className={name.known ? '' : 'text-muted-foreground italic'}>
      {name.text} <span className="text-[12px] whitespace-nowrap text-muted-foreground not-italic">ID {name.id}</span>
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
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 px-3 py-2">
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
          <tr>{head.map((label, index) => <th key={label} scope="col" className={`px-2 py-1.5 font-medium sm:px-3 ${index >= right ? 'text-right' : ''}`}>{label}</th>)}</tr>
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

/** Filters a list by name or id. */
function useFilter<T>(entries: T[], nameOf: (entry: T) => Name) {
  const [text, setText] = useState('')
  const wanted = text.trim().toLocaleLowerCase()
  const shown = wanted ? entries.filter((entry) => {
    const name = nameOf(entry)
    return name.text.toLocaleLowerCase().includes(wanted) || String(name.id) === wanted
  }) : entries
  const field = (label: string) => (
    <Input type="search" aria-label={label} placeholder="Find a name or ID" value={text} className="mb-2 h-8" onChange={(event) => setText(event.target.value)} />
  )
  return { shown, field }
}

const itemRows = (slot: number, area: ItemArea, entries: ItemEntry[], names: Names) => entries.map((entry) => ({
  key: entry.position,
  cells: [entry.position, <NameText name={names.item(entry.id)} />, (
    <Editable
      editKey={itemKey(slot, area, entry.position)} id={area} value={entry.quantity} max={quantityLimit(area, entry.id)}
      label={`Quantity of ${names.item(entry.id).text}, ${AREA_LABELS[area]} position ${entry.position}`}
    />
  )],
}))

function Items({ hunter, names }: { hunter: Hunter; names: Names }) {
  const { shown, field } = useFilter(hunter.itemBox, (entry) => names.item(entry.id))
  const { slot } = useEditor()
  const head = ['Position', 'Item', 'Quantity']
  return (
    <>
      <Section title="Item pouch">{hunter.pouch.length ? <Table head={head} rows={itemRows(slot, 'itemPouch', hunter.pouch, names)} /> : <Empty>The pouch is empty.</Empty>}</Section>
      <Section title="Item box" note={`${hunter.itemBox.length} positions used`}>
        {hunter.itemBox.length ? <>{field('Find an item in the box')}{shown.length ? <Table head={head} rows={itemRows(slot, 'itemBox', shown, names)} /> : <Empty>Nothing found.</Empty>}</> : <Empty>The box is empty.</Empty>}
      </Section>
    </>
  )
}

function Parts({ parts, names }: { parts: ({ type: number; id: number } | null)[]; names: Names }) {
  return <Values rows={PARTS.map((label, part) => {
    const entry = parts[part]
    return [label, entry && entry.id !== 0 ? <NameText name={names.equipment(entry.type, entry.id)} /> : <span className="text-muted-foreground">None</span>]
  })} />
}

function Equipment({ hunter, names }: { hunter: Hunter; names: Names }) {
  const nameOf = (entry: EquipmentEntry) => names.equipment(entry.type, entry.id)
  const { shown, field } = useFilter(hunter.equipmentBox, nameOf)
  return (
    <>
      <Section title="Equipped"><Parts parts={hunter.equipped} names={names} /></Section>
      <Section title="Equipment box" note={`${hunter.equipmentBox.length} positions used`}>
        {hunter.equipmentBox.length ? <>{field('Find equipment in the box')}{shown.length ? (
          <Table head={['Position', 'Equipment', 'Type']} rows={shown.map((entry) => ({
            key: entry.position,
            cells: [entry.position, <NameText name={nameOf(entry)} />, EQUIPMENT_TYPES[entry.type] ?? `Unknown type ${entry.type}`],
          }))} />
        ) : <Empty>Nothing found.</Empty>}</> : <Empty>The box is empty.</Empty>}
      </Section>
      <Section title="Equipment sets">
        {hunter.equipmentSets.length ? hunter.equipmentSets.map((set) => (
          <details key={set.position} className="mb-1.5">
            <summary className="cursor-pointer py-1 text-[13px]">Set {set.position}</summary>
            <Parts parts={set.parts} names={names} />
          </details>
        )) : <Empty>No sets are stored.</Empty>}
      </Section>
    </>
  )
}

function CardDetails({ card, names, more = [] }: { card: GuildCard; names: Names; more?: [string, ReactNode][] }) {
  return (
    <div className="space-y-3">
      <Values rows={[
        ['Name', card.name], ...more,
        ['Greeting', card.greeting ? <span className="whitespace-pre-line">{card.greeting}</span> : <span className="text-muted-foreground">None</span>],
        ['Unity', number.format(card.unity)], ['Quests completed', number.format(card.questsCompleted)],
        ['Comrades given', number.format(card.comradesGiven)], ['Comrades received', number.format(card.comradesReceived)],
      ]} />
      <Parts parts={card.equipment} names={names} />
    </div>
  )
}

function Cards({ hunter, names }: { hunter: Hunter; names: Names }) {
  return (
    <>
      <Section title="Own Guild Card"><CardDetails card={hunter.card} names={names} /></Section>
      <Section title="Received Guild Cards" note={`${hunter.receivedCards.length} of 96`}>
        {hunter.receivedCards.length ? hunter.receivedCards.map((card: ReceivedCard) => (
          <details key={card.position} className="mb-1.5">
            <summary className="cursor-pointer py-1 text-[13px]">{card.name}</summary>
            <CardDetails card={card} names={names} more={[['Friendship', number.format(card.friendship)]]} />
          </details>
        )) : <Empty>No cards have been received.</Empty>}
      </Section>
    </>
  )
}

type MonsterFilter = 'recorded' | 'all' | Exclude<MonsterKind, 'locked'>
const MONSTER_FILTERS: Record<MonsterFilter, string> = {
  recorded: 'With hunts', all: 'All monsters', capturable: 'Can be captured', slainOnly: 'Elder dragons and others', small: 'Small monsters',
}

function MonsterRecords({ hunter, names }: { hunter: Hunter; names: Names }) {
  const { slot, editing, changes } = useEditor()
  const [chosen, setChosen] = useState<MonsterFilter | null>(null)
  const filter = chosen ?? (editing ? 'all' : 'recorded')
  const recorded = new Map(hunter.monsters.map((entry) => [entry.id, entry]))
  const changed = (id: number) => changes.has(monsterKey(slot, 'monstersSlain', id)) || changes.has(monsterKey(slot, 'monstersCaptured', id))
  const { shown, field } = useFilter(
    MONSTER_LIST.filter(({ id, kind }) => filter === 'all' || (filter === 'recorded' ? recorded.has(id) || changed(id) : kind === filter)),
    ({ id }) => monsterName(names, id),
  )
  const count = ({ id: monster, kind }: Monster, id: CountId, value: number) => {
    const possible = id === 'monstersSlain' ? kind !== 'locked' : kind === 'capturable'
    // An unusual number in the save is shown, but it can not be changed.
    if (!possible && value === 0) return <span className="text-[12px] text-muted-foreground">{kind === 'locked' ? 'Locked' : 'Not possible'}</span>
    return <Editable editKey={monsterKey(slot, id, monster)} id={id} value={value} max={possible ? MONSTER_LIMIT : null} label={`${monsterName(names, monster).text}, ${MONSTER_LABELS[id]}`} />
  }
  return (
    <Section title="Monster Records" note={`${hunter.monsters.length} with hunts`}>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">{field('Find a monster')}</div>
        <select aria-label="Show monsters" className="h-8 max-w-[45%] rounded-md border border-input bg-background px-2 text-[13px] text-foreground" value={filter} onChange={(event) => setChosen(event.target.value as MonsterFilter)}>
          {Object.entries(MONSTER_FILTERS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </div>
      {shown.length ? <Table head={['Monster', 'Slain', 'Captured']} right={1} rows={shown.map((monster) => {
        const { slain, captured } = recorded.get(monster.id) ?? { slain: 0, captured: 0 }
        return {
          key: monster.id,
          cells: [
            <><NameText name={monsterName(names, monster.id)} /><span className="block text-[12px] text-muted-foreground">Hunted: {number.format(hunted(slain, captured))}</span></>,
            count(monster, 'monstersSlain', slain), count(monster, 'monstersCaptured', captured),
          ],
        }
      })} /> : <Empty>{filter === 'recorded' && !recorded.size ? 'No hunts are recorded.' : 'Nothing found.'}</Empty>}
      {(editing || [...changes.values()].some(({ id }) => id in MONSTER_LABELS)) && (
        <div className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-muted-foreground">
          <p>Hunted is slain plus captured. The game itself mostly shows the total of a monster and its variants, for example Rathian, Pink Rathian and Gold Rathian together.</p>
          <p>
            <strong className="font-semibold text-foreground">Higher counts can unlock things in the game:</strong> titles, awards, training quests and other quests. The game does this
            itself, at its next check. Lower counts do not necessarily take these back. Keep the original save if you may want to return to it.
          </p>
          <p>A monster without hunts may also get the normal size, 100, as its largest and smallest size. The list of pending changes shows this. Sizes that the save already has are kept.</p>
        </div>
      )}
    </Section>
  )
}

function Statistics({ hunter, names }: { hunter: Hunter; names: Names }) {
  return (
    <>
      <MonsterRecords hunter={hunter} names={names} />
      <Section title="Weapon use">
        <Values rows={hunter.card.weaponUse.map((count, id) => [names.weaponClass(id).known ? names.weaponClass(id).text : `Unknown weapon class ${id}`, number.format(count)])} />
      </Section>
      <Section title="Awards" note={`${hunter.card.awards.length} received`}>
        {hunter.card.awards.length ? (
          <ul className="grid gap-x-4 gap-y-1 text-[13px] sm:grid-cols-2">
            {hunter.card.awards.map((id) => <li key={id}><NameText name={names.award(id)} /></li>)}
          </ul>
        ) : <Empty>No awards have been received.</Empty>}
      </Section>
    </>
  )
}

function Details({ hunter, tab, names }: { hunter: Hunter; tab: Tab; names: Names }) {
  if (tab === 'Items') return <Items hunter={hunter} names={names} />
  if (tab === 'Equipment') return <Equipment hunter={hunter} names={names} />
  if (tab === 'Guild Card') return <Cards hunter={hunter} names={names} />
  if (tab === 'Statistics') return <Statistics hunter={hunter} names={names} />
  return <Profile hunter={hunter} />
}

function Profile({ hunter }: { hunter: Hunter }) {
  const { slot, editing, changes } = useEditor()
  const value = (id: ValueId): [string, ReactNode] => [VALUE_LABELS[id], (
    <Editable editKey={valueKey(slot, id)} id={id} value={hunter[id]} label={VALUE_LABELS[id]} max={VALUE_LIMITS[id]} />
  )]
  return (
    <Section title="Profile">
      <Values rows={[
        ['Name', <Editable editKey={nameKey(slot)} id="name" value={hunter.name} label="Name" />],
        value('playtime'), value('zenny'), value('pokkePoints'), ['Guild Points', number.format(hunter.guildPoints)],
      ]} />
      {(editing || changes.has(nameKey(slot))) && (
        <p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">
          A new name also goes on the own Guild Card and on the hunter's own Felynes. Records of the past and other hunters' cards keep the old name.
          Other players may need to exchange Guild Cards with this hunter again.
        </p>
      )}
    </Section>
  )
}

function Summary({ changes, hunters, names, onRevert, onDiscard, onExport, busy }: {
  changes: Change[]; hunters: (Hunter | null)[]; names: Names; onRevert: (key: EditKey) => void; onDiscard: () => void; onExport: () => void; busy: boolean
}) {
  const label = ({ id, itemId, position }: Change) =>
    id === 'monstersSlain' || id === 'monstersCaptured' || id === 'monstersLargest' || id === 'monstersSmallest' ? `${monsterName(names, position ?? 0).text}, ${MONSTER_LABELS[id]}` : id === 'itemPouch' || id === 'itemBox' ? `${names.item(itemId ?? 0).text} (${AREA_LABELS[id]} ${position})` : id === 'name' ? 'Name' : VALUE_LABELS[id]
  const invalid = changes.filter(({ error }) => error).length
  return (
    <section aria-label="Pending changes" className="mt-7 rounded-lg border border-input p-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[13px] font-semibold tracking-tight">Pending changes ({changes.length})</h2>
        <Button variant="ghost" size="sm" onClick={onDiscard}><Undo2 />Discard all</Button>
      </div>
      <ul className="mt-1 max-h-[320px] divide-y divide-border overflow-auto text-[13px]">
        {changes.map((change) => (
          <li key={change.key} className="flex items-center justify-between gap-3 py-1.5">
            <span className="min-w-0">
              <span className="block text-[12px] text-muted-foreground">Slot {change.slot + 1}, {hunters[change.slot]?.name}</span>
              {label(change)}
              {change.automatic && <span className="block text-[12px] text-muted-foreground">Set automatically, because this monster had no hunts</span>}
            </span>
            <span className="flex shrink-0 items-center gap-1 text-right tabular-nums">
              <span className="text-muted-foreground line-through">{formatValue(change.id, change.original)}</span>
              {change.value === null ? <span className="ml-1 text-destructive-foreground">Not valid</span> : <span className="ml-1 font-semibold">{formatValue(change.id, change.value)}</span>}
              {change.automatic ? <span className="w-[22px]" /> : <button type="button" aria-label={`Revert ${label(change)}, slot ${change.slot + 1}`} title="Revert" className="p-1 text-muted-foreground hover:text-foreground" onClick={() => onRevert(change.key)}><X className="size-3.5" /></button>}
            </span>
          </li>
        ))}
      </ul>
      <Button className="guild-primary mt-3 w-full" disabled={invalid > 0 || busy} onClick={onExport}>
        {busy ? <Loader2 className="animate-spin" /> : <Download />}
        Export modified savedata.dat
      </Button>
      <p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">
        {invalid > 0 ? 'Correct or revert the values that are not valid before you export.' : 'This makes a new file. The file you opened stays unchanged. Keep a backup of it.'}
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

/** The Save Editor of Cheat Territory. Everything stays in this browser tab. */
export default function SaveEditor() {
  const [fileName, setFileName] = useState('')
  const [body, setBody] = useState<Uint8Array | null>(null)
  const [drafts, setDrafts] = useState<Drafts>(new Map())
  const [editing, setEditing] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exported, setExported] = useState('')
  const [selected, setSelected] = useState(0)
  const [tab, setTab] = useState<Tab>('Profile')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  const names = NAMES
  const changes = useMemo(() => (body ? listChanges(body, drafts, HUNTER_WORDS) : []), [body, drafts])
  // The original stays in `body`. The page shows a copy with the valid changes.
  const hunters = useMemo(() => (body ? readHunters(applyDrafts(body, drafts, HUNTER_WORDS)) : null), [body, drafts])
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
    setExported('')
    setError('')
  }
  const mayLeave = () => !pending || window.confirm('Discard the pending changes?')

  const close = () => {
    request.current++
    setBody(null)
    setDrafts(new Map())
    setEditing(false)
    setExporting(false)
    setExported('')
    setFileName('')
    setError('')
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
      setTab('Profile')
    } catch (reason) {
      if (own === request.current) setError(errorMessage(reason))
    } finally {
      if (own === request.current) setBusy(false)
    }
  }

  const save = async () => {
    if (!body) return
    const own = request.current
    setExporting(true)
    setError('')
    try {
      const file = await exportSave(body, drafts, HUNTER_WORDS)
      if (own !== request.current) return
      offerDownload(file)
      setExported(`Exported with ${changes.length} ${changes.length === 1 ? 'change' : 'changes'}. Checksum valid, all other data identical to the original.`)
    } catch {
      if (own === request.current) setError('The export failed its check, so no file was made. Your original file is unchanged.')
    } finally {
      if (own === request.current) setExporting(false)
    }
  }

  const alert = error && (
    <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-border bg-background px-3 py-2.5 text-[13px] leading-relaxed text-foreground">
      <AlertCircle className="mt-px size-4 shrink-0" />
      <span>{error}</span>
    </div>
  )

  const editor: Editor = {
    slot: selected, editing, drafts,
    changes: new Map(changes.map((change) => [change.key, change])),
    set: (key, text) => { if (body) update(setDraft(body, drafts, key, text)) },
    revert: (key) => update(removeDraft(drafts, key)),
  }

  return (
    <section className="guild-section" aria-label="Save Editor">
      <div>
        <div>
          <input
            ref={inputRef}
            data-testid="save-input"
            type="file"
            aria-label="Save file"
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
              Choose savedata.dat
            </Button>
            {fileName ? (
              <div className="flex min-w-0 flex-1 items-center gap-1 text-[13px]">
                <span className="truncate">{fileName}</span>
                <button type="button" aria-label="Close file" className="ml-1 shrink-0 p-1 text-muted-foreground hover:text-foreground" onClick={() => { if (mayLeave()) close() }}><X className="size-3.5" /></button>
              </div>
            ) : <span className="text-[12px] text-muted-foreground">No file selected</span>}
          </div>

          {!body && alert}

          {hunters && (
            <>
              <div className="mt-5 grid grid-cols-3 gap-1.5" role="group" aria-label="Character slot">
                {hunters.map((entry, index) => (
                  <Button
                    key={index}
                    variant="outline"
                    aria-pressed={index === selected}
                    className="guild-profile guild-slot"
                    onClick={() => setSelected(index)}
                  >
                    <span className="text-[12px] font-normal opacity-60">Slot {index + 1}</span>
                    <span className="max-w-full truncate text-[12px]">{entry ? entry.name : 'Empty'}</span>
                  </Button>
                ))}
              </div>
              <nav className="mt-4 mb-5 flex gap-1 overflow-x-auto border-b border-border" aria-label="Contents">
                {TABS.map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-current={name === tab ? 'page' : undefined}
                    className={`shrink-0 border-b-2 px-1.5 py-2 sm:px-2.5 text-[13px] ${name === tab ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                    onClick={() => setTab(name)}
                  >
                    {name}
                  </button>
                ))}
              </nav>
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="text-[12px] text-muted-foreground">
                  {editing ? 'You can change the name, playtime, zenny, Pokke Points, item quantities and monster records.' : 'View only.'}
                </p>
                <Button variant="outline" className="guild-profile guild-edit" aria-pressed={editing} onClick={() => setEditing(!editing)}>
                  {editing ? <Check /> : <Pencil />}{editing ? 'Done' : 'Edit'}
                </Button>
              </div>
              <div>
                <EditorContext.Provider value={editor}>
                  {hunter ? <Details key={`${selected}-${tab}`} hunter={hunter} tab={tab} names={names} /> : <Empty>This slot is empty.</Empty>}
                </EditorContext.Provider>
              </div>
              {pending && <Summary changes={changes} hunters={hunters} names={names} busy={exporting} onRevert={editor.revert} onDiscard={() => update(new Map())} onExport={() => void save()} />}
              {alert}
              {exported && <p role="status" className="mt-3 flex items-start gap-2 text-[13px]"><Check className="mt-0.5 size-4 shrink-0" />{exported}</p>}
            </>
          )}

          <p className="mt-6 text-[12px] leading-relaxed text-muted-foreground">
            Everything runs in this browser tab. The save is never uploaded, and the file you open is never changed. Keep a backup of your save.
          </p>
        </div>
      </div>
    </section>
  )
}
