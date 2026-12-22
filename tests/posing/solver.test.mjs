import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolveAsset} from '../../services/epic-paths.mjs'
import {gzipSync} from 'node:zlib'
import {isDeepStrictEqual} from 'node:util'
import {createPoser,createBindCleanup,loadPoseSkin,poseIds} from '../../src/posing/index.js'
import {loadEpic,presets} from '../../src/epic/index.js'

const bytes=file=>readFileSync(resolveAsset('public/'+file))
const poseSkin=await loadPoseSkin({bytes:bytes('posing/skin-v1.bin')})
const body=await loadEpic({bytes:bytes('epic/form-v1.bin'),poseSkin})
const pose=createPoser(body),clean=createBindCleanup(body)
const sample=model=>body.fitter.fit(presets[model]||{},{extended:true,priorWeight:.09,polish:2,refine:2})
const neutral=sample(),reference=clean(sample('asian'))
const idx=(name,k=0)=>body.jointNames.indexOf(name)*3+k
const axis=(model,name,k)=>model.joints[idx(name,k)]
const length=(model,a,b)=>Math.hypot(...[0,1,2].map(k=>axis(model,a,k)-axis(model,b,k)))
const near=(value,target,tolerance=1e-5)=>assert.ok(Math.abs(value-target)<tolerance,'expected '+target+' ± '+tolerance+', got '+value)
function normalized(skin){
  const {weights,offsets,jointIds}=skin
  assert.equal(offsets.length,body.vertexCount+1)
  assert.equal(offsets.at(-1),weights.length)
  assert.equal(weights.length,jointIds.length)
  for(let i=0;i<body.vertexCount;i++){
    assert.ok(offsets[i+1]-offsets[i]<=12)
    let sum=0
    for(let j=offsets[i];j<offsets[i+1];j++){
      assert.ok(weights[j]>0&&weights[j]<=1&&jointIds[j]<body.jointNames.length)
      if(j>offsets[i])assert.ok(weights[j]<=weights[j-1])
      sum+=weights[j]
    }
    near(sum,1,1e-6)
  }
}
function support(out,limit=.00052){
  const floor=[1,1]
  for(let k=0;k<out.positions.length;k+=3)if(body.anchor[k+1]<.13){
    const side=+(body.anchor[k]<0)
    floor[side]=Math.min(floor[side],out.positions[k+1])
  }
  near(Math.min(...floor),0,1e-6)
  near(Math.max(...floor),0,limit)
}

test('A and a zero amount ground the heel-based bind without changing articulation or its buffers',()=>{
  const bind=sample('asian')
  const snapshot=structuredClone(bind)
  const ready=clean(bind)
  assert.notEqual(ready.positions,bind.positions)
  assert.notEqual(ready.normals,bind.normals)
  assert.ok(isDeepStrictEqual(bind,snapshot))
  // The fitted heel landmark can sit above the bottom of the sole.
  // Measure that difference on the supplied shape before running FK.
  let floor=Infinity
  for(let k=1;k<bind.positions.length;k+=3)floor=Math.min(floor,bind.positions[k])
  const offset=-floor
  near(offset,.00113238,.00001)
  const grounded=array=>array.map((v,i)=>i%3===1?v+offset:v)
  const expected={positions:grounded(bind.positions),joints:grounded(bind.joints),rotations:bind.rotations}
  for(const [id,options] of [['a',{}],['squat',{amount:0}]]){
    const posed=pose(bind,id,options)
    near(posed.joints[1]-bind.joints[1],offset,1e-7)
    for(const key of ['positions','joints','rotations']){
      assert.notEqual(posed[key],bind[key])
      assert.ok(isDeepStrictEqual(posed[key],expected[key]),id+' grounded '+key)
    }
  }
  for(const id of poseIds)pose(bind,id)
  assert.ok(isDeepStrictEqual(bind,snapshot))
  assert.throws(()=>pose(bind,'mouse'),RangeError)
})

test('skin coefficients track changing shapes, can be bypassed, and stay normalized',()=>{
  const a=pose(neutral,'a').skin
  normalized(a)
  const first=a.weights.slice()
  const other=pose(reference,'a').skin
  normalized(other)
  assert.notDeepEqual(first,other.weights)
  assert.equal(pose(reference,'a',{dynamicSkin:false}).skin.weights,body.weights)
  assert.deepEqual(first,pose(neutral,'a').skin.weights)
  assert.throws(()=>pose({...neutral,globals:new Float32Array(14)},'a'),RangeError)
})

