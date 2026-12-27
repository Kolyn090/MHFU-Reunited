/** Positions of the values in a decoded save that this page shows or changes. */
export type Kind = 'u8' | 'u16' | 'u32' | 'utf16' | 'bits' | 'bytes' | 'record'
/** offset: inside the area or record that contains the field. size: bytes of one element. count: elements directly after each other. */
export interface Field { readonly id: string; readonly offset: number; readonly kind: Kind; readonly size: number; readonly count: number }

const field = (id: string, offset: number, kind: Kind, size: number, count = 1): Field => ({ id, offset, kind, size, count })

export const EQUIPMENT_FIELDS: readonly Field[] = [
  field('occupied', 0x0, 'u8', 0x1),
  field('type', 0x1, 'u8', 0x1),
  field('equipmentId', 0x2, 'u16', 0x2),
]

export const ITEM_FIELDS: readonly Field[] = [
  field('itemId', 0x0, 'u16', 0x2),
  field('quantity', 0x2, 'u16', 0x2),
]

export const PRESET_FIELDS: readonly Field[] = [
  field('equipmentBoxPositions', 0x0, 'u16', 0x2, 6),
]

export const GUILD_CARD_FIELDS: readonly Field[] = [
  field('name', 0x0, 'utf16', 0x12),
  field('weaponType', 0x12, 'u16', 0x2),
  field('equipmentIds', 0x14, 'u16', 0x2, 6),
  field('questCounters', 0x20, 'u16', 0x2, 7),
  field('unity', 0x30, 'u32', 0x4),
  field('greeting', 0x34, 'utf16', 0x62),
  field('awards', 0x144, 'bits', 0x8),
  field('saveId', 0x244, 'bytes', 0x8),
  field('weaponUse', 0x624, 'u16', 0x2, 11),
  field('felyneSnapshot', 0xb8c, 'record', 0x38, 13),
  field('givenCount', 0x1008, 'u16', 0x2),
  field('receivedCount', 0x100a, 'u8', 0x1),
]

export const FELYNE_FIELDS: readonly Field[] = [
  field('state', 0x0, 'u8', 0x1),
  field('ownerName', 0x4e, 'utf16', 0x12),
  field('ownerSaveId', 0x60, 'bytes', 0x8),
]

export const CARD_FELYNE_FIELDS: readonly Field[] = [
  field('state', 0x0, 'u8', 0x1),
  field('ownerName', 0x14, 'utf16', 0x12),
  field('ownerSaveId', 0x26, 'bytes', 0x8),
]

export const SLOT_FIELDS: readonly Field[] = [
  field('name', 0x0, 'utf16', 0x12),
  field('used', 0x12, 'u8', 0x1),
  field('equipped', 0x20, 'record', 0xc, 6),
  field('equipmentBox', 0xa8, 'record', 0xc, 1000),
  field('itemBox', 0x2f88, 'record', 0x4, 1000),
  field('itemPouch', 0x3f28, 'record', 0x4, 24),
  field('playtime', 0x3fc8, 'u32', 0x4),
  field('monstersCaptured', 0x402c, 'u16', 0x2, 90),
  field('monstersLargest', 0x40e0, 'u16', 0x2, 90),
  field('monstersSmallest', 0x4194, 'u16', 0x2, 90),
  field('monstersSlain', 0x4248, 'u16', 0x2, 90),
  field('equipmentPresets', 0x4334, 'record', 0x20, 20),
  field('receivedCards', 0x45b4, 'record', 0x100c, 96),
  field('ownCard', 0x64a34, 'record', 0x100c),
  field('pokkePoints', 0x66958, 'u32', 0x4),
  field('guildPoints', 0x6695c, 'u32', 0x4),
  field('zenny', 0x66960, 'u32', 0x4),
  field('kitchenFelynes', 0x6696c, 'record', 0x70, 5),
  field('specialCandidate', 0x66bb8, 'record', 0x70),
  field('felyneCandidates', 0x66c28, 'record', 0x70, 5),
  field('felynes', 0x66e5c, 'record', 0x70, 13),
  field('friendship', 0x675ec, 'u32', 0x4, 96),
]
export const SLOT_COUNT = 3

export const slotOffset = (slot: number): number => {
  if (!Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) throw new RangeError('The slot must be 0, 1 or 2')
  return 0x1000 + slot * 0x6b100
}

export function findField(fields: readonly Field[], id: string): Field {
  const found = fields.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`Unknown field: ${id}`)
  return found
}
