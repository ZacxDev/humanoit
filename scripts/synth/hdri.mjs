// Fetch CC0 HDRIs from Poly Haven for synthetic-render backgrounds and
// image-based lighting, with a manifest recording each file's source,
// authors and licence.
//
//   node scripts/synth/hdri.mjs --out /tmp/synth/hdri [--res 2k]
//
// Every Poly Haven asset is CC0 (https://polyhaven.com/license). The
// selection is deterministic: a stratified draw by category (indoor, urban,
// studio, nature) without "pure skies" (no ground or walls to put behind a
// head). Every tenth selected asset (by a name hash) goes to the held-out
// split, so train and held-out never share a background.
import {mkdir,writeFile,stat} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {parseArgs} from 'node:util'
import {hashName,selectHdris} from './hdri-select.js'

const {values:arg}=parseArgs({options:{out:{type:'string',default:'/tmp/synth/hdri'},res:{type:'string',default:'2k'}}})
const out=resolve(arg.out)
await mkdir(out,{recursive:true})
const ua={'user-agent':'humanoit-synth/0.1'}
const assets=await (await fetch('https://api.polyhaven.com/assets?t=hdris',{headers:ua})).json()
const chosen=selectHdris(assets)
const manifest=[]
let k=0
for(const {id,split} of chosen){
  const files=await (await fetch('https://api.polyhaven.com/files/'+id,{headers:ua})).json()
  const f=files.hdri?.[arg.res]?.hdr
  if(!f)continue
  const path=join(out,`${id}_${arg.res}.hdr`)
  const have=await stat(path).then(s=>s.size===f.size,()=>false)
  if(!have){
    const res=await fetch(f.url,{headers:ua})
    if(!res.ok)throw Error(`${f.url}: ${res.status}`)
    await writeFile(path,Buffer.from(await res.arrayBuffer()))
  }
  const a=assets[id]
  manifest.push({id,split,file:`${id}_${arg.res}.hdr`,md5:f.md5,source:f.url,page:'https://polyhaven.com/a/'+id,
    authors:Object.keys(a.authors||{}),categories:a.categories,license:'CC0-1.0',hash:hashName(id)})
  if(++k%25===0)console.error(`${k}/${chosen.length}`)
}
await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,1))
await writeFile(join(out,'LICENSE.txt'),
`All files in this directory are HDRIs from Poly Haven (https://polyhaven.com),
published under CC0 1.0 Universal (public domain dedication):
https://polyhaven.com/license and https://creativecommons.org/publicdomain/zero/1.0/
manifest.json lists each file's asset page, download URL, md5 and authors.
`)
console.log(JSON.stringify({count:manifest.length,train:manifest.filter(m=>m.split==='train').length,heldout:manifest.filter(m=>m.split==='heldout').length}))
