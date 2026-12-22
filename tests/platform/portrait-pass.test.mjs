import test from 'node:test'
import assert from 'node:assert/strict'
import {plan,regressions} from '../../scripts/fit/portrait-pass.mjs'

test('ordered fits and marks are explicit. Competing modes cannot overwrite a pass',()=>{
  assert.deepEqual(plan('shape,skin,lighting,mark','2,4,5,0.7'),{
    steps:['shape','skin','lighting','mark'],mark:{x:2,y:4,radius:5,amount:.7}})
  assert.deepEqual(plan(),{steps:[]})
  for(const s of ['skin,skin','lips,lip-shape','skin,complexion','unknown','skin,','mark'])
    assert.throws(()=>plan(s))
  for(const mark of [',1,2,1','1,2,3,1,5','0,1,-1,1','2,0,3,1.1','0,NaN,2,1'])
    assert.throws(()=>plan('mark',mark))
  assert.throws(()=>plan('skin','3,4,5,1'))
})

test('expose regressions hidden by a simultaneous improvement or an opposite signed change',()=>{
  const a={delta:{chinY:7,mouthY:-1},toneDelta:{lipRedness:3,leftCheek:20}}
  const b={delta:{chinY:2,mouthY:3,noseBaseY:22},toneDelta:{lipRedness:-46,leftCheek:24}}
  assert.deepEqual(regressions(a,b),[
    {group:'delta',key:'mouthY',prior:-1,value:3},
    {group:'toneDelta',key:'lipRedness',prior:3,value:-46}
  ])
  assert.deepEqual(regressions({},b),[])
})

test('preserve marks and require an explicit shape fit for additional views',async()=>{
  const {options}=await import('../../scripts/fit/portrait-style.mjs')
  for(const key of ['skin','complexion'])
    assert.throws(()=>plan('mark,'+key,'1,1,2,1'),/after skin/)
  const parse=(...args)=>options(['a','--reference','front','--out','out',...args],'http://localhost')
  assert.throws(()=>parse('--left','side'),/shape/)
  assert.throws(()=>parse('--size','8192'),/size/)
  assert.equal(parse('--left','side','--fit','shape','--size','1280').size,1280)
})
test('motion checks exclude clean preparation steps when all final candidates fail',async()=>{
  const {motionCandidates}=await import('../../scripts/fit/portrait-pass.mjs')
  const rows=[0,0,1,3].map((flags,i)=>({role:'r'+i,motion:{flags}}))
  assert.deepEqual(motionCandidates(rows,2),[])
  assert.deepEqual(motionCandidates(rows,1),['r1'])
  assert.deepEqual(motionCandidates(rows,0),['r1'])
  assert.deepEqual(motionCandidates(rows.slice(0,1),0),['r0'])
})
