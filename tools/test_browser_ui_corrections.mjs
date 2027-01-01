// Focused public UI corrections: exact executable pin, full-engine repatching, no IPA emission.
import assert from 'node:assert/strict'
import {openAsBlob} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {bundle,reader} from './restored_test_kit.mjs'
import {zipSync} from '../ui/node_modules/fflate/esm/index.mjs'
const root=resolve(import.meta.dirname,'..')
const b=await bundle(root,['lib/engine','lib/manifest','lib/languages','lib/zip','lib/ordinaryUi','lib/joystickRun','lib/publicLocalizationLog','lib/uiCorrections','restored-content/restored','cheat-territory/cheats','cheat-territory/options'])
const original=reader(await openAsBlob(process.env.MHFU_BROWSER_IPA))
const index=await b.readIndex(original), members={}
const exe='Payload/MH Unite.app/MH Unite'
for(const n of [exe,'Payload/MH Unite.app/Info.plist'])members[n]=await b.readMember(original,index.entries.find(e=>e.nameStr===n))
const source=payload=>reader(new Blob([zipSync({...members,[exe]:payload},{level:0})]))
const src=source(members[exe]), stop=Symbol('exact executable checked')
const data=JSON.parse(await readFile(join(root,'ui/src/lib/uiCorrectionsData.json'),'utf8'))
const prior=JSON.parse(await readFile(join(root,'ui/src/lib/joystickRunData.json'),'utf8')).pins
const ids=b.CHEATS.map(c=>c.id)
function manifest(profile,choice,state,cheat){
 const langs=choice==='none'?[]:choice.split('+')
 let m=b.languageManifest(profile,langs)
 if(state!=='off')m=b.restoredManifest(m,profile,langs,state)
 if(cheat)m=b.cheatManifest(m,profile,langs,ids,state==='off'?undefined:b.cheatProgram(profile,langs,state==='quests'))
 return m
}
async function check(input,m,profile){
 await assert.rejects(b.patchIpa(input,()=>assert.fail('unexpected IPA output'),m,{profile,onEvent:e=>{if(e.phase==='steps'&&e.detail==='binary sha ok')throw stop}}),e=>e===stop)
}
let count=0
for(const [key,pin] of Object.entries(data.pins)){
 const [profile,choice,state,cheat]=key.split('/')
 if(process.env.MHFU_TEST_PROFILE&&profile!==process.env.MHFU_TEST_PROFILE)continue
 const m=manifest(profile,choice,state,cheat==='1')
 assert.equal(m.profiles.find(p=>p.id===profile).result_sha256,prior[key].source)
 await check(src,m,profile);count++
}
assert.equal(count,process.env.MHFU_TEST_PROFILE?48:96)
console.log('PASS',count,'affected exact browser executable results; no output')
for(const p of b.MANIFEST.profiles.filter(p=>!['iphone12-14','ipad-air-m2'].includes(p.id))){
 const bytes=new Uint8Array([1,2,3,4])
 assert.equal(await b.finalizeUiCorrections(bytes,p.id,b.sha256Hex),bytes)
 assert.equal(await b.restoreUiCorrections(bytes,p.id,'ignored',b.sha256Hex),bytes)
}
console.log('PASS five out-of-scope profile identity paths')
if(process.env.EXPPATCH_JOY8)for(const [profile,dev] of [['iphone12-14','iphone'],['ipad-air-m2','ipad']]){
 if(process.env.MHFU_TEST_PROFILE&&profile!==process.env.MHFU_TEST_PROFILE)continue
 for(const [choice,state,cheat,suffix] of [['none','off',false,'base'],['zh+tw','quests',true,'dense']]){
  const key=[profile,choice,state,Number(cheat)].join('/'),p=data.pins[key], old=prior[key],m=manifest(profile,choice,state,cheat)
  const plain=new Uint8Array(await readFile(join(process.env.EXPPATCH_JOY8,dev+'-'+suffix+'-old')))
  const hist=new Uint8Array(await readFile(join(process.env.EXPPATCH_JOY8,dev+'-'+suffix+'-new')))
  const joy=await b.finalizeJoystickRun(plain,profile,old.source,b.sha256Hex)
  const hotfix=await b.suppressPublicLocalizationLog(joy,profile,b.sha256Hex,m.executable_storage)
  assert.equal(await b.sha256Hex(hotfix),p.source)
  const corrected=await b.finalizeUiCorrections(hotfix,profile,b.sha256Hex)
  assert.equal(await b.sha256Hex(corrected),p.result)
  assert.deepEqual(await b.restoreUiCorrections(corrected,profile,p.result,b.sha256Hex),hotfix)
  const corrupt=corrected.slice();corrupt[data.steps[0].offset]^=1
  await assert.rejects(b.restoreUiCorrections(corrupt,profile,p.result,b.sha256Hex),/invalid input/)
  for(const input of [plain,hist,joy,hotfix,corrected])await check(source(input),m,profile)
  console.log('PASS old UIRESP, JOY.8, minimal JOY/RUN, hotfix and corrected full engine repatch',key)
 }
}
