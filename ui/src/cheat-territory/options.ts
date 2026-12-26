/** The cheats that can be chosen. Both are off until the player chooses them, and both work only in offline quests. */
export const CHEATS = [
  { id: 'damage-multiplier', label: 'Damage Multiplier', note: 'Multiplies the damage of your own attacks by up to 16.' },
  { id: 'damage-display', label: 'Damage Display', note: 'Shows the damage of your own attacks as numbers on the screen.' },
] as const
export type Cheat = (typeof CHEATS)[number]['id']
export const CHEAT_PROFILES: string[] = ['ipad-air-m2', 'iphone12-14']
