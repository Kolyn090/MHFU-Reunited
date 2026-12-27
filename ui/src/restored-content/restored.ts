/** Optional Restored Content: equipment, materials, quest rewards, titles and Challenge Quests that the international version left out.
 * Everything is made from the player's own IPA. With the player's own copy of the Japanese quest package it also adds ten event quests.
 * Loaded only when it was chosen. Every source, every result and every program is checked before it is used. */
import { unzipSync } from 'fflate'
import overlay from '../../../patches/restored.json'
import { PatchError, sha256Hex, type PatchManifest, type PatchStep } from '../lib/engine'
import type { StoragePair } from '../lib/executableStorage'
import { HEADER, RECORD, cipher, join, readTexts, rebuildQuestList, sealMission, set32, u32, words, writeTexts, type QuestRecord } from '../lib/japanese'
import { LANGUAGES, type Language } from '../lib/languages'
import { findEntry, readIndex, readMember, type RandomAccess } from '../lib/zip'
import { QUEST_PACKAGE } from './questPackage'

type State = 'content' | 'quests'
type Pin = [size: number, sha256: string]
interface FilePin { before: string | null; content?: Pin; quests?: Pin }
interface Quest { sha256: string; size: number; pointers: number[]; texts: Record<string, string[]> }
interface Reward { group: number; rows: number[][]; pointers: number[] }
interface Program { base: string; native: string; expanded: string }
interface Edit { id: string; at: number; expect: string; replace: string }
const DATA = overlay as unknown as {
  package: { size: number; sha256: string }; texts: [family: string, section: number, id: number, texts: Record<string, string>][]
  rewards: Record<string, Reward>; quests: Record<string, Quest>; files: Record<string, FilePin[]>; steps: Record<State, PatchStep[]>
  edits: Record<State, Record<string, Edit[]>>; programs: Record<State, Record<string, Record<string, Program>>>
  cheats: Record<State, Record<string, Record<string, { native: string; expanded: string }>>>
}
const APP = 'Payload/MH Unite.app/', LIST = 'mission_eur/levele_i.mib', SENTINEL = 0xffffffff
const WESTERN = { e: 'en', f: 'fr', g: 'de', i: 'it', s: 'es' } as const
const BLOCKS = ['en', 'fr', 'de', 'it', 'es'] // order of the languages in a quest file
const SECTIONS = [0x10, 0x08, 0x24, 0x1c, 0x0c, 0x20, 0x18, 0x14], REWARDS = 0x0c
const encoder = new TextEncoder()
function requireValue(ok: unknown, message: string): asserts ok { if (!ok) throw new PatchError('Restored Content: ' + message) }
const choiceOf = (languages: readonly Language[]) => LANGUAGES.map(l => l.id).filter(id => languages.includes(id)).join('+') || 'none'

/** For the names in the Save Editor: the restored texts of one kind of file, and the SHA-256 of an original text file and of its restored form. */
export const restoredTexts = (family: string, language: string): [section: number, id: number, text: string][] =>
  DATA.texts.flatMap(([f, section, id, texts]) => f === family && language in texts ? [[section, id, texts[language]] as [number, number, string]] : [])
export const knownTexts = (path: string): string[] =>
  (DATA.files[path] ?? []).flatMap(p => [p.before, p.content?.[1], p.quests?.[1]].filter(sha => typeof sha === 'string'))

/** A text file with other texts at some places. Everything else keeps its bytes. */
export function changeTexts(file: Uint8Array, changes: Map<number, Map<number, string>>): Uint8Array {
  const count = u32(file, 0), parts: Uint8Array[] = [], offsets: number[] = []
  requireValue(count > 0 && count < 100 && u32(file, 4) === 8 && Math.max(...changes.keys()) < count, 'unexpected text file')
  let at = 8 + 4 * count
  for (let s = 0; s < count; s++) {
    const start = u32(file, 8 + 4 * s), end = s + 1 < count ? u32(file, 12 + 4 * s) : file.length, wanted = changes.get(s)
    let section = file.subarray(start, end)
    if (wanted) {
      const pointers: number[] = []
      for (let p = 0; u32(section, p) !== SENTINEL; p += 4) pointers.push(u32(section, p))
      requireValue([...wanted.keys()].every(id => id < pointers.length), 'unexpected text number')
      const texts = pointers.map((from, id) => {
        const text = section.subarray(from, pointers[id + 1] ?? section.length), value = wanted.get(id)
        return value === undefined ? text : join([encoder.encode(value), text.subarray(text.indexOf(0))])
      })
      let to = 4 * (pointers.length + 1)
      section = join([words([...texts.map(t => { const o = to; to += t.length; return o }), SENTINEL]), ...texts])
    }
    offsets.push(at)
    parts.push(section)
    at += section.length
  }
  return join([words([count, 8, ...offsets]), ...parts])
}

