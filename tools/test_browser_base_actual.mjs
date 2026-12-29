import { resultPin } from './ordinary_ui_test_pins.mjs'
// Current storage-based public manifest, actual original IPA, no saved output.
import assert from 'node:assert/strict'
import { openAsBlob } from 'node:fs'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, after } from 'node:test'
import { build } from '../ui/node_modules/vite/dist/node/index.js'
const root=resolve(import.meta.dirname,'..'), dir=await mkdtemp(join(tmpdir(),'mhfu-base-actual-'))
after(()=>rm(dir,{recursive:true,force:true}))
const entry=join(dir,'entry.ts')
await writeFile(entry,['engine','manifest'].map(n=>`export * from ${JSON.stringify(join(root,`ui/src/lib/${n}.ts`))}`).join('\n'))
await build({root:join(root,'ui'),configFile:false,logLevel:'error',build:{outDir:join(dir,'bundle'),lib:{entry,formats:['es'],fileName:()=> 'browser.mjs'}}})
const b=await import(pathToFileURL(join(dir,'bundle/browser.mjs')).href)
const ipa=await openAsBlob(process.env.MHFU_BROWSER_IPA)
const source={size:ipa.size,slice:(o,n)=>ipa.slice(o,o+n),read:async(o,n)=>new Uint8Array(await ipa.slice(o,o+n).arrayBuffer())}
for (const p of b.MANIFEST.profiles) {
  test(p.id,async()=>{
    const result=await b.patchIpa(source,async()=>{},b.MANIFEST,{profile:p.id,additions:b.ADDITIONS})
    assert.equal(result.binarySha256,resultPin(p.id,p.result_sha256))
    assert.equal(result.added.length,1)
    console.log(p.id,result.binarySha256)
  })
}
