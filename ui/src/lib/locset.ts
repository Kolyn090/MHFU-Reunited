// Exact ordinary LOCSET overlay; storage promotion only for older layout profiles.
import data from './locsetData.json'
import { expand, normalize, pairAllocations, type StorageLedger } from './executableStorage'
type Hash = (bytes: Uint8Array) => Promise<string>
type Variant = 'stock' | 'restored'
type Promotion = {base: string; native: string; expanded: string; header: number}
type Pin = {profile: string; source: string; result: string; variant: Variant; promotion?: Promotion}
const pins = Object.values(data.pins) as Pin[]
const supported = (profile?: string) => pins.some(p => p.profile === profile)
const hex = /^[0-9a-f]+$/
function edit(program: Uint8Array, variant: Variant, reverse: boolean) {
  const out = program.slice()
  let end = 0
  const steps = data.plans[variant]
  if (data.schema !== 1 || steps?.length !== 4) throw new Error('LOCSET: invalid plan')
  for (const s of steps) {
    const expect = reverse ? s.replace : s.expect, replace = reverse ? s.expect : s.replace
    if (!Number.isSafeInteger(s.offset) || s.offset < end || s.offset % 4 ||
        !hex.test(expect) || !hex.test(replace) || expect.length !== replace.length ||
        expect.length % 8 || s.offset + expect.length / 2 > out.length)
      throw new Error('LOCSET: invalid patch range')
    for (let i = 0; i < expect.length; i += 2) {
      if (out[s.offset + i/2] !== Number.parseInt(expect.slice(i,i+2),16))
        throw new Error('LOCSET: preimage mismatch')
      out[s.offset + i/2] = Number.parseInt(replace.slice(i,i+2),16)
    }
    end = s.offset + expect.length/2
  }
  return out
}
// Derive the effective allocation ledger from an exact pinned preimage and
// its existing manifest ownership map. Preserve the public writer suppression
// bytes, including allocations whose current payload differs from the catalog.
function migrationLedger(program: Uint8Array, pin: Pin, original: StorageLedger | undefined, v2: boolean): StorageLedger {
  const p = pin.promotion
  if (!p || !original || original.version !== 1) throw new Error('LOCSET: missing storage migration contract')
  const pair = original.qualified.find(q => q.expanded_sha256 === p.base)
  if (!pair || pair.native_sha256 !== p.native || pair.header_end !== p.header)
    throw new Error('LOCSET: source is not qualified by the selected manifest')
  const cap = v2 ? 0x20000 : 0x10000
  const allocations = pairAllocations(original, pair).map(a => {
    const { earlier_payload: _earlier, ...block } = a
    if (a.offset + a.size > 0x10000) throw new Error('LOCSET: invalid legacy allocation')
    return { ...block, payload: Array.from(program.subarray(0x738000+a.offset,0x738000+a.offset+a.size),
      x=>x.toString(16).padStart(2,'0')).join('') }
  })
  return { ...original, version: v2?2:1, capacity:cap, allocations,
    remaining_capacity:cap-allocations.reduce((n,a)=>n+a.size,0),
    qualified:[{native_sha256:p.native, expanded_sha256:v2?p.expanded:pin.source, header_end:p.header}] }
}
async function migrate(program: Uint8Array, pin: Pin, ledger: StorageLedger | undefined, hash: Hash, reverse: boolean) {
  if (!pin.promotion) return program
  const old = migrationLedger(program,pin,ledger,reverse)
  const target = migrationLedger(program,pin,ledger,!reverse)
  return expand(await normalize(program,old,hash),target,reverse?pin.source:pin.promotion.expanded,hash)
}
export async function finalizeLocset(program: Uint8Array, profile: string | undefined, hash: Hash, ledger?: StorageLedger) {
  if (!supported(profile)) throw new Error('LOCSET: unsupported public profile')
  const source = await hash(program)
  const matches = pins.filter(p => p.profile === profile && p.source === source)
  if (matches.length !== 1) throw new Error('LOCSET: unqualified ordinary source')
  const pin=matches[0]
  const out = edit(await migrate(program,pin,ledger,hash,false), pin.variant, false)
  if (await hash(out) !== pin.result) throw new Error('LOCSET: result mismatch')
  return out
}
export async function restoreLocset(program: Uint8Array, profile: string | undefined, source: string, hash: Hash, ledger?: StorageLedger) {
  if (!pins.some(p => p.result === source)) return program
  const matches = pins.filter(p => p.result === source && p.profile === profile)
  if (matches.length !== 1 || await hash(program) !== source)
    throw new Error('LOCSET: invalid or mismatched profile input')
  const pin=matches[0]
  const out = await migrate(edit(program,pin.variant,true),pin,ledger,hash,true)
  if (await hash(out) !== pin.source) throw new Error('LOCSET: reverse mismatch')
  return out
}
