import test from 'node:test'
import assert from 'node:assert/strict'
import {createFootRig} from '../../src/extremities/foot-rig.js'
import {toes,controlsFor} from '../../src/extremities/controls.js'

// Paired synthetic rays, with a web sample and two opposing tip edges.
// Bone origins use centimetres, the rendered positions use metres.
function rig(spacing=.019,edgeZ=.17){
  const anchor=[],jointNames=[],jointBase=[],jointRotation=[],jointIds=[],weights=[],offsets=[0]
  for(const sign of [1,-1]){
    const q=Math.SQRT1_2
    function joint(name,x,z){
      jointNames.push(name+(sign===1?'_l':'_r'))
      jointBase.push(sign*100*x,2,100*z)
      jointRotation.push(...(sign===1?[0,-q,0,q]:[q,0,-q,0]))
      return jointNames.length-1
    }
    joint('foot',.15,.03)
    joint('ball',.15,.11)
    for(const [d,name] of toes.entries()){
      const x=.10+d*spacing
      const base=joint(name+'_01',x,.12),tip=joint(name+'_02',x,.15)
      for(const w of [0,-.008,.008]){
        anchor.push(sign*(x+w),.02,w?edgeZ:.12)
        jointIds.push(w?tip:base)
        weights.push(1)
        offsets.push(weights.length)
      }
    }
  }
  const deform=createFootRig({anchor,jointNames,jointBase,jointRotation,jointIds,weights,offsets})
  return settings=>deform({positions:anchor.slice(),rotations:jointRotation},settings,{ground:false}).positions
}

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,a+' vs '+b)

test('gather is optional, bounded and independently keyed per foot',()=>{
  const pose=rig(),neutral=pose({}),both=pose({toeGather:100})
  assert.deepEqual(neutral,pose({toeGather:0}))
  assert.deepEqual(neutral,pose({toeGather:-10}))
  assert.deepEqual(both,pose({toeGather:115}))
  assert.equal(controlsFor({toeGather:35},'right','pose').toeGather,35)
  const left=pose({toeGather:100,right:{toeGather:0}})
  assert.deepEqual(left.slice(45),neutral.slice(45))
  assert.deepEqual(left.slice(0,45),both.slice(0,45))
  for(let i=0;i<45;i+=3)near(both[i],-both[i+45])
})

test('the action draws facing edges together, leaving the toe widths and web bases intact',()=>{
  const pose=rig(),start=pose({}),end=pose({toeGather:100})
  assert.ok(end[3]>start[3]+.002)
  assert.ok(end[42]<start[42]-.001)
  for(let level=0;level<=100;level+=10){
    const p=pose({toeGather:level})
    for(let k=0;k<45;k+=9){
      near(p[k],start[k])
      near(p[k+3],start[k+3]+(end[k+3]-start[k+3])*level/100)
      near(p[k+6]-p[k+3],.016)
      if(k<36){
        const gap=p[k+12]-p[k+6]
        assert.ok(gap>=.000459&&gap<=.003001)
      }
    }
  }
})

test('fully splayed or already touching rays are not pulled through each other',()=>{
  const wide=rig(.034),tight=rig(.01646)
  assert.deepEqual(wide({}),wide({toeGather:100}))
  const p=tight({toeGather:100})
  tight({}).forEach((v,k)=>near(v,p[k]))
})

test('web fullness uses only free space and leaves the nail ends alone',()=>{
  const pose=rig(.019,.15),rest=pose({}),full=pose({left:{toeSideFill:100}})
  assert.deepEqual(rest.slice(45),full.slice(45))
  const gap=p=>p[21]-p[15]
  assert.ok(gap(full)<gap(rest))
  assert.ok(gap(full)>.0008)
  const touching=rig(.01645,.15)
  assert.deepEqual(touching({}),touching({toeSideFill:100}))
  const nail=rig()
  assert.deepEqual(nail({}),nail({toeSideFill:100}))
})

test('posing a close-set foot respects proportional gaps with a protected contact margin',()=>{
  const pose=rig(.01646)
  const sample=scale=>pose({toeGather:100,left:{toeGapScale:scale}})
  const tight=sample(-75),base=sample(0),wide=sample(100)
  const gap=p=>p[12]-p[6]
  assert.ok(gap(tight)<gap(base)&&gap(wide)>gap(base))
  assert.ok(gap(tight)>.00022)
  assert.deepEqual(tight.slice(45),wide.slice(45))
})
