import {test} from 'node:test'
import assert from 'node:assert/strict'
import {irisFractions,irisPositions,neutralEyes,refineIris,refineSpacing,inwardError,irisMotionGuard} from '../../src/app/auto-align/iris-height.js'

function portrait(sign=1,angle=0,offset=[0,0]){
  const points=[]
  const set=(i,x,y)=>points[i]={x:sign*(x*Math.cos(angle)-y*Math.sin(angle)),
    y:x*Math.sin(angle)+y*Math.cos(angle),confidence:1}
  set(1,0,-.1)
  for(const [a,b,t,l,c,x] of [[33,133,159,145,468,-.11],[362,263,386,374,473,.11]]){
    set(a,x-.05,0);set(b,x+.05,0);set(t,x,.016);set(l,x,-.024)
    set(c,x+offset[a===33?0:1],0);set(c+1,x+.02,0);set(c+3,x-.02,0)
  }
  return {points,photo:{height:800}}
}
test('iris fraction uses the lid opening and follows roll and mirrored detection',()=>{
  for(const sign of [-1,1])for(const angle of [0,.22,-.16])
    assert(irisFractions(portrait(sign,angle)).every(x=>Math.abs(x-.4)<1e-6))
})
test('skip low resolution, missing iris, blink, off-axis and conflicting eyes',()=>{
  for(const mutate of [
    d=>d.photo.height=120,d=>delete d.points[473],d=>d.points[468].confidence=0,
    d=>d.points[159].y=-.022,d=>d.points[468].x=-.14,d=>d.points[473].y=-.008
  ]){
    const data=portrait()
    mutate(data)
    assert.equal(irisFractions(data),undefined)
  }
})
test('posed eyes cannot drive an identity correction',()=>{
  assert(neutralEyes({expression:{browOuter:.2,lookY:0}}))
  for(const expression of ['blink','smile',{blinkL:1},{lookX:-.2},{lidRelax:.5}])
    assert(!neutralEyes({expression}))
  assert(!neutralEyes({rawExpression:{'CTRL_expressions.eyeLookUpR':.2}}))
})
test('solve up and down, respect available travel and require both eyes to improve',async()=>{
  for(const sign of [-1,1]){
    const goal=[.5-sign*.08,.5-sign*.07]
    const response=d=>[.5-d/800,.5-d/800]
    const result=await refineIris(goal,[.5,.5],{lo:-100,hi:100},response)
    assert.equal(result.delta,sign*60)
    const limited=await refineIris(goal,[.5,.5],{lo:-40,hi:40},response)
    assert.equal(limited.delta,sign*20)
  }
  const bounds={lo:-100,hi:100}
  assert.equal(await refineIris([.4,.4],[.5,.5],bounds,()=>[.4,.51]),undefined)
  assert.equal(await refineIris([.4,.4],[.5,.5],bounds,()=>undefined),undefined)
  for(const pair of [[.41,.41],[.5,.39]])
    assert.equal(await refineIris([.4,.4],pair,bounds,()=>assert.fail()),undefined)
})

test('inward fractions remain signed by image side under roll and mirrored detection',()=>{
  for(const angle of [.17,0,-.16])for(const sign of [-1,1]){
    const {inward}=irisPositions(portrait(sign,angle,[.004,-.002]))
    const expected=sign<0?[.02,.04]:[.04,.02]
    assert(inward.every((x,i)=>Math.abs(x-expected[i])<1e-6))
  }
  const small=portrait()
  small.photo.height=420
  assert(irisPositions(small).height)
  assert.equal(irisPositions(small).inward,undefined)
  const angled=portrait()
  angled.points[1].x=.04
  assert.equal(irisPositions(angled).inward,undefined)
})

const sample=(inward,height=[.45,.45])=>({inward,height})
const bounds={lo:-100,hi:100}
test('require paired convergence over the source gaze and respect spacing limits',async()=>{
  const target=sample([-.02,-.02]),before=sample([.01,.02])
  const spacing=await refineSpacing(target,before,bounds,d=>sample([.01-d*.0004,.02-d*.0004]))
  assert.equal(spacing.delta,55)
  assert.deepEqual(spacing.before,inwardError(target,before))
  const limited=await refineSpacing(target,before,{hi:40},d=>sample([.01-d*.0004,.02-d*.0004]))
  assert.equal(limited.delta,20)
  const stop=()=>assert.fail()
  assert.equal(await refineSpacing(target,before,{hi:20},stop),undefined)
  for(const pair of [[.04,-.03],[.03,-.008],[.001,.001],[.10,.10],[.07,.01],undefined]){
    assert.equal(await refineSpacing(target,sample(pair),bounds,stop),undefined)
  }
  assert.equal(await refineSpacing(sample([.02,-.04]),sample([.05,-.005]),bounds,stop),undefined)
})

test('decline a weak, one-sided or vertically damaging spacing change',async()=>{
  for(const after of [undefined,sample(),sample([.03,.055]),sample([.038,.04]),sample([0,0],[.45,.47])]){
    assert.equal(await refineSpacing(sample([0,0]),sample([.04,.04]),bounds,()=>after),undefined)
  }
})

test('reject a new partial blink fold and allow fallback even with shared pose storage',async()=>{
  const anchor=new Float32Array([0,0,0,1,0,0,0,1,0])
  const head={apply(_,h){
    anchor[7]=h.fail&&h.expression.blink===.86?-1:1
    return {head:{anchor}}
  }}
  let yields=0
  const safe=irisMotionGuard({head,anchor,triangles:[0,1,2]},{},()=>yields++)
  assert.equal(await safe({fail:true}),false)
  assert.equal(await safe({}),true)
  assert(yields>10)
})
