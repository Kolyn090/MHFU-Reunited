import { resultPin } from './ordinary_ui_test_pins.mjs'
// Optional cheats of the browser patcher: every cheat choice on every language choice, with your own original IPA. Nothing is saved.
//   MHFU_BROWSER_IPA=<original.ipa> [MHFU_LANGUAGES="none ja+zh"] node --test tools/test_browser_cheats.mjs
import assert from 'node:assert/strict'
import { openAsBlob } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after, test } from 'node:test'
import { build } from '../ui/node_modules/vite/dist/node/index.js'

const root = resolve(import.meta.dirname, '..')
const directory = await mkdtemp(join(tmpdir(), 'mhfu-browser-cheats-'))
after(() => rm(directory, { recursive: true, force: true }))
const entry = join(directory, 'entry.ts')
await writeFile(entry, ['lib/languages', 'lib/engine', 'lib/manifest', 'lib/zip', 'cheat-territory/cheats', 'cheat-territory/options']
  .map(n => `export * from ${JSON.stringify(join(root, `ui/src/${n}.ts`))}`).join('\n'))
await build({ root: join(root, 'ui'), configFile: false, logLevel: 'error', resolve: { alias: { '@': join(root, 'ui/src') } },
  build: { outDir: join(directory, 'bundle'), emptyOutDir: true, assetsInlineLimit: 0, lib: { entry, formats: ['es'], fileName: () => 'browser.mjs' } } })
const b = await import(pathToFileURL(join(directory, 'bundle/browser.mjs')).href)
const file = async n => new Uint8Array(await readFile(join(root, 'patches', n)))
const overlay = JSON.parse(await readFile(join(root, 'patches/cheats.json'), 'utf8'))
const FILES = { japanese: 'japanese-text', corrections: 'ja-r14-corrections', pictures: 'language-pictures', zh: 'zh-text', tw: 'tw-text' }
const packages = Object.fromEntries(await Promise.all(Object.entries(FILES).map(async ([k, n]) => [k, await file(n + '.zip')])))
const library = await file('cheat-library.zip')
const reader = blob => ({ size: blob.size, slice: (o, n) => blob.slice(o, o + n), read: async (o, n) => new Uint8Array(await blob.slice(o, o + n).arrayBuffer()) })
const source = reader(await openAsBlob(process.env.MHFU_BROWSER_IPA))
const APP = 'Payload/MH Unite.app/', EXECUTABLE = APP + 'MH Unite', INFO = APP + 'Info.plist', LIBRARY = APP + 'Frameworks/' + overlay.library.name
const ALL = ['none', 'ja', 'zh', 'tw', 'ja+zh', 'ja+tw', 'zh+tw', 'ja+zh+tw'], CHEATS = b.CHEATS.map(c => c.id)
const CHOICES = (process.env.MHFU_LANGUAGES ?? ALL.join(' ')).split(' ')
const split = c => c === 'none' ? [] : c.split('+')

async function ordinary(input, id, languages) {
  if (!languages.length) return { manifest: b.MANIFEST, additions: b.ADDITIONS }
  const { additions } = await b.buildLanguages(input, Object.fromEntries(b.neededPackages(languages).map(n => [n, packages[n]])), id, languages)
  return { manifest: b.languageManifest(id, languages), additions }
}
async function patched(input, { manifest, additions }, id) {
  const parts = [], result = await b.patchIpa(input, p => { parts.push(p) }, manifest, { profile: id, additions })
  const output = reader(new Blob(parts)), index = await b.readIndex(output)
  return { result, output, members: new Map(index.entries.map(e => [e.nameStr, e])), count: index.entries.length }
}
const withCheats = async (base, id, languages, cheats) => ({ manifest: b.cheatManifest(base.manifest, id, languages, cheats), additions: { ...base.additions, ...await b.openLibrary(library) } })
const same = (x, y) => x.crc === y.crc && x.csize === y.csize && x.usize === y.usize
const plist = async o => Buffer.from(await b.readMember(o.output, o.members.get(INFO)))

