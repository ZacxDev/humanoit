// Cache-only adapter. No prompt, client credentials, file paths, source
// pixels or neighboring records cross into the eval page.
import {readFile} from 'node:fs/promises'
import {acceptedMouthLabel} from '../../../src/app/match-image/mouth-label.js'

export async function loadMouthLabels(file){
  if(!file)return ()=>null
  const cache=JSON.parse(await readFile(file,'utf8'))
  const rows=cache.labels??cache.rows??cache.byKey??cache
  if(!rows||typeof rows!=='object'||Array.isArray(rows))throw Error('Expected mouth labels keyed by eval row')
  const pair=data=>data&&typeof data==='object'&&('run1' in data||'run2' in data)
  return key=>{
    const row=Object.hasOwn(rows,key)?rows[key]:null
    if(row?.private)return null
    if(pair(rows))return acceptedMouthLabel([rows.run1?.[key],rows.run2?.[key]])
    if(pair(row))return acceptedMouthLabel([row.run1,row.run2])
    return acceptedMouthLabel(row?.runs??row)
  }
}
