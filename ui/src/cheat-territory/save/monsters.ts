import type { Name, Names } from './names.ts'

/**
 * The 90 positions of the monster counters.
 * Species: variants that the game counts together. The first id is the base form.
 */
const VARIANTS: readonly (readonly number[])[] = [
  [1, 37, 42], [2, 36, 71], [6, 38], [7, 50], [11, 41, 49], [14, 43], [15, 45], [17, 47], [20, 39], [21, 46], [26, 44], [40, 78],
  [48, 86], [51, 84], [52, 85], [53, 89], [54, 60], [58, 72], [67, 87],
]
/** The game's list for the award that needs one capture of each. */
const CAPTURABLE = new Set([
  1, 6, 8, 11, 14, 15, 17, 20, 21, 22, 26, 27, 28, 31, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 52, 53, 67, 68, 75, 77, 78,
  81, 82, 83, 84, 85, 86, 87, 89,
])
/** Can be slain but not captured, and also has crown limits. With the 43 above, these are the ids that get sizes in the game. */
const SIZED_ELDERS = [33, 54, 59, 60, 64, 65]
const OTHER_LARGE = [2, 7, 36, 50, 55, 58, 71, 72, 76, 79, 80, 88]
/** The game has no name for these. They are never changed. */
const LOCKED = new Set([0, 10, 18, 29, 32, 74])
/** The game uses one name for all forms of these monsters, so the page has to tell them apart. */
export type Form = 'black' | 'crimson' | 'white' | 'first' | 'second'
const FORMS: Readonly<Record<number, Form>> = {
  2: 'black', 36: 'crimson', 71: 'white', 40: 'first', 78: 'second', 53: 'first', 89: 'second', 54: 'first', 60: 'second',
  58: 'first', 72: 'second',
}

export type MonsterKind = 'capturable' | 'slainOnly' | 'small' | 'locked'
export interface Monster { id: number; kind: MonsterKind; sized: boolean }

const slainOnly = new Set([...SIZED_ELDERS, ...OTHER_LARGE])
export const MONSTERS: readonly Monster[] = Array.from({ length: 90 }, (_, id) => ({
  id,
  kind: LOCKED.has(id) ? 'locked' : CAPTURABLE.has(id) ? 'capturable' : slainOnly.has(id) ? 'slainOnly' : 'small',
  sized: CAPTURABLE.has(id) || SIZED_ELDERS.includes(id),
}))
const baseOf = (id: number): number => VARIANTS.find((species) => species.includes(id))?.[0] ?? id
const last = ({ kind }: Monster): number => Number(kind === 'locked')
/** All positions, with the variants directly after their base form, and the locked ones at the end. */
export const MONSTER_LIST: readonly Monster[] = [...MONSTERS].sort((a, b) => last(a) - last(b) || baseOf(a.id) - baseOf(b.id) || a.id - b.id)

/** The game keeps each counter, and each total, at 9,999 or less. */
export const MONSTER_LIMIT = 9999
/** Size in percent of a monster of normal size. */
export const NORMAL_SIZE = 100
export const hunted = (slain: number, captured: number): number => Math.min(slain + captured, MONSTER_LIMIT)

/** `formText` writes the name of a monster together with its form. */
export function monsterName(names: Names, id: number, formText: (form: Form, monster: string) => string): Name {
  const name = names.monster(id)
  return name.known && FORMS[id] ? { ...name, text: formText(FORMS[id], name.text) } : name
}
