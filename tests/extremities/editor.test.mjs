import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolveAsset} from '../../services/epic-paths.mjs'
import {Quaternion} from 'three'
import {readEpic} from '../../src/epic/archive.js'
import {createShape} from '../../src/epic/shape.js'
import {createPoser,loadPoseSkin,createBindCleanup} from '../../src/posing/index.js'
import {encodeResidual} from '../../scripts/fit-foot-residual.mjs'
import {installFootResidual} from '../../src/extremities/foot-residual.js'
import {createExtremities,digitControls,digitPresets} from '../../src/extremities/index.js'

const bytes=file=>readFileSync(resolveAsset('public/'+file))
const data=await readEpic({bytes:bytes('epic/form-v1.bin')})
data.poseSkin=await loadPoseSkin({bytes:bytes('posing/skin-v1.bin')})
const rest=createBindCleanup(data)(createShape(data).fit({}))
const digits=createExtremities(data),pose=createPoser(data)
const find=name=>data.jointNames.indexOf(name)
const controls=Object.fromEntries(digitControls.map(c=>[c.id,c]))
const rotation=(model,id)=>new Quaternion().fromArray(model.rotations,4*id).normalize()
const local=(model,id)=>rotation(model,data.parents[id]).conjugate().multiply(rotation(model,id))
const distance=(m,name1,name2)=>{
  const a=find(name1)*3,b=find(name2)*3
  return Math.hypot(...[0,1,2].map(k=>m.joints[a+k]-m.joints[b+k]))
}

test('every control has a unique key, valid range and usable group',()=>{
  assert.equal(Object.keys(controls).length,digitControls.length)
  for(const c of digitControls){
    assert.ok(c.min<=0&&c.max>0&&c.step>0&&Number.isFinite(c.step),c.id)
    assert.ok(['Hands','Feet'].includes(c.area)&&c.group&&c.label&&c.unit,c.id)
    assert.ok(['pose','shape','response'].includes(c.kind)
      && (c.kind!=='response'||c.area==='Feet'&&c.default>=c.min&&c.default<=c.max))
  }
  for(const preset of Object.values(digitPresets)){
    for(const [key,value] of Object.entries(preset.values)){
      const c=controls[key]
      assert.ok(c&&c.area===preset.area&&c.kind==='pose',key)
      assert.ok(c.min<=value&&value<=c.max,key)
    }
  }
})

test('zero edits preserve the original buffers, and side overrides honor explicit zero',()=>{
  const prior={index_01_l:[4,6,8],pelvis:[1,0,0]}
  assert.equal(digits.angles({},prior),prior)
  assert.equal(digits.angles(undefined),undefined)
  assert.equal(digits.sculpt(rest,{wristFlex:11}),rest)
  assert.equal(digits.sculpt(rest,{left:{thumbWidth:0}}),rest)
  const result=digits.angles({indexMcp:12,right:{indexMcp:0}},prior)
  assert.deepEqual(result.index_01_l,[4,6,20])
  assert.equal(result.index_01_r,undefined)
  assert.deepEqual(prior.index_01_l,[4,6,8])
  assert.deepEqual(result.pelvis,prior.pelvis)
})

test('all 30 finger and thumb joints plus all 20 toe joints rotate independently on the correct side',()=>{
  const map={thumb:['thumbBase','thumbMcp','thumbIp']}
  for(const id of ['index','middle','ring','pinky'])map[id]=['Mcp','Pip','Dip'].map(s=>id+s)
  for(const id of ['bigtoe','indextoe','middletoe','ringtoe','littletoe'])map[id]=['Mtp','Ip'].map(s=>id+s)
  let checked=0
  for(const [name,keys] of Object.entries(map))for(const [k,key] of keys.entries()){
    for(const side of ['left','right']){
      const tag=side==='left'?'_l':'_r',other=side==='left'?'_r':'_l'
      const joint=name+'_0'+(k+1)
      const settings={[side]:{[key]:11}}
      const angles=digits.angles(settings)
      const angle=name.includes('toe')&&k===1?-11:11
      assert.equal(angles[joint+tag][2],angle,key)
      const out=pose(rest,'a',{angles})
      const id=find(joint+tag),opp=find(joint+other)
      assert.ok(id>0&&opp>0)
      const actual=local(rest,id).angleTo(local(out,id))*180/Math.PI
      assert.ok(Math.abs(actual-11)<.1,key+' '+actual)
      assert.ok(local(rest,opp).angleTo(local(out,opp))<1e-5,key)
      checked++
    }
  }
  assert.equal(checked,50)
})

test('every welded sculpt control moves real geometry while preserving the unedited side and its input',t=>{
  // Exercise the package-backed shape control with a synthetic quarter-mm
  // vertical offset. No private fitted samples are needed for this test.
  const targets={left:new Map(),right:new Map()}
  for(let k=0;k<data.anchor.length;k+=3){
    if(data.anchor[k+1]>.1)continue
    const p=rest.positions
    targets[data.anchor[k]>0?'left':'right'].set(k/3,[p[k],p[k+1]+.00025,p[k+2]])
  }
  installFootResidual(encodeResidual(data,rest,targets))
  t.after(()=>installFootResidual(null))
  const snapshot=structuredClone(rest)
  for(const c of digitControls.filter(c=>c.kind==='shape'&&!c.plate&&!c.fingerPlate)){
    const m=digits.sculpt(rest,{left:{[c.id]:c.max}})
    assert.notEqual(m.positions,rest.positions)
    let moved=0,other=0
    for(let i=0;i<data.anchor.length;i+=3){
      const d=Math.hypot(m.positions[i]-rest.positions[i],m.positions[i+1]-rest.positions[i+1],m.positions[i+2]-rest.positions[i+2])
      if(data.anchor[i]>0)moved=Math.max(moved,d)
      else other=Math.max(other,d)
    }
    assert.ok(moved>.00005&&moved<.05,c.id+' max '+moved)
    assert.equal(other,0,c.id)
    assert.ok(m.joints.every(Number.isFinite),c.id)
  }
  assert.deepEqual(rest,snapshot)
})

