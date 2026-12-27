// The eight languages of the website: texts, language choice, messages, and game names in the Save Editor.
//   node --test tools/test_site_languages.mjs
//   MHFU_NAMES_IPA=<original.ipa>[:<patched.ipa>] adds the names from real files. They are only read, and no name is shown.
import assert from 'node:assert/strict'
import { openAsBlob, readFileSync, readdirSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after, test } from 'node:test'
import { build } from '../ui/node_modules/vite/dist/node/index.js'
import ts from '../ui/node_modules/typescript/lib/typescript.js'
import { deflateSync, unzipSync } from '../ui/node_modules/fflate/esm/index.mjs'
import { SITE_LANGUAGES, UNREVIEWED, chooseLanguage, matchLanguage, saveLanguage, savedLanguage } from '../ui/src/i18n/language.ts'
import { TEXTS, fill } from '../ui/src/i18n/text.ts'
import { explain } from '../ui/src/i18n/errors.ts'
import { progressMessage } from '../ui/src/i18n/progress.ts'
import { TEXTS as EDITOR } from '../ui/src/cheat-territory/save/texts/index.ts'

const root = resolve(import.meta.dirname, '..'), src = join(root, 'ui/src'), save = join(src, 'cheat-territory/save')
const read = path => readFileSync(join(src, path), 'utf8')
const CODES = SITE_LANGUAGES.map(l => l.code), values = text => (text.match(/\{\w+\}/g) ?? []).sort()
const english = JSON.parse(readFileSync(join(save, 'names.en.json'), 'utf8'))

test('both catalogs: the same texts and values in all eight languages', () => {
  assert.deepEqual(CODES, ['en', 'de', 'fr', 'es', 'it', 'ja', 'zh-Hans', 'zh-Hant'])
  for (const catalog of [TEXTS, EDITOR]) {
    assert.deepEqual(Object.keys(catalog).sort(), [...CODES].sort())
    for (const code of CODES) {
      assert.deepEqual(Object.keys(catalog[code]), Object.keys(catalog.en), code)
      for (const [key, text] of Object.entries(catalog[code])) {
        assert.ok(text && text === text.trim(), `${code} ${key}`)
        const alone = code.startsWith('zh') && /^save\.form\.(black|crimson|white)$/.test(key)
        assert.deepEqual(values(text), alone ? [] : values(catalog.en[key]), `${code} ${key}`)
      }
    }
  }
  assert.deepEqual(UNREVIEWED, ['de', 'fr', 'es', 'it'])
})

