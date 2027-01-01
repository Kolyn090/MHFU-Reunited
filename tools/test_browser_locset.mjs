// Public LOCSET qualification. Uses minimal in-memory metadata/member fixtures.
// Stops before archive emission; no generated IPA.
import assert from 'node:assert/strict'
import {openAsBlob} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {bundle,reader} from './restored_test_kit.mjs'
import {zipSync} from '../ui/node_modules/fflate/esm/index.mjs'
const root=resolve(import.meta.dirname,'..')
const b=await bundle(root,['lib/engine','lib/manifest','lib/languages','lib/zip','lib/locset','lib/localizationRegistration','lib/plist','restored-content/restored','cheat-territory/cheats','cheat-territory/options'])
const original=reader(await openAsBlob(process.env.MHFU_BROWSER_IPA))
const index=await b.readIndex(original), members={}
const exe='Payload/MH Unite.app/MH Unite', info='Payload/MH Unite.app/Info.plist'
for(const n of [exe,info])members[n]=await b.readMember(original,index.entries.find(e=>e.nameStr===n))
const source=payload=>reader(new Blob([zipSync({...members,[exe]:payload},{level:0})]))
const src=source(members[exe]), stop=Symbol('exact executable verified'), ids=b.CHEATS.map(c=>c.id)
const data=JSON.parse(await readFile(join(root,'ui/src/lib/locsetData.json'),'utf8'))
const originalInfo=b.parsePlist(members[info]), originalTags=originalInfo.CFBundleLocalizations
const cheatLibrary=JSON.parse(await readFile(join(root,'patches/cheats.json'),'utf8')).library.name
const selected=choice=>choice==='none'?[]:choice.split('+')
const tags=choice=>[...originalTags,...selected(choice).map(t=>({ja:'ja',zh:'zh-Hans',tw:'zh-Hant'})[t])]
function manifest(profile,choice,state,cheats) {
 const langs=selected(choice)
 let m=b.languageManifest(profile,langs)
 if(state!=='off')m=b.restoredManifest(m,profile,langs,state)
 if(cheats.length)m=b.cheatManifest(m,profile,langs,cheats,state==='off'?undefined:b.cheatProgram(profile,langs,state==='quests'))
 return m
}
async function check(input,m,profile) {
 await assert.rejects(b.patchIpa(input,()=>assert.fail('unexpected archive output'),m,{profile,onEvent:e=>{if(e.phase==='steps'&&e.detail==='binary sha ok')throw stop}}),e=>e===stop)
}
let count=0,meta=0
if(!process.env.LOCSET_HISTORY_ONLY) {
for(const [key,pin] of Object.entries(data.pins)){
 const [profile,choice,state,cheat]=key.split('/')
 if(process.env.MHFU_TEST_PROFILE&&profile!==process.env.MHFU_TEST_PROFILE)continue
 const m=manifest(profile,choice,state,cheat==='1'?ids:[])
 await check(src,m,profile);count++
 // Verify actual plist writer, all individual cheat subsets, all language/content states.
 for(const chosen of cheat==='1'?[ids,[ids[0]],[ids[1]]]:[[]]) {
  const option=manifest(profile,choice,state,chosen)
  const p=option.profiles.find(p=>p.id===profile)
  assert.equal(p.result_sha256,m.profiles.find(p=>p.id===profile).result_sha256)
  const result=b.parsePlist(b.patchInfoPlist(members[info],option,originalInfo.CFBundleShortVersionString,p))
  assert.deepEqual(result.CFBundleLocalizations,tags(choice))
  assert.deepEqual(result.MHFUCheats??[],chosen)
  assert.equal(option.members_add.some(x=>x.name.endsWith('/Frameworks/'+cheatLibrary)),Boolean(chosen.length))
  assert.equal(result.CFBundleIdentifier,originalInfo.CFBundleIdentifier)
  assert.deepEqual(b.restoredLocalizations(tags('ja+zh+tw'),option.members_add),tags(choice))
  meta++
 }
}
assert.equal(count,process.env.MHFU_TEST_PROFILE?48:336)
assert.equal(meta,count*2)
console.log('PASS',count,'exact full-engine configurations;',meta,'plist and individual cheat selection cases; zero archive emission')
}
if(process.env.LOCSET_REPRESENTATIVES) {
 let history=0,removed=0,featureTransitions=0
 for(const profile of b.MANIFEST.profiles.map(p=>p.id)){
  if(process.env.MHFU_TEST_PROFILE&&profile!==process.env.MHFU_TEST_PROFILE)continue
  for(const choice of ['none','ja+zh+tw']){
   const key=[profile,choice,'off',0].join('/'),pin=data.pins[key],m=manifest(profile,choice,'off',[])
   const load=kind=>readFile(join(process.env.LOCSET_REPRESENTATIVES,profile+'-'+choice+'-'+kind)).then(x=>new Uint8Array(x))
   const current=await load('candidate'), prior=await load('baseline')
   assert.equal(await b.sha256Hex(current),pin.result)
   assert.equal(await b.sha256Hex(prior),pin.source)
   assert.deepEqual(await b.restoreLocset(current,profile,pin.result,b.sha256Hex,m.executable_storage),prior)
   assert.deepEqual(await b.finalizeLocset(prior,profile,b.sha256Hex,m.executable_storage),current)
   const bad=current.slice();bad[1000]^=1
   await assert.rejects(b.restoreLocset(bad,profile,pin.result,b.sha256Hex,m.executable_storage),/invalid/)
   for(const image of [prior,current]){await check(source(image),m,profile);history++}
   // Old/current optional feature additions must retain the same acceptance policy.
   for(const [state,cheats] of [['off',ids],['content',[]],['quests',ids]]) {
    const target=manifest(profile,choice,state,cheats)
    const status=async image=>{
      try { await b.patchIpa(source(image),()=>assert.fail('unexpected archive output'),target,{profile,onEvent:e=>{if(e.phase==='steps'&&e.detail==='binary sha ok')throw stop}}) }
      catch(e){if(e===stop)return true;if(/unknown binary|unqualified|source is not qualified|profile differs/.test(e.message))return false;throw e}
      assert.fail('missing stop')
    }
    assert.equal(await status(current),await status(prior))
    featureTransitions++
   }
   if(choice==='ja+zh+tw')for(const dest of ['none','ja','zh','tw','ja+zh','ja+tw','zh+tw']){
    const target=manifest(profile,dest,'off',[])
    for(const image of [prior,current])await assert.rejects(b.patchIpa(source(image),()=>assert.fail('unexpected archive output'),target,{profile,onEvent:e=>{if(e.phase==='steps'&&e.detail==='binary sha ok')throw stop}}),/unknown binary|source is not qualified|unqualified|profile differs/)
    removed++
   }
  }
 }
 console.log('PASS',history,'historical/current full-engine repatches;',removed,'optional-language-removal pairs rejected with original-source policy;',featureTransitions,'feature addition policy comparisons')
}
