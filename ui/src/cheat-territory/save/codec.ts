import {
  AES_IV, AES_KEY, BODY_SIZE, CHECKSUM_SALT, DIGEST_OFFSET, DIGEST_SIZE, FILE_SIZE, HASHED_SIZE, SEED_OFFSET,
} from './constants.ts'
import { decodeGameLayer, encodeGameLayer } from './gameLayer.ts'

export type SaveErrorCode = 'wrong_size' | 'wrong_encryption' | 'wrong_checksum' | 'no_crypto'

export class SaveError extends Error {
  readonly code: SaveErrorCode
  constructor(code: SaveErrorCode, message: string) {
    super(message)
    this.name = 'SaveError'
    this.code = code
  }
}

/** The part of the Web Cryptography API used here. Node and browsers both have it. */
interface Subtle {
  importKey(format: 'raw', key: Uint8Array, algorithm: string, extractable: boolean, usages: string[]): Promise<object>
  encrypt(algorithm: { name: string; iv: Uint8Array }, key: object, data: Uint8Array): Promise<ArrayBuffer>
  decrypt(algorithm: { name: string; iv: Uint8Array }, key: object, data: Uint8Array): Promise<ArrayBuffer>
  digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>
}

function subtle(): Subtle {
  const found = (globalThis as unknown as { crypto?: { subtle?: Subtle } }).crypto?.subtle
  if (!found) throw new SaveError('no_crypto', 'Web Cryptography is not available. A browser offers it only on HTTPS or localhost.')
  return found
}

const aesKey = (usage: 'encrypt' | 'decrypt') => subtle().importKey('raw', AES_KEY, 'AES-CBC', false, [usage])
const aes = { name: 'AES-CBC', iv: AES_IV }

function checkBody(body: Uint8Array): void {
  if (body.length !== BODY_SIZE) throw new SaveError('wrong_size', `A decoded save has ${BODY_SIZE} bytes, this has ${body.length}.`)
}

/** Calculates the checksum that belongs to a decoded save. */
export async function calculateChecksum(body: Uint8Array): Promise<Uint8Array> {
  checkBody(body)
  const input = new Uint8Array(HASHED_SIZE + CHECKSUM_SALT.length)
  input.set(body.subarray(0, HASHED_SIZE))
  input.set(CHECKSUM_SALT, HASHED_SIZE)
  return new Uint8Array(await subtle().digest('SHA-1', input))
}

/** Compares the checksum stored in a decoded save with the calculated one. */
export async function hasValidChecksum(body: Uint8Array): Promise<boolean> {
  const expected = await calculateChecksum(body)
  return expected.every((value, index) => value === body[DIGEST_OFFSET + index])
}

/**
 * Decodes a complete savedata.dat. The result is a new array with every byte of the save,
 * including unknown data, unused areas, metadata, checksum and seed. The input is not changed.
 */
export async function decodeSave(file: Uint8Array): Promise<Uint8Array> {
  if (file.length !== FILE_SIZE) throw new SaveError('wrong_size', `savedata.dat has ${FILE_SIZE} bytes, this file has ${file.length}.`)
  const key = await aesKey('decrypt')
  let inner: Uint8Array
  try {
    inner = new Uint8Array(await subtle().decrypt(aes, key, file))
  } catch {
    throw new SaveError('wrong_encryption', 'This file does not have the encryption of an iOS save.')
  }
  if (inner.length !== BODY_SIZE) throw new SaveError('wrong_encryption', 'This file does not have the encryption of an iOS save.')
  const body = decodeGameLayer(inner)
  if (!(await hasValidChecksum(body))) throw new SaveError('wrong_checksum', 'The checksum is wrong. The save is damaged or has another format.')
  return body
}

export interface EncodeOptions {
  /** A new seed. Without it, the seed in the body is kept, so an unchanged save gives an identical file. */
  seed?: number
}

/**
 * Encodes a decoded save as a complete savedata.dat with a new checksum. The input is not
 * changed. Nothing except the checksum, and the seed if one is given, differs from the input.
 */
export async function encodeSave(body: Uint8Array, options: EncodeOptions = {}): Promise<Uint8Array> {
  checkBody(body)
  const { seed } = options
  if (seed !== undefined && (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)) throw new RangeError('The seed must be an unsigned 32-bit number')
  const sealed = Uint8Array.from(body)
  sealed.set(await calculateChecksum(sealed), DIGEST_OFFSET)
  if (seed !== undefined) new DataView(sealed.buffer).setUint32(SEED_OFFSET, seed, true)
  return new Uint8Array(await subtle().encrypt(aes, await aesKey('encrypt'), encodeGameLayer(sealed)))
}

export interface ByteRange { start: number; end: number }

/** Lists where two decoded saves differ. By default the checksum is left out. */
export function changedRanges(before: Uint8Array, after: Uint8Array, includeChecksum = false): ByteRange[] {
  checkBody(before)
  checkBody(after)
  const ranges: ByteRange[] = []
  for (let at = 0; at < BODY_SIZE; at++) {
    if (before[at] === after[at]) continue
    if (!includeChecksum && at >= DIGEST_OFFSET && at < DIGEST_OFFSET + DIGEST_SIZE) continue
    const last = ranges.at(-1)
    if (last?.end === at) last.end++
    else ranges.push({ start: at, end: at + 1 })
  }
  return ranges
}
