import {
  ITEM_FIELDS, SLOT_FIELDS, changedRanges, decodeSave, elementOffset, encodeSave, findField, readBytes, readNumber, readText, slotOffset,
  writeNumber, writeText, type Field,
} from './index.ts'
import { CARRY_LIMITS } from './carryLimits.ts'
import { formatPlaytime } from './model.ts'
import { MONSTERS, MONSTER_LIMIT, NORMAL_SIZE } from './monsters.ts'
import { nameError, nameProblem, type NameProblem, type NameWords } from './nameRules.ts'
import { namePlaces } from './rename.ts'

/**
 * Limits of the game itself. Zenny and Pokke Points are kept from 0 to 9,999,999.
 * Playtime stops at 35,999,999 seconds, which is 9999:59:59.
 * One place of the item box holds 99, or 255 of ammunition that never runs out.
 * One place of the pouch holds the number in the item table (see carryLimits.ts).
 * Slain and captured stop at 9,999 for each monster.
 */
export const VALUE_LIMITS = { zenny: 9_999_999, pokkePoints: 9_999_999, playtime: 35_999_999 } as const
const BOX_LIMIT = 99
const ENDLESS = 255

export type ValueId = keyof typeof VALUE_LIMITS
export type ItemArea = 'itemPouch' | 'itemBox'
export type CountId = 'monstersSlain' | 'monstersCaptured'
export type SizeId = 'monstersLargest' | 'monstersSmallest'
export type EditId = ValueId | ItemArea | CountId | SizeId | 'name'

/** Names one editable value: "slot/name", "slot/zenny", "slot/itemBox/position" or "slot/monstersSlain/monster id". The slot starts at 0, the position at 1. */
export type EditKey = string
export const valueKey = (slot: number, id: ValueId): EditKey => `${slot}/${id}`
export const nameKey = (slot: number): EditKey => `${slot}/name`
export const itemKey = (slot: number, area: ItemArea, position: number): EditKey => `${slot}/${area}/${position}`
export const monsterKey = (slot: number, id: CountId | SizeId, monster: number): EditKey => `${slot}/${id}/${monster}`

/** The text that the user entered for each value. Invalid text is kept, so that it can be corrected. */
export type Drafts = ReadonlyMap<EditKey, string>

interface Target { slot: number; id: Exclude<EditId, 'name'>; field: Field; base: number; index: number; position?: number; itemId?: number; min: number; max: number }

export type Problem = { kind: 'number' | 'time'; min: number; max: number } | { kind: NameProblem }

export interface Change {
  key: EditKey
  slot: number
  id: EditId
  /** Place of an item, or the id of a monster. */
  position?: number
  itemId?: number
  original: number | string
  /** The new value, or null if the entered text is not valid. */
  value: number | string | null
  error: string
  /** The same as `error`, for a page in any language. */
  problem: Problem | null
  /** Follows from another change. It can not be edited or reverted alone. */
  automatic?: true
}

/** The highest number for an existing item, or null if its number can not be edited. */
export function quantityLimit(area: ItemArea, itemId: number): number | null {
  const carry = CARRY_LIMITS[itemId]
  if (carry === undefined || carry === ENDLESS) return null
  return area === 'itemBox' ? BOX_LIMIT : carry
}

/** The slot of a key. Throws for an empty slot. */
function occupiedSlot(body: Uint8Array, key: EditKey): number {
  const slot = Number(key.split('/')[0])
  if (readNumber(body, findField(SLOT_FIELDS, 'used'), slotOffset(slot)) === 0) throw new Error(`${key}: the slot is empty`)
  return slot
}

export const isSize = (id: string): id is SizeId => id === 'monstersLargest' || id === 'monstersSmallest'
const isName = (key: EditKey): boolean => /^\d+\/name$/.test(key)

