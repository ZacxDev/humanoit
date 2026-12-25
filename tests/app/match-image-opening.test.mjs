import test from 'node:test'
import assert from 'node:assert/strict'
import {searchOpening,openingHead,score,photoBand} from '../../scripts/qa/match-eval/opening.js'

const head={values:{mouthWidth:7},expression:{smile:.7,upperLip:.2},rawExpression:{mouthCornerUpR:.4}}
const row=(gap,span,share=.5)=>({width:.61,corners:{L:.1,R:.08},gaps:Array(7).fill(gap),
  teeth:{all:{span,centroid:span?share-.5:null,leftFraction:span?share:null},lower:{pixels:0}}})
const target=(gap,span,share)=>({...row(gap,span,share),band:row(gap,span,share).teeth.all})
test('separate raises preserve smile and lift, no bite or width edits',()=>{
  const h=openingHead(head,[.3,.1,.2,.05,.08])
  assert.deepEqual(h.expression,{smile:.7,lowerLip:.2,stretch:.05,jawOpen:.08})
  assert.deepEqual(h.rawExpression,{mouthCornerUpR:.4,mouthUpperLipRaiseL:.3,mouthUpperLipRaiseR:.1})
  assert.equal(h.values.mouthWidth,7)
})
test('bidirectional search opens or closes and retains an exact original',async()=>{
  for(const g of [0,.1,.24]){
    const result=await searchOpening(head,target(g,g*2),async h=>{
      const a=h.rawExpression.mouthUpperLipRaiseL??h.expression.upperLip??0
      return row(a/2,a)
    })
    if(g===.1)assert.equal(result.changed,false)
    else assert.ok(Math.abs(result.final.gaps[3]-g)<.1)
  }
})

test('width, corners and support are rechecked on a fresh final render',async()=>{
  for(const bad of [null,{...row(.1,.2),width:.616},{...row(.1,.2),corners:{L:.111,R:.08}}]){
    let rechecks=0
    const result=await searchOpening(head,target(.1,.2),async(h,name)=>{
      if(name==='Current')return row(.22,.6)
      if(name==='Recheck'){rechecks++;return bad}
      return row(.1,.2)
    })
    assert.equal(rechecks,1)
    assert.equal(result.reason,'failed recheck')
    assert.equal(result.final,result.original)
  }
})

test('mixed evidence, tiny gains and missing gaps cannot force an edit',async()=>{
  for(const t of [target(.1,.2),{...target(0,0),uncertain:true},{...target(.1,.2),gaps:[null,0,0,0,0,0,0]}]){
    const result=await searchOpening(head,t,async(h,name)=>name==='Current'?row(.101,.2):row(.1,.2))
    assert.equal(result.changed,false)
  }
})

test('open control with lower crowns never trades them for a better gap',async()=>{
  const r=row(.2,.4);r.teeth.lower.pixels=20
  const result=await searchOpening(head,{...target(.3,.4),open:true,lower:true},
    async(h,name)=>name==='Current'?r:row(.3,.4))
  assert.equal(result.changed,false)
})

test('teeth and upper raises commute with mirror reversal',async()=>{
  const map=new Uint8Array(40*40)
  map.fill(7,22,30)
  const left=photoBand(map,40,[0,0],[40,0]),right=photoBand(map,40,[40,0],[0,0])
  assert.equal(left.leftFraction,1)
  assert.equal(right.leftFraction,0)
  assert.ok(Math.abs(left.centroid+right.centroid)<1e-9)
  assert.ok(Math.abs(left.span-.2)<1e-9)
  assert.equal(photoBand(map,40,[0,0],[29,0]),null)
  for(const side of [0,1]){
    const result=await searchOpening(head,target(.1,.2,side),async h=>{
      const l=h.rawExpression.mouthUpperLipRaiseL??.2,r=h.rawExpression.mouthUpperLipRaiseR??.2
      return row(.1,.2,l+r?l/(l+r):.5)
    })
    assert.deepEqual(result.pose.slice(0,2),side?[.2,0]:[0,.2])
  }
})

