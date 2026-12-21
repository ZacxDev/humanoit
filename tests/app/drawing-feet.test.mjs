import {test} from 'node:test'
import assert from 'node:assert/strict'
import {footProfile} from '../../src/epic/foot-profile.js'
import {footRows,instepTrace,plantedPatches,refineFeet,toeCenters} from '../../src/app/auto-align/drawing-feet.js'

// Two independently sized box feet, plus one vertex for the crown.
function boxes(left,right){
  const positions=[],triangles=[]
  for(const [center,width] of [[-.08,right],[.08,left]]){
    const base=positions.length/3
    for(const y of [0,.11])for(const x of [-width,width])for(const z of [-.04,.14])
      positions.push(center+x,y,z)
    for(const [a,b] of [[0,1],[1,3],[3,2],[2,0]])
      triangles.push(base+a,base+b,base+a+4,base+b,base+b+4,base+a+4)
  }
  positions.push(0,1,0)
  return {positions,triangles}
}

test('foot cuts retain each inner and outer edge, plus the sagittal envelope',()=>{
  const box=boxes(.03,.02)
  const rows=footRows(box,box.positions,1)
  assert.deepEqual(rows[0].map(x=>Math.round(x*1000)),[-100,-60,50,110,-140,40])
  assert.deepEqual(rows.at(-1),rows[0])
})

test('heel and forefoot support must hold on both sides',()=>{
  const {positions:p}=boxes(.03,.02)
  assert.ok(plantedPatches(p,p))
  for(const offset of [0,3,24,27]){
    const lifted=p.slice()
    lifted[offset+1]=lifted[offset+7]=.01
    assert.equal(plantedPatches(p,lifted),false)
    const sunk=p.slice()
    sunk[offset+1]=-.002
    assert.equal(plantedPatches(p,sunk),false)
  }
  const arch=p.concat(.08,.03,.04)
  assert.equal(plantedPatches(arch,p.concat(.08,-.005,.04)),false)
})

test('mirrored width fit preserves wrist controls, pose and asymmetry, and rejects a conflicting back view',async()=>{
  const state={detail:{proportions:{head:12}},digits:{left:{ankleWidth:2},right:{},wristTurn:8,ankleTurn:-2}}
  const original=structuredClone(state)
  const rotations=[0,0,0,1,0,0,0,1]
  function fitIdentity(_,s){
    const width=side=>.03*(1+(s.digits[side].ankleWidth??s.digits.ankleWidth??0)*.01)
    const {positions}=boxes(width('left'),width('right'))
    return {positions,restPositions:positions,rotations,restRotations:rotations,joints:[.08,.08,0,-.08,.08,0]}
  }
  const {triangles}=boxes(0,0)
  const body={jointNames:['foot_l','foot_r'],triangles,anchor:fitIdentity(false,state).positions,vertexCount:17}
  const ctx={body,fitIdentity}
  const front={angle:'Front',marks:[],cuts:()=>[[-.113,-.047],[.0464,.1136]],score:m=>m.positions[24+6]}
  const back={angle:'Back',marks:[],cuts:()=>[[-.1136,-.0464],[.047,.113]],score:front.score}
  const fit=()=>refineFeet(ctx,state,[front,back],()=>{},false)
  const found=await fit()
  assert.ok(found.digits.right.ankleWidth>5)
  assert.equal(found.digits.left.ankleWidth-found.digits.right.ankleWidth,2)
  assert.equal(found.digits.wristTurn,8)
  assert.equal(found.digits.ankleTurn,-2)
  assert.deepEqual(found.detail,state.detail)
  assert.deepEqual(state,original)
  back.score=m=>1-front.score(m)
  assert.equal(await fit(),state)
})

test('raw foot cuts exclude a rotated manual camera but its score can still reject a candidate',async()=>{
  const state={detail:{},digits:{left:{},right:{}}}
  const rotations=[0,0,0,1,0,0,0,1]
  function fitIdentity(_,s){
    const width=.03*(1+(s.digits.ankleWidth??0)*.01)
    const {positions}=boxes(width,width)
    return {positions,restPositions:positions,rotations,restRotations:rotations,joints:[.08,.08,0,-.08,.08,0]}
  }
  const {positions:anchor,triangles}=boxes(.03,.03)
  const body={jointNames:['foot_l','foot_r'],triangles,anchor,vertexCount:17}
  const score=m=>1-Math.abs(m.positions[30]-.113)
  const front={angle:'Front',marks:[],cuts:()=>[[-.113,-.047],[.047,.113]],score}
  let measured=0
  const side={angle:'Side',side:true,marks:[],camera:{ortho:true,size:100,yaw:3},
    cuts:()=>{measured++;return [[-.14,.04]]},score:m=>1-score(m)}
  const fit=()=>refineFeet({body,fitIdentity},state,[front,side],()=>{},false)
  assert.equal(await fit(),state)
  side.score=score
  assert.ok((await fit()).digits.ankleWidth>5)
  assert.equal(measured,0)
  side.camera.animeFit=true
  assert.ok((await fit()).digits.ankleWidth>5)
  assert.ok(measured>0)
})

