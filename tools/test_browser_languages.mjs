import { resultPin } from './ordinary_ui_test_pins.mjs'
// Optional languages of the browser patcher: every combination on every device profile, with your own original IPA. Nothing is saved.
//   MHFU_BROWSER_IPA=<original.ipa> [MHFU_LANGUAGES="ja zh+tw"] [MHFU_PROFILES="iphone12-14"] node --test tools/test_browser_languages.mjs
import assert from 'node:assert/strict'
import { openAsBlob } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after, test } from 'node:test'
import { build } from '../ui/node_modules/vite/dist/node/index.js'

const root = resolve(import.meta.dirname, '..')
const directory = await mkdtemp(join(tmpdir(), 'mhfu-browser-languages-'))
after(() => rm(directory, { recursive: true, force: true }))
const entry = join(directory, 'entry.ts')
await writeFile(entry, ['languages', 'japanese', 'engine', 'manifest', 'zip'].map(n => `export * from ${JSON.stringify(join(root, `ui/src/lib/${n}.ts`))}`).join('\n'))
await build({ root: join(root, 'ui'), configFile: false, logLevel: 'error',
  build: { outDir: join(directory, 'bundle'), emptyOutDir: true, assetsInlineLimit: 0, lib: { entry, formats: ['es'], fileName: () => 'browser.mjs' } } })
const browser = await import(pathToFileURL(join(directory, 'bundle/browser.mjs')).href)
const json = async n => JSON.parse(await readFile(join(root, 'patches', n), 'utf8'))
const [japanese, programs, resources, base] = await Promise.all(['japanese.json', 'chinese-programs.json', 'chinese-resources.json', 'mhfu-ios.json'].map(json))
const FILES = { japanese: 'japanese-text', corrections: 'ja-r14-corrections', pictures: 'language-pictures', zh: 'zh-text', tw: 'tw-text' }
const packages = Object.fromEntries(await Promise.all(Object.entries(FILES).map(async ([k, n]) => [k, new Uint8Array(await readFile(join(root, `patches/${n}.zip`)))])))
const reader = blob => ({ size: blob.size, slice: (o, n) => blob.slice(o, o + n), read: async (o, n) => new Uint8Array(await blob.slice(o, o + n).arrayBuffer()) })
const source = reader(await openAsBlob(process.env.MHFU_BROWSER_IPA))
const original = await browser.readIndex(source)
const APP = 'Payload/MH Unite.app/', EXECUTABLE = APP + 'MH Unite', INFO = APP + 'Info.plist'
const ALL = ['none', 'ja', 'zh', 'tw', 'ja+zh', 'ja+tw', 'zh+tw', 'ja+zh+tw']
const list = (name, all) => (process.env[name] ?? all.join(' ')).split(' ').filter(Boolean)
const PROFILES = list('MHFU_PROFILES', base.profiles.map(p => p.id)), CHOICES = list('MHFU_LANGUAGES', ALL)
const split = choice => choice === 'none' ? [] : choice.split('+')
const pick = names => Object.fromEntries(names.map(n => [n, packages[n]]))

/** Path and SHA-256 of every file that a choice adds, from the reviewed pins. */
function expected(choice) {
  const languages = split(choice), out = {}
  if (languages.includes('ja')) for (const f of japanese.files) out[f.path] = f.sha256
  if (choice !== 'ja' && languages.includes('ja')) for (const f of programs.ja_corrections.files) out[f.path] = f.sha256
  for (const l of ['zh', 'tw']) if (languages.includes(l)) for (const f of resources.catalogs[l].files) out[f.path] = f.sha256
  for (const [path, name] of Object.entries(programs.variants[choice]?.pictures ?? {})) out[path] = programs.pictures.files[name].sha256
  return out
}
const program = (choice, id) => resultPin(id,(choice === 'none' ? base : choice === 'ja' ? japanese : programs.variants[choice]).profiles.find(p => p.id === id).result_sha256)

test('every combination has a program for every profile, and no two combinations share one', () => {
  assert.deepEqual(['none', 'ja', ...Object.keys(programs.variants)].sort(), [...ALL].sort())
  const ids = base.profiles.map(p => p.id)
  assert.equal(ids.length, 7)
  // Two iPhone profiles have the same ordinary program and differ only in Info.plist. That is the same for every combination.
  const different = new Set(base.profiles.map(p => p.result_sha256)).size
  for (const c of ALL) assert.equal(new Set(ids.map(id => program(c, id))).size, different, c)
  assert.equal(new Set(ALL.flatMap(c => ids.map(id => program(c, id)))).size, 8 * different)
  assert.deepEqual(browser.LANGUAGES.map(l => l.id), ['ja', 'zh', 'tw'])
})