test('every text is used, and the pages have no other text', () => {
  const pages = ['App.tsx', 'i18n/site.tsx', 'cheat-territory/CheatTerritory.tsx', 'cheat-territory/save/Editor.tsx', 'cheat-territory/save/SaveEditor.tsx'].map(read)
  const code = [...pages, ...['i18n/errors.ts', 'i18n/progress.ts', 'cheat-territory/options.ts', 'cheat-territory/save/model.ts'].map(read)].join('\n')
  const parts = [...code.matchAll(/t\(`([\w.]+\.)\$\{/g), ...code.matchAll(/`(save\.error\.)\$\{/g)].map(m => m[1])
  for (const key of [...Object.keys(TEXTS.en), ...Object.keys(EDITOR.en)])
    assert.ok(code.includes(`'${key}'`) || code.includes(`"${key}"`) || parts.some(p => key.startsWith(p)), `${key} is not used`)
  const allowed = /^(MHFU REUNITED|GitHub|Fairuzzzzz's FUPatch|Enable MHnet \(local binary package\))$/
  for (const page of pages) {
    const visit = (node, shown) => {
      if (ts.isJsxAttribute(node)) {
        if (/^(aria-label|title|placeholder)$/.test(node.name.text) && ts.isStringLiteral(node.initializer)) assert.fail(`fixed text: ${node.initializer.text}`)
        if (!/^(aria-label|title|placeholder)$/.test(node.name.text)) return ts.forEachChild(node, child => visit(child, false))
        shown = true
      }
      if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) shown = true
      if ((ts.isJsxText(node) || shown && ts.isStringLiteralLike(node) && /^\p{Lu}/u.test(node.text)) && /\p{L}{2}/u.test(node.text)) assert.match(node.text.trim(), allowed)
      ts.forEachChild(node, child => visit(child, shown))
    }
    visit(ts.createSourceFile('page.tsx', page, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), false)
  }
})

test('language choice: link, saved choice, browser, English', () => {
  for (const [tag, code] of Object.entries({ en: 'en', 'en-GB': 'en', 'de-AT': 'de', 'fr-CA': 'fr', 'es-MX': 'es', 'es-419': 'es', 'it-CH': 'it', 'ja-JP': 'ja', ja: 'ja', zh: 'zh-Hans', 'zh-CN': 'zh-Hans',
    'zh-SG': 'zh-Hans', 'zh-Hans-CN': 'zh-Hans', 'zh-Hans-HK': 'zh-Hans', 'zh-TW': 'zh-Hant', 'zh-HK': 'zh-Hant', 'zh-MO': 'zh-Hant', 'zh-Hant': 'zh-Hant', 'zh-Hant-TW': 'zh-Hant', zh_TW: 'zh-Hant' }))
    assert.equal(matchLanguage(tag), code, tag)
  for (const tag of ['', null, undefined, 'ko', 'pt-BR', 'constructor', 'english', '<b>', 'tw']) assert.equal(matchLanguage(tag), null, String(tag))
  assert.equal(chooseLanguage('ja', 'de', ['fr']), 'ja')
  assert.equal(chooseLanguage('xx', 'de', ['fr']), 'de')
  assert.equal(chooseLanguage(null, null, ['ko-KR', 'zh-TW', 'en']), 'zh-Hant')
  assert.equal(chooseLanguage(null, 'broken', ['ko']), 'en')
  assert.equal(chooseLanguage(null, null, []), 'en')
})

test('the choice is saved under one name, and a blocked storage is no problem', () => {
  const kept = new Map(), before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const storage = value => Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...value })
  after(() => before ? Object.defineProperty(globalThis, 'localStorage', before) : delete globalThis.localStorage)
  storage({ value: { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) } })
  assert.equal(savedLanguage(), null)
  saveLanguage('zh-Hant')
  assert.deepEqual([...kept], [['mhfu-reunited.language', 'zh-Hant']])
  assert.equal(savedLanguage(), 'zh-Hant')
  storage({ get() { throw new Error('blocked') } })
  assert.equal(savedLanguage(), null)
  saveLanguage('de')
  // Nothing else on the page is stored: no names, no part of a file.
  const users = readdirSync(src, { recursive: true }).filter(f => /\.tsx?$/.test(f) && /localStorage|sessionStorage|indexedDB|document\.cookie|caches\./.test(read(f)))
  assert.deepEqual(users, ['i18n/language.ts'])
})

