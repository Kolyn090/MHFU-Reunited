import type { Field } from './fieldMap.ts'
import { elementOffset } from './read.ts'

/** Writes one number into a decoded save and changes no other byte. The checksum is renewed by encodeSave. */
export function writeNumber(body: Uint8Array, field: Field, value: number, base = 0, index = 0): void {
  if (field.kind !== 'u8' && field.kind !== 'u16' && field.kind !== 'u32') throw new TypeError(`${field.id} is not a number`)
  if (!Number.isInteger(value) || value < 0 || value >= 256 ** field.size) throw new RangeError(`${field.id} can not hold this value`)
  const at = elementOffset(field, base, index)
  if (at < 0 || at + field.size > body.length) throw new RangeError(`${field.id} is outside the save`)
  for (let byte = 0; byte < field.size; byte++) body[at + byte] = Math.floor(value / 256 ** byte) & 0xff
}

/** Writes text and fills the rest of the field with zero, as the game does. One place stays free for the end mark. */
export function writeText(body: Uint8Array, field: Field, text: string, base = 0, index = 0): void {
  if (field.kind !== 'utf16') throw new TypeError(`${field.id} is not text`)
  if ((text.length + 1) * 2 > field.size || text.includes('\0')) throw new RangeError(`${field.id} can not hold this text`)
  const at = elementOffset(field, base, index)
  if (at < 0 || at + field.size > body.length) throw new RangeError(`${field.id} is outside the save`)
  body.fill(0, at, at + field.size)
  for (let unit = 0; unit < text.length; unit++) {
    body[at + unit * 2] = text.charCodeAt(unit) & 0xff
    body[at + unit * 2 + 1] = text.charCodeAt(unit) >> 8
  }
}
