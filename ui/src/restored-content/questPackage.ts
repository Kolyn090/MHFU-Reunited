/** The one supported Japanese quest package. The player supplies it; it stays in this browser tab and is not part of the patcher. */
import { sha256Hex } from '../lib/engine'

export const QUEST_PACKAGE = { size: 811441, sha256: '52143c068693125afce26d8ba2cf8d300f9c82d71080e0e3c9c497e970b6aada' } as const

/** The bytes of the package. Any other file is refused before it is opened. The size comes first, so a large file is not even read. */
export async function readQuestPackage(file: Blob): Promise<Uint8Array> {
  if (file.size === QUEST_PACKAGE.size) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (await sha256Hex(bytes) === QUEST_PACKAGE.sha256) return bytes
  }
  throw new Error('This is not the supported Japanese quest package.')
}