const open = (raw: Uint8Array) => {
  const plain = cipher(raw), data = plain.subarray(32)
  requireValue(u32(plain, 8) === data.length && u32(data, 0) === RECORD, 'unexpected quest file')
  return data
}

/** A quest with one more group of rewards behind the present ones. The pointers move with their data. */
export async function addReward(raw: Uint8Array, reward: Reward): Promise<Uint8Array> {
  const data = open(raw), start = readTexts(data, RECORD).end, list = u32(data, REWARDS)
  let end = list
  while (u32(data, end) !== 0xffff) end += 8
  const cells = new Uint8Array((6 * reward.rows.length + 2 + 3) & ~3), view = new DataView(cells.buffer)
  reward.rows.flat().forEach((value, i) => view.setUint16(2 * i, value, true))
  view.setUint16(6 * reward.rows.length, 0xffff, true)
  const place = (at: number) => at + (at >= list ? cells.length : 0) + (at >= end ? 8 : 0)
  const out = join([data.subarray(0, list), cells, data.subarray(list, end), words([reward.group, list]), data.subarray(end)])
  for (const p of [...SECTIONS, ...reward.pointers.map(p => p + start)]) set32(out, place(p), place(u32(data, p)))
  return sealMission(raw, out)
}

/** A Japanese quest with the five texts of the international form. Every other value stays; the pointers move with their data. */
export async function convertQuest(raw: Uint8Array, pointers: number[], blocks: Uint8Array[][]): Promise<Uint8Array> {
  const data = open(raw), start = readTexts(data, RECORD).end, { bytes, dispatch } = writeTexts(blocks, RECORD + HEADER)
  const shift = RECORD + HEADER + bytes.length - start, out = join([data.subarray(0, RECORD + HEADER), bytes, data.subarray(start)])
  for (const p of [...SECTIONS, ...pointers.map(p => p + start + shift)]) set32(out, p, u32(out, p) + shift)
  set32(out, RECORD + 0x14, dispatch)
  return sealMission(raw, out)
}

/** The five texts of a quest for the Western files, or for the copy of one added language, which has its texts in the place of English. */
function questTexts(quest: Quest, japanese: Uint8Array[], copy: string | null): Uint8Array[][] {
  const encode = (language: string) => quest.texts[language].map(t => encoder.encode(t))
  return BLOCKS.map((language, i) => i || !copy ? encode(language) : copy === 'ja' ? japanese : encode(copy))
}

async function openPackage(bytes: Uint8Array): Promise<Record<string, Uint8Array>> {
  requireValue(DATA.package.size === QUEST_PACKAGE.size && DATA.package.sha256 === QUEST_PACKAGE.sha256, 'does not match this version of the patcher')
  requireValue(bytes.length === QUEST_PACKAGE.size && await sha256Hex(bytes) === QUEST_PACKAGE.sha256, 'this is not the supported Japanese quest package')
  const names = new Map(Object.keys(DATA.quests).map(n => [`JP/m${n}.mib`, n])), files = unzipSync(bytes, { filter: f => names.has(f.name) })
  const out: Record<string, Uint8Array> = {}
  for (const [name, number] of names) {
    const raw = files[name], quest = DATA.quests[number]
    requireValue(raw?.length === quest.size && await sha256Hex(raw) === quest.sha256, 'the quest package is damaged')
    out[number] = raw
  }
  return out
}

export interface Prepared { manifest: PatchManifest; additions: Record<string, Uint8Array> }
export interface CheatProgram { native: string; expanded: string }

