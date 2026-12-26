import {qualify,screen} from '../../scripts/qa/match-eval/light-source.js'
import {combine} from '../../scripts/qa/match-eval/light-controls-join.mjs'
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

test('source-only eligibility uses unrounded supported odd medians and both parity floors',()=>{
  const counts={50:[20,20],280:[21,20],151:[19,25],199:[20,20]}
  const levels={50:68,280:71,151:100,199:68}
  const read=(l={},n=20,front=true,c={})=>qualify({...counts,...c},{...levels,...l},n,front)
  assert.deepEqual(read().sites,[50,280,199])
  assert.equal(read().meanL,69)
  assert.equal(read().qualified,true)
  assert.equal(read({280:71.000001}).qualified,false)
  assert.equal(read({280:74}).reason,'directional')
  assert.equal(read({199:71}).reason,'high-key')
  assert.equal(read({199:70.999999}).qualified,true)
  assert.equal(read({},19).qualified,false)
  assert.equal(read({},20,false).qualified,false)
  assert.equal(read({},20,true,{280:[20,19],151:[25,25]}).qualified,false)
})

test('source sampling counts unique pixels, preserves retry sides and excludes hair',()=>{
  const points=Array.from({length:478},()=>({x:0,y:0,confidence:1}))
  for(const [id,x,y] of [[33,-.3,.2],[263,.3,.2],[50,-.2,0],[280,.2,0],[151,0,.3],[199,0,-.3],[10,0,.4],[152,0,-.4]])points[id]={x,y}
  const raster=(v,n=1)=>({width:200,height:200,data:new Uint8Array(40000*n).fill(v)})
  const photo=raster(100,4)
  for(let y=0;y<200;y++)photo.data.fill(120,(y*200+100)*4,(y+1)*200*4)
  const face={points,photo,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}
  const found={face,segment:raster(FACE_SKIN),hair:raster(0)}
  const a=screen(found)
  assert.equal(a.frontFit,true)
  assert.equal(a.nose,317)
  assert.deepEqual(a.coverage[50],[161,156])
  assert.ok(Math.abs(a.oddL[50]-42.3746)<.001)
  assert.equal(a.reason,'directional')
  for(const [i,j] of [[33,263],[50,280]])[points[i],points[j]]=[points[j],points[i]]
  for(let y=0;y<200;y++)photo.data.subarray(y*800,(y+1)*800).reverse()
  face.retry=photo.reverse=true
  assert.deepEqual(screen(found),a)
  found.hair.data.fill(1,0,200*80)
  assert.deepEqual(screen(found).coverage[151],[0,0])
  photo.width=photo.height=50
  const [even,odd]=screen(found).coverage[50]
  assert.ok(even+odd<=49)
})

test('append only A-even controls, count B support and veto drift even in exclusions',()=>{
  const full=fixture(),base=full.slice(0,13),extra=full.slice(13)
  for(const r of base.at(-1))r.key='teenboy'
  extra[0][1].group='bright'
  for(const pair of extra)for(const r of pair)r.scores.fit.light=6.5
  const excluded=fixture()[0]
  const joined=combine(base,[...extra,excluded])
  assert.equal(joined.count,8)
  assert.equal(joined.evenL,.5)
  assert.equal(joined.evenGradient,-3)
  assert.equal(joined.numeric,'PASS')
  excluded[1].drift=true
  assert.equal(combine(base,[...extra,excluded]).numeric,'STOP')
  extra[0][1].ids=[50,280,199]
  const short=combine(base,extra)
  assert.equal(short.firstEven,8)
  assert.equal(short.count,7)
  assert.equal(short.numeric,'INCONCLUSIVE')
  assert.equal(combine(base,extra,true).evenL,undefined)
})

import {align,replayModule,validate} from '../../scripts/qa/match-eval/light-replay.mjs'
import {schedule,scorePanels} from '../../scripts/qa/match-eval/light-blind.mjs'

test('registration maps full eye segment including retry without reflection',()=>{
  const pixels={width:200,height:100}
  const source={pixels,retry:true,points:{263:{x:-.5,y:0},33:{x:.5,y:0}}}
  const render={pixels,points:{33:{x:0,y:.25},263:{x:0,y:-.25}}}
  assert.deepEqual(align(source,render),[0,.5,-.5,0,125,0])
  assert.throws(()=>replayModule('no match'))
})