test('bind ankle controls leave soles planted and mirror corrections around each foot axis',()=>{
  const rest={joints:new Float32Array([.08,.08,0,.10,.03,.10,-.08,.08,0,-.10,.03,.10])}
  const data={jointNames:['foot_l','ball_l','foot_r','ball_r']}
  assert.equal(footProfile(rest,data,{}),undefined)
  const point=(controls,x,y,z)=>{
    const coordinates=[x,y,z]
    footProfile(rest,data,controls)(coordinates,0)
    return coordinates
  }
  for(const sign of [-1,1]){
    const controls={footReach:12,footZ:7,ankleCuff:18,archSlope:5}
    const heel=point(controls,.08*sign,0,-.05)
    assert.deepEqual(heel,[.08*sign,0,-.05+.007])
    const toe=point(controls,.11*sign,0,.15)
    assert.ok(Math.abs(toe[0]-.1136*sign)<1e-7)
    assert.ok(Math.abs(toe[2]-.175)<1e-7)
    assert.equal(toe[1],0)
    const row=point({toeLine:-9},.11*sign,0,.15)
    assert.ok(row[0]*sign<.102)
    assert.equal(row[1],0)
    assert.ok(Math.abs(Math.hypot(row[0]-.11*sign,row[2]-.15)-.009)<1e-7)
    assert.deepEqual(point({toeLine:9},.08*sign,.08,0),[.08*sign,.08,0])
    const ankle=point(controls,.10*sign,.12,0)
    assert.ok(ankle[0]*sign>.102)
    assert.ok(point({archSlope:5},.09*sign,.06,.05)[2]>.053)
    assert.deepEqual(point(controls,.1*sign,.21,.05),[.1*sign,.21,.05])
  }
})

test('only a sustained sloping interior outline qualifies as a visible instep',()=>{
  const w=1000,h=w,g=new Uint8Array(w*h).fill(255)
  const view={ink:{w,h,g,origin:{x:0,y:0},stature:1},placement:{x:0,y:0,height:1,camera:{}}}
  const levels=Array.from({length:80},(_,i)=>(i+.5)/1000)
  const targets=levels.map(()=>[-.12,.05])
  const trace=()=>instepTrace(view,levels,targets)
  for(let i=20;i<70;i++)g[(999-i)*w+380]=50
  for(let i=20;i<25;i++)g[(999-i)*w+400+i]=50
  assert.deepEqual(trace(),[])
  for(let i=25;i<70;i++)g[(999-i)*w+400+i]=50
  const line=trace()
  assert.equal(line.length,50)
  assert.equal(line[0].j,69)
  assert.ok(Math.abs(line[0].pos+.0305)<1e-7)
  g.fill(255)
  for(let i=20;i<70;i++)g[(999-i)*w+440]=50
  assert.deepEqual(trace(),[])
})

test('camera pass fits projected widths in the reference frame and leaves an exact match alone',async()=>{
  const state={detail:{proportions:{}},digits:{left:{},right:{}}}
  const rotations=[0,0,0,1,0,0,0,1]
  function fitIdentity(_,s){
    const width=.03*(1+(s.digits.ankleWidth??0)*.01)
    const {positions}=boxes(width,width)
    return {positions,restPositions:positions,rotations,restRotations:rotations,joints:[.08,.08,0,-.08,.08,0]}
  }
  const {triangles}=boxes(0,0)
  const body={jointNames:['foot_l','foot_r'],triangles,anchor:fitIdentity(false,state).positions,vertexCount:17}
  const origin={x:.02,y:-.05}
  let goal=.03
  const view={angle:'Back',marks:[],origin,placement:{height:1,y:origin.y},stature:1,pixel:1000,
    pointFor:()=> (p,k)=>({x:origin.x-.85*p[k*3],y:origin.y+p[k*3+1]}),
    cuts:()=>[-.08,.08].map(c=>[(c-goal)*.85,(c+goal)*.85]),
    score:m=>1-Math.abs(m.positions[30]-.08-goal)}
  const fit=()=>refineFeet({body,fitIdentity},state,[view],()=>{},false,true)
  assert.equal(await fit(),state)
  goal=.033
  const found=await fit()
  assert.ok(found.digits.ankleWidth>9&&found.digits.ankleWidth<11)
  assert.deepEqual(found.detail,state.detail)
})

test('toe centers follow six visible boundaries on both feet and reject occluded digits',()=>{
  const w=1000,h=w,green=new Uint8Array(w*h).fill(255)
  const rows=Array.from({length:h},()=>[])
  const view={angle:'Front',origin:{x:0,y:0},stature:1,placement:{x:0,height:1},mask:{green,w,h,rows,bottom:950}}
  for(let y=941;y<946;y++){
    rows[y]=[[400,451],[549,600]]
    for(const x of [400,406,414,424,435,450]){
      green[y*w+x]=green[y*w+999-x]=105
    }
  }
  const centers=toeCenters(view)
  assert.equal(centers.length,10)
  for(let i=0;i<5;i++)assert.ok(Math.abs(centers[i]+centers[i+5])<1e-8)
  assert.ok(Math.abs(centers[5]-.057)<1e-8)
  for(let y=941;y<946;y++)green[y*w+424]=255
  assert.equal(toeCenters(view),undefined)
})