/** Adds the restored content to the patch set of the ordinary page. The given patch set is not changed. */
export function restoredManifest(ordinary: PatchManifest, profileId: string, languages: readonly Language[], state: State): PatchManifest {
  const choice = choiceOf(languages), pin = DATA.programs[state][choice]?.[profileId]
  const manifest = structuredClone(ordinary), profile = manifest.profiles?.find(p => p.id === profileId), ledger = manifest.executable_storage
  requireValue(pin && ledger && profile?.result_sha256 === pin.base, 'does not match this version of the patcher')
  const usual = ledger.qualified.find(q => q.expanded_sha256 === pin.base)
  requireValue(usual && !usual.earlier && ledger.allocations.every(a => !DATA.edits[state][choice].some(e => e.id === a.id) || a.earlier_payload === undefined), 'does not match this version of the patcher')
  const edits = DATA.edits[state][choice], changed = [...new Set(edits.map(e => e.id))]
  for (const id of changed) {
    const block = ledger.allocations.find(a => a.id === id)
    requireValue(block, 'does not match this version of the patcher')
    block.earlier_payload = block.payload
    for (const e of edits.filter(e => e.id === id)) {
      requireValue(block.payload.startsWith(e.expect, 2 * e.at), 'does not match this version of the patcher')
      block.payload = block.payload.slice(0, 2 * e.at) + e.replace + block.payload.slice(2 * e.at + e.replace.length)
    }
  }
  const made: StoragePair = { ...usual, native_sha256: pin.native, expanded_sha256: pin.expanded }
  // Every program known so far has the usual blocks, only the new one has the changed blocks.
  ledger.qualified = ledger.qualified.map(q => {
    const old = changed.filter(id => q.allocations?.includes(id) ?? true)
    return old.length ? { ...q, earlier: [...(q.earlier ?? []), ...old] } : q
  })
  ledger.qualified.push(made)
  manifest.slice.intermediate_sha256.push(pin.base)
  profile.steps.push(...DATA.steps[state].map((s, i) => ({ ...s, id: `restored.${i}`, feature: 'restored-content' })))
  profile.native_result_sha256 = pin.native
  profile.result_sha256 = pin.expanded
  return manifest
}

/** The program with restored content and the optional cheats, for the page's cheat part. Undefined if this device has no cheats. */
export const cheatProgram = (profileId: string, languages: readonly Language[], quests: boolean): CheatProgram | undefined =>
  DATA.cheats[quests ? 'quests' : 'content'][choiceOf(languages)]?.[profileId]

/** `ordinary` is the patch set with the chosen languages. `questPackage` is null without the ten event quests. */
export async function prepareRestored(source: RandomAccess, ordinary: Prepared, profileId: string, languages: readonly Language[], questPackage: Uint8Array | null, onProgress?: (done: number, total: number) => void): Promise<Prepared> {
  const state: State = questPackage ? 'quests' : 'content', packed = questPackage && await openPackage(questPackage)
  const manifest = restoredManifest(ordinary.manifest, profileId, languages, state), additions = { ...ordinary.additions }, index = await readIndex(source)
  const wanted = Object.entries(DATA.files).filter(([path, pins]) => pins.some(p => p[state]) && (!path.startsWith('loc/') || languages.includes(path.split('/')[1] as Language)))
  const read = async (path: string) => {
    if (path in additions) return additions[path]
    const entry = findEntry(index, APP + path)
    requireValue(entry, 'this IPA has no ' + path)
    return readMember(source, entry)
  }
  let done = 0
  for (const [path, pins] of wanted) {
    const copy = path.startsWith('loc/') ? path.split('/')[1] : null, name = path.split('/').at(-1)!, number = name.slice(1, -4), quest = DATA.quests[number]
    let result: Uint8Array, pin: Pin | undefined
    if (quest) {
      const raw = packed![number]
      result = await convertQuest(raw, quest.pointers, questTexts(quest, readTexts(open(raw), RECORD).blocks[0], copy))
      pin = pins[0][state]
      // An added quest must be new. Otherwise this is an IPA that already has it.
      requireValue(!findEntry(index, APP + path), 'this IPA already has restored quests. Please start from your original IPA')
    } else {
      const base = await read(path), before = await sha256Hex(base)
      pin = pins.find(p => p.before === before)?.[state]
      requireValue(pin, path + ' is not from the supported version. Please start from your original IPA')
      if (path.endsWith(LIST)) {
        const extra: QuestRecord[] = Object.entries(DATA.quests).map(([n, q]) => {
          const data = open(packed![n])
          return { header: data.slice(RECORD, RECORD + HEADER), blocks: questTexts(q, readTexts(data, RECORD).blocks[0], copy) }
        })
        result = rebuildQuestList(base, extra)
      } else if (name in DATA.rewards) result = await addReward(base, DATA.rewards[name])
      else {
        const family = name.slice(0, -6), language = copy ?? WESTERN[name.at(-5) as keyof typeof WESTERN], changes = new Map<number, Map<number, string>>()
        for (const [f, section, id, texts] of DATA.texts)
          if (f === family && language in texts) changes.set(section, (changes.get(section) ?? new Map()).set(id, texts[language]))
        result = changeTexts(base, changes)
      }
    }
    requireValue(pin && result.length === pin[0] && await sha256Hex(result) === pin[1], 'unexpected result: ' + path)
    additions[path] = result
    if (!manifest.members_add.some(m => m.name === APP + path)) manifest.members_add.push({ name: APP + path, source: path, replace_existing: true })
    onProgress?.(++done, wanted.length)
  }
  return { manifest, additions }
}
