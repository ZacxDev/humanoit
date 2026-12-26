import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {distance} from './contour.js'

const [a,b,pilot]=process.argv.slice(2)
const manifest=JSON.parse(readFileSync('tests/app/fixtures/match-eval-manifest.json')).images
const read=(path,key)=>JSON.parse(readFileSync(join(path,key+'.json')))
const median=list=>{
  const s=list.slice().sort((x,y)=>x-y),i=s.length>>1
  return s.length?(s[i]+s[(s.length-1)>>1])/2:null
}
const relevant=r=>r.weights?.angle==='Front'&&r.weights.smile>=.4&&
  !r.labels.some(k=>['beard','mask','handOnFace','hairOverFace'].includes(k))
// Same committed state digests as the parity harness. Report discrepancies
// against the uninstrumented pilot separately from between-fit instability.
if(pilot){
  const names=readdirSync(pilot).filter(f=>f.endsWith('.json'))
  if(!names.length)throw Error('Empty control run')
  for(const name of names){
    const key=name.slice(0,-5),base=read(pilot,key)
    for(const dir of [a,b]){
      const fit=read(dir,key)
      if(base.mode!=='control'||base.sha!==fit.sha||base.renderer!==fit.renderer)throw Error('Invalid pilot '+key)
      const changed=Object.keys(base.controls).filter(k=>base.controls[k]!==fit.controls[k])
      console.log('pilot',key,dir,changed.length?changed:'identical')
    }
  }
}
const byFile=new Map()
let changes=0,cross=0
function metrics(row){
  const s=row.stages
  if(!s)return
  const error=(stage,k='detector')=>distance(s[stage][k],k==='dense'?row.photoDense:row.photo)
  const values=[distance(s.first.mesh,s.pullLift.mesh),error('hidden'),error('oracle'),error('control'),
    error('hidden','mesh'),error('oracle','mesh'),distance(s.first.mesh,row.identical)]
  if(values.some(v=>v===null))return
  const [move,start,end,control,pre,post,duplicate]=values
  const edge=stage=>{
    const errors=s[stage].edgeMM.filter((v,i)=>row.weights.outline[i].weight===0)
    return errors.length?errors.reduce((sum,e)=>sum+Math.abs(e),0)/errors.length:null
  }
  return {move,start,gain:start-end,beyondControl:control-end,meshGain:pre-post,duplicate,
    edgeGainMM:edge('hidden')-edge('oracle'),hairMesh:distance(s.hidden.mesh,s.visible.mesh),
    hairDetector:distance(s.hidden.detector,s.visible.detector)}
}
for(const {key,file} of manifest){
  const x=read(a,key),y=b?read(b,key):x
  if(b&&(x.mode!=='study'||y.mode!=='study'||x.sha!==y.sha||x.renderer!==y.renderer))throw Error('Incompatible pair '+key)
  if(!b&&x.mode!=='source')throw Error('Supply two study runs')
  if(b&&[x,y].some(r=>r.stages&&!r.unchanged))throw Error('State drift within '+key)
  if(b&&JSON.stringify(x.controls)!==JSON.stringify(y.controls))changes++
  if(relevant(x)!==relevant(y))cross++
  if(!relevant(x)||!relevant(y))continue
  const quiet=[x,y].every(r=>r.weights.silent>=.4)
  if(!byFile.has(file)||key.endsWith('-face'))byFile.set(file,{key,x,y,quiet})
}
const people=[...byFile.values()],silent=people.filter(p=>p.quiet)
console.log('manifest',manifest.length,'front smiles',people.length,'silenced',silent.length,'threshold crossings',cross)
console.log('silenced keys',silent.map(p=>p.key).join(','))
if(!b){
  console.log('SOURCE ONLY. Face-step eligibility and the reachability verdict require full fits.')
  process.exit(0)
}
const rows=[]
for(const {key,x,y} of silent){
  const p=metrics(x),q=metrics(y)
  if(!p||!q){console.log('missing',key);continue}
  const r={key,noise:distance(x.stages.first.mesh,y.stages.first.mesh),drift:Math.abs(p.start-q.start)}
  for(const k of Object.keys(p))r[k]=p[k]==null||q[k]==null?null:(p[k]+q[k])/2
  rows.push(r)
}
console.table(rows)
const n=rows.length,med=k=>median(rows.map(r=>r[k]))
const meshFloor=Math.max(.25,2*med('noise')),gainFloor=Math.max(.25,2*med('drift'))
const moving=rows.filter(r=>r.move>meshFloor).length,wins=rows.filter(r=>r.gain>0).length
const enough=people.length>=10&&silent.length>=6&&n>=6&&n>=.8*silent.length
const silenced=silent.length>=people.length/2
const moves=moving>=2*n/3&&med('move')>meshFloor
const improves=wins>=2*n/3&&med('gain')>=.25&&med('gain')>2*med('drift')&&med('meshGain')>0&&med('beyondControl')>0
console.log({changes,n,meshFloor,gainFloor,moving,wins,medians:Object.fromEntries(['noise','drift','duplicate','move','gain','meshGain','beyondControl'].map(k=>[k,med(k)])),enough,silenced,moves,improves})
console.log(!enough?'INCONCLUSIVE · STOP':silenced&&moves&&improves?'PROCEED':'STOP')
