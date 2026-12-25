// Re-score saved run.mjs output with the current measures and write the
// report. With a second run of the same code, the run-to-run spread per
// measure is the noise floor (written to noise.json and the report).
//   node scripts/qa/match-eval/report.mjs <runDir> [<secondRunDir>] [--label L] [--allow-renderer-mismatch] [--allow-mode-mismatch]
// The two runs must have the same WebGL renderer (meta.json): a GPU and a
// SwiftShader run of the same code differ, and that is not render noise.
// Likewise the same fit mode (full or --pose-only, mode.mjs).
import {readFile,readdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {rowOf,aggregate,spread,markdown} from './measures.js'
import {runRenderer,rendererMismatch,FORCE_FLAG} from './renderer.mjs'
import {runPoseOnly,modeMismatch,MODE_FORCE_FLAG} from './mode.mjs'

// Labels come from the current manifest (a corrected label re-scores old
// runs); rows not in it (--extra) keep the image they were run with.
const manifest=JSON.parse(await readFile(new URL('../../../tests/app/fixtures/match-eval-manifest.json',import.meta.url),'utf8'))
const labelled=new Map(manifest.images.map(i=>[i.key,i]))
export async function readRows(dir){
  const names=(await readdir(dir)).filter(f=>f.endsWith('.json')&&!['rows.json','summary.json','noise.json','meta.json'].includes(f))
  const rows=[]
  for(const f of names){
    const r=JSON.parse(await readFile(join(dir,f),'utf8'))
    if(r.image)rows.push(rowOf({...r,image:r.image.private?r.image:labelled.get(r.image.key)??r.image}))
  }
  return rows.sort((a,b)=>a.key.localeCompare(b.key))
}

export async function writeReport(out,rows,label,noise=null){
  noise??=await readFile(join(out,'noise.json'),'utf8').then(JSON.parse,()=>null)
  const pub=rows.filter(r=>!r.private),summary=aggregate(pub)
  await writeFile(join(out,'rows.json'),JSON.stringify(rows,null,1))
  await writeFile(join(out,'summary.json'),JSON.stringify(summary,null,1))
  // The public report never contains private rows; they get their own file.
  await writeFile(join(out,'report.md'),markdown({sha:label,rows:pub,summary,noise}))
  const own=rows.filter(r=>r.private)
  if(own.length)await writeFile(join(out,'report-private.md'),markdown({sha:label+' (private rows)',rows:own,summary:aggregate(own),noise}))
  return summary
}

if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2),fi=args.indexOf(FORCE_FLAG),force=fi>=0
  if(force)args.splice(fi,1)
  const mi=args.indexOf(MODE_FORCE_FLAG),forceMode=mi>=0
  if(forceMode)args.splice(mi,1)
  const li=args.indexOf('--label')
  const label=li>=0?args.splice(li,2)[1]:args[0]
  const [dir,other]=args
  const rows=await readRows(dir)
  let noise=null
  if(other){
    const why=rendererMismatch(await runRenderer(dir),await runRenderer(other))
    if(why&&!force){console.error(`refused: ${why}. Pass ${FORCE_FLAG} to measure the spread anyway.`);process.exit(2)}
    if(why)console.error(`WARNING ${why}`)
    const mode=modeMismatch(await runPoseOnly(dir),await runPoseOnly(other))
    if(mode&&!forceMode){console.error(`refused: ${mode}. Pass ${MODE_FORCE_FLAG} to measure the spread anyway.`);process.exit(2)}
    if(mode)console.error(`WARNING ${mode}`)
    noise=spread(rows.filter(r=>!r.private),(await readRows(other)).filter(r=>!r.private))
    await writeFile(join(dir,'noise.json'),JSON.stringify(noise,null,1))
  }
  await writeReport(dir,rows,label,noise)
  console.log(join(dir,'report.md'))
}

// Only explicitly selected public records may enter a probe comparison.
export async function readParity(dir,keys){
  return Promise.all(keys.map(async key=>{
    const image=labelled.get(key)
    if(!image||image.private)throw Error('Unknown or private parity key')
    const r=JSON.parse(await readFile(join(dir,key+'.json'),'utf8'))
    if(r.image?.key!==key||r.image.private||r.error||r.errors?.length||!r.parity||!r.faceFit||
      !r.geometry?.camera?.every(Number.isFinite)||r.geometry.camera.length!==16||
      !['detectorPx','neutralMM','posedPx'].every(k=>r.geometry[k]?.outerEyes>0&&Object.values(r.geometry[k]).every(Number.isFinite))||
      !r.render?.points)
      throw Error(key+' incomplete parity row: '+(r.error||r.geometry?.error||r.errors?.join(',')||'missing measurement'))
    return r
  }))
}

// Restrict study reads to the explicitly supplied public manifest.
export async function readTint(dir,images,mode){
  return Promise.all(images.map(async image=>{
    const {key}=image
    if(image.private||!/^[\w-]+$/.test(key))throw Error('Expected public tint key')
    const r=JSON.parse(await readFile(join(dir,key+'.json'),'utf8'))
    if(r.image?.key!==key||r.image.private||r.error||r.errors?.length||!r.faceFit||
      r.tint?.mode!==mode||!r.tint.mesh||!r.tint.controls||r.tint.trials?.length!==3||
      !r.render?.points||!r.found?.face?.points)
      throw Error(key+' incomplete tint row: '+(r.error||r.errors?.join(',')||'missing measurement'))
    return r
  }))
}
