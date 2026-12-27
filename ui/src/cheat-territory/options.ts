/** The cheats that can be chosen. Both are off until the player chooses them, and both work only in offline quests. `label` and `note` name texts of the page. */
export const CHEATS = [
  { id: 'damage-multiplier', label: 'cheats.multiplier', note: 'cheats.multiplier.note' },
  { id: 'damage-display', label: 'cheats.display', note: 'cheats.display.note' },
] as const
export type Cheat = (typeof CHEATS)[number]['id']
export const CHEAT_PROFILES: string[] = ['ipad-air-m2', 'iphone12-14', 'iphone11-xr', 'iphone11-pro', 'iphone14pro-15', 'iphone14-15-promax', 'iphone16-17']
