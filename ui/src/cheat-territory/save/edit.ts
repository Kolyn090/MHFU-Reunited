import {
  ITEM_FIELDS, SLOT_FIELDS, changedRanges, decodeSave, elementOffset, encodeSave, findField, readNumber, slotOffset, writeNumber, type Field,
} from './index.ts'
import { CARRY_LIMITS } from './carryLimits.ts'
import { formatPlaytime } from './model.ts'

/**
 * Limits of the game itself. Zenny and Pokke Points are kept from 0 to 9,999,999.
 * Playtime stops at 35,999,999 seconds, which is 9999:59:59.
 * One place of the item box holds 99, or 255 of ammunition that never runs out.
 * One place of the pouch holds the number in the item table (see carryLimits.ts).
 */
export const VALUE_LIMITS = { zenny: 9_999_999, pokkePoints: 9_999_999, playtime: 35_999_999 } as const
const BOX_LIMIT = 99
const ENDLESS = 255

export type ValueId = keyof typeof VALUE_LIMITS
export type ItemArea = 'itemPouch' | 'itemBox'
export type EditId = ValueId | ItemArea

/** Names one editable value: "slot/zenny" or "slot/itemBox/position". The slot starts at 0, the position at 1. */
export type EditKey = string
export const valueKey = (slot: number, id: ValueId): EditKey => `${slot}/${id}`
export const itemKey = (slot: number, area: ItemArea, position: number): EditKey => `${slot}/${area}/${position}`

/** The text that the user entered for each value. Invalid text is kept, so that it can be corrected. */
export type Drafts = ReadonlyMap<EditKey, string>

interface Target { slot: number; id: ValueId | ItemArea; field: Field; base: number; position?: number; itemId?: number; min: number; max: number }

export interface Change {
  key: EditKey
  slot: number
  id: EditId
  position?: number
  itemId?: number
  original: number
  /** The new value, or null if the entered text is not valid. */
  value: number | null
  error: string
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

function locate(body: Uint8Array, key: EditKey): Target {
  const [, id, positionText] = key.split('/')
  const slot = occupiedSlot(body, key)
  const base = slotOffset(slot)
  if (id === 'zenny' || id === 'pokkePoints' || id === 'playtime') {
    return { slot, id, field: findField(SLOT_FIELDS, id), base, min: 0, max: VALUE_LIMITS[id] }
  }
  if (id !== 'itemPouch' && id !== 'itemBox') throw new Error(`${key} can not be edited`)
  const position = Number(positionText)
  const record = elementOffset(findField(SLOT_FIELDS, id), base, position - 1)
  const itemId = readNumber(body, findField(ITEM_FIELDS, 'itemId'), record)
  const max = quantityLimit(id, itemId)
  if (itemId === 0 || max === null) throw new Error(`${key} can not be edited`)
  return { slot, id, field: findField(ITEM_FIELDS, 'quantity'), base: record, position, itemId, min: 1, max }
}

const number = new Intl.NumberFormat('en')
export const formatValue = (id: EditId, value: number): string =>
  id === 'playtime' ? formatPlaytime(value) : number.format(value)
/** The text of a value in its entry field. */
export const draftText = (id: EditId, value: number): string => (id === 'playtime' ? formatPlaytime(value) : String(value))

function parse(id: ValueId | ItemArea, text: string): number | null {
  const entered = text.trim()
  if (id !== 'playtime') return /^\d{1,10}$/.test(entered) ? Number(entered) : null
  const parts = /^(\d{1,5}):([0-5]\d):([0-5]\d)$/.exec(entered)
  return parts && Number(parts[1]) * 3600 + Number(parts[2]) * 60 + Number(parts[3])
}

function readChange(body: Uint8Array, key: EditKey, text: string): Change {
  const { slot, id, field, base, position, itemId, min, max } = locate(body, key)
  const original = readNumber(body, field, base)
  const parsed = parse(id, text)
  const valid = parsed !== null && ((parsed >= min && parsed <= max) || parsed === original)
  const form = id === 'playtime' ? 'Use hours:minutes:seconds, from' : 'Use a whole number from'
  const error = valid ? '' : `${form} ${formatValue(id, min)} to ${formatValue(id, max)}.`
  return { key, slot, id, position, itemId, original, value: valid ? parsed : null, error }
}

/** Lists the drafts that differ from the original save, in the order of the save. */
export function listChanges(body: Uint8Array, drafts: Drafts): Change[] {
  const order = ['zenny', 'pokkePoints', 'playtime', 'itemPouch', 'itemBox']
  return [...drafts].map(([key, text]) => readChange(body, key, text))
    .filter((change) => change.value !== change.original)
    .sort((a, b) => a.slot - b.slot || order.indexOf(a.id) - order.indexOf(b.id) || (a.position ?? 0) - (b.position ?? 0))
}

/** Returns the drafts with one new text. The original text removes the draft. */
export function setDraft(body: Uint8Array, drafts: Drafts, key: EditKey, text: string): Drafts {
  const { id, original } = readChange(body, key, text)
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
export function applyDrafts(body: Uint8Array, drafts: Drafts): Uint8Array {
  const copy = Uint8Array.from(body)
  for (const { key, value } of listChanges(body, drafts)) {
    if (value === null) continue
    const { field, base } = locate(body, key)
    writeNumber(copy, field, value, base)
  }
  return copy
}

/**
 * Makes a complete new savedata.dat. The finished file is decoded again and compared with the original save:
 * its checksum must be valid, each edited value must be there, and no other byte may differ.
 */
export async function exportSave(body: Uint8Array, drafts: Drafts): Promise<Uint8Array> {
  const changes = listChanges(body, drafts)
  if (changes.length === 0) throw new Error('There are no changes.')
  if (changes.some(({ value }) => value === null)) throw new Error('A value is not valid.')
  const file = await encodeSave(applyDrafts(body, drafts))
  verifyExport(body, await decodeSave(file), changes)
  return file
}

/** Throws if a decoded export differs from the original save in anything except the given changes. */
export function verifyExport(body: Uint8Array, exported: Uint8Array, changes: readonly Change[]): void {
  const edited = new Set<number>()
  for (const { key, value } of changes) {
    const { field, base } = locate(body, key)
    if (readNumber(exported, field, base) !== value) throw new Error(`${key} does not have its new value.`)
    const at = elementOffset(field, base)
    for (let byte = 0; byte < field.size; byte++) edited.add(at + byte)
  }
  for (const { start, end } of changedRanges(body, exported)) {
    for (let at = start; at < end; at++) if (!edited.has(at)) throw new Error('Data that was not edited has changed.')
  }
}
