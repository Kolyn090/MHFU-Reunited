/** Optional languages: 日本語, 简体中文 and 繁體中文 in any combination, for every device profile.
 * Every combination has its own reviewed program for each profile. A language that is not chosen adds no files,
 * and the game does not offer it. Japanese alone is the same as before. Every file is checked before it is used. */
import { unzipSync } from 'fflate'
import programs from '../../../patches/chinese-programs.json'
import resources from '../../../patches/chinese-resources.json'
import correctionsUrl from '../../../patches/ja-r14-corrections.zip?url'
import japaneseUrl from '../../../patches/japanese-text.zip?url'
import picturesUrl from '../../../patches/language-pictures.zip?url'
import traditionalUrl from '../../../patches/tw-text.zip?url'
import simplifiedUrl from '../../../patches/zh-text.zip?url'
import { MANIFEST, ADDITIONS } from './manifest'
import { buildJapanese, japaneseManifest, JAPANESE_PROFILES, JAPANESE_TEXT_SHA256 } from './japanese'
import { buildChineseResources, type ChineseLanguage } from './chineseResources'
import { PatchError, sha256Hex, type PatchManifest, type PatchStep } from './engine'
import type { Allocation, StoragePair } from './executableStorage'
import { findEntry, readIndex, readMember, type RandomAccess } from './zip'

export const LANGUAGES = [
  { id: 'ja', label: 'Japanese (日本語)' },
  { id: 'zh', label: 'Simplified Chinese (简体中文)' },
  { id: 'tw', label: 'Traditional Chinese (繁體中文)' },
] as const
export type Language = (typeof LANGUAGES)[number]['id']
export type PackageName = 'japanese' | 'corrections' | 'pictures' | 'zh' | 'tw'
type Progress = (done: number, total: number) => void

interface Variant {
  languages: string[]; steps: PatchStep[]; blocks: number[]; pictures: Record<string, string>; remaining_capacity: number
  profiles: { id: string; base_sha256: string; native_result_sha256: string; result_sha256: string; qualified: StoragePair }[]
}
const VARIANTS = programs.variants as unknown as Record<string, Variant>
const PICTURES = programs.pictures.files as Record<string, { size: number; sha256: string; payload_sha256: string }>
const APP = 'Payload/MH Unite.app/', PICTURE = 'system/Localize/lang_sel.tmh', LIMIT = 8 * 1024 * 1024
const URLS: Record<PackageName, string> = {
  japanese: japaneseUrl, corrections: correctionsUrl, pictures: picturesUrl, zh: simplifiedUrl, tw: traditionalUrl,
}
function requireValue(ok: unknown, message: string): asserts ok { if (!ok) throw new PatchError('Languages: ' + message) }

/** Any order and repeats are accepted. The result has the order of LANGUAGES. */
function ordered(chosen: readonly Language[]): Language[] {
  requireValue(chosen.every(c => LANGUAGES.some(l => l.id === c)), 'unknown language')
  return LANGUAGES.map(l => l.id).filter(id => chosen.includes(id))
}
const chineseOf = (chosen: Language[]) => chosen.filter((l): l is ChineseLanguage => l !== 'ja')

export function languageManifest(profileId: string, chosen: readonly Language[]): PatchManifest {
  const languages = ordered(chosen)
  if (!languages.length) return MANIFEST
  const manifest = japaneseManifest(profileId)
  if (!chineseOf(languages).length) return manifest
  const variant = VARIANTS[languages.join('+')], pin = variant?.profiles.find(p => p.id === profileId)
  const profile = manifest.profiles?.find(p => p.id === profileId), ledger = manifest.executable_storage, base = MANIFEST.executable_storage
  requireValue(variant && pin && ledger && base && profile?.result_sha256 === pin.base_sha256, 'does not match this version of the patcher')
  profile.steps.push(...variant.steps)
  profile.native_result_sha256 = pin.native_result_sha256
  profile.result_sha256 = pin.result_sha256
  ledger.allocations = [...base.allocations, ...variant.blocks.map(i => programs.blocks[i] as Allocation)]
  ledger.remaining_capacity = variant.remaining_capacity
  ledger.qualified = [...base.qualified, pin.qualified]
  if (!languages.includes('ja')) manifest.members_add = manifest.members_add.filter(m => !m.source?.startsWith('loc/ja/'))
  for (const language of chineseOf(languages))
    for (const file of resources.catalogs[language].files)
      manifest.members_add.push({ name: APP + file.path, source: file.path, replace_existing: true })
  return manifest
}