test('stills require matching controls, supported sites and a quarter L* replay bound',()=>{
  const score={sites:[{id:50,render:[25],target:[30]}]}
  const a={ids:[50],before:{mesh:'same'},scores:{display:score,fit:score,exposure:score}}
  const png='data:image/png;base64,x'
  const b={...structuredClone(a),fitCompleted:true,images:{source:png,studio:png,fit:png,exposure:png}}
  b.scores.fit.sites[0].render[0]=25.25
  validate(a,b)
  b.scores.fit.sites[0].render[0]=25.251
  assert.throws(()=>validate(a,b))
  b.scores.fit.sites[0].render[0]=25
  b.before.mesh='other'
  assert.throws(()=>validate(a,b))
})

const panelFixture=()=>schedule(Array.from({length:38},(_,i)=>({key:String(i),group:i<8?'bright':'directional'})))
test('balance method positions and change every position on six spaced repeats',()=>{
  const cards=panelFixture()
  assert.equal(cards.length,44)
  assert.equal(new Set(cards.map(r=>r.id)).size,44)
  assert.equal(new Set(cards.slice(38).map(c=>c.key)).size,6)
  for(const m of ['studio','exposure','fit'])for(const i of [0,1,2]){
    assert.ok([12,13].includes(cards.slice(0,38).filter(c=>c.order[i]===m).length))
  }
  for(const c of cards.slice(38)){
    const first=cards.find(r=>r.key===c.key)
    assert.ok(first.order.every((v,i)=>v!==c.order[i]))
    assert.ok(cards.indexOf(c)-cards.indexOf(first)>12)
  }
})

test('only original unique majority wins count, three harms stop, inconsistency blocks',()=>{
  const cards=panelFixture()
  const votes=Array.from({length:3},(_,i)=>Object.fromEntries(cards.map(c=>{
    const flag={cast:'no',implausible:'no'}
    return [c.id,{best:+c.key<20&&i<2?'ABC'[c.order.indexOf('fit')]:'tie',cue:'shadow',A:{...flag},B:{...flag},C:{...flag}}]
  })))
  const read=()=>scorePanels(cards,votes)
  assert.equal(read().wins,20)
  const winner=cards.find(c=>c.key==='0')
  winner.identical=true
  assert.equal(read().status,'STOP')
  winner.identical=false
  for(let i=0;i<3;i++){
    const c=cards[i],letter='ABC'[c.order.indexOf('fit')]
    votes[0][c.id][letter].cast='yes'
    votes[1][c.id][letter].implausible='yes'
    assert.equal(read().status,i<2?'PASS':'STOP')
  }
  for(const c of cards.slice(-3))votes[0][c.id].best='unclear'
  assert.deepEqual(read().agreement,[3,6,6])
  assert.equal(read().status,'INCONCLUSIVE')
  delete votes[0][cards[0].id]
  assert.throws(read)
})

import {comparison,describe,saveReplay} from '../../scripts/qa/match-eval/light-rejections.mjs'

test('a rejected still keeps all comparison values, blocks publication and never overwrites evidence',async t=>{
  const {mkdtemp,rm,readFile,readdir}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const dir=await mkdtemp(join(tmpdir(),'light-replay-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const arms=['studio','studioHidden','display','displayHidden','exposure','fit']
  const scores=Object.fromEntries(arms.map(k=>[k,{sites:[{id:199,target:[67],render:[61]}]}]))
  const row={key:'example',ids:[199],before:{head:'a'},coverage:{199:[161,156]},scores}
  const png='data:image/png;base64,x'
  const card={...structuredClone(row),fitCompleted:true,images:{source:png,studio:png,exposure:png,fit:png}}
  card.scores.display.sites[0].render[0]=61.5
  card.scores.fit.sites[0].render[0]=60
  await assert.rejects(saveReplay(dir,row,card),/display 199 render/)
  assert.deepEqual(await readdir(dir),['example.rejected.json'])
  const path=join(dir,'example.rejected.json'),raw=await readFile(path,'utf8')
  const rejection=JSON.parse(raw)
  assert.deepEqual(rejection.replay,card)
  assert.deepEqual(rejection.reference,row)
  assert.equal(rejection.sites.length,12)
  assert.equal(rejection.sites.find(r=>r.arm==='fit'&&r.field==='render').delta,-1)
  await assert.rejects(saveReplay(dir,row,card))
  assert.equal(await readFile(path,'utf8'),raw)
  card.scores=structuredClone(scores)
  const diagnostic=await saveReplay(dir,row,card,'replay1')
  assert.equal(diagnostic.reason,null)
  assert.equal(describe([diagnostic,rejection]).display.spread,.5)
  assert.equal((await readdir(dir)).includes('example.json'),false)
  await saveReplay(dir,row,card)
  assert.deepEqual(JSON.parse(await readFile(join(dir,'example.json'))),card)
  assert.equal(describe([comparison(row,{})]).display.spread,null)
})