test('errors: the known English messages get an explanation', () => {
  const engine = 'lib/engine.ts', restored = 'restored-content/restored.ts'
  for (const [key, message, file, part = message] of [
    ['error.encrypted', 'encrypted executable', engine], ['error.patched', 'this IPA is already patched', engine],
    ['error.version', 'unknown binary (sha 0123456789abcdef) — not a supported MHFU IPA', engine, 'unknown binary (sha '], ['error.version', 'IPA has no arm64 slice (found: armv7)', engine, 'IPA has no arm64 slice (found: '],
    ['error.version', 'executable not found inside the IPA', engine], ['error.version', 'Languages: this IPA has no system/Localize/lang_sel.tmh', 'lib/languages.ts', 'this IPA has no '],
    ['error.version', 'Japanese: message_eur/str_tbl_e.pac is not from the supported version', 'lib/japanese.ts', ' is not from the supported version'],
    ['error.version', 'Chinese resources: unsupported original: message_eur/str_tbl_e.pac', 'lib/chineseResources.ts', 'unsupported original: '],
    ['error.file', 'Info.plist not found inside the IPA', engine], ['error.file', 'EOCD not found (not a zip?)', 'lib/zip.ts'], ['error.file', 'not a zip (file too small)', 'lib/zip.ts'],
    ['error.file', 'central directory is truncated', 'lib/zip.ts'], ['error.file', 'not a binary property list', 'lib/plist.ts'],
    ['error.original', 'Restored Content: this IPA already has restored quests. Please start from your original IPA', restored, 'this IPA already has restored quests. Please start from your original IPA'],
    ['error.original', 'Restored Content: message_eur/str_tbl_e.pac is not from the supported version. Please start from your original IPA', restored, ' is not from the supported version. Please start from your original IPA'],
    ['error.quests', 'Restored Content: the quest package is damaged', restored, 'the quest package is damaged'], ['error.quests', 'This is not the supported Japanese quest package.', 'restored-content/questPackage.ts'],
    ['error.download', 'Languages: could not load the language files', 'lib/languages.ts', 'could not load the language files'], ['error.download', 'Cheats: could not load the cheat library', 'cheat-territory/cheats.ts', 'could not load the cheat library'],
    ['error.outdated', 'Restored Content: does not match this version of the patcher', restored, 'does not match this version of the patcher'], ['error.outdated', 'Languages: zh package integrity mismatch', 'lib/languages.ts', ' package integrity mismatch'],
    ['error.device', 'Cheats: not available for this device', 'cheat-territory/cheats.ts', 'not available for this device'], ['error.other', 'cancelled by user', engine],
  ]) {
    assert.ok(read(file).includes(part), `${file} has no message: ${part}`)
    const found = explain(new Error(message))
    assert.equal(found.message.key, key, message)
    assert.equal(found.detail, message)
    for (const code of CODES) assert.deepEqual(values(fill(TEXTS[code][key], found.message.values)), [])
  }
  const named = (Type, name, message) => Object.assign(new Type(message), { name })
  assert.equal(explain(new TypeError('Failed to fetch')).message.key, 'error.download')
  assert.equal(explain(new TypeError('Load failed')).message.key, 'error.download')
  assert.equal(explain(new TypeError('Importing a module script failed.')).message.key, 'error.download')
  assert.equal(explain(new TypeError('x is undefined')).message.key, 'error.other')
  assert.equal(explain(named(Error, 'NotReadableError', 'The I/O read operation failed.')).message.key, 'error.read')
  assert.equal(explain('text').detail, 'text')
})

test('progress: the same English line as before, and every step has a text', () => {
  const line = (phase, detail) => { const { key, values = {} } = progressMessage({ phase, detail }); return fill(TEXTS.en[key], Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)]))) }
  for (const [phase, detail, text] of [
    ['inspect', 'reading IPA', 'Inspecting · reading IPA'], ['read', 'Payload/MH Unite.app/MH Unite', 'Reading binary · Payload/MH Unite.app/MH Unite'],
    ['verify', 'slice sha 0123456789abcdef', 'Verifying · slice sha 0123456789abcdef'], ['steps', '7/120', 'Applying patches · 7/120'], ['steps', 'binary sha ok', 'Applying patches · binary sha ok'],
    ['plist', 'version 1.00.11 (unchanged)', 'Updating Info.plist · version 1.00.11 (unchanged)'], ['write', 'starting', 'Writing IPA · starting'], ['write', '12/4000 files', 'Writing IPA · 12/4000 files'],
    ['verify', 'output ready', 'Verifying · output ready'],
  ]) assert.equal(line(phase, detail), text)
  assert.equal(progressMessage({ phase: 'new step', detail: '' }).key, 'progress.working')
})

