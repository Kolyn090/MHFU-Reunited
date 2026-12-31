// Exhaustive public-only binary qualification, no IPA output.
import assert from 'node:assert/strict'
import { openAsBlob } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {bundle,reader} from './restored_test_kit.mjs'
import {zipSync} from '../ui/node_modules/fflate/esm/index.mjs'
const root=resolve(import.meta.dirname,'..')
const b=await bundle(root,['lib/engine','lib/manifest','lib/languages','lib/zip','lib/publicLocalizationLog','restored-content/restored','cheat-territory/cheats','cheat-territory/options'])
const original=reader(await openAsBlob(process.env.MHFU_BROWSER_IPA))
const originalIndex=await b.readIndex(original)
const nativeMembers={}
for(const n of ['Payload/MH Unite.app/MH Unite','Payload/MH Unite.app/Info.plist'])
 nativeMembers[n]=await b.readMember(original,originalIndex.entries.find(e=>e.nameStr===n))
const src=reader(new Blob([zipSync(nativeMembers,{level:0})]))
const pins=JSON.parse(await readFile(join(root,'ui/src/lib/publicLocalizationLogData.json'),'utf8')).pins
const joystick=JSON.parse(await readFile(join(root,'ui/src/lib/joystickRunData.json'),'utf8')).pins
const ids=b.CHEATS.map(c=>c.id), stop=Symbol('exact executable validated')
let total=0,affected=0
for(const profile of b.MANIFEST.profiles.filter(p=>!process.env.MHFU_TEST_PROFILE||p.id===process.env.MHFU_TEST_PROFILE)) {
 const id=profile.id
 for(const choice of ['none','ja','zh','tw','ja+zh','ja+tw','zh+tw','ja+zh+tw'])for(const state of ['off','content','quests'])for(const cheat of [false,true]) {
  const langs=choice==='none'?[]:choice.split('+')
  let m=b.languageManifest(id,langs)
  if(state!=='off')m=b.restoredManifest(m,id,langs,state)
  if(cheat)m=b.cheatManifest(m,id,langs,ids,state==='off'?undefined:b.cheatProgram(id,langs,state==='quests'))
  const before=joystick[[id,choice,state,Number(cheat)].join('/')]?.result??m.profiles.find(p=>p.id===id).result_sha256
  const pin=pins[before]
  assert.equal(Boolean(pin),choice!=='none')
  if(pin){assert.ok(pin.profiles.includes(id));affected++}
  let emitted=0
  await assert.rejects(b.patchIpa(src,()=>emitted++,m,{profile:id,onEvent:e=>{if(e.phase==='steps'&&e.detail==='binary sha ok')throw stop}}),e=>e===stop)
  assert.equal(emitted,0);total++
 }
 console.log('PASS',id,'48 exact public executable configurations, 42 suppressed / 6 unchanged')
}
assert.equal(total,process.env.MHFU_TEST_PROFILE?48:336)
assert.equal(affected,process.env.MHFU_TEST_PROFILE?42:294)
if(process.env.MHFU_EXISTING_IPA) {
 const old=reader(await openAsBlob(process.env.MHFU_EXISTING_IPA))
 const index=await b.readIndex(old)
 const exe=await b.readMember(old,index.entries.find(e=>e.nameStr==='Payload/MH Unite.app/MH Unite'))
 const before=await b.sha256Hex(exe),p=pins[before]
 assert.ok(p)
 const clean=await b.suppressPublicLocalizationLog(exe,p.profiles[0],b.sha256Hex)
 assert.equal(await b.sha256Hex(clean),p.after)
 assert.deepEqual(await b.restorePublicLocalizationLog(clean,p.profiles[0],p.after,b.sha256Hex),exe)
 const bad=clean.slice();bad[p.steps[0].offset]^=1
 await assert.rejects(b.restorePublicLocalizationLog(bad,p.profiles[0],p.after,b.sha256Hex),/preimage/)
 // Exercise the full native engine's repatching path on the prior and corrected
 // exact phone slices, using only an in-memory minimal archive.
 const profile=p.profiles[0],langs=['ja','zh','tw']
 let m=b.restoredManifest(b.languageManifest(profile,langs),profile,langs,'quests')
 m=b.cheatManifest(m,profile,langs,ids,b.cheatProgram(profile,langs,true))
 const plist=await b.readMember(old,index.entries.find(e=>e.nameStr==='Payload/MH Unite.app/Info.plist'))
 for(const payload of [exe,clean]) {
  const input=reader(new Blob([zipSync({'Payload/MH Unite.app/MH Unite':payload,'Payload/MH Unite.app/Info.plist':plist},{level:0})]))
  await assert.rejects(b.patchIpa(input,()=>assert.fail('unexpected output'),m,{profile,onEvent:e=>{if(e.phase==='steps'&&e.detail==='binary sha ok')throw stop}}),e=>e===stop)
 }
 console.log('PASS actual prior downloaded archive executable -> public suppression -> exact reversal; full engine old/current repatching; damaged input rejected')
}
