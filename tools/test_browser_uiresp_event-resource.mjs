import assert from 'node:assert/strict'
import {openAsBlob} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {resolve} from 'node:path'
const root=resolve(import.meta.dirname,'..')
import {bundle,reader} from './restored_test_kit.mjs'
const b=await bundle(root,['lib/engine','lib/manifest','lib/languages','lib/zip','lib/plist','restored-content/restored','restored-content/questPackage','cheat-territory/cheats','cheat-territory/options'])
const src=reader(await openAsBlob(process.env.MHFU_BROWSER_IPA))
const quests=await b.readQuestPackage(await openAsBlob(process.env.MHFU_QUEST_PACKAGE))
const pins=JSON.parse(await readFile(join(root,'ui/src/lib/ordinaryUiData.json'),'utf8'))
const overlay=JSON.parse(await readFile(join(root,'patches/restored.json'),'utf8'))
for(const id of ['iphone12-14','ipad-air-m2']){
 const base=await b.prepareRestored(src,{manifest:b.MANIFEST,additions:b.ADDITIONS},id,[],quests)
 const expected=Object.entries(overlay.files).filter(([p,pins])=>pins.some(x=>x.quests)&&!p.startsWith('loc/')).map(([p])=>p)
 assert.deepEqual(Object.keys(base.additions).filter(p=>base.additions[p]!==b.ADDITIONS[p]).sort(),expected.sort())
 const lib=await b.openLibrary(new Uint8Array(await readFile(join(root,'patches/cheat-library.zip'))))
 const manifest=b.cheatManifest(base.manifest,id,[],b.CHEATS.map(c=>c.id),b.cheatProgram(id,[],true))
 const additions={...base.additions,...lib}, parts=[]
 const result=await b.patchIpa(src,p=>parts.push(p),manifest,{profile:id,additions})
 assert.equal(result.binarySha256,pins.variants[id+'/none/quests/1'].result)
 const output=reader(new Blob(parts)),index=await b.readIndex(output),entries=new Map(index.entries.map(e=>[e.nameStr,e]))
 for(const m of manifest.members_add) assert.equal(await b.sha256Hex(await b.readMember(output,entries.get(m.name))),await b.sha256Hex(additions[m.source]),m.name)
 assert.ok(![...entries.keys()].some(n=>/mhnet|MHNetConfig/i.test(n)))
 console.log('PASS',id,'event quest package and cheat resources',expected.length)
}
