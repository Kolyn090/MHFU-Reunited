/** The optional offline cheats. One reviewed program for each device profile and language choice; the names in Info.plist decide which cheats
 * the added library activates. Loaded only when a cheat was chosen. Every file is checked before it is used. */
import { unzipSync } from 'fflate'
import overlay from '../../../patches/cheats.json'
import packageUrl from '../../../patches/cheat-library.zip?url'
import { PatchError, sha256Hex, type PatchManifest, type PatchStep } from '../lib/engine'
import type { Allocation, StoragePair } from '../lib/executableStorage'
import { LANGUAGES, type Language } from '../lib/languages'
import { CHEATS, type Cheat } from './options'

/** Checksums of another reviewed program that carries the same cheats. */
export interface OtherProgram { native: string; expanded: string }
type Pin = { base_sha256: string; qualified: StoragePair }
const PROFILES = overlay.profiles as unknown as Record<string, Record<string, Pin>>
const MEMBER = 'Frameworks/' + overlay.library.name
function requireValue(ok: unknown, message: string): asserts ok { if (!ok) throw new PatchError('Cheats: ' + message) }

/** Adds the chosen cheats to the patch set of the ordinary page. The given patch set is not changed. */
export function cheatManifest(ordinary: PatchManifest, profileId: string, languages: readonly Language[], chosen: readonly Cheat[], other?: OtherProgram): PatchManifest {
  const cheats = CHEATS.map(c => c.id).filter(id => chosen.includes(id))
  requireValue(cheats.length && chosen.every(c => cheats.includes(c)), 'unknown cheat')
  const manifest = structuredClone(ordinary), profile = manifest.profiles?.find(p => p.id === profileId), ledger = manifest.executable_storage
  let pin: Pin | undefined = PROFILES[profileId]?.[LANGUAGES.map(l => l.id).filter(id => languages.includes(id)).join('+') || 'none']
  requireValue(pin, 'not available for this device')
  if (other && profile) pin = { base_sha256: profile.result_sha256, qualified: { ...pin.qualified, native_sha256: other.native, expanded_sha256: other.expanded } }
  requireValue(ledger && profile?.result_sha256 === pin.base_sha256, 'does not match this version of the patcher')
  manifest.slice.intermediate_sha256.push(pin.base_sha256)
  profile.steps.push(...(overlay.steps as PatchStep[]))
  profile.native_result_sha256 = pin.qualified.native_sha256
  profile.result_sha256 = pin.qualified.expanded_sha256
  ledger.allocations.push(...(overlay.allocations as Allocation[]))
  ledger.remaining_capacity -= overlay.allocations.reduce((n, a) => n + a.size, 0)
  ledger.qualified.push(pin.qualified)
  manifest.members_add.push({ name: 'Payload/MH Unite.app/' + MEMBER, source: MEMBER, replace_existing: true })
  manifest.info_changes.set = { ...manifest.info_changes.set, MHFUCheats: cheats }
  return manifest
}

/** The library from its package, after both checksums. */
export async function openLibrary(data: Uint8Array): Promise<Record<string, Uint8Array>> {
  requireValue(data.length < 1024 * 1024 && await sha256Hex(data) === overlay.library.package_sha256, 'package integrity mismatch')
  const files = unzipSync(data), library = files[overlay.library.name]
  requireValue(Object.keys(files).length === 1 && library?.length === overlay.library.size && await sha256Hex(library) === overlay.library.sha256, 'library integrity mismatch')
  return { [MEMBER]: library }
}

export async function prepareCheats(ordinary: { manifest: PatchManifest; additions: Record<string, Uint8Array> }, profileId: string, languages: readonly Language[], chosen: readonly Cheat[], other?: OtherProgram) {
  const manifest = cheatManifest(ordinary.manifest, profileId, languages, chosen, other)
  const response = await fetch(packageUrl)
  requireValue(response.ok, 'could not load the cheat library')
  return { manifest, additions: { ...ordinary.additions, ...await openLibrary(new Uint8Array(await response.arrayBuffer())) } }
}
