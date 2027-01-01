// LOCSET.1: register the game language packs selected by the reviewed recipe.
// Preserve original and unrelated declarations; manage only the three restored tags.
const RESTORED = [
  ['ja', 'ja'],
  ['zh', 'zh-Hans'],
  ['tw', 'zh-Hant'],
] as const

export function restoredLocalizations(existing: unknown, members: readonly { name: string }[]): string[] {
  if (!Array.isArray(existing) || !existing.every((value): value is string => typeof value === 'string'))
    throw new Error('Invalid CFBundleLocalizations in source IPA')
  const managed = new Set<string>(RESTORED.map(([, tag]) => tag))
  const result = existing.filter(value => !managed.has(value))
  for (const [folder, tag] of RESTORED) {
    // The selected language recipes carry the complete verified pack
    // under this main-bundle prefix, not under an SDK localization directory.
    if (members.some(member => member.name.startsWith('Payload/MH Unite.app/loc/' + folder + '/')))
      result.push(tag)
  }
  return result
}
