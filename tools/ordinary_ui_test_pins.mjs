// Exact reviewed UIRESP results; untouched profiles retain the original pins.
import { readFileSync } from 'node:fs'
const pins=JSON.parse(readFileSync(new URL('../ui/src/lib/joystickRunData.json',import.meta.url),'utf8')).pins
const logPins=JSON.parse(readFileSync(new URL('../ui/src/lib/publicLocalizationLogData.json',import.meta.url),'utf8')).pins
const corrections=Object.values(JSON.parse(readFileSync(new URL('../ui/src/lib/uiCorrectionsData.json',import.meta.url),'utf8')).pins)
export const publicLogPin=source=>logPins[source]?.after??source
const locset=Object.values(JSON.parse(readFileSync(new URL('../ui/src/lib/locsetData.json',import.meta.url),'utf8')).pins)
function uiResultPin(id, source) {
  if (!['iphone12-14','ipad-air-m2'].includes(id)) return publicLogPin(source)
  const results=new Set(Object.entries(pins).filter(([key,p])=>key.startsWith(id+'/')&&p.source===source).map(([,p])=>p.result))
  if (results.size!==1) throw new Error('Missing or ambiguous reviewed UI result: '+id+'/'+source)
  const before=publicLogPin([...results][0])
  const matches=corrections.filter(p=>p.profile===id&&p.source===before)
  if(matches.length!==1)throw new Error('Missing or ambiguous reviewed highlight/fade result')
  return matches[0].result
}

export function resultPin(id, source) {
  const before=uiResultPin(id,source)
  const matches=locset.filter(p=>p.profile===id&&p.source===before)
  if(matches.length!==1) throw new Error('Missing or ambiguous reviewed language synchronization result')
  return matches[0].result
}