test('the patch, package and save code does not know the website language', () => {
  for (const file of [...readdirSync(join(src, 'lib')).map(f => 'lib/' + f), 'restored-content/restored.ts', 'restored-content/questPackage.ts', 'cheat-territory/cheats.ts', 'cheat-territory/options.ts',
    ...readdirSync(save).filter(f => f.endsWith('.ts') && !/ameNames\.ts$/.test(f)).map(f => 'cheat-territory/save/' + f)]) assert.doesNotMatch(read(file), /i18n|texts\/|navigator\.language|SiteLanguage/, file)
  // The website language is never an argument of the patcher.
  const page = read('App.tsx'), run = page.slice(page.indexOf('const runPatch'), page.indexOf('const busy'))
  assert.doesNotMatch(run, /\blanguage\b/)
})

const directory = await mkdtemp(join(tmpdir(), 'mhfu-site-languages-'))
after(() => rm(directory, { recursive: true, force: true }))
const entry = join(directory, 'entry.ts')
await writeFile(entry, `export * from ${JSON.stringify(join(save, 'gameNames.ts'))}\n`)
await build({ root: join(root, 'ui'), configFile: false, logLevel: 'error',
  build: { outDir: join(directory, 'bundle'), emptyOutDir: true, assetsInlineLimit: 0, lib: { entry, formats: ['es'], fileName: () => 'names.mjs' } } })
const names = await import(pathToFileURL(join(directory, 'bundle/names.mjs')).href)

const flat = tables => Object.entries(tables).flatMap(([table, list]) => Array.isArray(list) ? list.map((n, id) => [`${table}/${id}`, n]) : Object.entries(list).flatMap(([type, l]) => l.map((n, id) => [`${table}/${type}/${id}`, n])))
const shape = tables => flat(tables).map(([id, name]) => `${id}:${name === null ? 0 : 1}`).join()
const complete = tables => { assert.equal(shape(tables), shape(english)); assert.equal(flat(tables).filter(([, n]) => n !== null).length, 4995); assert.equal(new Set(tables.weaponClasses).size, 11) }
// The bundle of this test holds the packages itself, as data addresses.
const fetched = globalThis.fetch
const serve = change => { globalThis.fetch = async url => new Response(change(new Uint8Array(await (await fetched(url)).arrayBuffer()))) }

test('Japanese and Chinese names come from the packages of the patcher', async () => {
  serve(data => data)
  const found = {}
  for (const code of ['ja', 'zh-Hans', 'zh-Hant']) { complete(found[code] = await names.loadNames(code, english)); assert.equal(names.needsIpa(code), false) }
  assert.match(found['zh-Hans'].weaponClasses.join(), /\p{Script=Han}/u)
  assert.notDeepEqual(found['zh-Hans'], found['zh-Hant'])
  assert.match(found.ja.monsters[1], /リオレイア/)
  // The name of the Paintball comes from the packages, which use one term everywhere.
  for (const code of ['zh-Hans', 'zh-Hant']) assert.equal(found[code].items[64], '染色玉')
  for (const [name, places] of [['zh', 16], ['tw', 16]]) {
    const texts = Object.entries(unzipSync(new Uint8Array(readFileSync(join(root, `patches/${name}-text.zip`))))).filter(([n]) => !n.endsWith('.tmh')).map(([, data]) => new TextDecoder().decode(data)).join('\0')
    assert.equal(texts.split('染色球').length - 1, 0)
    assert.equal(texts.split('染色玉').length - 1, places)
  }
  for (const file of readdirSync(src, { recursive: true }).filter(f => /\.(tsx?|json)$/.test(f))) assert.doesNotMatch(read(file), /染色[球玉]/, file)
})

test('a damaged or missing package is refused', async () => {
  serve(data => { data[data.length >> 1] ^= 1; return data })
  await assert.rejects(names.loadNames('ja', english), /integrity/)
  globalThis.fetch = async () => new Response('', { status: 404 })
  await assert.rejects(names.loadNames('zh-Hans', english), /could not load/)
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
  await assert.rejects(names.loadNames('zh-Hant', english), /fetch/)
})

