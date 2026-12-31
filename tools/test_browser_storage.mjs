import { bundle } from './restored_test_kit.mjs'
import { resultPin } from './ordinary_ui_test_pins.mjs'
// Executable storage, iPad inventory layout and right-side controller in the browser engine, with Python parity.
// Uses temporary in-memory ZIP fixtures around the original executable; no IPA is written.
//   MHFU_BROWSER_ORIGINAL=<original arm64 executable> node --test tools/test_browser_storage.mjs
//   MHFU_BROWSER_DISTRIBUTION=1 ... checks the shipped mhfu_patch/web bundle instead.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, after } from 'node:test'
import { build } from '../ui/node_modules/vite/dist/node/index.js'
import { zipSync, unzipSync } from '../ui/node_modules/fflate/esm/index.mjs'
import { loadDistribution } from './load_browser_distribution.mjs'

const root = resolve(import.meta.dirname, '..')
const directory = await mkdtemp(join(tmpdir(), 'mhfu-browser-storage-'))
after(() => rm(directory, { recursive: true, force: true }))
let browser
if (process.env.MHFU_BROWSER_DISTRIBUTION === '1') {
  const shipped = await loadDistribution(root, directory)
  browser = shipped.browser
  after(shipped.restore)
} else {
  const entry = join(directory, 'entry.ts')
  await writeFile(entry, [
    'export { MANIFEST, ADDITIONS } from ' + JSON.stringify(join(root, 'ui/src/lib/manifest.ts')),
    'export { patchIpa, sha256Hex } from ' + JSON.stringify(join(root, 'ui/src/lib/engine.ts')),
  ].join('\n'))
  await build({
    root: join(root, 'ui'), configFile: false, logLevel: 'error',
    build: { outDir: join(directory, 'bundle'), emptyOutDir: true,
      lib: { entry, formats: ['es'], fileName: () => 'browser.mjs' } },
  })
  browser = await import(pathToFileURL(join(directory, 'bundle/browser.mjs')).href)
}

const originalPath = process.env.MHFU_BROWSER_ORIGINAL ?? join(root, 'test-fixtures-private/original-executable.bin')
const original = new Uint8Array(await readFile(originalPath))
const rootMember = 'Payload/MH Unite.app/'
const executable = rootMember + 'MH Unite'
const plist = new Uint8Array(Buffer.from('YnBsaXN0MDDUAQIDBAUGBwhfEBJDRkJ1bmRsZUV4ZWN1dGFibGVfEBJDRkJ1bmRsZUlkZW50aWZpZXJfEBpDRkJ1bmRsZVNob3J0VmVyc2lvblN0cmluZ15VSURldmljZUZhbWlseVhNSCBVbml0ZV8QFGxvY2FsLmZ1cGF0Y2guc2FtcGxlVzEuMDAuMTGhCRABCBEmO1hncIePkQAAAAAAAAEBAAAAAAAAAAoAAAAAAAAAAAAAAAAAAACT', 'base64'))
const wrap = exe => zipSync({ [executable]: exe, [rootMember + 'Info.plist']: plist })
const FILE = 0x738000, CAP = 0x10000

async function patch(bytes, manifest, profile) {
  const parts = []
  const source = { size: bytes.length, read: async (a, n) => bytes.slice(a, a + n) }
  const result = await browser.patchIpa(source, part => { parts.push(part) },
    manifest, { profile, additions: browser.ADDITIONS })
  return { result, exe: unzipSync(new Uint8Array(await new Blob(parts).arrayBuffer()))[executable] }
}

// Python engine output for every profile, written to a temporary folder.
const python = join(directory, 'python')
execFileSync('python3', ['-c', `
import os, sys
sys.path.insert(0, sys.argv[1])
from mhfu_patch import engine, manifest
from tests.test_executable_storage import published_manifest, released_manifest, previous_manifest, legacy_manifest
m = manifest.load_set(); raw = open(sys.argv[2], 'rb').read(); os.makedirs(sys.argv[3])
for p in m['profiles']:
    open(os.path.join(sys.argv[3], p['id']), 'wb').write(engine.apply_steps(raw, m, profile=p['id'])[0])
# Results of the four previous releases (pinned by the test module), used as upgrade inputs.
for p in m['profiles']:
    open(os.path.join(sys.argv[3], p['id'] + '-published'), 'wb').write(
        engine.apply_steps(raw, published_manifest(m), profile=p['id'])[0])
    open(os.path.join(sys.argv[3], p['id'] + '-released'), 'wb').write(
        engine.apply_steps(raw, released_manifest(m), profile=p['id'])[0])
    open(os.path.join(sys.argv[3], p['id'] + '-previous'), 'wb').write(
        engine.apply_steps(raw, previous_manifest(m), profile=p['id'])[0])
open(os.path.join(sys.argv[3], 'ipad-legacy'), 'wb').write(
    engine.apply_steps(raw, legacy_manifest(m), profile='ipad-air-m2')[0])
`, root, originalPath, python])