test('rejects an archive for a different skin basis',async()=>{
  await assert.rejects(loadPoseSkin({bytes:gzipSync(new Uint8Array(64))}),/Invalid skin model/)
})

test('world rotations are unit quaternions and FK preserves segment lengths',()=>{
  for(const id of poseIds){
    const out=pose(reference,id)
    assert.ok(out.positions.every(Number.isFinite))
    assert.ok(out.joints.every(Number.isFinite))
    const q=out.rotations
    for(let j=0;j<q.length;j+=4)near(Math.hypot(q[j],q[j+1],q[j+2],q[j+3]),1,1e-6)
    for(const tag of ['_l','_r']){
      for(const [a,b] of [['upperarm','lowerarm'],['lowerarm','hand'],['thigh','calf'],['calf','foot']]){
        near(length(out,a+tag,b+tag),length(reference,a+tag,b+tag),2e-6)
      }
    }
  }
})

test('named poses preserve a level head, T line, raised reach and bent knees',()=>{
  const relaxed=pose(neutral,'relaxed')
  near(axis(relaxed,'head',0),axis(neutral,'head',0))
  near(axis(relaxed,'hand_l',1),axis(relaxed,'hand_r',1),.002)
  assert.ok(axis(relaxed,'hand_l',0)<.285)
  assert.ok(axis(relaxed,'hand_l',1)<axis(relaxed,'pelvis',1))
  const t=pose(neutral,'t')
  for(const s of ['_l','_r'])near(axis(t,'hand'+s,1),axis(t,'upperarm'+s,1),.005)
  const reach=pose(neutral,'reach')
  for(const s of ['_l','_r'])assert.ok(axis(reach,'hand'+s,1)>axis(reach,'head',1)+.28)
  const squat=pose(neutral,'squat')
  assert.ok(axis(squat,'pelvis',1)<axis(neutral,'pelvis',1)-.19)
  assert.ok(axis(squat,'calf_l',2)>axis(squat,'foot_l',2)+.15)
})

test('correctives and custom angle offsets are independent, repeatable controls',()=>{
  const before=pose(reference,'reach',{clearance:false}).positions.slice()
  const plain=pose(reference,'reach',{correctives:false})
  assert.notDeepEqual(plain.positions,before)
  const custom=pose(reference,'a',{angles:{lowerarm_l:[0,0,23]}})
  assert.ok(Math.abs(axis(custom,'hand_l',2)-axis(reference,'hand_l',2))>.03)
  near(axis(custom,'hand_r',2),axis(reference,'hand_r',2))
  assert.deepEqual(pose(reference,'reach',{clearance:false}).positions,before)
})

test('both support soles stay grounded across the production models and poses',()=>{
  for(const values of Object.values(presets)){
    for(const id of Object.keys(body.poses))support(body.evaluate(values,id))
  }
})

test('interpolating weight-bearing poses maintains support without stretching',()=>{
  for(const id of ['stride','contrapposto','squat']){
    for(const amount of [.17,.36,.52,.73,.89]){
      const out=pose(reference,id,{amount})
      support(out)
      near(length(out,'thigh_l','calf_l'),length(reference,'thigh_l','calf_l'))
      near(length(out,'calf_r','foot_r'),length(reference,'calf_r','foot_r'))
    }
  }
})

test('a fitted relaxed arm keeps its reach during a finger edit while free arms still clear the body',()=>{
  const arm={upperarm_l:[0,-12,0],lowerarm_l:[0,1,0],hand_l:[0,-2,0]}
  function bend(degrees,angles=arm,fittedArms=true){
    const m=pose(neutral,'relaxed',{reference:true,fittedArms,angles:{
      ...angles,ring_01_l:[0,0,degrees],ring_01_r:[0,0,degrees]
    }})
    return {left:axis(m,'hand_l',0),right:axis(m,'hand_r',0),finger:axis(m,'ring_03_l',2)}
  }
  const flat=bend(0),curled=bend(70)
  near(curled.left,flat.left,1e-7)
  assert.ok(Math.abs(curled.finger-flat.finger)>.005)
  assert.ok(curled.right<flat.right-.001)
  assert.ok(bend(70,arm,false).left>flat.left+.001)
  assert.ok(bend(70,{}).left>bend(0,{}).left+.001)
  assert.deepEqual(bend(0),flat)
})
