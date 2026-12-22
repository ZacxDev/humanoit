// Skin drift gate: fail a run when any face's skinRaw.dE is above that face's
// bar by more than tol. "No face worse than this PR's base" let faces drift a
// little per PR. The bar only moves down, except by a recorded hand edit, so
// drift adds up against a fixed bar instead.
//
//   node scripts/qa/match-eval/gate.mjs <runDir> --gate tests/app/fixtures/match-eval-skin-best.json --tol 0.5 \
//     [--update --sha <run sha>]
//
// Exit 0 = pass, 1 = a face is over its bar + tol, or is missing from the run,
// 2 = usage, a scoring-version mismatch, a renderer mismatch, or a refused --update.
// The bar file records the WebGL renderer its bars were measured on
// (`renderer`); a run on another renderer (meta.json) is refused, because the
// renderer alone moves a face's skinRaw.dE by more than tol. There is no
// override: re-baseline the bars on the new renderer instead (README.md).
// --update ratchets: when the run passes, every face it beats gets the run's
// value and --sha written into the bar file. It never raises a bar, and it
// refuses when --sha isn't the run's sha or the run was a sweep or dirty.
// Raising a bar is a hand edit with an entry in match-eval-skin-accepted.json
// (see README.md).
import {readFile,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {lab,labDelta,skinLab,SKIN_SITES} from './measures.js'
import {runRenderer,rendererMismatch} from './renderer.mjs'

// The code that turns a run into skinRaw.dE. best.json records it; bars
// measured by other scoring code are not comparable. It covers these
// functions' own source, not helpers they call.
export const scoringVersion=()=>createHash('sha256').update([lab,labDelta,skinLab].map(String).join('\n')+JSON.stringify(SKIN_SITES)).digest('hex').slice(0,12)

const valueOf=r=>r.dE??r.score?.skinRaw?.dE
const values=rows=>new Map(rows.filter(r=>!r.private).map(r=>[r.key,valueOf(r)]))
// Values are 2-decimal; compare the rounded excess so bar+tol is a pass on every face.
const excess=(dE,bar)=>+(dE-bar).toFixed(2)

// reference.faces: {key: {bar, sha, best, bestSha}}. rows: report rows (readRows)
// or {key, dE}. A face with no finite skinRaw.dE in the run fails: a face
// that stopped rendering is not a pass.
export function gate(reference,rows,{tol=.5}={}){
  const got=values(rows),failures=[],faces=Object.entries(reference.faces)
  for(const [key,f] of faces){
    const dE=got.get(key)
    if(!Number.isFinite(dE))failures.push({key,bar:f.bar,sha:f.sha,dE:null,missing:true})
    else if(excess(dE,f.bar)>tol)failures.push({key,bar:f.bar,sha:f.sha,dE})
  }
  return {pass:!failures.length,checked:faces.length,failures}
}

// The ratchet: a new reference with every bar the run beats lowered to the
// run's value at sha (and the historical best with it when it goes below
// that too). Bars the run doesn't beat, and faces it lacks, are unchanged.
export function update(reference,rows,sha){
  const got=values(rows),faces={},lowered=[]
  for(const [key,f] of Object.entries(reference.faces)){
    const dE=got.get(key)
    if(Number.isFinite(dE)&&dE<f.bar){
      faces[key]={...f,bar:dE,sha,...dE<f.best?{best:dE,bestSha:sha}:{}}
      lowered.push({key,from:f.bar,to:dE})
    }else faces[key]=f
  }
  return {reference:{...reference,faces},lowered}
}

// One snapshot of the bar file against the accepted record: a bar above its
// face's best needs an entry, measured on the bar file's renderer, that raised
// it to at least that bar; every entry must be a raise, with a reason and the
// renderer it was measured on, of a face that exists.
export function audit(reference,accepted){
  const problems=[]
  for(const [key,f] of Object.entries(reference.faces)){
    if(!(f.best<=f.bar))problems.push(`${key}: best ${f.best} above bar ${f.bar}`)
    else if(f.bar>f.best&&!accepted.some(a=>a.face===key&&a.to>=f.bar&&a.renderer===reference.renderer))
      problems.push(`${key}: bar ${f.bar} above best ${f.best} with no accepted entry on this renderer raising it that far`)
  }
  for(const a of accepted){
    if(!reference.faces[a.face])problems.push(`accepted ${a.face}: no such face in the bar file`)
    if(!(a.to>a.from))problems.push(`accepted ${a.face}: ${a.from} → ${a.to} is not a raise`)
    if(!a.reason?.trim()||!a.pr)problems.push(`accepted ${a.face}: needs a pr and a reason`)
    if(typeof a.renderer!=='string'||!a.renderer)problems.push(`accepted ${a.face}: needs the renderer it was measured on`)
  }
  return problems
}

// An old entry survives when some current entry still has every field it had
// with the same value: fields may be added (a renderer), none changed or dropped.
const kept=(old,now)=>now.some(a=>Object.entries(old).every(([k,v])=>JSON.stringify(a[k])===JSON.stringify(v)))

// A change to the bar file against its base: no face removed, no accepted
// entry deleted or edited, and then either
// - the same renderer: no best raised, and every bar raised over the base
//   covered by an accepted entry that is new in this change with to === bar; or
// - a renderer re-baseline (head.renderer differs from base.renderer): a
//   hand-recorded re-measure from ONE run, so head.rebaseline is a NEW record
//   (not the base's) naming that renderer, the run's sha and a reason; that sha
//   is the base commit the change lands on (baseSha, resolved by the caller);
//   and every face's bar and best are that run's value at that sha (bar ===
//   best, sha === bestSha === its sha). Bars may then move either way: the old
//   renderer's values are not comparable.
// An old entry that only gained fields is kept, and so is NOT new: it cannot
// explain a raise (else it would re-license a bar ratcheted down after it).
export function auditChange(base,head,baseAccepted,headAccepted,{baseSha=null}={}){
  const problems=[],fresh=headAccepted.filter(a=>!baseAccepted.some(b=>kept(b,[a])))
  for(const a of baseAccepted)if(!kept(a,headAccepted))problems.push(`accepted ${a.face} ${a.from} → ${a.to} removed or edited`)
  const rebase=(base.renderer??null)!==(head.renderer??null),r=head.rebaseline
  if(rebase){
    if(!r||r.renderer!==head.renderer||!/^[0-9a-f]{7}$/.test(r.sha??'')||!r.reason?.trim())
      problems.push(`renderer changed (${base.renderer??'unrecorded'} → ${head.renderer??'unrecorded'}) without a rebaseline record {renderer, sha, reason} for the new renderer`)
    else if(JSON.stringify(r)===JSON.stringify(base.rebaseline))problems.push('rebaseline record unchanged from the base: a re-baseline must record a new measurement')
    else if(!baseSha)problems.push('a re-baseline needs the base commit to check rebaseline.sha against')
    else if(!baseSha.toLowerCase().startsWith(r.sha))problems.push(`rebaseline.sha ${r.sha} is not the base commit ${baseSha.slice(0,7)}: a re-baseline is measured at the commit it lands on`)
  }
  for(const [key,b] of Object.entries(base.faces)){
    const h=head.faces[key]
    if(!h){problems.push(`${key}: removed from the bar file`);continue}
    if(rebase){
      if(r&&!(h.bar===h.best&&h.sha===r.sha&&h.bestSha===r.sha))
        problems.push(`${key}: a re-baseline sets bar = best from the one run at ${r.sha}, got bar ${h.bar}@${h.sha} best ${h.best}@${h.bestSha}`)
      continue
    }
    if(h.best>b.best)problems.push(`${key}: best raised ${b.best} → ${h.best}`)
    if(h.bar>b.bar&&!fresh.some(a=>a.face===key&&a.to===h.bar))
      problems.push(`${key}: bar raised ${b.bar} → ${h.bar} with no new accepted entry to ${h.bar}`)
  }
  return problems
}

// What made the run: meta.json (run.mjs writes it), else the report.md title
// for runs made before that.
export async function runInfo(dir){
  const meta=await readFile(join(dir,'meta.json'),'utf8').then(JSON.parse,()=>null)
  if(meta)return {label:meta.label,sha:meta.sha,dirty:meta.dirty??[],overrides:meta.overrides??[],meta:true}
  const title=await readFile(join(dir,'report.md'),'utf8').then(t=>t.match(/^# Photo match evaluation · (.+)$/m)?.[1],()=>null)
  return {label:title??null,sha:null,dirty:null,overrides:null,meta:false}
}

// --sha must name the run's commit: meta.sha, else a hex token of the label.
export function shaMatches(info,sha){
  const s=sha.toLowerCase(),same=t=>t.length>=7&&(t.startsWith(s)||s.startsWith(t))
  return info.meta?!!info.sha&&same(info.sha):!!info.label&&info.label.split(/[^0-9a-f]+/).some(same)
}

export function warnings(info){
  const w=[]
  if(!info.meta)w.push('WARNING run has no meta.json (made before run.mjs recorded it): overrides and dirty tree unknown')
  if(info.overrides?.length)w.push(`WARNING run used --overrides (a sweep, not the committed code): ${info.overrides.map(o=>o.file+" '"+o.from+"'→'"+o.to+"'").join('; ')}`)
  if(info.dirty?.length)w.push(`WARNING run was made on a dirty tree: ${info.dirty.join(', ')}`)
  return w
}

export function format({pass,checked,failures},tol){
  const lines=failures.map(({key,bar,sha,dE,missing})=>`FAIL ${key} ${bar} → ${missing?'missing from the run':dE} `+
    `(ref ${sha}${missing?'':', +'+excess(dE,bar).toFixed(2)+' > tol '+tol})`)
  lines.push(`${pass?'pass':'FAIL'}: ${checked-failures.length}/${checked} faces within tol ${tol} of their bar`)
  return lines.join('\n')
}

if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const refuse=m=>{console.error(m);process.exit(2)}
  // An unknown option (e.g. the removed --allow-renderer-mismatch) is a usage error: exit 2, not a crash.
  let parsed
  try{parsed=parseArgs({allowPositionals:true,options:{gate:{type:'string'},tol:{type:'string',default:'.5'},
    update:{type:'boolean'},sha:{type:'string'}}})}catch(e){refuse(`usage: ${e.message}`)}
  const {values:arg,positionals:[dir]}=parsed,tol=Number(arg.tol)
  if(!dir||!arg.gate||!(tol>=0)||(arg.update&&!/^[0-9a-f]{7,40}$/.test(arg.sha??'')))
    refuse('usage: gate.mjs <runDir> --gate <best.json> --tol 0.5 [--update --sha <run sha>]')
  const reference=JSON.parse(await readFile(arg.gate,'utf8'))
  if(reference.scoring!==scoringVersion())
    refuse(`scoring changed: ${arg.gate} was measured with scoring ${reference.scoring}, this code is ${scoringVersion()}. Re-measure every bar on main before gating.`)
  const mismatch=rendererMismatch(reference.renderer??null,await runRenderer(dir))
  if(mismatch)
    refuse(`refused: the bars in ${arg.gate} and this run ${mismatch.replace(/^runs were made on/,'were measured on')}. Run the eval on the bars' renderer, or re-baseline the bars (README.md).`)
  const info=await runInfo(dir)
  console.log(`run: ${info.label??'(no label: no meta.json or report.md)'}${info.sha&&info.sha!==info.label?' at '+info.sha:''}`)
  for(const w of warnings(info))console.log(w)
  const {readRows}=await import('./report.mjs')
  const rows=await readRows(dir),result=gate(reference,rows,{tol})
  console.log(format(result,tol))
  if(arg.update){
    if(!shaMatches(info,arg.sha))refuse(`--update refused: --sha ${arg.sha} is not the run's sha (run: ${info.sha??info.label})`)
    if(info.overrides?.length||info.dirty?.length)refuse('--update refused: the run used --overrides or a dirty tree')
    if(!result.pass)console.log('--update: the gate failed, no bar lowered')
    else{
      const sha=arg.sha.slice(0,7),{reference:next,lowered}=update(reference,rows,sha)
      for(const l of lowered)console.log(`lowered ${l.key} ${l.from} → ${l.to} (sha ${sha})`)
      if(lowered.length)await writeFile(arg.gate,JSON.stringify(next,null,1)+'\n')
      else console.log('no bar lowered')
    }
  }
  process.exitCode=result.pass?0:1
}