/** The packages that a choice needs. Nothing else is downloaded. */
export function neededPackages(chosen: readonly Language[]): PackageName[] {
  const languages = ordered(chosen), chinese = chineseOf(languages), needed: PackageName[] = [...chinese]
  if (languages.includes('ja')) needed.push('japanese')
  if (chinese.length && languages.includes('ja')) needed.push('corrections')
  if (chinese.length && Object.keys(VARIANTS[languages.join('+')].pictures).length) needed.push('pictures')
  return needed
}

export async function buildLanguages(source: RandomAccess, packages: Partial<Record<PackageName, Uint8Array>>, profileId: string, chosen: readonly Language[], onProgress?: Progress) {
  const languages = ordered(chosen), chinese = chineseOf(languages), manifest = languageManifest(profileId, languages)
  const open = async (name: PackageName, digest: string) => {
    const data = packages[name]
    requireValue(data && data.length < LIMIT && await sha256Hex(data) === digest, name + ' package integrity mismatch')
    return data
  }
  const total = (languages.includes('ja') ? manifest.members_add.filter(m => m.source?.startsWith('loc/ja/')).length : 0) +
    chinese.reduce((n, l) => n + resources.catalogs[l].files.length, 0)
  let before = 0
  let additions: Record<string, Uint8Array> = { ...ADDITIONS }
  if (languages.includes('ja')) {
    requireValue(packages.japanese, 'japanese package integrity mismatch')
    const japanese = await buildJapanese(source, packages.japanese, profileId, (done, count) => { before = count; onProgress?.(done, total) })
    additions = japanese.additions
  }
  if (!chinese.length) return { manifest, additions }

  if (languages.includes('ja')) {
    const files = unzipSync(await open('corrections', programs.ja_corrections.sha256))
    requireValue(Object.keys(files).length === programs.ja_corrections.files.length, 'unexpected Japanese corrections')
    for (const file of programs.ja_corrections.files) {
      const bytes = files[file.path]
      requireValue(bytes?.length === file.size && await sha256Hex(bytes) === file.sha256 && file.path in additions, 'unexpected Japanese correction')
      additions[file.path] = bytes
    }
  }
  const made = await buildChineseResources(source, Object.fromEntries(chinese.map(l => [l, packages[l] ?? new Uint8Array()])), done => onProgress?.(before + done, total))
  Object.assign(additions, made)

  // The first-launch picture has the names of the chosen languages only.
  const pictures = Object.entries(VARIANTS[languages.join('+')].pictures)
  if (pictures.length) {
    const files = unzipSync(await open('pictures', programs.pictures.sha256))
    const entry = findEntry(await readIndex(source), APP + PICTURE)
    requireValue(entry, 'this IPA has no ' + PICTURE)
    const original = await readMember(source, entry)
    requireValue(await sha256Hex(original) === programs.pictures.original_sha256, PICTURE + ' is not from the supported version')
    for (const [path, name] of pictures) {
      const change = files[name], pin = PICTURES[name]
      requireValue(path in additions && change?.length === original.length && await sha256Hex(change) === pin.payload_sha256, 'unexpected language picture')
      const picture = change.map((v, i) => v ^ original[i])
      requireValue(picture.length === pin.size && await sha256Hex(picture) === pin.sha256, 'unexpected language picture')
      additions[path] = picture
    }
  }
  return { manifest, additions }
}

async function load(name: PackageName): Promise<Uint8Array> {
  const response = await fetch(URLS[name])
  requireValue(response.ok, 'could not load the language files')
  return new Uint8Array(await response.arrayBuffer())
}

/** The package with the texts of one language, for the names in the Save Editor. */
export async function loadTextPackage(language: Language): Promise<Uint8Array> {
  const data = await load(language === 'ja' ? 'japanese' : language)
  requireValue(data.length < LIMIT && await sha256Hex(data) === (language === 'ja' ? JAPANESE_TEXT_SHA256 : resources.catalogs[language].text_sha256), 'text package integrity mismatch')
  return data
}

export async function prepareLanguages(source: RandomAccess, profileId: string, chosen: readonly Language[], onProgress?: Progress) {
  requireValue(JAPANESE_PROFILES.includes(profileId), 'not available for this device')
  const packages = Object.fromEntries(await Promise.all(neededPackages(chosen).map(async name => [name, await load(name)] as const)))
  return buildLanguages(source, packages, profileId, chosen, onProgress)
}
