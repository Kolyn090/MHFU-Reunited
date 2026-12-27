// Helpers for the browser checks: the page's own modules in one bundle, and random access to a file.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const reader = blob => ({ size: blob.size, slice: (o, n) => blob.slice(o, o + n), read: async (o, n) => new Uint8Array(await blob.slice(o, o + n).arrayBuffer()) })

export async function bundle(root, modules) {
  root = resolve(root)
  const { build } = await import(pathToFileURL(join(root, 'ui/node_modules/vite/dist/node/index.js')).href)
  const directory = await mkdtemp(join(tmpdir(), 'mhfu-restored-')), entry = join(directory, 'entry.ts')
  try {
    await writeFile(entry, modules.map(n => `export * from ${JSON.stringify(join(root, `ui/src/${n}.ts`))}`).join('\n'))
    await build({ root: join(root, 'ui'), configFile: false, logLevel: 'error', resolve: { alias: { '@': join(root, 'ui/src') } },
      build: { outDir: join(directory, 'bundle'), emptyOutDir: true, assetsInlineLimit: 0, lib: { entry, formats: ['es'], fileName: () => 'browser.mjs' } } })
    return await import(pathToFileURL(join(directory, 'bundle/browser.mjs')).href)
  } finally { await rm(directory, { recursive: true, force: true }) }
}
