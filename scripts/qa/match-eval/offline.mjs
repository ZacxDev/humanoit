// Offline sensitivity sweep for photo-match constants that are pure
// functions of the saved detections (classify, plan, hairstyle measure,
// brow cover). Re-evaluates a run directory written by run.mjs under each
// variant of src/app/match-image (copied and string-patched; every edit
// must match exactly once) and scores against the manifest labels.
//
//   node scripts/qa/match-eval/offline.mjs <runDir> <variants.json>
// variants.json: [{name, edits:[{file:'classify.js', from:'CLOSE_UP=.25', to:'CLOSE_UP=.2'}]}]
import {readFile,mkdtemp,cp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {regionClass,regionSet,regionOk} from './measures.js'

const [runDir,variantsFile]=process.argv.slice(2)
const {images}=JSON.parse(await readFile(new URL('../../../tests/app/fixtures/match-eval-manifest.json',import.meta.url),'utf8'))
const variants=[{name:'baseline',edits:[]},...JSON.parse(await readFile(variantsFile,'utf8'))]
const src=new URL('../../../src/app/match-image/',import.meta.url)
const runs=[]
for(const image of images){
  const file=join(runDir,image.key+'.json')
  const r=await readFile(file,'utf8').then(JSON.parse,()=>null)
  if(r?.found)runs.push({image,found:r.found,engine:'epic'})
}
const unrle=m=>{if(!m)return null;const data=new Uint8Array(m.width*m.height);let i=0,v=0;for(const n of m.rle){if(v)data.fill(1,i,i+n);i+=n;v^=1}return {width:m.width,height:m.height,data}}

async function load(edits){
  const dir=await mkdtemp(join(tmpdir(),'match-eval-'))
  await cp(src,dir,{recursive:true})
  await writeFile(join(dir,'package.json'),'{"type":"module"}')
  for(const {file,from,to} of edits){
    const path=join(dir,file),text=await readFile(path,'utf8'),n=text.split(from).length-1
    if(n!==1)throw Error(`${file}: '${from}' matched ${n}× (must be exactly 1)`)
    await writeFile(path,text.replace(from,to))
  }
  const u=f=>pathToFileURL(join(dir,f)).href
  try{return {classify:await import(u('classify.js')),plan:await import(u('plan.js')),hair:await import(u('hair.js'))}}
  finally{await rm(dir,{recursive:true})}
}

export async function evaluate(variant){
  const {classify:{classify},plan:{planMatch},hair:{measureHair,browCover,BROW_HIDDEN}}=await load(variant.edits)
  return runs.map(({image,found})=>{
    const face=found.face&&{...found.face}
    const classified=classify({pose:found.pose,face})
    const plan=classified.person?planMatch(classified,{engine:'epic'}):{steps:[]}
    const mask=unrle(found.hair)
    const measure=mask&&face?measureHair(mask,face.points,found.pose?.points):null
    const cover=mask&&face?browCover(mask,face.points):null
    return {key:image.key,expected:image.expect,region:regionSet(classified,plan.steps).join('+')||'skip',single:regionClass(classified,plan.steps),
      ok:regionOk(image.expect.region,regionSet(classified,plan.steps)),band:classified.face?.band??null,
      steps:plan.steps.map(s=>s.region).join(','),head:plan.steps.find(s=>s.region==='head')?.angles??null,
      hairLength:measure?.confident?measure.length:null,browsHidden:!!cover?.some(c=>c>=BROW_HIDDEN)}
  })
}

const summary=rows=>{
  const region=rows.filter(r=>r.ok).length,single=rows.filter(r=>r.single===r.expected.region).length
  const hl=rows.filter(r=>r.expected.hairLength&&r.hairLength)
  return {region:`${region}/${rows.length}`,regionSingle:`${single}/${rows.length}`,hairLength:`${hl.filter(r=>r.hairLength===r.expected.hairLength).length}/${hl.length}`,
    hairCalls:rows.filter(r=>r.hairLength).length,browsHidden:rows.filter(r=>r.browsHidden).map(r=>r.key)}
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const base=await evaluate(variants[0])
  console.log(JSON.stringify({variant:'baseline',...summary(base)}))
  for(const v of variants.slice(1)){
    let rows
    try{rows=await evaluate(v)}catch(e){console.log(JSON.stringify({variant:v.name,error:e.message}));continue}
    const flips=rows.filter((r,i)=>JSON.stringify(r)!==JSON.stringify(base[i])).map(r=>{
      const b=base.find(x=>x.key===r.key),d={}
      for(const k of ['region','single','ok','band','steps','hairLength','browsHidden','head'])if(JSON.stringify(r[k])!==JSON.stringify(b[k]))d[k]=[b[k],r[k]]
      return [r.key,d]})
    console.log(JSON.stringify({variant:v.name,...summary(rows),flips:Object.fromEntries(flips)}))
  }
}
