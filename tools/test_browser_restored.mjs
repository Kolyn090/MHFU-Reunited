import { resultPin } from './ordinary_ui_test_pins.mjs'
// Restored Content of the browser patcher: every device, language choice and state, with your own original IPA and your own quest package.
// Nothing is saved, and no complete IPA is put together.
//   MHFU_BROWSER_IPA=<original.ipa> MHFU_QUEST_PACKAGE=<quests.zip> [MHFU_LANGUAGES="none ja+zh"] node --test tools/test_browser_restored.mjs
import assert from 'node:assert/strict'
import { openAsBlob } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { bundle, reader } from './restored_test_kit.mjs'

const root = resolve(import.meta.dirname, '..')
const b = await bundle(root, ['lib/languages', 'lib/engine', 'lib/manifest', 'lib/zip', 'cheat-territory/cheats', 'cheat-territory/options', 'restored-content/restored', 'restored-content/questPackage'])
const file = async n => new Uint8Array(await readFile(join(root, 'patches', n)))
const overlay = JSON.parse(await readFile(join(root, 'patches/restored.json'), 'utf8'))
const FILES = { japanese: 'japanese-text', corrections: 'ja-r14-corrections', pictures: 'language-pictures', zh: 'zh-text', tw: 'tw-text' }
const packages = Object.fromEntries(await Promise.all(Object.entries(FILES).map(async ([k, n]) => [k, await file(n + '.zip')])))
const library = await file('cheat-library.zip'), quests = new Uint8Array(await readFile(process.env.MHFU_QUEST_PACKAGE))
const source = reader(await openAsBlob(process.env.MHFU_BROWSER_IPA))
const APP = 'Payload/MH Unite.app/', ALL = ['none', 'ja', 'zh', 'tw', 'ja+zh', 'ja+tw', 'zh+tw', 'ja+zh+tw'], CHOICES = (process.env.MHFU_LANGUAGES ?? ALL.join(' ')).split(' ')
const STATES = [['content', null], ['quests', quests]], CHEATS = b.CHEATS.map(c => c.id), PROFILES = b.MANIFEST.profiles.map(p => p.id)

const texts = {}
async function ordinary(id, choice) {
  if (choice === 'none') return { manifest: b.MANIFEST, additions: b.ADDITIONS }
  const languages = choice.split('+')
  texts[choice] ??= (await b.buildLanguages(source, Object.fromEntries(b.neededPackages(languages).map(n => [n, packages[n]])), id, languages)).additions
  return { manifest: b.languageManifest(id, languages), additions: texts[choice] }
}
const languagesOf = choice => choice === 'none' ? [] : choice.split('+')
async function patched({ manifest, additions }, id, input = source, sink = () => {}) {
  const result = await b.patchIpa(input, sink, manifest, { profile: id, additions })
  return result
}

test('the list of programs', () => {
  const all = ['programs', 'cheats'].flatMap(kind => Object.values(overlay[kind]).flatMap(s => Object.values(s).flatMap(c => Object.values(c))))
  assert.equal(all.length, 224)
  for (const state of ['content', 'quests']) {
    assert.deepEqual(Object.keys(overlay.programs[state]).sort(), [...ALL].sort())
    for (const c of ALL) {
      assert.deepEqual(Object.keys(overlay.programs[state][c]).sort(), [...PROFILES].sort())
      assert.deepEqual(Object.keys(overlay.cheats[state][c]).sort(), [...b.CHEAT_PROFILES].sort())
    }
  }
})

