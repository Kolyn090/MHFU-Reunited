// Public browser builds only. Suppress the four diagnostic-only native writers;
// leave localization fallback, language selection and resource validation intact.
// Exact whole-executable pins keep historical repatching reversible.
import data from './publicLocalizationLogData.json'
import type { StorageLedger } from './executableStorage'
type Step = { offset: number; expect: string; replace: string }
type Pin = { profiles: string[]; before: string; after: string; steps: Step[] }
type Hash = (bytes: Uint8Array) => Promise<string>
const pins = data.pins as Record<string, Pin>
const byOutput = new Map(Object.values(pins).map(p => [p.after,p]))
const logOwners = new Set(['loc.resource-fallback','loc.zh-font','loc.zh-checks','loc.tw-checks'])
function requireValue(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error('Public localization: ' + message)
}
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2,'0')).join('')
async function edit(program: Uint8Array, p: Pin, reverse: boolean, hash: Hash) {
  requireValue(data.schema === 1 && await hash(program) === (reverse?p.after:p.before),'unqualified writer preimage')
  const out = program.slice()
  let end = 0
  for (const {offset,expect,replace} of p.steps) {
    requireValue(Number.isSafeInteger(offset) && offset>=end && offset%4===0 && offset+4<=out.length &&
      ['fd7bbca9','fd7bbea9'].includes(expect) && replace==='c0035fd6','invalid writer range')
    requireValue(hex(out.subarray(offset,offset+4))===(reverse?replace:expect),'writer bytes differ')
    out.set(Uint8Array.from((reverse?expect:replace).match(/../g)!,s=>parseInt(s,16)),offset)
    end=offset+4
  }
  requireValue(await hash(out)===(reverse?p.before:p.after),'writer result hash mismatch')
  return out
}
export async function restorePublicLocalizationLog(program: Uint8Array, profile: string|undefined, source: string, hash: Hash) {
  const p=byOutput.get(source)
  if (!p) return program
  requireValue(profile!==undefined && p.profiles.includes(profile),'device profile differs')
  return edit(program,p,true,hash)
}
export async function suppressPublicLocalizationLog(program: Uint8Array,profile: string|undefined,hash: Hash,ledger?: StorageLedger) {
  const p=pins[await hash(program)]
  if (!p) {
    requireValue(!ledger?.allocations.some(a=>logOwners.has(a.id)),'unqualified localization writer configuration')
    return program
  }
  requireValue(profile!==undefined && p.profiles.includes(profile),'device profile differs')
  return edit(program,p,false,hash)
}
