// Numerical veto supplement only. Never admit a new target or select by pass B.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {isDeepStrictEqual} from 'node:util'
import {verdict} from './light-score.js'

const sha='23515d4ec67598349b2912061e060dbc9cf6c0f0'
const json=path=>JSON.parse(readFileSync(path,'utf8'))
const eligible=([a])=>a.group==='even'&&a.scores&&!a.labels.some(l=>l==='beard'||l==='handOnFace')
const supported=([a,b])=>b.scores&&isDeepStrictEqual(a.ids,b.ids)
const median=values=>{
  const s=values.sort((a,b)=>a-b)
  return s.length?(s[s.length>>1]+s[(s.length-1)>>1])/2:null
}
export function combine(original,extra,onlySupport=false){
  const base=verdict(original)
  const old=base.paired.filter(r=>r.group==='even').map(r=>r.key)
  assert.deepEqual(old,['teenboy'])
  assert.equal(base.counts.firstEven,1)
  const additions=extra.filter(eligible)
  const all=[...original.filter(([a])=>old.includes(a.key)),...additions]
  const valid=all.filter(supported)
  const support={count:valid.length,firstEven:all.length,coverage:valid.length/all.length,
    included:valid.map(([a])=>a.key),attrition:extra.map(([a,b])=>({key:a.key,A:a.group??a.skip,B:b.group??b.skip,
      admitted:!!eligible([a])&&!!supported([a,b])}))}
  if(onlySupport)return support
  const delta=metric=>median(valid.map(pair=>{
    const average=arm=>(pair[0].scores[arm][metric]+pair[1].scores[arm][metric])/2
    return average('fit')-average('display')
  }))
  const evenL=delta('light'),evenGradient=delta('gradient')
  const result=verdict([...original,...additions])
  assert.equal(result.counts.even,support.count)
  assert.equal(result.counts.firstEven,support.firstEven)
  assert.equal(result.safety.evenL,evenL)
  assert.equal(result.safety.evenGradient,evenGradient)
  for(const field of ['light','gradient','factors','interaction'])assert.deepEqual(result[field],base[field])
  for(const field of ['targets','directional','firstTargets'])assert.equal(result.counts[field],base.counts[field])
  for(const field of ['clip','chroma'])assert.equal(result.safety[field],base.safety[field])
  assert.deepEqual(result.paired.filter(x=>x.group!=='even'),base.paired.filter(x=>x.group!=='even'))
  const drift=extra.filter(pair=>pair.some(r=>r.drift)).map(([a])=>a.key)
  return {...support,evenL,evenGradient,drift,verified:true,numeric:drift.length?'STOP':result.status,
    visualCastReview:'outstanding'}
}

function main(){
  const args=process.argv.slice(2),onlySupport=args[0]==='--support-only'
  if(onlySupport)args.shift()
  assert(args.length===2||args.length===3,'[--support-only] ORIGINAL PRIMARY [RESERVE]')
  const [root,...batches]=args
  const frozen=JSON.parse(readFileSync(join(root,'verdict.txt'),'utf8').split('\nINCONCLUSIVE')[0])
  assert.equal(frozen.sha,sha)
  assert.equal(frozen.status,'INCONCLUSIVE')
  assert.equal(frozen.reason,'missing support')
  assert.deepEqual(frozen.pilotDrift,[])
  assert.deepEqual(frozen.missing,[])
  const ids=new Set(),files=new Set(),hashes=new Set()
  function pair(dir,ref,extra){
    const {key,file}=ref
    if(extra){
      assert(/^lightctl-\d+$/.test(key)&&file===key+'.jpg'&&!ref.crop&&!ref.private)
      assert(!ids.has(key)&&!files.has(file)&&!hashes.has(ref.sha256))
      assert(/^[0-9a-f]{64}$/.test(ref.sha256))
    }
    ids.add(key);files.add(file)
    const rows=['A','B'].map(mode=>{
      const row=json(join(dir,mode,key+'.json'))
      assert(row.sha===sha&&row.key===key&&row.file===file&&row.mode===mode&&row.renderer===frozen.renderer)
      assert.deepEqual(row.labels,ref.labels??[])
      assert(row.before?.mesh&&row.before.pigment&&(row.skip||row.scores))
      if(extra)assert.equal(row.source,ref.sha256)
      if(row.scores){
        assert(row.after&&row.ids.length>=3&&row.ids.includes(50)&&row.ids.includes(280)&&row.nose>=20)
        for(const arm of ['fit','display'])for(const k of ['light','gradient'])assert(Number.isFinite(row.scores[arm][k]))
      }
      if(row.after&&!isDeepStrictEqual(row.before,row.after))row.drift=true
      return row
    })
    assert.equal(rows[0].source,rows[1].source)
    hashes.add(rows[0].source)
    return rows
  }
  const original=json(new URL('../../../tests/app/fixtures/match-eval-manifest.json',import.meta.url)).images.map(r=>pair(root,r,false))
  const base=verdict(original)
  for(const k of Object.keys(base))assert.deepEqual(base[k],frozen[k])
  const extra=[]
  for(const [i,batch] of batches.entries()){
    if(i)assert(combine(original,extra,true).count<8,'Reserve not triggered')
    const manifest=json(join(batch,'tests/app/fixtures/match-eval-manifest.json'))
    assert(manifest.images.length>0&&manifest.images.length<=(i?8:16))
    for(const ref of manifest.images)extra.push(pair(batch,ref,true))
  }
  console.log(JSON.stringify(combine(original,extra,onlySupport),null,2))
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{main()}catch(e){console.error('INCONCLUSIVE:',e.message);process.exitCode=1}
}
