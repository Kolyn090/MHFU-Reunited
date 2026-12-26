import {
  EQUIPMENT_FIELDS, FILE_SIZE, GUILD_CARD_FIELDS, ITEM_FIELDS, PRESET_FIELDS, SLOT_COUNT, SLOT_FIELDS, SaveError,
  decodeSave, elementOffset, findField, readBit, readNumber, readText, slotOffset, type Field,
} from './index.ts'

/** Parts in the order that the save uses: weapon, legs, head, chest, arms, waist. */
export const PARTS = ['Weapon', 'Legs', 'Head', 'Chest', 'Arms', 'Waist'] as const
export const EQUIPMENT_TYPES = ['Legs', 'Head', 'Chest', 'Arms', 'Waist', 'Blademaster', 'Gunner'] as const

export interface ItemEntry { position: number; id: number; quantity: number }
export interface EquipmentEntry { position: number; type: number; id: number }
export interface EquipmentSet { position: number; parts: (EquipmentEntry | null)[] }
export interface GuildCard {
  name: string
  greeting: string
  unity: number
  questsCompleted: number
  equipment: { type: number; id: number }[]
  weaponUse: number[]
  awards: number[]
  comradesGiven: number
  comradesReceived: number
}
export interface ReceivedCard extends GuildCard { position: number; friendship: number }
export interface MonsterEntry { id: number; slain: number; captured: number }
export interface Hunter {
  name: string
  zenny: number
  pokkePoints: number
  guildPoints: number
  playtime: number
  pouch: ItemEntry[]
  itemBox: ItemEntry[]
  equipped: (EquipmentEntry | null)[]
  equipmentBox: EquipmentEntry[]
  equipmentSets: EquipmentSet[]
  card: GuildCard
  receivedCards: ReceivedCard[]
  monsters: MonsterEntry[]
}

const slot = (id: string) => findField(SLOT_FIELDS, id)
const card = (id: string) => findField(GUILD_CARD_FIELDS, id)
const NAME = slot('name')
const USED = slot('used')
const NONE = 0xffff

const all = (body: Uint8Array, field: Field, base: number) =>
  Array.from({ length: field.count }, (_, index) => readNumber(body, field, base, index))

function readItems(body: Uint8Array, field: Field, base: number): ItemEntry[] {
  const [itemId, quantity] = [findField(ITEM_FIELDS, 'itemId'), findField(ITEM_FIELDS, 'quantity')]
  const entries: ItemEntry[] = []
  for (let index = 0; index < field.count; index++) {
    const at = elementOffset(field, base, index)
    const id = readNumber(body, itemId, at)
    if (id !== 0) entries.push({ position: index + 1, id, quantity: readNumber(body, quantity, at) })
  }
  return entries
}

function readEquipment(body: Uint8Array, field: Field, base: number, index: number): EquipmentEntry | null {
  const at = elementOffset(field, base, index)
  if (readNumber(body, findField(EQUIPMENT_FIELDS, 'occupied'), at) === 0) return null
  return {
    position: index + 1,
    type: readNumber(body, findField(EQUIPMENT_FIELDS, 'type'), at),
    id: readNumber(body, findField(EQUIPMENT_FIELDS, 'equipmentId'), at),
  }
}

function readCard(body: Uint8Array, at: number): GuildCard {
  const ids = all(body, card('equipmentIds'), at)
  const weaponType = readNumber(body, card('weaponType'), at)
  const awards = card('awards')
  return {
    name: readText(body, card('name'), at),
    greeting: readText(body, card('greeting'), at),
    unity: readNumber(body, card('unity'), at),
    questsCompleted: all(body, card('questCounters'), at).reduce((sum, value) => sum + value, 0),
    equipment: ids.map((id, part) => ({ type: part === 0 ? weaponType : part - 1, id })),
    weaponUse: all(body, card('weaponUse'), at),
    awards: Array.from({ length: awards.size * 8 }, (_, bit) => bit).filter((bit) => readBit(body, awards, bit, at)),
    comradesGiven: readNumber(body, card('givenCount'), at),
    comradesReceived: readNumber(body, card('receivedCount'), at),
  }
}

/** Reads one character slot of a decoded save. Returns null for an empty slot. */
export function readHunter(body: Uint8Array, index: number): Hunter | null {
  const base = slotOffset(index)
  if (readNumber(body, USED, base) === 0) return null
  const [equipped, box, sets, cards] = [slot('equipped'), slot('equipmentBox'), slot('equipmentPresets'), slot('receivedCards')]
  const boxPositions = findField(PRESET_FIELDS, 'equipmentBoxPositions')
  const [slain, captured] = [all(body, slot('monstersSlain'), base), all(body, slot('monstersCaptured'), base)]
  const friendship = all(body, slot('friendship'), base)
  const indexes = (field: Field) => Array.from({ length: field.count }, (_, position) => position)
  return {
    name: readText(body, NAME, base),
    zenny: readNumber(body, slot('zenny'), base),
    pokkePoints: readNumber(body, slot('pokkePoints'), base),
    guildPoints: readNumber(body, slot('guildPoints'), base),
    playtime: readNumber(body, slot('playtime'), base),
    pouch: readItems(body, slot('itemPouch'), base),
    itemBox: readItems(body, slot('itemBox'), base),
    equipped: indexes(equipped).map((part) => readEquipment(body, equipped, base, part)),
    equipmentBox: indexes(box).flatMap((position) => readEquipment(body, box, base, position) ?? []),
    equipmentSets: indexes(sets).map((position) => ({
      position: position + 1,
      parts: all(body, boxPositions, elementOffset(sets, base, position))
        .map((at) => (at === NONE || at >= box.count ? null : readEquipment(body, box, base, at))),
    })).filter((set) => set.parts.some((part) => part !== null)),
    card: readCard(body, elementOffset(slot('ownCard'), base)),
    receivedCards: indexes(cards)
      .map((position) => ({ position: position + 1, friendship: friendship[position], ...readCard(body, elementOffset(cards, base, position)) }))
      .filter((received) => received.name !== ''),
    monsters: slain.map((count, id) => ({ id, slain: count, captured: captured[id] })).filter((entry) => entry.slain > 0 || entry.captured > 0),
  }
}

/** Checks and decodes a file. Throws a SaveError for a file that is not a valid save. */
export async function loadSave(file: Blob): Promise<Uint8Array> {
  // The size is checked first, so a large wrong file is never read into memory.
  if (file.size !== FILE_SIZE) throw new SaveError('wrong_size', 'wrong size')
  return decodeSave(new Uint8Array(await file.arrayBuffer()))
}

/** Reads the three slots of a decoded save. */
export const readHunters = (body: Uint8Array): (Hunter | null)[] =>
  Array.from({ length: SLOT_COUNT }, (_, index) => readHunter(body, index))

const MESSAGES: Record<string, string> = {
  wrong_size: 'This is not an iOS savedata.dat. The file has a different size.',
  wrong_encryption: 'This is not an iOS savedata.dat, or the file is damaged.',
  wrong_checksum: 'The checksum of this save is wrong. The file is damaged, so its contents are not shown.',
  no_crypto: 'This page needs HTTPS or localhost to read a save.',
}
export const errorMessage = (error: unknown): string =>
  (error instanceof SaveError && MESSAGES[error.code]) || 'The file could not be read.'

/** Hours, minutes and seconds. */
export function formatPlaytime(seconds: number): string {
  const two = (value: number) => String(value).padStart(2, '0')
  return `${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`
}