function locate(body: Uint8Array, key: EditKey): Target {
  const [, id, positionText] = key.split('/')
  const slot = occupiedSlot(body, key)
  const base = slotOffset(slot)
  if (id === 'zenny' || id === 'pokkePoints' || id === 'playtime') {
    return { slot, id, field: findField(SLOT_FIELDS, id), base, index: 0, min: 0, max: VALUE_LIMITS[id] }
  }
  if (id === 'monstersSlain' || id === 'monstersCaptured' || isSize(id)) {
    const monster = MONSTERS[Number(positionText || NaN)]
    const possible = monster && monster.kind !== 'locked' && (id === 'monstersSlain' || (id === 'monstersCaptured' ? monster.kind === 'capturable' : monster.sized))
    if (!possible) throw new Error(`${key} can not be edited`)
    return { slot, id, field: findField(SLOT_FIELDS, id), base, index: monster.id, position: monster.id, min: 0, max: MONSTER_LIMIT }
  }
  if (id !== 'itemPouch' && id !== 'itemBox') throw new Error(`${key} can not be edited`)
  const position = Number(positionText)
  const record = elementOffset(findField(SLOT_FIELDS, id), base, position - 1)
  const itemId = readNumber(body, findField(ITEM_FIELDS, 'itemId'), record)
  const max = quantityLimit(id, itemId)
  if (itemId === 0 || max === null) throw new Error(`${key} can not be edited`)
  return { slot, id, field: findField(ITEM_FIELDS, 'quantity'), base: record, index: 0, position, itemId, min: 1, max }
}

const number = new Intl.NumberFormat('en')
export const formatValue = (id: EditId, value: number | string): string =>
  typeof value === 'string' ? value : id === 'playtime' ? formatPlaytime(value) : isSize(id) && value === 0 ? 'None' : number.format(value)
/** The text of a value in its entry field. */
export const draftText = (id: EditId, value: number | string): string => (id === 'playtime' ? formatPlaytime(Number(value)) : String(value))

function parse(id: EditId, text: string): number | null {
  const entered = text.trim()
  if (id !== 'playtime') return /^\d{1,10}$/.test(entered) ? Number(entered) : null
  const parts = /^(\d{1,5}):([0-5]\d):([0-5]\d)$/.exec(entered)
  return parts && Number(parts[1]) * 3600 + Number(parts[2]) * 60 + Number(parts[3])
}

function readChange(body: Uint8Array, key: EditKey, text: string, words: NameWords | null): Change {
  if (isName(key)) {
    const slot = occupiedSlot(body, key)
    const original = readText(body, findField(SLOT_FIELDS, 'name'), slotOffset(slot))
    const error = text === original ? '' : nameError(text, words)
    const kind = text === original ? null : nameProblem(text, words)
    return { key, slot, id: 'name', original, value: error ? null : text, error, problem: kind && { kind } }
  }
  const { slot, id, field, base, index, position, itemId, min, max } = locate(body, key)
  if (isSize(id)) throw new Error(`${key} can not be edited`)
  const original = readNumber(body, field, base, index)
  const parsed = parse(id, text)
  const valid = parsed !== null && ((parsed >= min && parsed <= max) || parsed === original)
  const form = id === 'playtime' ? 'Use hours:minutes:seconds, from' : 'Use a whole number from'
  const error = valid ? '' : `${form} ${formatValue(id, min)} to ${formatValue(id, max)}.`
  return { key, slot, id, position, itemId, original, value: valid ? parsed : null, error, problem: valid ? null : { kind: id === 'playtime' ? 'time' : 'number', min, max } }
}

/**
 * The game always stores a largest and a smallest size with the first hunt of a monster that has crown limits. Without them, it takes the 0 for a
 * smallest-size crown. So a monster whose total rises from 0 gets the normal size, but only where the save has none.
 */
function sizeChanges(body: Uint8Array, changes: readonly Change[]): Change[] {
  const counted = changes.filter(({ id }) => id === 'monstersSlain' || id === 'monstersCaptured')
  const added = new Map<EditKey, Change>()
  for (const { slot, position: monster = 0, value } of counted) {
    if (!value || !MONSTERS[monster].sized) continue
    const read = (id: CountId | SizeId) => readNumber(body, findField(SLOT_FIELDS, id), slotOffset(slot), monster)
    if (read('monstersSlain') > 0 || read('monstersCaptured') > 0) continue
    for (const id of ['monstersLargest', 'monstersSmallest'] as const) {
      const key = monsterKey(slot, id, monster)
      if (read(id) === 0) added.set(key, { key, slot, id, position: monster, original: 0, value: NORMAL_SIZE, error: '', problem: null, automatic: true })
    }
  }
  return [...added.values()]
}

