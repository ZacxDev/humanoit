import {test} from 'node:test'
import assert from 'node:assert/strict'
import {group,score,verdict,support,measure} from '../../scripts/qa/match-eval/light-score.js'
import {FACE_SKIN} from '../../src/app/match-image/views.js'

test('signed cheek gradient, plane error and site strata',()=>{
  const sites=[50,280,151].map((id,i)=>({id,target:[i?62:68,2,1],render:[i?64:64,5,5]}))
  const s=score(sites,.1)
  assert.equal(s.bias,0)
  assert.equal(s.light,8/3)
  assert.equal(s.gradient,6)
  assert.equal(s.chroma,5)
  assert.equal(group(sites),'directional')
  sites[0].target[0]=65
  assert.equal(group(sites),'even')
  for(const site of sites)site.target[0]=70
  assert.equal(group(sites),'bright')
})

test('one support intersection across both hair states, distinct fit and test samples',()=>{
  const points={}
  for(const [i,x,y] of [[33,-.3,.2],[263,.3,.2],[50,-.2,0],[280,.2,0],[151,0,.3],[199,0,-.3],[1,0,0]])points[i]={x,y}
  const raster=(v,n=1)=>({width:200,height:200,data:new Uint8Array(40000*n).fill(v)})
  const render={points,pixels:raster(100,4),skin:raster(255),hair:raster(0)}
  const photo={...render,skin:raster(FACE_SKIN)}
  const hidden={...render,skin:raster(255)}
  const grid=support(photo,render,hidden)
  assert.equal(grid.ok,true)
  assert.deepEqual(grid.coverage[50],[161,156])
  const [fit,check]=grid.sites[0].halves
  assert.ok(!fit.indices.some(i=>check.indices.includes(i)))
  assert.equal(measure(grid,render.pixels,1).light,0)
  hidden.skin.data.fill(0,200*24,200*56)
  assert.deepEqual(support(photo,render,hidden).ids,[50,280,199])
  render.hair.data.fill(1,200*80,200*120)
  assert.equal(support(photo,render,hidden).ok,false)
})

function fixture(){
  return Array.from({length:20},(_,i)=>{
    const row={file:String(i),key:String(i),labels:[],ids:[50,280,151],group:i<6?'directional':i<12?'bright':'even',scores:{}}
    for(const name of ['studio','studioHidden','displayHidden','display','exposure','fit']){
      const light=name==='fit'?3:name==='exposure'?4:name==='studio'?9:6
      row.scores[name]={light,bias:-light,gradient:light,chroma:1,clip:0}
    }
    return [row,structuredClone(row)]
  })
}
test('paired gain must beat repeat noise and exposure; avoid counting duplicate files',()=>{
  const rows=fixture()
  const r=verdict(rows)
  assert.equal(r.status,'PASS')
  assert.equal(r.factors.pipeline.explanatory,true)
  for(const [,b] of rows)b.scores.exposure.light=5
  assert.equal(verdict(rows).status,'STOP')
  const same=fixture()
  for(const pair of same)for(const r of pair)r.scores.fit=r.scores.exposure
  assert.equal(verdict(same).status,'STOP')
  assert.equal(verdict([...same.slice(1),same[1]]).status,'INCONCLUSIVE')
})
test('missing coverage, geometry drift, clipping, chroma and controls are vetoes',()=>{
  const rows=fixture()
  rows[0][1].ids=[50,280,199]
  assert.equal(verdict(rows).status,'INCONCLUSIVE')
  rows[0][0].drift=true
  assert.equal(verdict(rows).status,'STOP')
  for(const [key,value] of [['clip',.01],['chroma',1.51],['light',6.51]]){
    const batch=fixture()
    for(const pair of batch.slice(key==='light'?12:0))for(const r of pair)r.scores.fit[key]=value
    assert.equal(verdict(batch).status,'STOP')
  }
})

test('resume rejects incompatible rows, never replaces a published row, and retries only page timeouts',async t=>{
  const {mkdtemp,rm,readFile}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const {complete,publish,openWithRetry}=await import('../../scripts/qa/match-eval/light-resume.mjs')
  const dir=await mkdtemp(join(tmpdir(),'light-study-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const path=join(dir,'x.json'),pins={key:'x',mode:'A',sha:'test',source:'digest'}
  assert.equal(await complete(path,pins),false)
  const row={...pins,before:{mesh:'a',pigment:'b'},skip:'no front fit'}
  await publish(path,row)
  assert.equal(await complete(path,pins),true)
  await assert.rejects(complete(path,{...pins,mode:'B'}),/Incompatible/)
  await assert.rejects(publish(path,{}),{code:'EEXIST'})
  assert.deepEqual(JSON.parse(await readFile(path)),row)
  let n=0
  const timeout=Object.assign(Error('timeout'),{name:'TimeoutError'})
  assert.equal(await openWithRetry(()=>{if(++n<3)throw timeout;return n}),3)
  n=0
  await assert.rejects(openWithRetry(()=>{n++;throw timeout}),/timeout/)
  assert.equal(n,3)
  await assert.rejects(openWithRetry(()=>{n++;throw Error('GPU')}),/GPU/)
  assert.equal(n,4)
})
