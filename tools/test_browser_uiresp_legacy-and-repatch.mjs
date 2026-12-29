import assert from 'node:assert/strict'
import { openAsBlob } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { resolve } from 'node:path'
const root=resolve(import.meta.dirname,'..')
import {bundle,reader} from './restored_test_kit.mjs'
const b=await bundle(root,['lib/engine','lib/manifest','lib/languages','lib/zip','lib/plist','lib/ordinaryUi','restored-content/restored','cheat-territory/cheats','cheat-territory/options'])
const source=reader(await openAsBlob(process.env.MHFU_BROWSER_IPA))
const data=JSON.parse(await readFile(join(root,'ui/src/lib/ordinaryUiData.json'),'utf8'))
const stop=Symbol('exact verified binary')
const profilePin=(m,id)=>m.profiles.find(p=>p.id===id).result_sha256
const all=['none','ja','zh','tw','ja+zh','ja+tw','zh+tw','ja+zh+tw'], ids=b.CHEATS.map(c=>c.id)
const old=b.MANIFEST.profiles.map(p=>p.id).filter(p=>!['iphone12-14','ipad-air-m2'].includes(p))
assert.equal(old.length,5)
let n=0
for(const id of old) {
 for(const lang of all) for(const state of ['off','content','quests']) for(const cheats of [false,true]){
  const l=lang==='none'?[]:lang.split('+')
  let m=b.languageManifest(id,l)
  if(state!=='off')m=b.restoredManifest(m,id,l,state)
  if(cheats)m=b.cheatManifest(m,id,l,ids,state==='off'?undefined:b.cheatProgram(id,l,state==='quests'))
  let count=0
  await assert.rejects(b.patchIpa(source,()=>count++,m,{profile:id,onEvent:e=>{if(e.phase==='steps'&&e.detail==='binary sha ok')throw stop}}),e=>e===stop)
  assert.equal(count,0)
  n++
 }
 console.log(id,'48 exact prior manifest outputs')
}
assert.equal(n,240)
const id='iphone12-14', library=await b.openLibrary(new Uint8Array(await readFile(join(root,'patches/cheat-library.zip'))))
const base={manifest:b.MANIFEST, additions:b.ADDITIONS}
const withCheats=chosen=>({manifest:b.cheatManifest(base.manifest,id,[],chosen),additions:{...base.additions,...library}})
async function pack(input,p){
 const parts=[];const result=await b.patchIpa(input,p=>parts.push(p),p.manifest,{profile:id,additions:p.additions})
 return {result,source:reader(new Blob(parts))}
}
const plain=await pack(source,base)
assert.equal(plain.result.binarySha256,data.variants[id+'/none/off/0'].result)
const first=await pack(plain.source,withCheats([ids[0]]))
const second=await pack(first.source,withCheats([ids[1]]))
for(const x of [first,second])assert.equal(x.result.binarySha256,data.variants[id+'/none/off/1'].result)
const infoIndex=await b.readIndex(second.source)
const info=b.parsePlist(await b.readMember(second.source,infoIndex.entries.find(e=>e.nameStr==='Payload/MH Unite.app/Info.plist')))
assert.deepEqual(info.MHFUCheats,[ids[1]])
await assert.rejects(b.patchIpa(first.source,()=>{},base.manifest,{profile:id,additions:base.additions}),/unknown binary/)
console.log('PASS 240 legacy profiles; original->UIRESP ordinary->cheat v2->other cheat retains native pin, rejects cheat->ordinary')
