/** Chinese resources, reconstructed from the player's own supported IPA.
 * Only translated message data, six replacement texts per quest and picture XOR
 * changes are packaged. The Japanese reconstruction functions retain all other
 * native mission bytes, original language blocks, alignment and checksums.
 * This module deliberately does not select or install a native language runtime.
 */
import { unzipSync } from 'fflate'
import pins from '../../../patches/chinese-resources.json'
import { buildMission, buildQuestList } from './japanese'
import { PatchError, sha256Hex } from './engine'
import { findEntry, readIndex, readMember, type RandomAccess } from './zip'

export type ChineseLanguage = 'zh' | 'tw'
const APP = 'Payload/MH Unite.app/'
function requireValue(ok: unknown, message: string): asserts ok {
  if (!ok) throw new PatchError('Chinese resources: ' + message)
}
function fields(payload: Uint8Array): Uint8Array[][] {
  const rows: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload))
  requireValue(Array.isArray(rows) && rows.length > 0 && rows.length < 100, 'invalid text rows')
  const encoder = new TextEncoder()
  return rows.map((row: unknown) => {
    requireValue(Array.isArray(row) && row.length === 6 && row.every(s => typeof s === 'string' && s.length > 0 && !s.includes('\0')), 'invalid six-field text block')
    return row.map(s => encoder.encode(s))
  })
}

export async function buildChineseResources(source: RandomAccess, packages: Partial<Record<ChineseLanguage, Uint8Array>>, onProgress?: (done: number, total: number) => void) {
  const languages: ChineseLanguage[] = (['zh', 'tw'] as const).filter(l => packages[l] !== undefined)
  const additions: Record<string, Uint8Array> = {}
  if (!languages.length) return additions
  const zip = await readIndex(source)
  const read = (path: string) => {
    const entry = findEntry(zip, APP + path)
    requireValue(entry, 'this IPA has no ' + path)
    return readMember(source, entry)
  }
  let done = 0
  const total = languages.reduce((n, l) => n + pins.catalogs[l].files.length, 0)
  for (const language of languages) {
    const spec = pins.catalogs[language], archive = packages[language]!
    requireValue(archive.length < 8 * 1024 * 1024 && await sha256Hex(archive) === spec.text_sha256, 'text package integrity mismatch')
    const texts = unzipSync(archive)
    requireValue(Object.keys(texts).length === spec.files.length, 'unexpected package files')
    for (const file of spec.files) {
      const payload = texts[file.path]
      requireValue(payload && await sha256Hex(payload) === file.payload_sha256, 'invalid text payload: ' + file.path)
      const base = await read(file.source)
      requireValue(await sha256Hex(base) === file.original_sha256, 'unsupported original: ' + file.source)
      let result: Uint8Array
      if (file.kind === 'text') result = payload
      else if (file.kind === 'picture') {
        requireValue(payload.length === base.length, 'invalid selector delta')
        result = payload.map((v, i) => v ^ base[i])
      } else if (file.kind === 'list' || file.kind === 'mission') {
        const replacement = fields(payload)
        const donor = await read(file.source.replace('mission_eur/', 'mission_jpn/'))
        if (file.kind === 'list') result = buildQuestList(base, donor, replacement)
        else {
          requireValue(replacement.length === 1, 'invalid mission text count')
          result = await buildMission(base, donor, replacement[0])
        }
      } else throw new PatchError('Chinese resources: unexpected file kind')
      requireValue(result.length === file.size && await sha256Hex(result) === file.sha256, 'resource differs: ' + file.path)
      requireValue(!(file.path in additions), 'duplicate resource: ' + file.path)
      additions[file.path] = result
      onProgress?.(++done, total)
    }
  }
  return additions
}