test('a full profile and corners contribute independently to loss',()=>{
  const t=target(.1,.2),r=row(.1,.2)
  r.gaps[0]=.17
  r.corners.L=.12
  assert.ok(Math.abs(score(t,r).total-.02)<1e-10)
})

test('off-grid secant refinement uses a measured pose and is bounded',async()=>{
  let count=0
  const winner=await searchOpening(head,target(.155,.31),async h=>{
    count++
    const a=h.rawExpression.mouthUpperLipRaiseL??h.expression.upperLip
    return row(a/2,a)
  })
  assert.equal(winner.pose[0],.31)
  assert.equal(winner.final.gaps[3],.155)
  assert.ok(count<=32)
})

test('preview abstains on a near-sealed source despite a tooth parse or an already open current',async()=>{
  for(const [source,current] of [[.02,0],[.1,.09],[.1,.2]]){
    let reads=0
    const result=await searchOpening(head,target(source,.5),async()=>{
      reads++
      return row(current,0)
    },{preview:true})
    assert.equal(result.changed,false)
    assert.equal(reads,1)
  }
})

test('preview protects both lower area and extent, including a few baseline pixels and recheck',async()=>{
  const read=(g,n,w)=>({...row(g,.4),teeth:{...row(g,.4).teeth,lower:{pixels:n,span:w}}})
  for(const [n,w,ok] of [[4,.1,true],[5,.1,false],[4,.11,false],[881,.59,false]]){
    for(const recheck of [false,true]){
      const result=await searchOpening(head,target(.20,.4),async(h,name)=>{
        if(name==='Current')return read(.10,4,.10)
        return recheck&&name==='Trial'?read(.20,4,.1):read(.20,n,w)
      },{preview:true})
      assert.equal(result.changed,ok)
    }
  }
})

test('preview requires a positive opening and never introduces lower crowns',async()=>{
  const make=(g,n)=>({...row(g,.4),teeth:{...row(g,.4).teeth,lower:{pixels:n,span:n?.01:0}}})
  for(const [g,n,expected] of [[.12,0,true],[.12,1,false],[.1,0,false]]){
    const result=await searchOpening(head,target(.12,.4),async(h,name)=>{
      if(name==='Current')return {...make(.1,0),width:.62}
      return make(g,n)
    },{preview:true})
    assert.equal(result.changed,expected)
  }
})

test('legacy auto retains its historical positive-pixel behaviour for reproducibility',async()=>{
  const sample=(g,n,w)=>({...row(g,.4),teeth:{...row(g,.4).teeth,lower:{pixels:n,span:w}}})
  const result=await searchOpening(head,target(.2,.4),async(h,name)=>name==='Current'?sample(.1,1,.01):sample(.2,500,.6))
  assert.equal(result.changed,true)
})

test('the shipped search always uses the preview guards, even without eval options',async()=>{
  const {searchOpening}=await import('../../src/app/match-image/opening.js')
  let calls=0
  const result=await searchOpening(head,target(.01,.4),async()=>{calls++;return row(.005,0)})
  assert.equal(calls,1)
  assert.equal(result.changed,false)
})

test('picker starts at a joint positive step, retaining fine corrections when coarse trials plateau',async()=>{
  const {searchOpening}=await import('../../src/app/match-image/opening.js')
  const calls=[]
  const answer=await searchOpening({...head,expression:{upperLip:.4,lowerLip:.2}},target(.2,.5),async(h,name)=>{
    const {mouthUpperLipRaiseL:l,mouthUpperLipRaiseR:r}=h.rawExpression
    calls.push([name,l,r])
    const result=row(l===.48&&r===.4?.2:.1,.5)
    result.teeth.lower.span=0
    return result
  })
  assert.deepEqual(calls[1],['Trial',.6,.6])
  assert.deepEqual(answer.pose,[.48,.4,.2,0,0])
  assert.deepEqual(calls.at(-1),['Recheck',.48,.4])
})
