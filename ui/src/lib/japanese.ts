/** Japanese for every device profile. The quest files, logos and language picture are made from the player's own IPA.
 * The eight message files come from patches/japanese-text.zip. Every file is checked before it is used. */
import { inflateSync, unzipSync } from 'fflate'
import data from '../../../patches/japanese.json'
import textUrl from '../../../patches/japanese-text.zip?url'
import { MANIFEST, ADDITIONS } from './manifest'
import { PatchError, sha256Hex, type PatchManifest, type PatchStep } from './engine'
import type { Allocation } from './executableStorage'
import { findEntry, readIndex, readMember, type RandomAccess } from './zip'

export const JAPANESE_PROFILES: string[] = data.profiles.map(p => p.id)
const APP = 'Payload/MH Unite.app/'
const LANGUAGES = [0, 0, 2, 1, 4, 3, 0] // language slot -> text block of the international files
const POINTERS = [0x10, 0x08, 0x24, 0x1c, 0x0c, 0x20, 0x18, 0x14]
export const RECORD = 0x4c, HEADER = 52
function requireValue(ok: unknown, message: string): asserts ok { if (!ok) throw new PatchError('Japanese: ' + message) }
export const u32 = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(o, true)
export const set32 = (b: Uint8Array, o: number, v: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).setUint32(o, v, true)
export const words = (values: number[]) => { const b = new Uint8Array(4 * values.length); values.forEach((v, i) => set32(b, 4 * i, v)); return b }
export function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

/** The text blocks of one quest record: six texts for each language in the file. */
export function readTexts(b: Uint8Array, record: number) {
  const dispatch = u32(b, record + 0x14)
  const tables = [...new Set(LANGUAGES.map((_, i) => u32(b, dispatch + 4 * i)))].sort((x, y) => x - y)
  const blocks = tables.map(table => Array.from({ length: 6 }, (_, i) => {
    const start = u32(b, table + 4 * i), end = b.indexOf(0, start)
    requireValue(start < end && end < table, 'unexpected quest text')
    return b.subarray(start, end)
  }))
  return { blocks, end: dispatch + 28 }
}

/** The same blocks written again at another place. */
export function writeTexts(blocks: Uint8Array[][], start: number) {
  const parts: Uint8Array[] = [], tables: number[] = []
  let at = start
  const add = (p: Uint8Array) => { parts.push(p); at += p.length }
  for (const texts of blocks) {
    const offsets = texts.map(text => { const o = at; add(text); add(new Uint8Array(((at + 5) & ~3) - at)); return o })
    tables.push(at)
    add(words(offsets))
  }
  const dispatch = at
  add(words(LANGUAGES.map(i => tables[i])))
  return { bytes: join(parts), dispatch }
}

export function buildQuestList(base: Uint8Array, donor: Uint8Array, localized?: Uint8Array[][]): Uint8Array {
  const count = u32(base, 0) / 4 - 1
  requireValue(Number.isInteger(count) && count > 0 && count < 100 && u32(donor, 0) === u32(base, 0), 'unexpected quest list')
  requireValue(!localized || localized.length === count, 'unexpected localized quest count')
  const parts: Uint8Array[] = [], starts: number[] = []
  let at = 4 * (count + 1)
  for (let i = 0; i < count; i++) {
    const start = u32(base, 4 * i), end = u32(base, 4 * i + 4) || base.length
    const texts = readTexts(base, start), japanese = readTexts(donor, u32(donor, 4 * i))
    const header = base.slice(start, start + HEADER), tail = base.subarray(texts.end, end)
    const { bytes, dispatch } = writeTexts([localized ? localized[i] : japanese.blocks[0], ...texts.blocks.slice(1)], at + HEADER)
    starts.push(at)
    set32(header, 0x14, dispatch)
    set32(header, 0x30, tail.length ? dispatch + 28 : 0)
    parts.push(header, bytes, tail)
    at += HEADER + bytes.length + tail.length
  }
  return join([words([...starts, 0]), ...parts])
}

export interface QuestRecord { header: Uint8Array; blocks: Uint8Array[][] }
/** The same quest list with more quests at the end. */
export function rebuildQuestList(base: Uint8Array, extra: QuestRecord[]): Uint8Array {
  const count = u32(base, 0) / 4 - 1
  requireValue(Number.isInteger(count) && count > 0 && count + extra.length < 100, 'unexpected quest list')
  const present = Array.from({ length: count }, (_, i) => {
    const start = u32(base, 4 * i), texts = readTexts(base, start)
    requireValue(texts.end === (u32(base, 4 * i + 4) || base.length), 'unexpected quest list')
    return { header: base.slice(start, start + HEADER), blocks: texts.blocks }
  })
  const parts: Uint8Array[] = [], starts: number[] = []
  let at = 4 * (count + extra.length + 1)
  for (const { header, blocks } of [...present, ...extra]) {
    const { bytes, dispatch } = writeTexts(blocks, at + HEADER)
    starts.push(at)
    set32(header, 0x14, dispatch)
    set32(header, 0x30, 0)
    parts.push(header, bytes)
    at += HEADER + bytes.length
  }
  return join([words([...starts, 0]), ...parts])
}

const sha1 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-1', b as unknown as BufferSource))
const MULTIPLIERS = [0x1709, 0x3df3, 0x747b, 0xb381], MODULI = [0xff9d, 0xffa9, 0xffc7, 0xfff1]
/** The game's own mission file cipher. It works the same in both directions. */
export function cipher(raw: Uint8Array): Uint8Array {
  requireValue(raw.length > 32 && raw.length <= 0x6800 && raw.length % 4 === 0, 'unexpected mission size')
  const out = raw.slice(), view = new DataView(out.buffer)
  const state = MULTIPLIERS.map((m, i) => view.getUint16(2 * i, true) || m)
  for (let at = 8, i = 0; at < out.length; at += 2, i = (i + 1) & 3) {
    state[i] = state[i] * MULTIPLIERS[i] % MODULI[i]
    view.setUint16(at, view.getUint16(at, true) ^ state[i], true)
  }
  return out
}

