import type { Message } from './text.ts'

/** The version that the patcher supports. */
export const GAME_VERSION = '1.00.11'

/**
 * Causes that a player can do something about, by the English message or the name of the browser's error. The first match counts.
 * The messages belong to the patch code and stay English. tools/test_site_languages.mjs checks that they still exist there.
 */
const CAUSES: readonly (readonly [RegExp, Message['key']])[] = [
  [/^encrypted executable$/, 'error.encrypted'],
  [/this IPA is already patched/, 'error.patched'],
  [/quest package/, 'error.quests'],
  [/Please start from your original IPA/, 'error.original'],
  [/not available for this device|unknown device profile/, 'error.device'],
  [/could not load/, 'error.download'],
  [/does not match this version of the patcher|integrity mismatch/, 'error.outdated'],
  [/unknown binary|not a Mach-O executable|has no arm64 slice|this IPA has no |not from the supported version|unsupported original|from another version|executable not found|CFBundleExecutable is missing/, 'error.version'],
  [/Info\.plist (?:not found inside the IPA|is not a dictionary)/, 'error.file'],
]
const FILE_PROBLEM = /not a zip|archives are not supported|central directory|ZIP64|entry count|local header|member (?:size mismatch|".*" uses)|property list|plist|unexpected EOF|invalid (?:block type|length\/literal|distance|stored block)/
const NETWORK = /fetch|load failed|importing a module|networkerror|module script/i

/** An explanation for the player, and the original message for a report. */
export function explain(error: unknown): { message: Message; detail: string } {
  const detail = error instanceof Error ? error.message : String(error), name = error instanceof Error ? error.name : ''
  const key = CAUSES.find(([cause]) => cause.test(detail))?.[1] ??
    (/^(?:NotReadable|NotFound|Security)Error$/.test(name) ? 'error.read' : name === 'TypeError' && NETWORK.test(detail) ? 'error.download' :
      FILE_PROBLEM.test(detail) ? 'error.file' : 'error.other')
  return { message: key === 'error.version' ? { key, values: { version: GAME_VERSION } } : { key }, detail }
}
