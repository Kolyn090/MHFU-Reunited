import {
  CARD_FELYNE_FIELDS, FELYNE_FIELDS, GUILD_CARD_FIELDS, SLOT_FIELDS, elementOffset, findField, readBytes, readNumber, readText, slotOffset, type Field,
} from './index.ts'

/** One place that holds the hunter's current name as an identity, not as a record of the past. */
export interface NamePlace { area: string; field: Field; base: number }

const FELYNE_AREAS = ['kitchenFelynes', 'specialCandidate', 'felyneCandidates', 'felynes']

/**
 * Finds the places that a new name must change. Nothing is searched by text. A Felyne counts only if its owner
 * has both the save id and the name of this hunter, so a Felyne of another hunter with the same name stays as it is.
 *
 * Never changed: received Guild Cards, hunting history, treasure hunt partners and the logs of given and received
 * Comrades. They describe other hunters or the past. Also not changed: a third Comrade list of the own card. It holds
 * owner names without a save id, so the owner can not be established.
 */
export function namePlaces(body: Uint8Array, slot: number): NamePlace[] {
  const base = slotOffset(slot)
  const slotName = findField(SLOT_FIELDS, 'name')
  const card = elementOffset(findField(SLOT_FIELDS, 'ownCard'), base)
  const places: NamePlace[] = [
    { area: 'name', field: slotName, base },
    { area: 'ownCard', field: findField(GUILD_CARD_FIELDS, 'name'), base: card },
  ]
  const name = readText(body, slotName, base)
  const saveId = readBytes(body, findField(GUILD_CARD_FIELDS, 'saveId'), card)
  if (saveId.every((byte) => byte === 0)) return places

  const felynes = (area: string, records: Field, start: number, fields: readonly Field[]) => {
    const [state, owner, ownerId] = ['state', 'ownerName', 'ownerSaveId'].map((id) => findField(fields, id))
    for (let index = 0; index < records.count; index++) {
      const at = elementOffset(records, start, index)
      const own = readNumber(body, state, at) !== 0 && readText(body, owner, at) === name
        && readBytes(body, ownerId, at).every((byte, position) => byte === saveId[position])
      if (own) places.push({ area, field: owner, base: at })
    }
  }
  felynes('felyneSnapshot', findField(GUILD_CARD_FIELDS, 'felyneSnapshot'), card, CARD_FELYNE_FIELDS)
  for (const area of FELYNE_AREAS) felynes(area, findField(SLOT_FIELDS, area), base, FELYNE_FIELDS)
  return places
}