const outputs = {}
const joystick = await bundle(root, ['lib/joystickRun'])
const uiPins=JSON.parse(await readFile(join(root,'ui/src/lib/ordinaryUiData.json'),'utf8'))
test('every profile matches the Python engine byte for byte', async () => {
  for (const profile of browser.MANIFEST.profiles) {
    const { result, exe } = await patch(wrap(original), browser.MANIFEST, profile.id)
    assert.equal(result.binarySha256, resultPin(profile.id,profile.result_sha256), profile.id)
    const supported=['iphone12-14','ipad-air-m2'].includes(profile.id)
    const preUI=(await joystick.restoreJoystickRun(exe,profile.id,result.binarySha256,new Set([profile.result_sha256]),browser.sha256Hex)).slice()
    if(profile.id==='iphone12-14') {
      const pin=uiPins.variants['iphone12-14/none/off/0']
      assert.equal(pin.source, profile.result_sha256)
      for(const step of [...uiPins.step_sets[pin.steps]].reverse()) {
        assert.deepEqual(preUI.slice(step.offset,step.offset+step.replace.length/2),new Uint8Array(Buffer.from(step.replace,'hex')))
        preUI.set(Buffer.from(step.expect,'hex'),step.offset)
      }
    }
    assert.deepEqual(preUI, new Uint8Array(await readFile(join(python, profile.id))), profile.id)
    assert.equal(exe.length, original.length + (supported ? 2*CAP : CAP))
    const segment = preUI.slice(FILE, FILE + CAP)
    const inventory = result.applied.filter(id => id.startsWith('ipad.inventory.'))
    const controller = result.applied.filter(id => id.startsWith('ipad.right_controller.'))
    assert.ok(result.applied.includes('status-resistance-colons.1'), profile.id)
    assert.equal(result.applied.filter(id => id.startsWith('gallery.')).length, 5, profile.id)
    assert.equal(result.applied.filter(id => id.startsWith('guild_card.')).length, 2, profile.id)
    assert.equal(result.applied.filter(id => id.startsWith('online_guild.')).length, 1, profile.id)
    if (profile.id === 'ipad-air-m2') {
      assert.equal(inventory.length, 19)
      assert.equal(controller.length, 3)
      const { allocations } = browser.MANIFEST.executable_storage
      assert.deepEqual(allocations.map(a => a.id),
        ['ipad.inventory-layout', 'ipad.right-controller', 'ipad.inventory-operations'])
      for (const a of allocations)
        assert.deepEqual(segment.slice(a.offset, a.offset + a.size), new Uint8Array(Buffer.from(a.payload, 'hex')), a.id)
    } else {
      assert.equal(inventory.length + controller.length, 0)
      for (let i = 0; i < CAP; i += 4) assert.deepEqual([...segment.slice(i, i + 4)], [0, 0, 0x20, 0xd4], profile.id)
    }
    outputs[profile.id] = exe
  }
})

test('repeat patching and upgrades are stable', async () => {
  for (const profile of browser.MANIFEST.profiles) {
    const { result, exe } = await patch(wrap(outputs[profile.id]), browser.MANIFEST, profile.id)
    assert.deepEqual(exe, outputs[profile.id], profile.id)
    assert.equal(result.binarySha256, resultPin(profile.id,profile.result_sha256))
  }
  const sources = browser.MANIFEST.profiles.flatMap(p => [[p.id, p.id + '-published'], [p.id, p.id + '-released'], [p.id, p.id + '-previous']])
  for (const [id, name] of [...sources, ['ipad-air-m2', 'ipad-legacy']]) {
    const source = new Uint8Array(await readFile(join(python, name)))
    assert.notDeepEqual(source, outputs[id], name)
    const { exe } = await patch(wrap(source), browser.MANIFEST, id)
    assert.deepEqual(exe, outputs[id], name)
  }
})

test('damaged inputs and invalid allocation scopes are rejected', async () => {
  const good = outputs['ipad-air-m2']
  for (const at of [FILE + 100, FILE + 4000, FILE + 8832 + 1539, FILE + CAP - 1, FILE + 0x11000, FILE + 2*CAP - 1, 0x3fb004, 0x3fad24, 0x3a35d0, 0x3bd1bc, 0x3acb2c]) {
    const bad = good.slice(); bad[at] ^= 1
    await assert.rejects(patch(wrap(bad), browser.MANIFEST, 'ipad-air-m2'))
  }
  for (const scope of [['missing'], ['ipad.inventory-layout', 'ipad.inventory-layout']]) {
    const m = structuredClone(browser.MANIFEST)
    m.executable_storage.qualified.at(-1).allocations = scope
    await assert.rejects(patch(wrap(original), m, 'ipad-air-m2'), /allocation scope/)
  }
})
