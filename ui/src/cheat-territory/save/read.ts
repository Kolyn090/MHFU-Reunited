import type { Field } from './fieldMap.ts'

/** Position of one element of a field. `base` is the position of the area or record that contains it. */
export function elementOffset(field: Field, base = 0, index = 0): number {
  if (!Number.isInteger(index) || index < 0 || index >= field.count) throw new RangeError(`${field.id} has ${field.count} elements`)
  return base + field.offset + index * field.size
}

export function readBytes(body: Uint8Array, field: Field, base = 0, index = 0): Uint8Array {
  const at = elementOffset(field, base, index)
  if (at < 0 || at + field.size > body.length) throw new RangeError(`${field.id} is outside the save`)
  return body.slice(at, at + field.size)
}

export function readNumber(body: Uint8Array, field: Field, base = 0, index = 0): number {
  if (field.kind !== 'u8' && field.kind !== 'u16' && field.kind !== 'u32') throw new TypeError(`${field.id} is not a number`)
  return readBytes(body, field, base, index).reduceRight((value, byte) => value * 256 + byte, 0)
}

/** Reads text up to its end mark. */
export function readText(body: Uint8Array, field: Field, base = 0, index = 0): string {
  if (field.kind !== 'utf16') throw new TypeError(`${field.id} is not text`)
  const bytes = readBytes(body, field, base, index)
  let text = ''
  for (let at = 0; at + 1 < bytes.length; at += 2) {
    const unit = bytes[at] | (bytes[at + 1] << 8)
    if (unit === 0) break
    text += String.fromCharCode(unit)
  }
  return text
}

export function readBit(body: Uint8Array, field: Field, bit: number, base = 0): boolean {
  if (field.kind !== 'bits') throw new TypeError(`${field.id} has no bits`)
  if (!Number.isInteger(bit) || bit < 0 || bit >= field.size * 8) throw new RangeError(`${field.id} has ${field.size * 8} bits`)
  return ((readBytes(body, field, base)[bit >> 3] >> (bit & 7)) & 1) === 1
}
