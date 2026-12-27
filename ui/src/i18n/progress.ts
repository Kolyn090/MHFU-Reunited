import type { Message } from './text.ts'

/** The text for a step of the patch engine. The engine reports English details, and it does not know this website's languages. */
export function progressMessage({ phase, detail }: { phase: string; detail: string }): Message {
  const [, done, total] = /^(\d+)\/(\d+)/.exec(detail) ?? []
  const count = { done: Number(done), total: Number(total) }
  if (phase === 'inspect') return { key: 'progress.inspect' }
  if (phase === 'read') return { key: 'progress.read', values: { executable: detail } }
  if (phase === 'verify') {
    const hash = /^slice sha (\w+)$/.exec(detail)?.[1]
    return hash ? { key: 'progress.verify.hash', values: { hash } } : { key: 'progress.verify.ready' }
  }
  if (phase === 'steps') return total ? { key: 'progress.steps.count', values: count } : { key: 'progress.steps.ok' }
  if (phase === 'plist') return { key: 'progress.plist', values: { version: /^version (\S+)/.exec(detail)?.[1] ?? '' } }
  if (phase === 'write') return total ? { key: 'progress.write.count', values: count } : { key: 'progress.write.start' }
  return { key: phase === 'done' ? 'progress.done' : 'progress.working' }
}
