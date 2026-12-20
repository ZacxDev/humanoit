import test from 'node:test'
import assert from 'node:assert/strict'
import {Quaternion,Vector3,Euler} from 'three'
import {footsieTrack} from '../../src/motion/footsie-track.js'
import {captureDigits,transverseRoom,seatAnkle} from '../../src/motion/footsie-solver.js'
import {prepareLegs} from '../../src/posing/legs.js'

function fixture(frames=121){
  const n=frames*100,buf=new Float32Array(2*n)
  const meta={id:'take01',version:1,stride:100,fps:24,frameCount:frames,loopStart:192,returnStart:288,
    length:buf.byteLength,fit:'synthetic',left:['f4',0,n],right:['f4',n*4,n]}
  const fit={sha256:'synthetic'}
  for(const [index,side] of ['left','right'].entries()){
    fit[side]={joints:[0,.4,0,0,0,0,0,-.06,.14]}
    for(let i=0;i<frames;i++){
      const k=index*n+i*100,t=i<=120?i%120:i%(frames-1)
      buf[k]=index?-.06:.06
      buf[k+1]=.09
      buf[k+2]=-2
      for(let j=6;j<55;j+=4)buf[k+j]=1
      if(t===1)buf.set([1,0,0,0],k+7)
      buf[k+64]=t
      buf[k+88]=index?t/(frames-1):1-t/(frames-1)
      buf[k+93]=100
    }
  }
  const idle={length:5,sampler:()=>time=>({raw:[time%5]})}
  return {buf,meta,fit,create:support=>footsieTrack(meta,buf.buffer,idle,fit,support)}
}
test('Footsie uses the edited interval, continuous interpolation and history independent pressure',()=>{
  const clip=fixture().create(),sample=clip.sampler()
  assert.equal(clip.length,5)
  const first=structuredClone(sample(0))
  assert.equal(first.feet.left[2],0)
  assert.equal(first.feet.left[64],0)
  assert.equal(first.feet.left[93],0)
  assert.ok(Math.abs(first.previousLoad.left-.015)<1e-6)
  const between=sample(.5/24)
  assert.equal(between.feet.left[64],.5)
  assert.ok(Math.abs(between.feet.left[7]-Math.SQRT1_2)<1e-6)
  sample(4.91)
  assert.deepEqual(first,sample(0))
  const end=sample(5)
  assert.deepEqual(first.feet,end.feet)
  assert.deepEqual(first.raw,end.raw)
  assert.throws(()=>sample(NaN),/Invalid/)
})
test('extended capture preserves the opening, reads past the join and loops the quiet upper body',()=>{
  const {create}=fixture(409)
  assert.throws(()=>create({count:120}),/Invalid Footsie/)
  const clip=create({count:408}),sample=clip.sampler()
  assert.equal(clip.frames,409)
  assert.equal(clip.length,17)
  const start=structuredClone(sample(0))
  assert.deepEqual(sample(5).feet,start.feet)
  assert.equal(sample(4).raw[0],4)
  assert.equal(sample(5).raw[0],0)
  assert.equal(sample(10).feet.left[64],240)
  assert.equal(sample(16.5).feet.right[64],396)
  assert.ok(Math.abs(sample(17-1/24).raw[0]-(5-1/24))<.001)
  assert.deepEqual(sample(17).feet,start.feet)
  assert.deepEqual(sample(17).raw,start.raw)
  assert.deepEqual(sample(17).previousLoad,start.previousLoad)
})
test('brief lifts preserve the measured sole clearance without compressing the unloaded heel',()=>{
  const {buf,create}=fixture(409)
  const k=240*100
  buf[k+89]=.016
  const sample=create().sampler()
  assert.equal(sample(239.5/24).feet.left[89],Math.fround(.008))
  const feet=sample(10).feet
  assert.equal(feet.right[89],0)
  const target={ankle:new Vector3(0,.09,0)}
  assert.equal(seatAnkle(target,feet.left[89],.004,.004,{padResponse:100},.1,.7),0)
  assert.ok(Math.abs(target.ankle.y-.102)<1e-8)
  for(const invalid of [-.001,.017]){
    buf[k+89]=invalid
    assert.throws(create,/Invalid Footsie/)
  }
})
test('Reject stale, truncated, open, nonfinite or non-barefoot tracks',()=>{
  for(const mutate of [
    ({meta})=>meta.loopStart=0,({meta})=>meta.length--,({fit})=>fit.sha256='other',
    ({buf})=>buf[0]+=.04,({buf})=>buf[234]=NaN,({buf})=>buf[191]=1,
    ({buf})=>buf[106]=.35,({meta})=>meta.right[1]=-4
  ]){
    const f=fixture()
    mutate(f)
    assert.throws(f.create,/Invalid Footsie/)
  }
})
test('Captured keys and spring deltas leave explicitly posed rays untouched',()=>{
  const q=new Float32Array(100)
  q[65]=10;q[66]=8;q[70]=16
  const digits={left:{indextoeIp:0},right:{},middletoeRoll:3}
  const left=captureDigits(digits,'left',q,{indextoeMtp:3,middletoeMtp:3})
  assert.equal(left.indextoeIp,0)
  assert.equal(left.indextoeMtp,undefined)
  assert.equal(left.middletoeMtp,11)
  assert.equal(left.middletoeRoll,undefined)
  const right=captureDigits(digits,'right',q,{indextoeMtp:3})
  assert.equal(right.indextoeMtp,13)
  assert.deepEqual(digits.left,{indextoeIp:0})
})
test('A separating plane can follow staggered feet even when their X ranges overlap',()=>{
  const legs=[{sign:1,sole:[1]},{sign:-1,sole:[4]}]
  assert.equal(transverseRoom([-.01,0,.1,.01,0,-.1],legs),0)
  assert.ok(Math.abs(transverseRoom([-.01,0,0,.01,0,0],legs)-.01125)<1e-8)
})
test('Standing IK preserves both fitted leg lengths and ankle targets under a shared pelvis',()=>{
  const jointNames=['root','pelvis'],joints=[0,0,0,0,1,0],targets={}
  for(const sign of [1,-1]){
    const tag=sign>0?'_l':'_r'
    jointNames.push(...['thigh','calf','foot','ball'].map(name=>name+tag))
    joints.push(sign*.1,.95,0,sign*.1,.51,0,sign*.1,.09,0,sign*.1,.02,.14)
    targets[sign>0?'left':'right']={ankle:new Vector3(sign*.06,sign>0?.16:.08,.04),
      pole:new Vector3(0,0,1),rotation:new Quaternion()}
  }
  const rotations=jointNames.flatMap(()=>[0,0,0,1])
  const solve=prepareLegs({jointNames,anchor:[]})
  const d=new Float64Array(9*jointNames.length)
  d[0]=-.02;d[2]=.02
  // The test frame's local Y is parallel to the leg. Orient its flexion
  // plane to point towards the toes as it does on a native bind.
  for(const i of [2,3,6,7])new Quaternion().setFromEuler(new Euler(i>5?Math.PI/2:-Math.PI/2,0,0)).toArray(rotations,4*i)
  solve({joints,rotations},d,'footsie',targets)
  for(const [side,k] of [['left',2],['right',6]]){
    const p=new Vector3().fromArray(joints,k*3).add(new Vector3().fromArray(d))
    const motion=new Quaternion()
    for(let i=k;i<=k+2;i++){
      const bind=new Quaternion().fromArray(rotations,4*i)
      const delta=new Quaternion().setFromEuler(new Euler(...d.slice(9*i+3,9*i+6),'ZYX'))
      motion.multiply(bind).multiply(delta).multiply(bind.clone().invert())
      if(i===k+2)break
      p.add(new Vector3(0,i===k?-.44:-.42,0).applyQuaternion(motion))
    }
    assert.ok(p.distanceTo(targets[side].ankle)<1e-8)
    assert.ok(motion.angleTo(targets[side].rotation)<1e-6)
  }
})