for (const choice of CHOICES) for (const [state, pack] of STATES) test(`${choice}, ${state}: files and programs`, async () => {
  const languages = languagesOf(choice), expected = Object.entries(overlay.files)
    .filter(([p, pins]) => pins.some(x => x[state]) && (!p.startsWith('loc/') || languages.includes(p.split('/')[1]))).map(([p]) => p)
  let first
  for (const id of PROFILES) {
    const usual = await ordinary(id, choice), before = JSON.stringify(usual.manifest), names = Object.keys(usual.additions)
    // The files are the same for every device. The first device makes and checks them, the others take over the result.
    const made = first ? { manifest: b.restoredManifest(usual.manifest, id, languages, state), additions: first.additions } : await b.prepareRestored(source, usual, id, languages, pack)
    if (first) made.manifest.members_add = first.manifest.members_add
    first ??= made
    assert.equal(JSON.stringify(usual.manifest), before)                     // the ordinary patch set stays as it is
    assert.deepEqual(Object.keys(usual.additions), names)
    assert.deepEqual(Object.keys(made.additions).filter(p => made.additions[p] !== usual.additions[p]).sort(), [...expected].sort())
    const digests = [(await patched(made, id)).binarySha256]
    assert.equal(digests[0], resultPin(id,overlay.programs[state][choice][id].expanded))
    if (b.CHEAT_PROFILES.includes(id)) {
      const program = b.cheatProgram(id, languages, !!pack), manifest = b.cheatManifest(made.manifest, id, languages, CHEATS, program)
      digests.push((await patched({ manifest, additions: { ...made.additions, ...await b.openLibrary(library) } }, id)).binarySha256)
      assert.equal(digests[1], resultPin(id,overlay.cheats[state][choice][id].expanded))
      assert.throws(() => b.cheatManifest(made.manifest, id, languages, CHEATS), /does not match/)
    } else assert.equal(b.cheatProgram(id, languages, !!pack), undefined)
  }
})

if (CHOICES.includes('none')) {
  test('the output differs only where it should', async () => {
    const id = 'ipad-air-m2', EXECUTABLE = APP + 'MH Unite', outputs = []
    for (const set of [await ordinary(id, 'none'), await b.prepareRestored(source, await ordinary(id, 'none'), id, [], quests)]) {
      const parts = []
      await patched(set, id, source, p => { parts.push(p) })
      const output = reader(new Blob(parts)), index = await b.readIndex(output)
      assert.equal(new Set(index.entries.map(e => e.nameStr)).size, index.entries.length)
      outputs.push({ output, members: new Map(index.entries.map(e => [e.nameStr, e])) })
    }
    const [usual, made] = outputs, added = [...made.members.keys()].filter(n => !usual.members.has(n))
    assert.deepEqual([...usual.members.keys()].filter(n => !made.members.has(n)), [])
    assert.deepEqual(added.sort(), Object.keys(overlay.quests).map(n => `${APP}mission_eur/m${n}.mib`).sort())
    const changed = [...usual.members].filter(([n, e]) => { const o = made.members.get(n); return o.crc !== e.crc || o.usize !== e.usize }).map(([n]) => n)
    const files = Object.keys(overlay.files).filter(p => !p.startsWith('loc/')).map(p => APP + p)
    assert.deepEqual([...changed, ...added].sort(), [EXECUTABLE, ...files].sort())
    // An IPA that already has the quests is not a starting point.
    const again = await ordinary(id, 'none')
    await assert.rejects(b.prepareRestored(made.output, again, id, [], quests), /start from your original IPA/)
    await assert.rejects(b.prepareRestored(made.output, again, id, [], null), /start from your original IPA/)
    await assert.rejects(patched(again, id, made.output), /unknown binary/)
    // An IPA of this patcher without restored content is one.
    const later = await b.prepareRestored(usual.output, again, id, [], null)
    assert.equal((await patched(later, id, usual.output)).binarySha256, resultPin(id,overlay.programs.content.none[id].expanded))
  })

  test('any other quest package is refused before an IPA is written', async () => {
    const id = 'iphone12-14', base = await ordinary(id, 'none'), flip = at => { const x = quests.slice(); x[at] ^= 1; return x }
    const bad = [new Uint8Array(), quests.slice(1), quests.slice(0, -1), flip(0), flip(400000), flip(quests.length - 1), new Uint8Array(quests.length), new Uint8Array([...quests, 0])]
    for (const pack of bad) {
      await assert.rejects(b.readQuestPackage(new Blob([pack])), /not the supported/)
      await assert.rejects(b.prepareRestored(source, base, id, [], pack), /not the supported/)
    }
    assert.deepEqual(await b.readQuestPackage(new Blob([quests])), quests)
    assert.throws(() => b.restoredManifest(base.manifest, 'iphone15', [], 'content'), /does not match/)
    assert.throws(() => b.restoredManifest(base.manifest, id, ['ja'], 'content'), /does not match/)
  })
}