test('full instep and reach corrections cannot fold a short foot back onto itself',()=>{
  const rest={joints:[.08,.08,0,.08,.03,.07]}
  const data={jointNames:['foot_l','ball_l']}
  for(const archSlope of [-12,12]){
    const warp=footProfile(rest,data,{foot:-22,footReach:-15,archSlope,toeLine:11})
    let last=-Infinity
    for(let i=0;i<=100;i++){
      const point=[.08,.068,.0007*i]
      warp(point,0)
      assert.ok(point[2]>last)
      last=point[2]
    }
    const other=[-.08,.05,.06]
    warp(other,0)
    assert.deepEqual(other,[-.08,.05,.06])
  }
})

test('heel rounding, outer wall and Achilles controls keep support centers and ankle pivots fixed',()=>{
  const rest={joints:[.08,.08,0,.08,.02,.12,-.08,.08,0,-.08,.02,.12]}
  const data={jointNames:['foot_l','ball_l','foot_r','ball_r']}
  const warp=footProfile(rest,data,{heelContour:7,outerSlope:6,achilles:-6})
  for(const sign of [-1,1]){
    const point=(x,y,z)=>{
      const p=[x*sign,y,z]
      warp(p,0)
      return [sign*p[0],p[1],p[2]]
    }
    assert.deepEqual(point(.08,0,0),[.08,0,0])
    assert.deepEqual(point(.08,0,.12),[.08,0,.12])
    assert.deepEqual(point(.08,.08,0),[.08,.08,0])
    assert.ok(point(.08,0,-.04)[1]>.006)
    assert.ok(point(.12,.042,.06)[0]>.124)
    assert.ok(point(.12,.009,.06)[0]<.116)
    assert.ok(point(.08,.125,-.04)[2]>-.035)
    assert.deepEqual(point(.08,.125,.04),[.08,.125,.04])
  }
})

test('vertical camera cuts recover the slope of a planted foot with an unchanged width',async()=>{
  const state={detail:{proportions:{}},digits:{left:{},right:{}}}
  const rotations=[0,0,0,1,0,0,0,1]
  const {positions,triangles}=boxes(.03,.03)
  const body={jointNames:['foot_l','foot_r'],anchor:positions,triangles,vertexCount:17}
  // Synthetic heel bevels rise at the outside edge. The two inside
  // vertices on each side keep touching the floor.
  const fitIdentity=(_,s)=>{
    const p=positions.slice(),lift=(s.detail.proportions.heelContour??0)*.001
    for(const k of [0,3,30,33])p[k+1]=lift
    return {positions:p,restPositions:p,rotations,restRotations:rotations,joints:[.08,.08,0,-.08,.08,0]}
  }
  const view={angle:'Back',marks:[],origin:{x:0,y:0},placement:{height:1,y:0},stature:1,pixel:1000,
    pointFor:()=> (p,k)=>({x:p[k*3],y:p[k*3+1]}),
    cuts:y=>{
      if(y<0)return []
      const edge=.05+.06*Math.min(1,y/.006)
      return [[-edge,-.05],[.05,edge]]
    },
    score:m=>1-Math.abs(m.positions[1]-.006)}
  const found=await refineFeet({body,fitIdentity},state,[view],()=>{},false,true)
  assert.ok(Math.abs(found.detail.proportions.heelContour-6)<.5)
  assert.ok(plantedPatches(positions,fitIdentity(false,found).positions))
})

test('automatic fitting rejects new toe crossings even if the bind triangles keep their orientation',async()=>{
  const state={detail:{proportions:{}},digits:{left:{},right:{}}}
  const rotations=[0,0,0,1,0,0,0,1]
  function fitIdentity(_,s){
    const width=.03*(1+(s.digits.ankleWidth??0)*.01)
    const {positions:p}=boxes(width,width)
    // Two disconnected triangles hidden above the measured rows.
    // Translate the second through the first only in the posed result.
    p.push(.07,.13,.01, .095,.13,.01, .08,.155,.01,
      .12,.14,-.01, .12,.14,.03, .134,.15,.03)
    const restPositions=p.slice()
    if(width>.03)for(let i=60;i<p.length;i+=3)p[i]-=.04
    return {positions:p,restPositions,rotations,restRotations:rotations,joints:[.08,.08,0,-.08,.08,0]}
  }
  const {triangles}=boxes(0,0)
  triangles.push(17,18,19,20,21,22)
  const body={jointNames:['foot_l','foot_r'],anchor:fitIdentity(false,state).positions,triangles,vertexCount:23}
  const view={angle:'Front',marks:[],cuts:()=>[[-.113,-.047],[.047,.113]],score:m=>m.positions[30]}
  const fit=()=>refineFeet({body,fitIdentity},state,[view],()=>{},false)
  assert.equal(await fit(),state)
  triangles.length-=3
  assert.ok((await fit()).digits.ankleWidth>5)
})