/** A text file of the game's form, with invented texts. */
function textFile(sections) {
  const encoder = new TextEncoder(), words = list => new Uint8Array(new Uint32Array(list).buffer), join = parts => new Uint8Array(parts.flatMap(p => [...p]))
  const packed = sections.map(texts => {
    const raw = texts.map(t => encoder.encode(t + '\0')); let at = 4 * (texts.length + 1)
    return join([words([...raw.map(r => { const o = at; at += r.length; return o }), 0xffffffff]), ...raw])
  })
  let at = 8 + 4 * packed.length
  return join([words([packed.length, 8, ...packed.map(p => { const o = at; at += p.length; return o })]), ...packed])
}
/** A zip file with one member. */
function zip(name, data) {
  const file = new TextEncoder().encode(name), packed = deflateSync(data), head = (signature, size) => { const v = new DataView(new ArrayBuffer(size)); v.setUint32(0, signature, true); return v }
  const local = head(0x04034b50, 30), central = head(0x02014b50, 46), end = head(0x06054b50, 22)
  local.setUint16(8, 8, true); local.setUint32(18, packed.length, true); local.setUint32(22, data.length, true); local.setUint16(26, file.length, true)
  central.setUint16(10, 8, true); central.setUint32(20, packed.length, true); central.setUint32(24, data.length, true); central.setUint16(28, file.length, true)
  end.setUint16(8, 1, true); end.setUint16(10, 1, true); end.setUint32(12, 46 + file.length, true); end.setUint32(16, 30 + file.length + packed.length, true)
  return new Blob([local, file, packed, central, file, end])
}
const reader = blob => ({ size: blob.size, read: async (o, n) => new Uint8Array(await blob.slice(o, o + n).arrayBuffer()) })

test('names are read from the right places, only for known ids, without spaces at the end', () => {
  const sections = Array.from({ length: 16 }, (_, s) => Array.from({ length: s ? 8 : 1540 }, (_, id) => `${s}/${id} `))
  const read = names.readSections(textFile(sections))
  assert.deepEqual(read, sections)
  const small = { items: [null, 'a', 'b'], equipment: { 0: ['a', null], 5: ['a', 'b'] }, monsters: Array(74).fill('a'), weaponClasses: Array(11).fill('a'), awards: ['a', 'b'] }
  const found = names.nameTables(read, small, [[1, 2, 'restored']])
  assert.deepEqual([found.items, found.equipment, found.awards], [[null, '1/1', 'restored'], { 0: ['15/0', null], 5: ['3/0', '3/1'] }, ['0/1306', '0/1307']])
  assert.deepEqual([0, 17, 18, 19, 29, 30, 32, 33, 72, 73].map(id => found.monsters[id]), ['0/196', '0/213', '0/124', '0/214', '0/135', '0/224', '0/138', '0/226', '0/178', '0/265'])
  assert.throws(() => names.nameTables(read, { ...small, items: Array(9).fill('a') }), /No name/)
})

test('other files are refused as a source of names', async () => {
  const path = 'Payload/MH Unite.app/message_eur/str_tbl_g.pac'
  await assert.rejects(names.loadNames('de', english), /No source/)
  await assert.rejects(names.loadNames('de', english, reader(new Blob(['not an IPA']))), /not a zip/)
  await assert.rejects(names.loadNames('de', english, reader(zip('Payload/Other.app/file', new Uint8Array(9)))), /no known text file/)
  await assert.rejects(names.loadNames('de', english, reader(zip(path, textFile([['a'], ['b']])))), /not a known one/)
})

for (const [i, path] of (process.env.MHFU_NAMES_IPA ?? '').split(':').filter(Boolean).entries()) test(`real IPA ${i + 1}: complete names in four languages`, async () => {
  const source = reader(await openAsBlob(path)), found = []
  for (const code of ['de', 'fr', 'es', 'it']) { const tables = await names.loadNames(code, english, source); complete(tables); found.push(JSON.stringify(tables)) }
  assert.equal(new Set(found).size, 4)
})
