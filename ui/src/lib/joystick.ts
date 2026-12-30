// Exact ordinary joystick overlay; no game-side lifecycle or dynamic geometry.
// The allocation maps and executable hashes are fixed by offline qualification.
import data from './joystickData.json'
import { expand, normalize, type Allocation, type StorageLedger } from './executableStorage'

type Hash = (bytes: Uint8Array) => Promise<string>
type Meta = Omit<Allocation, 'payload' | 'earlier_payload'>
type Step = { offset: number; expect: string; replace: string }
type Pin = { profile: string; source: string; old: string; old_native: string; native: string;
  result: string; capacity: number; header_end: number; map: string; helper: string }
type Helper = { payload: string; allocation: Meta; steps: Step[] }
const pins = Object.values(data.pins) as Pin[]
const maps = data.maps as Record<string, Meta[]>
const helpers = data.helpers as Record<string, Helper>
const FILE = 0x738000, CAP = 0x20000
const supported = (profile?: string) => profile === 'iphone12-14' || profile === 'ipad-air-m2'
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
function requireValue(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Error('Joystick: ' + why)
}
function one(matches: Pin[]): Pin {
  requireValue(matches.length === 1, 'unqualified or ambiguous executable')
  return matches[0]
}
function ledger(program: Uint8Array, pin: Pin, final: boolean): StorageLedger {
  const metadata = maps[pin.map], helper = helpers[pin.helper]
  requireValue(data.schema === 1 && metadata && helper, 'missing allocation map')
  // Only read reviewed fixed spans of a whole-image-hash-verified preimage.
  const allocations: Allocation[] = metadata.map(a => {
    requireValue(a.offset >= 0 && a.size > 0 && a.offset + a.size <= pin.capacity, 'invalid old allocation')
    return { ...a, payload: hex(program.subarray(FILE + a.offset, FILE + a.offset + a.size)) }
  })
  if (final) allocations.push({ ...helper.allocation, payload: helper.payload })
  const cap = final ? CAP : pin.capacity
  return { version: cap === CAP ? 2 : 1, capacity: cap, vmaddr: '0x106284000', fileoff: '0x738000',
    alignment: 4, header_limit: 0x1800, allocations, remaining_capacity: cap - allocations.reduce((n,a)=>n+a.size,0),
    qualified: [{ native_sha256: final ? pin.native : pin.old_native,
      expanded_sha256: final ? pin.result : pin.old, header_end: pin.header_end }] }
}
function edit(program: Uint8Array, pin: Pin, reverse: boolean) {
  const out = program.slice()
  for (const s of helpers[pin.helper].steps) {
    const expect = reverse ? s.replace : s.expect, replace = reverse ? s.expect : s.replace
    requireValue(s.offset >= 0 && s.offset % 4 === 0 && expect.length === 8 && replace.length === 8
      && s.offset + 4 <= out.length && hex(out.subarray(s.offset,s.offset+4)) === expect, 'native detour preimage mismatch')
    for (let i=0;i<4;i++) out[s.offset+i] = Number.parseInt(replace.slice(i*2,i*2+2),16)
  }
  return out
}
export async function finalizeJoystick(program: Uint8Array, profile: string | undefined, source: string,
    hash: Hash): Promise<Uint8Array> {
  if (!supported(profile)) return program
  const pin = one(pins.filter(p=>p.profile===profile && p.source===source))
  requireValue(await hash(program) === pin.old, 'unqualified UIRESP preimage')
  const old = ledger(program,pin,false), final = ledger(program,pin,true)
  const native = await normalize(program,old,hash)
  return expand(edit(native,pin,false),final,pin.result,hash)
}
export async function restoreJoystick(program: Uint8Array, profile: string | undefined, source: string,
    allowed: ReadonlySet<string>, hash: Hash): Promise<Uint8Array> {
  if (!supported(profile) || allowed.has(source)) return program
  const matches = pins.filter(p=>p.profile===profile && p.result===source && allowed.has(p.source))
  if (!matches.length) return program
  const pin = one(matches)
  requireValue(await hash(program) === pin.result, 'invalid input hash')
  const native = await normalize(program,ledger(program,pin,true),hash)
  return expand(edit(native,pin,true),ledger(program,pin,false),pin.old,hash)
}
