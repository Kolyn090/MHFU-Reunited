import { DECODE_TABLE, ENCODE_TABLE } from './constants.ts'

/*
 * The game's own save layer: substitute, combine with two multiplicative generators, substitute again. The last four
 * bytes are the seed. They pass through the table twice and are not combined with anything.
 */

const LOW = { factor: 0x215f, modulus: 0xff8f }
const HIGH = { factor: 0xdfa3, modulus: 0xffef }

function transform(data: Uint8Array, seed: number, table: Uint8Array): void {
  // A zero half would keep its generator at zero. The game replaces it with the factor.
  let low = seed & 0xffff || LOW.factor
  let high = seed >>> 16 || HIGH.factor
  for (let at = 0; at < data.length; at += 4) {
    low = (low * LOW.factor) % LOW.modulus
    high = (high * HIGH.factor) % HIGH.modulus
    data[at] = table[table[data[at]] ^ (low & 0xff)]
    data[at + 1] = table[table[data[at + 1]] ^ (low >>> 8)]
    data[at + 2] = table[table[data[at + 2]] ^ (high & 0xff)]
    data[at + 3] = table[table[data[at + 3]] ^ (high >>> 8)]
  }
}

const seedOf = (data: Uint8Array) =>
  new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(data.length - 4, true)

function checkLength(data: Uint8Array): void {
  if (data.length < 8 || data.length % 4 !== 0) throw new RangeError('The length must be a multiple of four, and at least eight')
}

/** Returns a decoded copy. The last four bytes of the result are the plain seed. */
export function decodeGameLayer(input: Uint8Array): Uint8Array {
  checkLength(input)
  const out = Uint8Array.from(input)
  for (let at = out.length - 4; at < out.length; at++) out[at] = DECODE_TABLE[DECODE_TABLE[out[at]]]
  transform(out.subarray(0, -4), seedOf(out), DECODE_TABLE)
  return out
}

/** Returns an encoded copy, using the plain seed in the last four bytes of the input. */
export function encodeGameLayer(input: Uint8Array): Uint8Array {
  checkLength(input)
  const out = Uint8Array.from(input)
  transform(out.subarray(0, -4), seedOf(input), ENCODE_TABLE)
  for (let at = out.length - 4; at < out.length; at++) out[at] = ENCODE_TABLE[ENCODE_TABLE[out[at]]]
  return out
}
