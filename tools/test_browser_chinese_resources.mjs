import assert from 'node:assert/strict'
import { openAsBlob } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after, test } from 'node:test'
import { build } from '../ui/node_modules/vite/dist/node/index.js'

const root = resolve(import.meta.dirname, '..')
const directory = await mkdtemp(join(tmpdir(), 'mhfu-browser-chinese-resources-'))
after(() => rm(directory, { recursive: true, force: true }))
const entry = join(directory, 'entry.ts')
await writeFile(entry, ['chineseResources', 'japanese', 'engine', 'zip'].map(n => `export * from ${JSON.stringify(join(root, `ui/src/lib/${n}.ts`))}`).join('\n'))
await build({ root: join(root, 'ui'), configFile: false, logLevel: 'error',
  build: { outDir: join(directory, 'bundle'), emptyOutDir: true, lib: { entry, formats: ['es'], fileName: () => 'browser.mjs' } } })
const browser = await import(pathToFileURL(join(directory, 'bundle/browser.mjs')).href)
const spec = JSON.parse(await readFile(join(root, 'patches/chinese-resources.json'), 'utf8'))
const packages = Object.fromEntries(await Promise.all(['zh','tw'].map(async l => [l, new Uint8Array(await readFile(join(root, `patches/${l}-text.zip`)))])))
const ipa = await openAsBlob(process.env.MHFU_BROWSER_IPA)
const source = { size: ipa.size, slice: (o, n) => ipa.slice(o, o + n), read: async (o, n) => new Uint8Array(await ipa.slice(o, o + n).arrayBuffer()) }

for (const choice of [[], ['zh'], ['tw'], ['zh','tw']]) {
  test('resource selection: ' + (choice.join('+') || 'none'), async () => {
    const result = await browser.buildChineseResources(source, Object.fromEntries(choice.map(l => [l, packages[l]])))
    const files = choice.flatMap(l => spec.catalogs[l].files)
    assert.deepEqual(Object.keys(result).sort(), files.map(f => f.path).sort())
    for (const f of files) assert.equal(await browser.sha256Hex(result[f.path]), f.sha256, f.path)
  })
}
test('invalid Chinese package rejected', async () => {
  for (const l of ['zh','tw']) await assert.rejects(browser.buildChineseResources(source, {[l]: packages[l].subarray(1)}), /integrity/)
})
