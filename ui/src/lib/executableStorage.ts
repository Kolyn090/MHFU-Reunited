// Executable storage format v1. Mirrors mhfu_patch/executable_storage.py. Exact pre-sign pins only.
// allocations: optional per-image scope (profile eligibility); absent = every allocation.
// earlier: allocations of this image that hold earlier_payload, the bytes of the release before a correction in place.
export interface StoragePair { native_sha256: string; expanded_sha256: string; header_end: number; allocations?: string[]; earlier?: string[] }
export interface Allocation {
  id: string; feature: string; offset: number; size: number; alignment: number;
  dependencies: string[]; payload: string; earlier_payload?: string
}
export interface StorageLedger {
  version: number; capacity: number; vmaddr: string; fileoff: string; alignment: number;
  header_limit: number; allocations: Allocation[]; remaining_capacity: number; qualified: StoragePair[]
}
const CAP = 0x10000, VM = 0x106284000, FILE = 0x738000, INSERT = 0xaf8, COMMAND_SIZE = 152
const ALLOWED = new Set([0x19, 0x80000022, 2, 11, 14, 27, 0x25, 0x2a, 0x80000028, 0x2c, 0x80000018, 12, 0x26, 0x29, 0x2b, 0x1d])
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const u32 = (b: Uint8Array, o: number) => view(b).getUint32(o, true)
const u64 = (b: Uint8Array, o: number) => Number(view(b).getBigUint64(o, true))
const set32 = (b: Uint8Array, o: number, v: number) => view(b).setUint32(o, v, true)
const set64 = (b: Uint8Array, o: number, v: number) => view(b).setBigUint64(o, BigInt(v), true)
const nameAt = (b: Uint8Array, o: number) => new TextDecoder().decode(b.subarray(o, o+16)).replace(/\0+$/, '')
const equal = (a: Uint8Array,b: Uint8Array) => a.length===b.length && a.every((v,i)=>v===b[i])
function require(ok: unknown, error: string): asserts ok { if (!ok) throw new Error(error) }
export function validateLedger(l: StorageLedger) {
  require(l && l.version===1 && l.capacity===CAP && l.vmaddr==='0x106284000' && l.fileoff==='0x738000' && l.alignment===4 && l.header_limit===0x1800, 'unsupported executable storage ledger')
  require(Array.isArray(l.allocations), 'invalid allocations')
  const seen = new Set<string>(), spans: [number,number][] = []
  for (const a of l.allocations) {
    require(a && typeof a.id==='string' && a.id && !seen.has(a.id) && typeof a.feature==='string' && a.feature &&
      [a.offset,a.size,a.alignment].every(Number.isSafeInteger) && a.alignment>=4 && a.alignment<=CAP && !(a.alignment&(a.alignment-1)) && a.offset>=0 && a.offset%a.alignment===0 && a.size>0 && a.size%4===0 && a.size<=CAP-a.offset &&
      Array.isArray(a.dependencies) && a.dependencies.every(d=>typeof d==='string'&&seen.has(d)) && new Set(a.dependencies).size===a.dependencies.length && typeof a.payload==='string' && a.payload.length===a.size*2 && /^[0-9a-f]+$/.test(a.payload), 'invalid allocation fields or dependency')
    require(a.earlier_payload===undefined||typeof a.earlier_payload==='string'&&a.earlier_payload!==a.payload&&a.earlier_payload.length===a.size*2&&/^[0-9a-f]+$/.test(a.earlier_payload),'invalid earlier payload')
    require(!spans.some(([lo,hi])=>a.offset<hi&&lo<a.offset+a.size),'overlapping executable allocations')
    spans.push([a.offset,a.offset+a.size]);seen.add(a.id)
  }
  require(l.remaining_capacity===CAP-spans.reduce((n,[lo,hi])=>n+hi-lo,0),'incorrect remaining capacity')
  require(Array.isArray(l.qualified)&&l.qualified.length,'missing qualified executable pairs')
  const n=new Set<string>(), e=new Set<string>()
  for(const p of l.qualified) {
    require(p && [p.native_sha256,p.expanded_sha256].every(h=>typeof h==='string'&&/^[0-9a-f]{64}$/.test(h)) && !n.has(p.native_sha256+(p.earlier?'-earlier':'')) && !e.has(p.expanded_sha256) && [0x1410,0x1460].includes(p.header_end),'invalid or duplicate executable pair')
    earlierAllocations(l,p)
    n.add(p.native_sha256+(p.earlier?'-earlier':''));e.add(p.expanded_sha256)
  }
  require(!l.qualified.some(p=>e.has(p.native_sha256)),'ambiguous executable pair')
}
export function pairAllocations(l: StorageLedger, p?: StoragePair): Allocation[] {
  if(!p||p.allocations===undefined)return l.allocations
  const ids=p.allocations, known=new Map(l.allocations.map(a=>[a.id,a] as const))
  require(Array.isArray(ids)&&new Set(ids).size===ids.length&&ids.every(i=>typeof i==='string'&&known.has(i)),'invalid allocation scope')
  require(ids.every(i=>known.get(i)!.dependencies.every(d=>ids.includes(d))),'allocation scope misses a dependency')
  return l.allocations.filter(a=>ids.includes(a.id))
}
function earlierAllocations(l: StorageLedger, p?: StoragePair): string[] {
  const own=pairAllocations(l,p),ids=p?.earlier
  if(ids===undefined)return []
  require(Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length&&ids.every(i=>own.some(a=>a.id===i&&a.earlier_payload!==undefined)),'invalid earlier allocation')
  return ids
}
interface Command { c: number; o: number; z: number }
function commands(b: Uint8Array): Command[] {
  require(b.length>=32 && u32(b,0)===0xfeedfacf && u32(b,4)===0x100000c && u32(b,8)===0 && u32(b,12)===2,'unsupported thin ARM64 executable')
  const count=u32(b,16),size=u32(b,20),end=32+size;let o=32
  require(count && count<=size/8 && end<=b.length,'invalid command table')
  const result:Command[]=[]
  for(let i=0;i<count;i++) {
    require(o+8<=end,'truncated load command');const c=u32(b,o),z=u32(b,o+4)
    require(ALLOWED.has(c)&&z>=8&&z%8===0&&o+z<=end,'unsupported or malformed load command')
    result.push({c,o,z});o+=z
  }
  require(o===end,'invalid command table size');return result
}
interface Segment { name:string; v:number; vs:number; f:number; fs:number; mp:number; ip:number }
export function segments(b: Uint8Array): Segment[] {
  const result:Segment[]=[]
  for(const {c,o,z} of commands(b)) {
    if(c!==0x19)continue
    require(z>=72&&z===72+80*u32(b,o+64),'invalid section table')
    const name=nameAt(b,o+8),v=u64(b,o+24),vs=u64(b,o+32),f=u64(b,o+40),fs=u64(b,o+48),mp=u32(b,o+56),ip=u32(b,o+60)
    require([v,vs,f,fs,v+vs,f+fs].every(Number.isSafeInteger)&&v%0x4000===0&&vs%0x4000===0&&(!fs||f%0x4000===0)&&fs<=vs&&f+fs<=b.length&&(mp&6)!==6&&(ip&6)!==6,'invalid segment bounds or protections')
    require(!result.some(a=>(v<a.v+a.vs&&a.v<v+vs)||(fs&&a.fs&&f<a.f+a.fs&&a.f<f+fs)),'overlapping segments')
    result.push({name,v,vs,f,fs,mp,ip})
  }
  require(['__PAGEZERO,__TEXT,__DATA,__LINKEDIT','__PAGEZERO,__TEXT,__DATA,__FUPATCH,__LINKEDIT'].includes(result.map(s=>s.name).join(',')),'unsupported segment inventory')
  require(result.every((s,i)=>!i||result[i-1].v<=s.v),'invalid segment order');return result
}
export function fileOffset(mapping: Segment[], address:number,size:number,nativeOnly=false):number {
  require(Number.isSafeInteger(address)&&Number.isSafeInteger(size)&&size>0,'invalid address range')
  const hits=mapping.filter(s=>s.fs&&address>=s.v&&size<=s.fs-(address-s.v)&&(!nativeOnly||['__TEXT','__DATA'].includes(s.name)))
  require(hits.length===1,'address range is not in one file-backed segment');return hits[0].f+address-hits[0].v
}
function fields(c:number):number[] {
  if(c===0x80000022)return [8,16,24,32,40]
  if(c===2)return [8,16]
  if(c===11)return [32,40,48,56,64,72]
  if([0x26,0x29,0x2b,0x1d].includes(c))return [8]
  return []
}
function translate(b:Uint8Array,delta:number) {
  const out=b.slice(),c=u32(out,0)
  if(c===0x19&&nameAt(out,8)==='__LINKEDIT')for(const k of [24,40])set64(out,k,u64(out,k)+delta)
  for(const k of fields(c)) {
    const v=u32(out,k);if(!v)continue
    require(v>=FILE+(delta<0?CAP:0)&&v+delta<=0xffffffff,'metadata outside LINKEDIT');set32(out,k,v+delta)
  }
  return out
}
function segmentCommand() {
  const b=new Uint8Array(COMMAND_SIZE),ascii=new TextEncoder()
  set32(b,0,0x19);set32(b,4,152);b.set(ascii.encode('__FUPATCH'),8)
  set64(b,24,VM);set64(b,32,CAP);set64(b,40,FILE);set64(b,48,CAP);set32(b,56,5);set32(b,60,5);set32(b,64,1)
  b.set(ascii.encode('__text'),72);b.set(ascii.encode('__FUPATCH'),88);set64(b,104,VM);set64(b,112,CAP);set32(b,120,FILE);set32(b,124,2);set32(b,136,0x80000400);return b
}
function allocationBytes(l:StorageLedger,p?:StoragePair) {
  const b=new Uint8Array(CAP);for(let i=0;i<CAP;i+=4)set32(b,i,0xd4200000)
  const earlier=earlierAllocations(l,p)
  for(const a of pairAllocations(l,p)) {
    const payload=earlier.includes(a.id)?a.earlier_payload!:a.payload
    for(let i=0;i<a.size;i++)b[a.offset+i]=parseInt(payload.slice(2*i,2*i+2),16)
  }
  return b
}
function expandLayout(b:Uint8Array,l:StorageLedger,headerEnd:number,p?:StoragePair) {
  const cmds=commands(b),mapping=segments(b),le=mapping.at(-1)!
  require(mapping.length===4&&le.v===VM&&le.vs===0xfc000&&le.f===FILE&&le.fs===0xfa150,'unqualified LINKEDIT mapping')
  require(32+u32(b,20)===headerEnd&&headerEnd+COMMAND_SIZE<=l.header_limit&&!b.subarray(headerEnd,headerEnd+COMMAND_SIZE).some(Boolean)&&cmds.some(({c,o})=>c===0x19&&o===INSERT&&nameAt(b,o+8)==='__LINKEDIT'),'unqualified load-command capacity')
  const out=new Uint8Array(b.length+CAP);out.set(b.subarray(0,FILE));out.set(allocationBytes(l,p),FILE);out.set(b.subarray(FILE),FILE+CAP)
  let at=32
  for(const {o,z} of cmds){if(o===INSERT){out.set(segmentCommand(),at);at+=COMMAND_SIZE}out.set(translate(b.subarray(o,o+z),CAP),at);at+=z}
  set32(out,16,cmds.length+1);set32(out,20,at-32);segments(out);return out
}
type Hash=(b:Uint8Array)=>Promise<string>
export async function expand(b:Uint8Array,l:StorageLedger,expected:string,hash:Hash) {
  validateLedger(l);const digest=await hash(b),p=l.qualified.find(p=>p.native_sha256===digest&&p.expanded_sha256===expected)
  require(p,'unqualified native executable result');const out=expandLayout(b,l,p.header_end,p)
  require(await hash(out)===expected,'expanded executable hash mismatch');return out
}
export async function normalize(b:Uint8Array,l:StorageLedger,hash:Hash) {
  validateLedger(l);const digest=await hash(b),p=l.qualified.find(p=>p.expanded_sha256===digest),mapping=segments(b)
  if(!p){require(mapping.length===4,'unqualified expanded executable');return b}
  require(mapping.length===5&&equal(b.subarray(INSERT,INSERT+COMMAND_SIZE),segmentCommand())&&equal(b.subarray(FILE,FILE+CAP),allocationBytes(l,p)),'expanded layout or allocation mismatch')
  const cmds=commands(b),out=new Uint8Array(b.length-CAP);out.set(b.subarray(0,FILE));out.set(b.subarray(FILE+CAP),FILE)
  let at=32;for(const {o,z} of cmds){if(o===INSERT)continue;out.set(translate(b.subarray(o,o+z),-CAP),at);at+=z}
  require(at===p.header_end,'recovered header mismatch');out.fill(0,at,at+COMMAND_SIZE);set32(out,16,cmds.length-1);set32(out,20,at-32)
  require(await hash(out)===p.native_sha256&&equal(await expand(out,l,digest,hash),b),'noncanonical expanded executable');return out
}
