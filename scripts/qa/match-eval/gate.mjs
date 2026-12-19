// Skin drift gate: fail a run when any face's skinRaw.dE is above that face's
// bar by more than tol. "No face worse than this PR's base" let faces drift a
// little per PR. The bar only moves down, except by a recorded hand edit, so
// drift adds up against a fixed bar instead.
//
//   node scripts/qa/match-eval/gate.mjs <runDir> --gate tests/app/fixtures/match-eval-skin-best.json --tol 0.5 \
//     [--update --sha <run sha>]
//
// Exit 0 = pass, 1 = a face is over its bar + tol, or is missing from the run, 2 = usage.
// --update ratchets: every face the run beats gets the run's value and --sha
// written into the bar file. It never raises a bar. Raising one is a hand edit
// with an entry in match-eval-skin-accepted.json (see README.md).
import {readFile,writeFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'

const valueOf=r=>r.dE??r.score?.skinRaw?.dE
const values=rows=>new Map(rows.filter(r=>!r.private).map(r=>[r.key,valueOf(r)]))

// reference.faces: {key: {bar, sha, best, bestSha}}. rows: report rows (readRows)
// or {key, dE}. A face with no finite skinRaw.dE in the run fails: a face
// that stopped rendering is not a pass.
export function gate(reference,rows,{tol=.5}={}){
  const got=values(rows),failures=[],faces=Object.entries(reference.faces)
  for(const [key,f] of faces){
    const dE=got.get(key)
    if(!Number.isFinite(dE))failures.push({key,bar:f.bar,sha:f.sha,dE:null,missing:true})
    else if(dE>f.bar+tol)failures.push({key,bar:f.bar,sha:f.sha,dE})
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

// Consistency of the bar file with the accepted-regressions record: a bar
// above its face's best needs an entry that raised it to at least that bar,
// and every entry must be a raise, with a reason, of a face that exists.
export function audit(reference,accepted){
  const problems=[]
  for(const [key,f] of Object.entries(reference.faces)){
    if(!(f.best<=f.bar))problems.push(`${key}: best ${f.best} above bar ${f.bar}`)
    else if(f.bar>f.best&&!accepted.some(a=>a.face===key&&a.to>=f.bar))
      problems.push(`${key}: bar ${f.bar} above best ${f.best} with no accepted entry raising it that far`)
  }
  for(const a of accepted){
    if(!reference.faces[a.face])problems.push(`accepted ${a.face}: no such face in the bar file`)
    if(!(a.to>a.from))problems.push(`accepted ${a.face}: ${a.from} → ${a.to} is not a raise`)
    if(!a.reason?.trim()||!a.pr)problems.push(`accepted ${a.face}: needs a pr and a reason`)
  }
  return problems
}

export function format({pass,checked,failures},tol){
  const lines=failures.map(({key,bar,sha,dE,missing})=>`FAIL ${key} ${bar} → ${missing?'missing from the run':dE} `+
    `(ref ${sha}${missing?'':', +'+(dE-bar).toFixed(2)+' > tol '+tol})`)
  lines.push(`${pass?'pass':'FAIL'}: ${checked-failures.length}/${checked} faces within tol ${tol} of their bar`)
  return lines.join('\n')
}

if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const {values:arg,positionals:[dir]}=parseArgs({allowPositionals:true,options:{gate:{type:'string'},tol:{type:'string',default:'.5'},
    update:{type:'boolean'},sha:{type:'string'}}})
  const tol=Number(arg.tol)
  if(!dir||!arg.gate||!(tol>=0)||(arg.update&&!/^[0-9a-f]{7,40}$/.test(arg.sha??''))){
    console.error('usage: gate.mjs <runDir> --gate <best.json> --tol 0.5 [--update --sha <run sha>]');process.exit(2)}
  const reference=JSON.parse(await readFile(arg.gate,'utf8'))
  const {readRows}=await import('./report.mjs')
  const rows=await readRows(dir),result=gate(reference,rows,{tol})
  console.log(format(result,tol))
  if(arg.update){
    const {reference:next,lowered}=update(reference,rows,arg.sha.slice(0,7))
    for(const l of lowered)console.log(`lowered ${l.key} ${l.from} → ${l.to} (sha ${arg.sha.slice(0,7)})`)
    if(lowered.length)await writeFile(arg.gate,JSON.stringify(next,null,1)+'\n')
    else console.log('no bar lowered')
  }
  process.exitCode=result.pass?0:1
}