test('the list of cheats, devices and language choices', () => {
  assert.deepEqual(Object.keys(overlay.profiles).sort(), [...b.CHEAT_PROFILES].sort())
  for (const pins of Object.values(overlay.profiles)) assert.deepEqual(Object.keys(pins).sort(), [...ALL].sort())
  assert.deepEqual(Object.keys(overlay.profiles).sort(), b.MANIFEST.profiles.map(p => p.id).sort())
  const programs = Object.values(overlay.profiles).flatMap(p => Object.values(p).map(x => x.qualified.expanded_sha256))
  assert.deepEqual([programs.length, new Set(programs).size], [56, 48])          // two device profiles share their programs
})

for (const choice of CHOICES) for (const id of b.CHEAT_PROFILES) test(`${choice}, ${id}: only the program, Info.plist and the library differ`, async () => {
  const languages = split(choice), base = await ordinary(source, id, languages), before = structuredClone(base.manifest)
  const usual = await patched(source, base, id), pin = overlay.profiles[id][choice]
  assert.equal(usual.result.binarySha256, resultPin(id,pin.base_sha256))
  const plists = new Set([String(await plist(usual))])
  for (const cheats of [[CHEATS[0]], [CHEATS[1]], [...CHEATS].reverse()]) {
    const made = await patched(source, await withCheats(base, id, languages, cheats), id)
    assert.equal(made.result.binarySha256, resultPin(id,pin.qualified.expanded_sha256))
    assert.equal(await b.sha256Hex(await b.readMember(made.output, made.members.get(EXECUTABLE))), resultPin(id,pin.qualified.expanded_sha256))
    assert.equal(await b.sha256Hex(await b.readMember(made.output, made.members.get(LIBRARY))), overlay.library.sha256)
    assert.equal(made.count, made.members.size)
    assert.deepEqual([...made.members.keys()].filter(n => !usual.members.has(n)), [LIBRARY])
    assert.deepEqual([...usual.members.keys()].filter(n => !made.members.has(n)), [])
    for (const [name, e] of usual.members) if (name !== EXECUTABLE && name !== INFO) assert.ok(same(e, made.members.get(name)), name)
    const info = await plist(made)
    plists.add(String(info))
    for (const c of CHEATS) assert.equal(info.includes(c), cheats.includes(c), c)
  }
  assert.equal(plists.size, 4)
  assert.deepEqual(base.manifest, before)           // the ordinary patch set stays as it is
})

test('the choice can be changed later, and an IPA with cheats is not taken for an ordinary one', async () => {
  const id = 'iphone12-14', base = await ordinary(source, id, [])
  const usual = await patched(source, base, id)
  const added = await patched(usual.output, await withCheats(base, id, [], [CHEATS[0]]), id)
  const changed = await patched(added.output, await withCheats(base, id, [], [CHEATS[1]]), id)
  for (const o of [added, changed]) assert.equal(o.result.binarySha256, resultPin(id,overlay.profiles[id].none.qualified.expanded_sha256))
  const info = await plist(changed)
  assert.ok(!info.includes(CHEATS[0]) && info.includes(CHEATS[1]))
  await assert.rejects(b.patchIpa(added.output, () => {}, b.MANIFEST, { profile: id, additions: b.ADDITIONS }), /unknown binary/)
})

test('damaged packages, other devices and unknown cheats are refused', async () => {
  for (const bad of [new Uint8Array(), library.slice(1), library.map((v, i) => i === 5000 ? v ^ 1 : v)]) await assert.rejects(b.openLibrary(bad), /integrity/)
  assert.throws(() => b.cheatManifest(b.MANIFEST, 'iphone15', [], CHEATS), /not available/)
  for (const cheats of [[], ['other'], [CHEATS[0], 'other']]) assert.throws(() => b.cheatManifest(b.MANIFEST, 'iphone12-14', [], cheats), /unknown cheat/)
  assert.throws(() => b.cheatManifest(b.MANIFEST, 'iphone12-14', ['ja'], CHEATS), /does not match/)
})
