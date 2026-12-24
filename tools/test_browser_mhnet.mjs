// Exercise Vite-bundled browser code with temporary, in-memory ZIP fixtures.
// No server, game, IPA delivery or private executable is emitted.
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, after } from 'node:test'
import { build } from '../ui/node_modules/vite/dist/node/index.js'
import { zipSync, unzipSync } from '../ui/node_modules/fflate/esm/index.mjs'
import { loadDistribution } from './load_browser_distribution.mjs'

const root = resolve(import.meta.dirname, '..')
const directory = await mkdtemp(join(tmpdir(), 'mhfu-browser-phase17-'))
after(() => rm(directory, { recursive: true, force: true }))
let browser
if (process.env.MHFU_BROWSER_DISTRIBUTION === '1') {
  const shipped = await loadDistribution(root, directory)
  browser = shipped.browser
  after(shipped.restore)
} else {
  const entry = join(directory, 'entry.ts')
  await writeFile(entry, [
  'export { consumeMhnet } from ' + JSON.stringify(join(root, 'ui/src/lib/mhnet.ts')),
  'export { MANIFEST, ADDITIONS } from ' + JSON.stringify(join(root, 'ui/src/lib/manifest.ts')),
  'export { patchIpa, sha256Hex } from ' + JSON.stringify(join(root, 'ui/src/lib/engine.ts')),
  'export { serializePlist, parsePlist } from ' + JSON.stringify(join(root, 'ui/src/lib/plist.ts')),
].join('\n'))
await build({
  root: join(root, 'ui'), configFile: false, logLevel: 'error',
  build: {
    outDir: join(directory, 'bundle'), emptyOutDir: true,
    lib: { entry, formats: ['es'], fileName: () => 'browser.mjs' },
  },
})
  browser = await import(pathToFileURL(join(directory, 'bundle/browser.mjs')).href)
}
const original = new Uint8Array(await readFile(process.env.MHFU_BROWSER_ORIGINAL ??
  join(root, 'test-fixtures-private/original-executable.bin')))
const rootMember = 'Payload/MH Unite.app/'
const executable = rootMember + 'MH Unite'
// Fixed synthetic binary-plist fixture; the browser input parser requires bplist00.
const plist = new Uint8Array(Buffer.from('YnBsaXN0MDDUAQIDBAUGBwhfEBJDRkJ1bmRsZUV4ZWN1dGFibGVfEBJDRkJ1bmRsZUlkZW50aWZpZXJfEBpDRkJ1bmRsZVNob3J0VmVyc2lvblN0cmluZ15VSURldmljZUZhbWlseVhNSCBVbml0ZV8QFGxvY2FsLmZ1cGF0Y2guc2FtcGxlVzEuMDAuMTGhCRABCBEmO1hncIePkQAAAAAAAAEBAAAAAAAAAAoAAAAAAAAAAAAAAAAAAACT', 'base64'))
const unrelated = new Uint8Array([9, 8, 7, 6])
const input = zipSync({ [executable]: original,
  [rootMember + 'Info.plist']: plist, [rootMember + 'untouched.dat']: unrelated })

async function patch(bytes, manifest, profile, additions) {
  const parts = []
  const source = { size: bytes.length, read: async (a, n) => bytes.slice(a, a+n) }
  const result = await browser.patchIpa(source, part => { parts.push(part) },
    manifest, { profile, additions })
  const output = new Uint8Array(await new Blob(parts).arrayBuffer())
  return { result, members: unzipSync(output), output }
}

const packageBytes = new Uint8Array(await readFile(process.env.MHNET_BINARY_PACKAGE))
const digest = await browser.sha256Hex(packageBytes)
test('package digest and compatibility rejection before patching', async () => {
  await assert.rejects(browser.consumeMhnet(packageBytes, '0'.repeat(64), 'ipad-air-m2'))
  await assert.rejects(browser.consumeMhnet(packageBytes, digest, 'unsupported'))
  const members = unzipSync(packageBytes)
  const meta = JSON.parse(new TextDecoder().decode(members['package.json']))
  for (const change of [{ patcher_api: 2 }, { runtime_abi: 'invalid' }, { ordinary_profiles: {} }, { package_version: 'invalid' }]) {
    const altered = zipSync({ ...members, 'package.json': new TextEncoder().encode(JSON.stringify({ ...meta, ...change })) })
    await assert.rejects(browser.consumeMhnet(altered, await browser.sha256Hex(altered), 'ipad-air-m2'))
  }
  const altered = zipSync({ ...members, 'runtime/libmhnet_native.dylib': new Uint8Array([0]) })
  await assert.rejects(browser.consumeMhnet(altered, await browser.sha256Hex(altered), 'ipad-air-m2'))
})
test('both MHnet profiles and replacement of stale bundled runtime', async () => {
  for (const profile of ['ipad-air-m2','iphone12-14']) {
    const integrated = await browser.consumeMhnet(packageBytes, digest, profile)
    const first = await patch(input, integrated.manifest, profile, integrated.additions)
    const expected = JSON.parse(new TextDecoder().decode(unzipSync(packageBytes)['patches/overlay.json'])).profiles[profile].result_sha256
    assert.equal(first.result.binarySha256, expected)
    assert.deepEqual(first.members[rootMember + 'untouched.dat'], unrelated)
    const runtimeName = rootMember + 'Frameworks/libmhnet_native.dylib'
    assert.deepEqual(first.members[runtimeName], unzipSync(packageBytes)['runtime/libmhnet_native.dylib'])
    const stale = zipSync({ ...first.members, [runtimeName]: new Uint8Array([0]) })
    const refreshed = await patch(stale, integrated.manifest, profile, integrated.additions)
    assert.deepEqual(refreshed.members[runtimeName], first.members[runtimeName])
    assert.equal(refreshed.result.binarySha256, expected)
  }
})
