// Exact reviewed UIRESP results; untouched profiles retain the original pins.
import { readFileSync } from 'node:fs'
const pins=JSON.parse(readFileSync(new URL('../ui/src/lib/ordinaryUiData.json',import.meta.url),'utf8')).variants
export function resultPin(id, source) {
  if (!['iphone12-14','ipad-air-m2'].includes(id)) return source
  const results=new Set(Object.entries(pins).filter(([key,p])=>key.startsWith(id+'/')&&p.source===source).map(([,p])=>p.result))
  if (results.size!==1) throw new Error('Missing or ambiguous reviewed UI result: '+id+'/'+source)
  return [...results][0]
}