test('scaled phalanges update the skeleton and helper transforms before posing',()=>{
  for(const [name,key] of [['index','indexLength'],['littletoe','littletoeLength'],['bigtoe','bigtoeLength']]){
    const m=digits.sculpt(rest,{left:{[key]:20}})
    const span=x=>distance(x,name+'_01_l',name+'_02_l')
    assert.ok(span(m)>span(rest)*1.04,key)
    assert.equal(distance(m,name+'_01_r',name+'_02_r'),distance(rest,name+'_01_r',name+'_02_r'))
  }
  const m=digits.sculpt(rest,{ringLength:16})
  assert.ok(distance(m,'ring_01_l','ring_02_bulge_l')>distance(rest,'ring_01_l','ring_02_bulge_l'))
})

test('gesture and toe templates produce finite, grounded poses with normalized rotations',()=>{
  for(const {values} of Object.values(digitPresets)){
    for(const id of ['a','relaxed','t','stride']){
      const out=digits.finish(pose(rest,id,{angles:digits.angles(values,undefined,id)}),values)
      assert.ok(out.positions.every(Number.isFinite))
      let floor=Infinity
      for(let k=1;k<out.positions.length;k+=3)floor=Math.min(floor,out.positions[k])
      assert.ok(Math.abs(floor)<1e-6)
      for(let k=0;k<data.jointNames.length;k++)assert.ok(Math.abs(new Quaternion().fromArray(out.rotations,k*4).length()-1)<1e-6)
    }
  }
})

test('the nail mask covers 20 contiguous, mirrored plates on distal phalanges',()=>{
  const mask=digits.nailMask
  assert.equal(mask,digits.nailMask)
  assert.equal(mask.length,data.vertexCount)
  assert.ok(mask.every(v=>v>=0&&v<=1))
  const counts={},seen=new Set()
  const {neighbors,offsets}=data.topology
  let plates=0
  for(let i=0;i<mask.length;i++){
    if(mask[i]<.5)continue
    const name=data.jointNames[data.jointIds[data.offsets[i]]]
    const [id,level]=name.split('_')
    assert.equal(level,id.includes('toe')?'02':'03')
    const k=id+name.slice(-2)
    counts[k]=(counts[k]??0)+1
    if(seen.has(i))continue
    plates++
    const pending=[i]
    seen.add(i)
    while(pending.length){
      const h=pending.pop()
      for(let q=offsets[h];q<offsets[h+1];q++){
        const j=neighbors[q]
        if(seen.has(j)||mask[j]<.5)continue
        seen.add(j)
        pending.push(j)
      }
    }
  }
  assert.equal(plates,20)
  assert.equal(Object.keys(counts).length,20)
  for(const [key,n] of Object.entries(counts)){
    assert.ok(n>=24,key)
    assert.equal(n,counts[key.slice(0,-1)+'l'])
  }
})

test('wrist, ankle, ball and metacarpal controls drive the fitted signed axes',()=>{
  const joints=[
    ['hand',['wristTurn','wristDeviation','wristFlex']],
    ['foot',['ankleTurn','ankleRoll','ankleFlex']],
    ['ball',['ballRoll','ballTurn','ballFlex']],
    ...['index','middle','ring','pinky'].map(id=>[id+'_metacarpal',[null,null,id+'Base']])
  ]
  for(const [name,keys] of joints)for(const [axis,key] of keys.entries()){
    if(!key)continue
    for(const [side,tag] of [['left','_l'],['right','_r']]){
      const angle=4
      const angles=digits.angles({[side]:{[key]:angle}})
      const bone=find(name+tag)
      assert.ok(bone>0,key)
      const r=local(rest,bone).conjugate().multiply(local(pose(rest,'a',{angles}),bone))
      if(r.w<0)r.set(-r.x,-r.y,-r.z,-r.w)
      const q=r.toArray()
      assert.ok(Math.abs(q[axis]-Math.sin(Math.PI*angle/360))<1e-5,key+tag)
      for(const other of [0,1,2])if(axis!==other)assert.ok(Math.abs(q[other])<1e-5,key)
    }
  }
})

test('contact deformation leaves keyed rotations and side selection intact',()=>{
  const values={left:{indexMcp:32,littletoeMtp:11}}
  const out=pose(rest,'a',{angles:digits.angles(values)})
  const before=out.positions.slice(),q=out.rotations.slice(),j=out.joints.slice()
  assert.equal(digits.finish(out,values),out)
  const lift=out.joints[1]-j[1]
  let n=0
  for(let i=0;i<out.positions.length;i+=3){
    const d=Math.hypot(out.positions[i]-before[i],out.positions[i+1]-before[i+1]-lift,out.positions[i+2]-before[i+2])
    if(data.anchor[i]<0)assert.ok(d<2e-7)
    if(d>1e-5)n++
  }
  assert.ok(n>10)
  assert.ok(q.every((v,i)=>out.rotations[i]===v))
  assert.ok(j.every((v,i)=>Math.abs(out.joints[i]-v-(i%3===1?lift:0))<2e-7))
})
