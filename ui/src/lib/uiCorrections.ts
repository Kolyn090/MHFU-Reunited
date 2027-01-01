// Exact localized highlight/fade overlay on the already-qualified public JOY/RUN + log-suppression output.
import data from './uiCorrectionsData.json'
type Hash = (bytes: Uint8Array) => Promise<string>
const pins = Object.values(data.pins)
const supported = (profile?: string) => profile === 'iphone12-14' || profile === 'ipad-air-m2'
function edit(program: Uint8Array, reverse: boolean) {
  const out = program.slice()
  let end = 0
  for (const s of data.steps) {
    const expect = reverse ? s.replace : s.expect, replace = reverse ? s.expect : s.replace
    if (s.offset < end || s.offset % 4 || expect.length !== replace.length ||
        expect.length % 8 || s.offset + expect.length/2 > out.length)
      throw new Error('UI corrections: invalid range')
    for (let i = 0; i < expect.length; i += 2) {
      if (out[s.offset+i/2] !== Number.parseInt(expect.slice(i,i+2),16))
        throw new Error('UI corrections: preimage mismatch')
      out[s.offset+i/2] = Number.parseInt(replace.slice(i,i+2),16)
    }
    end = s.offset + expect.length/2
  }
  return out
}
export async function finalizeUiCorrections(program: Uint8Array, profile: string | undefined, hash: Hash) {
  if (!supported(profile)) return program
  const source = await hash(program)
  const matches = pins.filter(p => p.profile === profile && p.source === source)
  if (matches.length !== 1) throw new Error('UI corrections: unqualified source')
  const out = edit(program, false)
  if (await hash(out) !== matches[0].result) throw new Error('UI corrections: result mismatch')
  return out
}
export async function restoreUiCorrections(program: Uint8Array, profile: string | undefined, source: string, hash: Hash) {
  if (!supported(profile)) return program
  const matches = pins.filter(p => p.profile === profile && p.result === source)
  if (!matches.length) return program
  if (matches.length !== 1 || await hash(program) !== source) throw new Error('UI corrections: invalid input')
  const out = edit(program, true)
  if (await hash(out) !== matches[0].source) throw new Error('UI corrections: reverse mismatch')
  return out
}