for (const choice of CHOICES) {
  test(choice + ': the finished IPA on each device profile', async t => {
    const before = structuredClone(browser.MANIFEST), wanted = expected(choice), languages = split(choice)
    const seen = []
    const { additions } = await browser.buildLanguages(source, pick(browser.neededPackages(languages)), PROFILES[0], [...languages].reverse(), (a, b) => seen.push([a, b]))
    assert.deepEqual(Object.keys(additions).sort(), [...Object.keys(wanted), 'assets/LaunchScreen.storyboard'].sort())
    const total = 619 * languages.includes('ja') + 617 * languages.filter(l => l !== 'ja').length
    assert.deepEqual(seen, Array.from({ length: total }, (_, i) => [i + 1, total]))
    for (const id of PROFILES) await t.test(id, async () => {
      const manifest = browser.languageManifest(id, languages)
      assert.deepEqual(browser.MANIFEST, before)
      const parts = []
      const result = await browser.patchIpa(source, part => { parts.push(part) }, manifest, { profile: id, additions })
      assert.equal(result.binarySha256, program(choice, id))
      const output = reader(new Blob(parts)), index = await browser.readIndex(output)
      const names = index.entries.map(e => e.nameStr)
      assert.equal(new Set(names).size, names.length)
      const old = new Map(original.entries.map(e => [e.nameStr, e])), removed = new Set(result.removed)
      const added = names.filter(n => !old.has(n)).sort()
      const launch = browser.MANIFEST.members_add.map(m => m.name).filter(n => !old.has(n))
      assert.deepEqual(added, [...launch, ...Object.keys(wanted).map(p => APP + p)].sort())      // exactly the chosen languages
      assert.deepEqual([...old.keys()].filter(n => !names.includes(n)).sort(), [...removed].sort())
      for (const e of index.entries) {
        const raw = added.includes(e.nameStr) || e.nameStr === EXECUTABLE ? await browser.readMember(output, e) : null
        if (e.nameStr === EXECUTABLE) assert.equal(await browser.sha256Hex(raw), program(choice, id))
        else if (e.nameStr.startsWith(APP + 'loc/')) assert.equal(await browser.sha256Hex(raw), wanted[e.nameStr.slice(APP.length)], e.nameStr)
        else if (old.has(e.nameStr) && e.nameStr !== INFO && !manifest.members_add.some(m => m.name === e.nameStr))
          assert.deepEqual([e.crc, e.csize, e.usize], (o => [o.crc, o.csize, o.usize])(old.get(e.nameStr)), e.nameStr)   // the player's own files
      }
      assert.ok(!names.some(n => /mhnet|\.dylib$/i.test(n)))
    })
  })
}

test('only the chosen profile changes, and what is not chosen is not needed', () => {
  for (const choice of ALL.slice(2)) for (const id of base.profiles.map(p => p.id)) {
    const manifest = browser.languageManifest(id, split(choice))
    for (const [i, p] of manifest.profiles.entries()) if (p.id !== id) assert.deepEqual(p, browser.MANIFEST.profiles[i])
    for (const l of ['ja', 'zh', 'tw']) assert.equal(manifest.members_add.some(m => m.name.startsWith(`${APP}loc/${l}/`)), split(choice).includes(l))
  }
  assert.equal(browser.languageManifest('iphone12-14', []), browser.MANIFEST)
  assert.deepEqual(browser.neededPackages(['ja']), ['japanese'])
  assert.deepEqual(browser.neededPackages(['zh']).sort(), ['pictures', 'zh'])
  assert.deepEqual(browser.neededPackages(['tw', 'zh', 'ja']).sort(), ['corrections', 'japanese', 'tw', 'zh'])
})

test('an ordinary patched IPA can get languages later, with the same program', async () => {
  const id = 'iphone12-14', parts = []
  await browser.patchIpa(source, p => { parts.push(p) }, browser.MANIFEST, { profile: id, additions: browser.ADDITIONS })
  const ordinary = reader(new Blob(parts)), chosen = ['tw']
  const { manifest, additions } = await browser.buildLanguages(ordinary, pick(browser.neededPackages(chosen)), id, chosen)
  const result = await browser.patchIpa(ordinary, () => {}, manifest, { profile: id, additions })
  assert.equal(result.binarySha256, program('tw', id))
})

test('an IPA with other added languages is refused, so that no old language files stay', async () => {
  const id = 'iphone12-14', parts = []
  const { additions } = await browser.buildLanguages(source, pick(['japanese']), id, ['ja'])
  await browser.patchIpa(source, p => { parts.push(p) }, browser.languageManifest(id, ['ja']), { profile: id, additions })
  const mixed = reader(new Blob(parts))
  await assert.rejects(browser.patchIpa(mixed, () => {}, browser.languageManifest(id, ['zh']), { profile: id, additions: {} }), /unknown binary/)
})

test('damaged or missing packages and unknown choices are refused', async () => {
  const choice = { ja: 'japanese', corrections: 'corrections', zh: 'zh', tw: 'tw', pictures: 'pictures' }
  for (const name of Object.values(choice)) {
    const languages = name === 'pictures' ? ['ja', 'tw'] : ['ja', 'zh', 'tw'], usual = pick(browser.neededPackages(languages))
    for (const bad of [undefined, new Uint8Array(), packages[name].map((v, i) => i === 5000 ? v ^ 1 : v)])
      await assert.rejects(browser.buildLanguages(source, { ...usual, [name]: bad }, 'ipad-air-m2', languages), /integrity/, name)
  }
  await assert.rejects(browser.buildLanguages(source, packages, 'unknown', ['zh']), /does not match/)
  assert.throws(() => browser.languageManifest('ipad-air-m2', ['ko']), /unknown language/)
  await assert.rejects(browser.prepareLanguages(source, 'unknown', ['zh']), /not available/)
})
