import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../extremities/toe-fixture.mjs'
import {builtInFeet} from '../../src/content/foot-presets.js'
import {applyFeet} from '../../src/extremities/foot-presets.js'
import {airToes,freeToeBends,keepAirToes,motionToeInputs,toeBendLocks} from '../../src/dynamics/air-toes.js'
import {previewInput} from '../../src/motion/preview-input.js'
import {previewBodyKey} from '../../src/motion/preview-store.js'

const request=()=>({enabled:true,curl:[4,16,24,28,14],tip:45})
const distance=(a,b)=>a.reduce((m,x,i)=>Math.max(m,Math.abs(x-b[i])),0)
function actor(){
  const {body,model}=fixture()
  body.anchor=model.positions.slice()
  body.triangles=Uint32Array.from(body.triangles)
  body.parents=[]
  body.regions={}
  body.jointNames.push('foot_l','foot_r')
  model.joints=Float32Array.from([...model.joints,.02,.06,0,-.02,.06,0])
  model.restJoints=model.joints.slice()
  model.rest={}
  model.digits={left:{relax:request()},right:{}}
  const s={digits:model.digits}
  const air={...model,positions:model.positions.slice(),joints:model.joints.slice()}
  for(let i=1;i<model.positions.length;i+=3)model.positions[i]-=.057
  for(let i=1;i<model.joints.length;i+=3)model.joints[i]-=.057
  // The lowest sample sits 3 mm below the joint. Give it full clearance.
  for(let i=1;i<air.positions.length;i+=3)air.positions[i]+=.01
  for(let i=1;i<air.joints.length;i+=3)air.joints[i]+=.01
  return {body,s,model,air}
}

test('relaxation requires a free sole and respects authored and captured channels',()=>{
  const {body,s,model,air}=actor()
  assert.equal(airToes(body,model,{}),undefined)
  const apply=airToes(body,model)
  for(const source of [model,{...air,planted:true},{...air,seated:true},{...air,baked:true},{...air,stance:0}]){
    assert.equal(apply(source).positions,source.positions)
  }
  s.digits.left.indextoeIp=0
  const keyed={...air,poseEuler:new Float32Array(body.jointNames.length*3)}
  keyed.poseEuler[body.jointNames.indexOf('ringtoe_02_l')*3+2]=.3
  const result=apply(keyed)
  assert.ok(result.airToes)
  assert.equal(result.airToePose.left.indextoeIp,undefined)
  assert.equal(result.airToePose.left.ringtoeIp,undefined)
  assert.equal(result.airToePose.left.middletoeIp,24)
  assert.equal(result.airToePose.right,undefined)
  assert.ok(distance(result.positions,air.positions)>.003)
  assert.equal(apply(result),result)
  for(let i=0;i<air.positions.length;i+=3)if(body.anchor[i]<0){
    for(let k=i;k<i+3;k++)assert.equal(result.positions[k],air.positions[k])
  }
})

test('level swing stays open, no second curl, and Keep preserves the applied rotations',()=>{
  const {body,model,s,air}=actor()
  const apply=airToes(body,model)
  const hang=apply(air)
  const motion=apply(air,true)
  const degrees=motion.airToePose.left.middletoeIp
  assert.ok(degrees>0&&degrees<hang.airToePose.left.middletoeIp*.25)
  const expected=motion.positions.slice()
  assert.equal(apply(motion),motion)
  apply(model,true)
  assert.deepEqual(apply(air,true).positions,expected)
  const saved={...structuredClone(s),angles:{}}
  keepAirToes(saved,motion.airToePose)
  assert.equal(saved.angles.middletoe_02_l[2],-degrees)
  assert.equal(saved.digits.left.middletoeDip,motion.airToePose.left.middletoeDip)
  assert.deepEqual(saved.digits.left.relax,request())
})

test('an airborne foot pitched downward settles farther than a passing foot at the same height',()=>{
  const {body,model,air}=actor()
  const apply=airToes(body,model)
  const run=angle=>{
    const joints=air.joints.slice()
    joints[3*body.jointNames.indexOf('ball_l')+1]+=.06*Math.sin(angle)
    return apply({...air,joints},true).airToePose.left.middletoeIp
  }
  const level=run(0),partial=run(-.08),pointed=run(-.2)
  assert.ok(level<partial&&partial<pointed&&pointed>23)
  assert.ok(run(.12)<=level)
})

test('first active rest targets travel to Take workers and distinguish persistent body keys',async()=>{
  const {body,model,s}=actor()
  const root={...body,head:{previewState(){}}}
  const input=()=>{
    const data=structuredClone(previewInput({runtime:{root},model:{...model,head:{}},s},'Take',true))
    return {...data,body,template:'Take'}
  }
  const a=input()
  assert.deepEqual(a.model.digits,s.digits)
  const first=await previewBodyKey(a,[])
  s.digits.left.bigtoeNailPolish=15
  assert.equal(first,await previewBodyKey(input(),[]))
  s.digits.left.relax.curl[2]=8
  assert.notEqual(first,await previewBodyKey(input(),[]))
  s.digits.left.relax.enabled=false
  assert.equal(input().state.digits,undefined)
})

test('freeing preset bends restores airborne relaxation without overriding keyed toes or changing the identity shape',()=>{
  for(const {identity} of builtInFeet){
    const {body,model,s,air}=actor()
    s.look={}
    applyFeet(s,identity,'left')
    s.digits.left.relax.enabled=true
    const profile=structuredClone(s.digits.left.relax)
    assert.deepEqual(toeBendLocks(s.digits,'left'),[true,true,true,true,true])
    const apply=airToes(body,model,s.digits)
    assert.equal(apply(air,true).positions,air.positions)
    const length=s.digits.left.bigtoeLength
    freeToeBends(s.digits,'left')
    assert.deepEqual(s.digits.left.relax,profile)
    assert.equal(s.digits.left.bigtoeLength,length)
    const poseEuler=new Float32Array(body.jointNames.length*3)
    poseEuler[body.jointNames.indexOf('ringtoe_02_l')*3+2]=.3
    const result=apply({...air,poseEuler},true)
    assert.ok(result.airToePose.left.middletoeIp>0)
    assert.equal(result.airToePose.left.ringtoeIp,undefined)
    assert.ok(distance(result.positions,air.positions)>0)
  }
})

test('release preserves inherited opposite bends, explicit overrides, and unrelated pose channels',()=>{
  const digits={
    left:{relax:request(),indextoeIp:0,bigtoeRoll:5},right:{relax:request(),ringtoeDip:0},
    toeGather:30,ringtoeDip:5,middletoeMtp:0,ankleFlex:7,indexDip:14
  }
  assert.deepEqual(toeBendLocks(digits,'left'),[false,true,true,true,false])
  digits.toeLift=50
  digits.right.toeLift=0
  assert.deepEqual(toeBendLocks(digits,'left'),[true,true,true,true,true])
  const right=motionToeInputs(digits).right
  freeToeBends(digits,'left')
  assert.deepEqual(motionToeInputs(digits).right,right)
  assert.deepEqual(toeBendLocks(digits,'left'),[false,false,false,false,false])
  assert.deepEqual(toeBendLocks(digits,'right'),[false,false,true,true,false])
  assert.deepEqual(digits.left,{relax:request(),bigtoeRoll:5})
  assert.equal(digits.ankleFlex,7)
  assert.equal(digits.indexDip,14)
  assert.equal(digits.toeGather,30)
  freeToeBends(digits,'right')
  assert.deepEqual(motionToeInputs(digits),{left:{relax:request()},right:{relax:request()}})
})
