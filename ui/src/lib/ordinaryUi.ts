// Ordinary UIRESP only. Apply after the existing engine verifies the complete
// ordinary language/restored-content/cheat program and its storage ledger.
// Fixed reviewed source/result pairs; no dynamic native geometry or runtime.
import data from './ordinaryUiData.json'
import { finalizeJoystickRun, restoreJoystickRun } from './joystickRun'
import { restoreHistoricalJoystick } from './historicalJoystick'
import { expand, normalize, pairAllocations, type StorageLedger } from './executableStorage'

type Pin = { source: string; result: string; steps: string; native?: string }
type Step = { offset: number; expect: string; replace: string }
const variants = data.variants as Record<string, Pin>
const steps = data.step_sets as Record<string, Step[]>
const HEX = /^[0-9a-f]+$/

function appendedLedger(ledger: StorageLedger, source: string, pin: Pin): StorageLedger {
  const pair = ledger.qualified.find(p => p.expanded_sha256 === source)
  if (!pair || !pin.native) throw new Error("UIRESP: missing v2 source pair")
    const allocations = pairAllocations(ledger, pair).map(a => {
      const { earlier_payload, ...copy } = a
      if (pair.earlier?.includes(a.id)) {
        if (!earlier_payload) throw new Error("UIRESP: missing earlier payload")
        copy.payload = earlier_payload
      }
      return copy
    }).concat(data.appended.allocations)
    return {
      ...ledger, version: 2, capacity: 0x20000, allocations,
      remaining_capacity: 0x20000 - allocations.reduce((n,a) => n+a.size,0),
      qualified: [{native_sha256: pin.native!, expanded_sha256: pin.result, header_end: pair.header_end}],
    }
}

async function restoreUiSource(program: Uint8Array, profile: string | undefined,
    source: string, allowed: ReadonlySet<string>, sha256: (bytes: Uint8Array) => Promise<string>,
    ledger?: StorageLedger): Promise<Uint8Array> {
  // Only exact already-qualified UIRESP outputs may be reverted to a known
  // input for the selected recipe; e.g. changing an existing cheat selection.
  if (!ledger || (profile !== 'iphone12-14' && profile !== 'ipad-air-m2') || allowed.has(source)) return program
  const matches = Object.entries(variants).filter(([k,p]) => k.startsWith(profile + '/') && p.result === source && allowed.has(p.source))
  if (!matches.length) return program
  const pin = matches[0][1]
  if (!matches.every(([,p]) => p.source === pin.source && p.steps === pin.steps && p.native === pin.native)) throw new Error('UIRESP: ambiguous input')
  if (await sha256(program) !== source) throw new Error('UIRESP: invalid input hash')
  if (pin.steps === 'none') return program
  const appended = pin.steps === 'appended-v2'
  const plan = appended ? data.appended.steps : steps[pin.steps]
  if (!plan?.length) throw new Error('UIRESP: missing reverse plan')
  const out = appended ? (await normalize(program, appendedLedger(ledger,pin.source,pin),sha256)).slice() : program.slice()
  for (const step of [...plan].reverse()) {
    const {offset,expect,replace} = step
    if (offset < 0 || offset % 4 || !HEX.test(expect) || !HEX.test(replace) ||
        expect.length !== replace.length || expect.length % 8 || offset + expect.length/2 > out.length)
      throw new Error('UIRESP: invalid reverse range')
    for (let i=0;i<replace.length;i+=2) {
      if (out[offset+i/2] !== Number.parseInt(replace.slice(i,i+2),16)) throw new Error('UIRESP: reverse preimage mismatch')
      out[offset+i/2]=Number.parseInt(expect.slice(i,i+2),16)
    }
  }
  const restored=appended ? await expand(out,ledger,pin.source,sha256) : out
  if (await sha256(restored)!==pin.source) throw new Error('UIRESP: reverse result mismatch')
  return restored
}

async function finalizeUi(
  program: Uint8Array, profile: string | undefined, source: string,
  sha256: (bytes: Uint8Array) => Promise<string>, ledger?: StorageLedger,
): Promise<Uint8Array> {
  if (profile !== 'iphone12-14' && profile !== 'ipad-air-m2') return program
  if (data.schema !== 2 || await sha256(program) !== source) throw new Error('UIRESP: invalid source program')
  const matches = Object.entries(variants).filter(([key, pin]) => key.startsWith(profile + '/') && pin.source === source)
  if (!matches.length) throw new Error('UIRESP: this device and feature combination has not been qualified')
  const pin = matches[0][1]
  if (!matches.every(([, value]) => value.result === pin.result && value.steps === pin.steps && value.native === pin.native)) throw new Error('UIRESP: ambiguous program')
  if (pin.steps === 'none') {
    if (pin.result !== source) throw new Error('UIRESP: invalid reference pair')
    return program
  }
  const appended = pin.steps === "appended-v2"
  const plan = appended ? data.appended.steps : steps[pin.steps]
  if (!plan?.length) throw new Error('UIRESP: missing patch plan')
  if (appended && (!ledger || ledger.version !== 1 || !pin.native)) throw new Error("UIRESP: missing v1 source ledger")
  const out = appended ? (await normalize(program, ledger!, sha256)).slice() : program.slice()
  let end = 0
  for (const step of plan) {
    const { offset, expect, replace } = step
    if (!Number.isSafeInteger(offset) || offset < end || offset % 4 ||
        !HEX.test(expect) || !HEX.test(replace) ||
        expect.length !== replace.length || expect.length % 8 ||
        offset + expect.length / 2 > out.length) throw new Error('UIRESP: invalid patch range')
    for (let i = 0; i < expect.length; i += 2) {
      if (out[offset + i / 2] !== Number.parseInt(expect.slice(i, i + 2), 16)) throw new Error('UIRESP: patch preimage mismatch')
      out[offset + i / 2] = Number.parseInt(replace.slice(i, i + 2), 16)
    }
    end = offset + expect.length / 2
  }
  if (appended) {
    const pair = ledger!.qualified.find(p => p.expanded_sha256 === source)
    if (!pair || await sha256(out) !== pin.native) throw new Error("UIRESP: native v2 preimage mismatch")
    const v2 = appendedLedger(ledger!,source,pin)
    return expand(out, v2, pin.result, sha256)
  }
  if (await sha256(out) !== pin.result) throw new Error('UIRESP: result checksum mismatch')
  return out
}

export async function restoreOrdinarySource(program: Uint8Array, profile: string | undefined,
    source: string, allowed: ReadonlySet<string>, sha256: (bytes: Uint8Array) => Promise<string>,
    ledger?: StorageLedger): Promise<Uint8Array> {
  const current = await restoreJoystickRun(program,profile,source,allowed,sha256)
  const restored = await restoreHistoricalJoystick(current,profile,current===program ? source : await sha256(current),allowed,sha256)
  return restoreUiSource(restored,profile,restored===program ? source : await sha256(restored),allowed,sha256,ledger)
}

export async function finalizeOrdinaryUI(program: Uint8Array, profile: string | undefined,
    source: string, sha256: (bytes: Uint8Array) => Promise<string>, ledger?: StorageLedger): Promise<Uint8Array> {
  return finalizeJoystickRun(await finalizeUi(program,profile,source,sha256,ledger),profile,source,sha256)
}
