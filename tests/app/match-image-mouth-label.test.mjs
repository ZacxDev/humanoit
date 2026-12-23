import test from 'node:test'
import assert from 'node:assert/strict'
import {chooseMouthState} from '../../src/app/match-image/mouth-state.js'

const label=(label,confidence='high')=>({label,confidence})
const profile=x=>({teeth:[x],lips:[0],cavity:[0]})
const geometry={curve:0,eye:.3}
const search=async (mouthLabel,read)=>{
  const seen=[]
  const result=await chooseMouthState({...profile(0),mouthLabel},{smile:.7,upperLip:.68,lowerLip:.1},async c=>{
    seen.push(c.name)
    return {appearance:read(c.name),geometry}
  })
  return {seen,result}
}

test('missing, invalid, weak bite and disagreeing labels never probe',async()=>{
  for(const value of [undefined,null,label('bite','low'),label('bite','medium'),label('bite','HIGH'),label('other'),
    [label('bite'),label('upper')],[label('bite'),label('bite','medium')],[label('bite'),null]]){
    const {seen,result}=await search(value,()=>profile(0))
    assert.deepEqual(seen,[])
    assert.equal(result,null)
  }
})

test('ordinary labels only compete within their family against baseline',async()=>{
  for(const family of ['closed','upper','open']){
    const {seen,result}=await search(label(family,'low'),name=>profile(name==='baseline'?1:0))
    assert.deepEqual(seen,family==='closed'?['baseline','closed']:['baseline',family,family+'-',family+'+'])
    assert.equal(result.name,family)
  }
})

test('high bite bypasses photo gate and baseline margin, chooses best contact only',async()=>{
  const {seen,result}=await search([label('bite'),label('bite')],name=>({
    ...profile(name==='baseline'?0:name==='biteL'?.2:name==='biteR'?.1:.3),
    touching:name==='biteR'?0:1
  }))
  assert.equal(seen[0],'baseline')
  assert.ok(seen.length>6&&seen.slice(1).every(n=>n.startsWith('bite')))
  assert.equal(result.name,'biteL')
  assert.equal(result.before,0)
  assert.equal(result.after,.2)
})

test('high bite never forces a noncontact pose',async()=>{
  const {result}=await search(label('bite'),name=>({...profile(name==='baseline'?1:0),touching:null}))
  assert.equal(result.kept,'baseline')
})

test('eval resolves only this row and requires agreeing complete runs',async t=>{
  const {mkdtemp,writeFile,rm}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const {loadMouthLabels}=await import('../../scripts/qa/match-eval/mouth-labels.mjs')
  const dir=await mkdtemp(join(tmpdir(),'mouth-eval-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=join(dir,'sample.json')
  const a=label('bite'),b=label('upper')
  await writeFile(file,JSON.stringify({good:{label:'bite',confidence:'high',run1:{...a,cost:2},run2:a},bad:{label:'bite',confidence:'high',run1:a,run2:b},missing:{run1:a},
    weak:[a,label('bite','low')],upper:[b,label('upper','medium')],malformed:[a],single:b}))
  const get=await loadMouthLabels(file)
  assert.deepEqual(get('good'),a)
  assert.deepEqual(get('upper'),label('upper','medium'))
  assert.deepEqual(get('single'),b)
  for(const k of ['bad','weak','missing','malformed','absent'])assert.equal(get(k),null)
  assert.equal((await loadMouthLabels())('good'),null)
})

test('bite competition includes geometry and the detected-pose variants but no upper renders',async()=>{
  const photo={...profile(0),mouthLabel:label('bite')}
  const seen=[]
  const pick=await chooseMouthState(photo,{smile:.4,upperLip:.87,lowerLip:.2},async c=>{
    seen.push(c)
    const value=c.name==='bite'?0:c.name==='biteRelease'?.05:.2
    return {appearance:{...profile(value),touching:1},geometry:c.name==='bite'?{...geometry,curve:.25}:geometry}
  })
  assert.equal(pick.name,'biteRelease')
  assert.equal(pick.after,.05)
  assert.deepEqual(pick.expression,{smile:.4,upperLip:.87,lowerLip:0})
  assert.deepEqual(seen.map(c=>c.name),['baseline','bite','bite-','bite+','biteL','biteR','biteLight','bitePose','biteBlendL','biteBlendR','biteFull0','biteFull1','biteRelease'])
  assert.deepEqual(seen.slice(8,10).map(c=>[c.expression.upperLip,c.raw.mouthLowerLipBiteL,c.raw.mouthLowerLipBiteR]),[[.45,.5,0],[.45,0,.5]])
})
