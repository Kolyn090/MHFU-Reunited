/** Binary integration only. No protocol implementation or private source dependency. */
import { unzipSync } from 'fflate'
import index from '../../../patches/mhnet-package-index.json'
import baseText from '../../../patches/mhfu-ios.json?raw'
import { MANIFEST, ADDITIONS } from './manifest'
import { PatchError, sha256Hex, type PatchManifest } from './engine'

const urls = import.meta.glob('../../../patches/mhnet-package/package.zip', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
export const MHNET_PROFILES: string[] = index.package_sha256 ? index.profiles : []
const assets: Record<string, string> = {
  'runtime/libmhnet_native.dylib': 'Frameworks/libmhnet_native.dylib',
  'config/mhnet.json': 'MHNetConfig/mhnet.json',
  'config/servers.json': 'MHNetConfig/servers.json',
  'config/mhnet-official-servers.json': 'mhnet-official-servers.json',
}
const names = [...Object.keys(assets), 'patches/overlay.json', 'licenses/NOTICE.txt', 'licenses/ppsspp.txt', 'licenses/aemu.txt'].sort()
const decode = (b: Uint8Array) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b))
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
function requireValue(ok: unknown, message: string): asserts ok { if (!ok) throw new PatchError('MHnet package: ' + message) }

// Only accepts an archive pinned by the local importer. SHA-256 is not a signature.
export async function consumeMhnet(data: Uint8Array, digest: string, profileId: string) {
  requireValue(data.length <= 32 * 1024 * 1024 && /^[0-9a-f]{64}$/.test(digest) && await sha256Hex(data) === digest, 'archive integrity mismatch')
  // Importer enforces ZIP entry uniqueness/bounds and the exact allowlist before pinning.
  const payload = unzipSync(data)
  requireValue(same(Object.keys(payload).sort(), [...names, 'package.json'].sort()), 'allowlist mismatch')
  const meta = decode(payload['package.json'])
  requireValue(meta.format === 'mhnet-binary-package' && meta.schema === 1 && meta.patcher_api === 1 && meta.runtime_abi === 'mhnet-native-r8-v1', 'unsupported ABI/API')
  requireValue(/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(meta.package_version), 'invalid version')
  requireValue(meta.base_manifest_sha256 === await sha256Hex(new TextEncoder().encode(baseText)), 'ordinary manifest mismatch')
  const profiles = MANIFEST.profiles ?? []
  requireValue(profiles.length === 7 && profiles.every(p => meta.ordinary_profiles[p.id] === p.result_sha256) && Object.keys(meta.ordinary_profiles).length === 7, 'ordinary profiles mismatch')
  requireValue(same(Object.keys(meta.files).sort(), names), 'file metadata mismatch')
  for (const name of names) {
    requireValue(payload[name].length === meta.files[name].size && await sha256Hex(payload[name]) === meta.files[name].sha256, 'member integrity mismatch: ' + name)
  }
  requireValue(meta.runtime_target.arch === 'arm64' && meta.runtime_target.platform === 'ios-device' && meta.runtime_target.install_name === '@executable_path/Frameworks/libmhnet_native.dylib', 'runtime target mismatch')
  requireValue(meta.release.public_distribution_approved === false && meta.release.license_review === 'required', 'separate release review required')
  requireValue(decode(payload['config/mhnet.json']).schema === 2 && decode(payload['config/servers.json']).schema === 1, 'configuration schema mismatch')
  const overlay = decode(payload['patches/overlay.json'])
  requireValue(overlay.schema === 1 && overlay.base_manifest_sha256 === meta.base_manifest_sha256, 'overlay mismatch')
  requireValue(same(Object.keys(overlay.profiles).sort(), ['ipad-air-m2', 'iphone12-14'].sort()) && overlay.profiles[profileId], 'unsupported MHnet profile')
  const manifest: PatchManifest = structuredClone(MANIFEST)
  const additions = { ...ADDITIONS }
  manifest.id += '-mhnet'
  manifest.slice.intermediate_sha256.push(...overlay.known_mhnet_input_sha256, ...profiles.map(p => p.result_sha256))
  for (const profile of manifest.profiles ?? []) {
    const o = overlay.profiles[profile.id]
    if (!o) continue
    requireValue(o.base_sha256 === profile.result_sha256 && /^[0-9a-f]{64}$/.test(o.result_sha256), 'profile compatibility mismatch')
    profile.steps.push(...o.steps)
    profile.result_sha256 = o.result_sha256
  }
  for (const [name, target] of Object.entries(assets)) {
    requireValue(overlay.assets[name.split('/').pop()!] === meta.files[name].sha256, 'overlay asset mismatch')
    additions[name] = payload[name]
    manifest.members_add.push({ name: 'Payload/MH Unite.app/' + target, source: name, replace_existing: true })
  }
  manifest.info_changes.set = { ...manifest.info_changes.set, NSLocalNetworkUsageDescription: 'MHnet connects to other hunters and multiplayer servers.' }
  return { manifest, additions }
}
export async function prepareMhnet(profileId: string) {
  requireValue(index.package_sha256 && MHNET_PROFILES.includes(profileId), 'no compatible package installed')
  const url = Object.values(urls)[0]
  requireValue(url, 'installed archive absent; rebuild the browser distribution')
  const response = await fetch(url)
  requireValue(response.ok, 'could not load installed archive')
  return consumeMhnet(new Uint8Array(await response.arrayBuffer()), index.package_sha256, profileId)
}