/** Lists the drafts that differ from the original save, in the order of the page, and the sizes that follow from them. Without `words` no name is valid. */
export function listChanges(body: Uint8Array, drafts: Drafts, words: NameWords | null = null): Change[] {
  const order = ['name', 'zenny', 'pokkePoints', 'playtime', 'itemPouch', 'itemBox', 'monstersSlain', 'monstersCaptured', 'monstersLargest', 'monstersSmallest']
  // All changes of one monster stay together.
  const group = ({ id }: Change) => Math.min(order.indexOf(id), order.indexOf('monstersSlain'))
  const changes = [...drafts].map(([key, text]) => readChange(body, key, text, words)).filter((change) => change.value !== change.original)
  return [...changes, ...sizeChanges(body, changes)]
    .sort((a, b) => a.slot - b.slot || group(a) - group(b) || (a.position ?? 0) - (b.position ?? 0) || order.indexOf(a.id) - order.indexOf(b.id))
}

/** Returns the drafts with one new text. The original text removes the draft. */
export function setDraft(body: Uint8Array, drafts: Drafts, key: EditKey, text: string): Drafts {
  const { id, original } = readChange(body, key, text, null)
  const next = new Map(drafts)
  if (text === draftText(id, original)) next.delete(key)
  else next.set(key, text)
  return next
}

export function removeDraft(drafts: Drafts, key: EditKey): Drafts {
  const next = new Map(drafts)
  next.delete(key)
  return next
}

/** Returns a changed copy of the decoded save. Drafts that are not valid are left out. The input is not changed. */
export function applyDrafts(body: Uint8Array, drafts: Drafts, words: NameWords | null = null): Uint8Array {
  const copy = Uint8Array.from(body)
  for (const { key, slot, value } of listChanges(body, drafts, words)) {
    if (typeof value === 'string') {
      for (const { field, base } of namePlaces(body, slot)) writeText(copy, field, value, base)
    } else if (value !== null) {
      const { field, base, index } = locate(body, key)
      writeNumber(copy, field, value, base, index)
    }
  }
  return copy
}

/**
 * Makes a complete new savedata.dat. The finished file is decoded again and compared with the original save:
 * its checksum must be valid, each edited value must be there in all its places, and no other byte may differ.
 */
export async function exportSave(body: Uint8Array, drafts: Drafts, words: NameWords | null = null): Promise<Uint8Array> {
  const changes = listChanges(body, drafts, words)
  if (changes.length === 0) throw new Error('There are no changes.')
  if (changes.some(({ value }) => value === null)) throw new Error('A value is not valid.')
  const file = await encodeSave(applyDrafts(body, drafts, words))
  verifyExport(body, await decodeSave(file), changes)
  return file
}

/** Throws if a decoded export differs from the original save in anything except the given changes. */
export function verifyExport(body: Uint8Array, exported: Uint8Array, changes: readonly Change[]): void {
  const edited = new Set<number>()
  for (const { key, slot, value } of changes) {
    const places: { field: Field; base: number; index?: number }[] = typeof value === 'string' ? namePlaces(body, slot) : [locate(body, key)]
    for (const { field, base, index = 0 } of places) {
      const found = typeof value === 'string' ? readText(exported, field, base) : readNumber(exported, field, base, index)
      // After the end mark of a name, everything must be zero.
      const clean = typeof value !== 'string' || readBytes(exported, field, base).slice(value.length * 2).every((byte) => byte === 0)
      if (found !== value || !clean) throw new Error(`${key} does not have its new value.`)
      const at = elementOffset(field, base, index)
      for (let byte = 0; byte < field.size; byte++) edited.add(at + byte)
    }
  }
  for (const { start, end } of changedRanges(body, exported)) {
    for (let at = start; at < end; at++) if (!edited.has(at)) throw new Error('Data that was not edited has changed.')
  }
}
