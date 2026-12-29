import { resultPin } from './ordinary_ui_test_pins.mjs'
// Japanese option of the browser patcher, with your own original IPA.
//   MHFU_BROWSER_IPA=<original.ipa> [MHFU_JAPANESE_PROFILE=<id> MHFU_JAPANESE_OUTPUT=<new.ipa>] node --test tools/test_browser_japanese.mjs
import assert from 'node:assert/strict'
import { openAsBlob } from 'node:fs'
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after, test } from 'node:test'
import { build } from '../ui/node_modules/vite/dist/node/index.js'

const root = resolve(import.meta.dirname, '..')
const directory = await mkdtemp(join(tmpdir(), 'mhfu-browser-japanese-'))
after(() => rm(directory, { recursive: true, force: true }))
const entry = join(directory, 'entry.ts')
await writeFile(entry, ['japanese', 'engine', 'manifest', 'zip'].map(n => `export * from ${JSON.stringify(join(root, `ui/src/lib/${n}.ts`))}`).join('\n'))
await build({ root: join(root, 'ui'), configFile: false, logLevel: 'error',
  build: { outDir: join(directory, 'bundle'), emptyOutDir: true, lib: { entry, formats: ['es'], fileName: () => 'browser.mjs' } } })
const browser = await import(pathToFileURL(join(directory, 'bundle/browser.mjs')).href)
const data = JSON.parse(await readFile(join(root, 'patches/japanese.json'), 'utf8'))
const text = new Uint8Array(await readFile(join(root, 'patches/japanese-text.zip')))
const ipa = await openAsBlob(process.env.MHFU_BROWSER_IPA)
const source = { size: ipa.size, slice: (o, n) => ipa.slice(o, o + n), read: async (o, n) => new Uint8Array(await ipa.slice(o, o + n).arrayBuffer()) }

const only = process.env.MHFU_JAPANESE_PROFILE

test('only the chosen profile changes, by the same steps and blocks', () => {
  assert.deepEqual(browser.JAPANESE_PROFILES, browser.MANIFEST.profiles.map(p => p.id))
  const before = structuredClone(browser.MANIFEST)
  for (const id of browser.JAPANESE_PROFILES) {
    const manifest = browser.japaneseManifest(id)
    assert.deepEqual(browser.MANIFEST, before)
    for (const [i, p] of manifest.profiles.entries()) {
      const old = before.profiles[i]
      if (p.id !== id) assert.deepEqual(p, old)
      else {
        const { steps, native_result_sha256, result_sha256, ...rest } = p, { steps: s, native_result_sha256: n, result_sha256: r, ...same } = old
        assert.deepEqual([rest, steps], [same, [...s, ...data.steps]])
      }
    }
  }
  assert.throws(() => browser.japaneseManifest('unknown'), /does not match/)
})

test('all 619 files are the same for every profile, and each program has its reviewed result', async () => {
  const { additions } = await browser.buildJapanese(source, text, 'ipad-air-m2')
  assert.equal(data.files.length, 619)
  for (const f of data.files) assert.equal(await browser.sha256Hex(additions[f.path]), f.sha256, f.path)
  for (const p of data.profiles) {
    if (only && p.id !== only) continue
    const out = only && process.env.MHFU_JAPANESE_OUTPUT && await open(process.env.MHFU_JAPANESE_OUTPUT, 'wx')
    const result = await browser.patchIpa(source, async part => {
      if (out) await out.write(part instanceof Uint8Array ? part : new Uint8Array(await part.arrayBuffer()))
    }, browser.japaneseManifest(p.id), { profile: p.id, additions })
    await out?.close()
    assert.equal(result.binarySha256, resultPin(p.id,p.result_sha256), p.id)
    assert.equal(result.added.length, 620) // 619 files and the launch screen
  }
})

test('wrong input is refused', async () => {
  await assert.rejects(browser.buildJapanese(source, text.subarray(1), 'iphone12-14'), /integrity/)
  await assert.rejects(browser.prepareJapanese(source, 'unknown'), /not available/)
  const index = await browser.readIndex(source)
  const alter = (name, change) => {
    const e = index.entries.find(x => x.nameStr === 'Payload/MH Unite.app/' + name)
    return { ...source, read: async (o, n) => { const b = await source.read(o, n); if (o > e.off && o <= e.off + 400 && n === e.csize) change(b); return b } }
  }
  const list = data.files.find(f => f.make === 'list').from, mission = data.files.find(f => f.make === 'mission').from
  for (const name of [list, mission, 'system/demo.tmh', 'system/Localize/lang_sel.tmh'])
    await assert.rejects(browser.buildJapanese(alter(name, b => { b[b.length >> 1] ^= 0x55 }), text, 'iphone12-14'), Error, name)
  await assert.rejects(browser.buildJapanese({ size: 100, read: async (o, n) => new Uint8Array(n) }, text, 'iphone12-14'), /not a zip/)
})
