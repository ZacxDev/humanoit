// Skin drift gate: fail a run when any reference face's skinRaw.dE is worse
// than that face's best on main by more than tol. "No face worse than this
// PR's base" lets a face drift a little per PR; the reference is the best
// main has measured, so the drift adds up against a fixed bar.
//
//   node scripts/qa/match-eval/gate.mjs <runDir> --gate tests/app/fixtures/match-eval-skin-best.json --tol 0.5 \
//     [--accepted tests/app/fixtures/match-eval-skin-accepted.json]
//
// Exit 0 = pass, 1 = a face regressed or is missing from the run, 2 = usage.
// --accepted defaults to match-eval-skin-accepted.json beside the reference
// (none there = no accepted entries). An accepted entry {face,from,to,pr,sha,
// reason} moves that face's bar from `from` to `to`. It applies only while
// `from` is the face's current bar (entries chain in file order), so an entry
// left behind after the reference moved is reported as stale and ignored:
// the bar never silently loosens.
import {readFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'

// Per face: {dE, sha, pr?} after applying the accepted entries in order.
export function bars(reference,accepted=[]){
  const out=new Map(Object.entries(reference.faces).map(([k,v])=>[k,{dE:v.dE,sha:v.sha}])),stale=[]
  for(const a of accepted){
    const cur=out.get(a.face)
    if(!cur||cur.dE!==a.from){stale.push(a);continue}
    out.set(a.face,{dE:a.to,sha:a.sha,pr:a.pr})
  }
  return {bars:out,stale}
}

// rows: report rows (readRows) or {key, dE}. A reference face with no
// finite skinRaw.dE in the run fails: a face that stopped rendering is not
// a pass.
export function gate(reference,rows,{tol=.5,accepted=[]}={}){
  const got=new Map(rows.filter(r=>!r.private).map(r=>[r.key,r.dE??r.score?.skinRaw?.dE]))
  const {bars:b,stale}=bars(reference,accepted),failures=[]
  for(const [key,bar] of b){
    const dE=got.get(key)
    if(!Number.isFinite(dE))failures.push({key,bar,dE:null,missing:true})
    else if(dE>bar.dE+tol)failures.push({key,bar,dE})
  }
  return {pass:!failures.length,checked:b.size,failures,stale}
}

export function format({pass,checked,failures,stale},tol){
  const lines=failures.map(({key,bar,dE,missing})=>`FAIL ${key} ${bar.dE} → ${missing?'missing from the run':dE} `+
    `(ref ${bar.sha}${bar.pr?', accepted in PR '+bar.pr:''}${missing?'':', +'+(dE-bar.dE).toFixed(2)+' > tol '+tol})`)
  for(const a of stale)lines.push(`stale accepted entry ignored: ${a.face} ${a.from} → ${a.to} (PR ${a.pr}) does not start at the face's current bar`)
  lines.push(`${pass?'pass':'FAIL'}: ${checked-failures.length}/${checked} faces within tol ${tol} of their best on main`)
  return lines.join('\n')
}

if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const {values:arg,positionals:[dir]}=parseArgs({allowPositionals:true,options:{gate:{type:'string'},tol:{type:'string',default:'.5'},accepted:{type:'string'}}})
  const tol=Number(arg.tol)
  if(!dir||!arg.gate||!(tol>=0)){console.error('usage: gate.mjs <runDir> --gate <reference.json> --tol 0.5 [--accepted <file>]');process.exit(2)}
  const reference=JSON.parse(await readFile(arg.gate,'utf8'))
  const acceptedFile=arg.accepted??join(dirname(arg.gate),'match-eval-skin-accepted.json')
  const accepted=await readFile(acceptedFile,'utf8').then(t=>JSON.parse(t).accepted,
    e=>{if(arg.accepted||e.code!=='ENOENT')throw e;return []})
  const {readRows}=await import('./report.mjs')
  const result=gate(reference,await readRows(dir),{tol,accepted})
  console.log(format(result,tol))
  process.exitCode=result.pass?0:1
}