export async function buildMission(base: Uint8Array, donor: Uint8Array, localized?: Uint8Array[]): Promise<Uint8Array> {
  const plain = cipher(base), a = plain.subarray(32), b = cipher(donor).subarray(32)
  requireValue(u32(plain, 8) === a.length && u32(a, 0) === RECORD && u32(b, 0) === RECORD, 'unexpected mission file')
  const texts = readTexts(a, RECORD), japanese = readTexts(b, RECORD)
  const { bytes, dispatch } = writeTexts([localized ?? japanese.blocks[0], ...texts.blocks.slice(1)], RECORD + HEADER)
  const head = a.slice(0, RECORD + HEADER), game = a.slice(texts.end), other = b.subarray(japanese.end)
  const shift = head.length + bytes.length - texts.end, apart = texts.end - japanese.end
  requireValue(game.length === other.length && apart !== 0, 'mission versions do not match')
  // A pointer is a word that differs between the two versions by exactly the distance of their game data.
  for (let o = 0; o < game.length; o += 4) {
    const value = u32(game, o)
    if (value === u32(other, o)) continue
    requireValue(value - u32(other, o) === apart, 'mission versions do not match')
    set32(game, o, value + shift)
  }
  for (const o of POINTERS) set32(head, o, u32(head, o) + shift)
  if (u32(head, RECORD + 0x30)) set32(head, RECORD + 0x30, u32(head, RECORD + 0x30) + shift)
  set32(head, RECORD + 0x14, dispatch)
  return sealMission(base, join([head, bytes, game]))
}

/** The file for a quest's data, with the start values of `raw` and the game's own checksum. */
export async function sealMission(raw: Uint8Array, payload: Uint8Array): Promise<Uint8Array> {
  const digest = await sha1(join([payload, new TextEncoder().encode('Vd6gh8F30wA86Ex5')]))
  return cipher(join([raw.subarray(0, 8), words([payload.length]), digest, payload]))
}

/** The Japanese language picture: the changes of the project applied to the player's own picture. */
function buildPicture(original: Uint8Array): Uint8Array {
  const change = inflateSync(Uint8Array.from(atob(data.picture_change), c => c.charCodeAt(0)))
  requireValue(change.length === original.length, 'unexpected language picture')
  return change.map((v, i) => v ^ original[i])
}

export const JAPANESE_TEXT_SHA256 = data.text_sha256

export function japaneseManifest(profileId: string): PatchManifest {
  const manifest: PatchManifest = structuredClone(MANIFEST), japanese = data.profiles.find(p => p.id === profileId)
  const profile = manifest.profiles?.find(p => p.id === profileId), ledger = manifest.executable_storage
  requireValue(japanese && profile?.result_sha256 === japanese.base_sha256 && ledger, 'does not match this version of the patcher')
  manifest.slice.intermediate_sha256.push(japanese.base_sha256)
  profile.steps.push(...(data.steps as PatchStep[]))
  profile.native_result_sha256 = japanese.native_result_sha256
  profile.result_sha256 = japanese.result_sha256
  ledger.allocations.push(...(data.allocations as Allocation[]))
  ledger.remaining_capacity = data.remaining_capacity
  ledger.qualified.push(japanese.qualified)
  for (const file of data.files) manifest.members_add.push({ name: APP + file.path, source: file.path, replace_existing: true })
  return manifest
}

export async function buildJapanese(source: RandomAccess, textPackage: Uint8Array, profileId: string, onProgress?: (done: number, total: number) => void) {
  requireValue(textPackage.length < 8 * 1024 * 1024 && await sha256Hex(textPackage) === data.text_sha256, 'text package integrity mismatch')
  const texts = unzipSync(textPackage), zip = await readIndex(source), additions = { ...ADDITIONS }
  const read = (path: string) => {
    const entry = findEntry(zip, APP + path)
    requireValue(entry, 'this IPA has no ' + path)
    return readMember(source, entry)
  }
  let done = 0
  for (const file of data.files) {
    let bytes: Uint8Array | undefined
    try {
      if (file.make === 'text') bytes = texts[file.path]
      else {
        const base = await read(file.from)
        if (file.make === 'copy') bytes = base
        else if (file.make === 'picture') bytes = buildPicture(base)
        else {
          const donor = await read(file.from.replace('mission_eur/', 'mission_jpn/'))
          bytes = file.make === 'list' ? buildQuestList(base, donor) : await buildMission(base, donor)
        }
      }
    } catch (error) {
      if (error instanceof RangeError) throw new PatchError('Japanese: ' + file.from + ' is damaged or from another version')
      throw error
    }
    requireValue(bytes && bytes.length === file.size && await sha256Hex(bytes) === file.sha256, file.from + ' is not from the supported version')
    additions[file.path] = bytes
    onProgress?.(++done, data.files.length)
  }
  return { manifest: japaneseManifest(profileId), additions }
}

export async function prepareJapanese(source: RandomAccess, profileId: string, onProgress?: (done: number, total: number) => void) {
  requireValue(JAPANESE_PROFILES.includes(profileId), 'not available for this device')
  const response = await fetch(textUrl)
  requireValue(response.ok, 'could not load the Japanese text')
  return buildJapanese(source, new Uint8Array(await response.arrayBuffer()), profileId, onProgress)
}
