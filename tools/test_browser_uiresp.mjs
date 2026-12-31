// Actual isolated browser candidate, no file archive output. Existing public
// resource modules are unchanged and are exercised with the user's original.
import assert from 'node:assert/strict'
import { publicLogPin } from './ordinary_ui_test_pins.mjs'
import { openAsBlob } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { bundle, reader } from './restored_test_kit.mjs'

const root = resolve(import.meta.dirname,'..')
const b = await bundle(root, ['lib/engine', 'lib/manifest', 'lib/languages', 'lib/zip', 'lib/plist',
  'lib/ordinaryUi', 'restored-content/restored', 'cheat-territory/cheats', 'cheat-territory/options'])
const source = reader(await openAsBlob(process.env.MHFU_BROWSER_IPA))
const originalIndex = await b.readIndex(source)
const originalEntries = new Map(originalIndex.entries.map(e => [e.nameStr, e]))
const r = JSON.parse(await readFile(join(root, 'ui/src/lib/ordinaryUiData.json'), 'utf8'))
const joystick = JSON.parse(await readFile(join(root, 'ui/src/lib/joystickRunData.json'), 'utf8')).pins
const packages = Object.fromEntries(await Promise.all(Object.entries({
  japanese: 'japanese-text', corrections: 'ja-r14-corrections', pictures: 'language-pictures',
  zh: 'zh-text', tw: 'tw-text',
}).map(async ([k,n]) => [k,new Uint8Array(await readFile(join(root,'patches',n+'.zip')))])))
const cheatLibrary = new Uint8Array(await readFile(join(root, 'patches/cheat-library.zip')))
const APP = 'Payload/MH Unite.app/', EXEC = APP + 'MH Unite', INFO = APP + 'Info.plist'
const choices = ['none','ja','zh','tw','ja+zh','ja+tw','zh+tw','ja+zh+tw']
const lang = choice => choice === 'none' ? [] : choice.split('+')
const cheatIds = b.CHEATS.map(c => c.id)
const profilePin = (m,id) => m.profiles.find(p=>p.id===id).result_sha256

test('all 96 actual browser executable outputs match independent Python pins', async () => {
  const verified = Symbol('verified executable')
  let supported=0, blocked=0
  for (const id of ['iphone12-14','ipad-air-m2']) for (const choice of choices)
    for (const state of ['off','content','quests']) for (const cheat of [false,true]) {
      let manifest=b.languageManifest(id,lang(choice))
      if(state!=='off') manifest=b.restoredManifest(manifest,id,lang(choice),state)
      if(cheat) manifest=b.cheatManifest(manifest,id,lang(choice),cheatIds,state==='off'?undefined:b.cheatProgram(id,lang(choice),state==='quests'))
      const key=[id,choice,state,Number(cheat)].join('/')
      if(r.variants[key]) {
        assert.equal(profilePin(manifest,id),r.variants[key].source,key)
        let emitted=0
        await assert.rejects(b.patchIpa(source,()=>{emitted++},manifest,{profile:id,onEvent:event=>{
          if(event.phase==='steps' && event.detail==='binary sha ok') throw verified
        }}),err=>err===verified,key)
        assert.equal(emitted,0)
        supported++
      } else {
        assert.ok(r.blocked[key] && id==='iphone12-14' && cheat,key)
        blocked++
      }
    }
  assert.equal(supported,96)
  assert.equal(blocked,0)
})

async function prepare(id,choice,state,cheat) {
  const languages=lang(choice)
  let prepared=languages.length
    ? await b.buildLanguages(source,Object.fromEntries(b.neededPackages(languages).map(n=>[n,packages[n]])),id,languages)
    : {manifest:b.MANIFEST,additions:b.ADDITIONS}
  if(state==='content') prepared=await b.prepareRestored(source,prepared,id,languages,null)
  if(cheat) prepared={manifest:b.cheatManifest(prepared.manifest,id,languages,cheatIds,state==='off'?undefined:b.cheatProgram(id,languages,false)),
                      additions:{...prepared.additions,...await b.openLibrary(cheatLibrary)}}
  return prepared
}

async function verifyPack(id,choice,state,cheat) {
  const prepared=await prepare(id,choice,state,cheat), parts=[]
  const result=await b.patchIpa(source,p=>parts.push(p),prepared.manifest,{profile:id,additions:prepared.additions})
  const pin=joystick[[id,choice,state,Number(cheat)].join('/')]
  assert.equal(result.binarySha256,publicLogPin(pin.result))
  // Blob is a transient random-access view of the output parts; no IPA is
  // written. Re-open central directory and verify actual member bytes.
  const output=reader(new Blob(parts)), index=await b.readIndex(output)
  const entries=new Map(index.entries.map(e=>[e.nameStr,e]))
  assert.equal(index.entries.length,entries.size)
  const executable=await b.readMember(output,entries.get(EXEC))
  assert.equal(await b.sha256Hex(executable),publicLogPin(pin.result))
  const info=b.parsePlist(await b.readMember(output,entries.get(INFO)))
  assert.equal(info.CFBundleIdentifier,'jp.co.capcom.mhp2gwd')
  assert.ok(![...entries.keys()].some(n=>/mhnet|MHNetConfig/i.test(n)))
  const replacements=new Set([EXEC,INFO])
  for(const member of prepared.manifest.members_add) {
    const expected=prepared.additions[member.source]
    assert.ok(expected && entries.has(member.name),member.name)
    assert.equal(await b.sha256Hex(await b.readMember(output,entries.get(member.name))),await b.sha256Hex(expected),member.name)
    replacements.add(member.name)
  }
  const removed=new Set(result.removed)
  for(const [name,e] of originalEntries) {
    if(removed.has(name)) assert.ok(!entries.has(name),name)
    else if(!replacements.has(name)) {
      const out=entries.get(name)
      assert.ok(out,name)
      assert.deepEqual([out.crc,out.usize,out.csize,out.method],[e.crc,e.usize,e.csize,e.method],name)
    }
  }
  for(const name of entries.keys()) assert.ok(originalEntries.has(name)||replacements.has(name),name)
  console.log('verified',id,choice,state,cheat,'members',entries.size,'additions',replacements.size-2,publicLogPin(pin.result))
}

test('real ordinary phone reference: eight languages and restored equipment/content', async()=>{
  await verifyPack('iphone12-14','ja+zh+tw','content',false)
})
test('real alternate scanner phone: both Chinese languages and restored content',async()=>{
  await verifyPack('iphone12-14','zh+tw','content',false)
})
test('real iPad public cheat path preserved, no MHnet',async()=>{
  await verifyPack('ipad-air-m2','none','content',true)
})
test('real phone public cheats with v2: no language additions',async()=>{
  await verifyPack('iphone12-14','none','off',true)
})
test('real dense phone public cheats with v2: both Chinese languages and content',async()=>{
  await verifyPack('iphone12-14','zh+tw','content',true)
})

test('real localized iPad public log suppression and restored content',async()=>{
  await verifyPack('ipad-air-m2','ja+zh+tw','content',true)
})
