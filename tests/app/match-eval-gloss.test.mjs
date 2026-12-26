import {test} from 'node:test'
import assert from 'node:assert/strict'
import {support,unique,agreement} from '../../scripts/qa/match-eval/gloss.js'
test('source size uses the mouth normal, not image axes',()=>{
  const face={photo:{height:1000},points:{}}
  for(const [i,x,y] of [[61,0,0],[291,.048,.064],[0,0,0],[13,0,0],[14,0,0],[17,.0064,-.0048]])
    face.points[i]={x,y,confidence:1}
  const r=support(face,true,[])
  assert.equal(r.width,80)
  assert.equal(r.thickness,8)
  assert.equal(r.skip,undefined)
  face.points[17].x=.006
  assert.equal(support(face,true,[]).skip,'thickness')
  assert.equal(support(face,true,['beard']).skip,'excluded label')
  assert.equal(support(face,false,[]).skip,'no front')
})
test('one eligible view per file with face-crop priority',()=>{
  const a={file:'a',key:'a'},b={...a,key:'a-face'}
  assert.deepEqual(unique([a,b]),[b])
  assert.deepEqual(unique([a,{...b,skip:'width'}]),[a])
})
test('missing support stops before any automatic inference',()=>{
  const rows=Array.from({length:12},(_,i)=>i<6?{label:'glossy',proxy:51}:{label:'matte',proxy:50})
  assert.equal(agreement(rows).status,'CHECK MATCH SUPPORT')
  rows[0].proxy=50
  rows[1].proxy=50
  rows[2].proxy=50
  assert.equal(agreement(rows).status,'STOP')
  rows[2].proxy=null
  assert.equal(agreement(rows).status,'INCONCLUSIVE')
})

test('three source readers must agree by majority, with no tie breaker',async()=>{
  const {majority}=await import('../../scripts/qa/match-eval/gloss.js')
  assert.equal(majority(['glossy','matte','glossy']),'glossy')
  assert.equal(majority(['glossy','matte','unclear']),'unclear')
  assert.throws(()=>majority(['matte','matte']))
})
