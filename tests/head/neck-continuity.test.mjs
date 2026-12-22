import test from 'node:test'
import assert from 'node:assert/strict'
import {rig,read} from '../../scripts/qa/shape.mjs'
import {referenceFitDocument} from '../../src/app/precision-reference.js'
import {stateFor} from '../../src/app/runtime.js'
import {calculate,faceSettings} from '../../src/app/models.js'
import {folded} from '../../src/precision/solve/fit.js'

const body=await rig()
await body.enableHead({bytes:await read('public/head/model-v1.bin')})
const {triangles,anchor}=body,neck=[]
for(let i=0;i<triangles.length;i+=3){
 const f=triangles.subarray(i,i+3)
 if(f.every(id=>anchor[3*id+1]<1.51&&anchor[3*id+1]>1.35&&Math.abs(anchor[3*id])<.14))neck.push(...f)
}
for(const pose of ['asianFitted','asianReference','relaxed','a'])test('Neck stays joined on '+pose,()=>{
 const s=stateFor('asian','epic')
 s.pose=pose
 const initial=calculate(body,s),rest=initial.restPositions.slice(),posed=initial.positions.slice()
 s.head={...faceSettings('lena',s.head),neckInfluence:0}
 const result=calculate(body,s)
 assert.deepEqual(result.restJoints,initial.restJoints)
 assert.deepEqual(result.raw,initial.raw)
 assert.equal(folded(neck,rest,result.restPositions),false)
 assert.equal(folded(neck,posed,result.positions),false)
 let drift=0
 for(let i=0;i<rest.length;i+=3){
   // Below the jaw, sample the lower neck, the nape and both shoulders.
   if(anchor[i+1]>1.431&&(anchor[i+1]>1.465||anchor[i+2]>.012))continue
   for(let k=0;k<3;k++)drift=Math.max(drift,Math.abs(rest[i+k]-result.restPositions[i+k]))
 }
 assert.ok(drift<.00001,'Neck drift in mm '+drift*1000)
})

test('face neck fit moves the skull rigidly and fades along the nape before reaching the upper back',()=>{
  const s=stateFor('asian','epic')
  const initial=calculate(body,s).restPositions.slice()
  for(const fit of [{length:-25,width:-12},{length:-32,width:-18},{length:20,width:18}]){
    s.head.neckFit=fit
    const after=calculate(body,s).restPositions
    let count=0
    for(let i=0;i<anchor.length;i+=3){
      const x=Math.abs(anchor[i]),y=anchor[i+1],z=anchor[i+2]
      if(y>1.57&&x<.10){
        assert.ok(Math.abs(after[i+1]-initial[i+1]-fit.length*.001)<1e-5)
        assert.ok(Math.abs(after[i]-initial[i])<1e-5)
        count++
      }
      if(y<1.4&&z<-.052||x>.15)for(let k=i;k<i+3;k++)assert.ok(Math.abs(after[k]-initial[k])<1e-5)
    }
    assert.ok(count>100)
    assert.equal(folded(neck,initial,after),false)
    // Bound the change in neighbouring surface directions across the back.
    for(let j=0;j<neck.length;j+=3){
      const i=3*neck[j],k=3*neck[j+1]
      if(anchor[i+2]>-.045||anchor[i+1]>1.51)continue
      const length=Math.hypot(...[0,1,2].map(c=>initial[i+c]-initial[k+c]))
      const shift=Math.abs(after[i+1]-initial[i+1]-after[k+1]+initial[k+1])
      assert.ok(shift<.55*length+1e-5,'abrupt change at the base of the neck')
    }
  }
  delete s.head.neckFit
  assert.deepEqual(calculate(body,s).restPositions,initial)
})

test('surface fitting starts on the edited body and applies the current face exactly once',()=>{
  const s=stateFor('asian','epic')
  s.head.values.cheekVolume=21
  s.head.expression={smile:.24}
  s.head.smoothing={cheeks:42}
  s.head.precision={version:1,strength:1,points:{5111:[.2,.15,.1,12]}}
  for(const neckFit of [undefined,{length:-25,width:-12},{length:16,width:8}]){
    s.head.neckFit=neckFit
    const model=calculate(body,s),baseline=model.restBodyPositions.slice()
    const doc=referenceFitDocument({s,model})
    assert.notEqual(doc.restPositions.buffer,model.restBodyPositions.buffer)
    assert.deepEqual(doc.restPositions,baseline)
    // The worker assembles from positions alone. Exercise another trial
    // and make sure it cannot affect the next evaluation or the editor.
    const pose=()=>body.head.apply({positions:doc.restPositions},doc.head).positions
    assert.deepEqual(pose(),model.restPositions)
    doc.head.values.cheekVolume=50
    assert.notDeepEqual(pose(),model.restPositions)
    doc.head.values.cheekVolume=21
    assert.deepEqual(pose(),model.restPositions)
    assert.deepEqual(doc.restPositions,baseline)
    assert.deepEqual(model.restBodyPositions,baseline)
    assert.notEqual(doc.head.values,s.head.values)
  }
})

test('a file evaluator without a pre-face buffer restores its shared arrays after the snapshot',()=>{
  const s=stateFor('asian','epic'),positions=new Float32Array([1,2,3])
  const ctx={s,model:{},fitIdentity(follow,state){
    assert.equal(state.head,null)
    assert.equal(follow,false)
    return {restPositions:positions}
  },draw(){positions.fill(0)}}
  const doc=referenceFitDocument(ctx)
  assert.deepEqual([...doc.restPositions],[1,2,3])
  assert.deepEqual([...positions],[0,0,0])
  assert.ok(s.head)
})
