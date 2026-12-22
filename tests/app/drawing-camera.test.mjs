import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {cameraForReference} from '../../src/app/reference-camera.js'
import {cameraDefaults,validateReference} from '../../src/app/reference-data.js'
import {drawingProjection,refineDrawingCameras} from '../../src/app/auto-align/drawing-camera.js'
import {drawingMask,drawingView} from '../../src/app/auto-align/drawing.js'
import {silhouette} from '../../src/app/auto-align/silhouette.js'

const origin={x:0,y:0,z:0}
const defaults={...cameraDefaults,frame:2,pivot:.9}
test('drawing projections reproduce the board, including model translation and manual lenses',()=>{
  const offset={x:.025,y:.01,z:.065}
  const p=[0,0,0,.17,.64,-.21]
  for(const angle of ['Front','Side','Back'])for(const camera of [
    null,{...defaults,pitch:6.2,yaw:1,size:99},
    {...defaults,ortho:false,focal:80,pitch:4.4,roll:.6,yaw:-.5,x:.004,y:-.005,size:99.5}]){
    const {x,y}=drawingProjection(angle,camera,offset)(p,1)
    const lens=cameraForReference()(angle,camera,420,660,320,190,600)
    const q=new Vector3().fromArray(p,3).add(offset).project(lens)
    assert.ok(Math.abs((q.x+1)*210-(190+x*320))<1e-6)
    assert.ok(Math.abs((1-q.y)*330-(600-y*320))<1e-6)
  }
})

test('band scores use the same pixel grid and include disjoint foreground and background errors',()=>{
  const read=silhouette({ratio:1,inside:(x,y)=>Math.abs(x)<.125},[0,1,2,0,2,3],{height:128,cuts:[.25,.75]})
  const regions=[]
  const overlap=read([-.125,0,.125,0,.125,.75,-.125,.75],{x:0,y:0,height:1},regions)
  assert.equal(overlap,.75)
  assert.deepEqual(regions,[0,1,1])
})

// Independent fixture made from flat boxes. Rasterize the projected
// triangles with signed pixel-centre edge tests, not the solver's spans.
function scene(){
  const positions=[],triangles=[]
  function box(x,y,z,w,h,d){
    const base=positions.length/3
    for(const u of [-1,1])for(const v of [-1,1])for(const t of [-1,1])
      positions.push(x+w*u/2,y+h*v/2,z+d*t/2)
    for(const [a,b,c,e] of [[0,1,3,2],[4,5,7,6],[0,1,5,4],[2,3,7,6],[0,2,6,4],[1,3,7,5]])
      triangles.push(...[a,b,c,a,c,e].map(i=>base+i))
  }
  box(0,1.65,0,.2,.3,.2)
  box(0,1.21,0,.32,.58,.24)
  for(const sign of [-1,1]){
    box(.1*sign,.49,0,.1,.86,.13)
    box(.1*sign,.045,.06,.105,.09,.26)
  }
  return {positions,triangles}
}

function reference(body,angle,camera){
  const n=384
  const item={name:'test',x:0,y:-.1,height:2,flip:false}
  const lens=cameraForReference()(angle,camera,n,n,n/2,n/2,.95*n)
  const vertices=[]
  for(let i=0;i<body.positions.length;i+=3){
    const p=new Vector3().fromArray(body.positions,i).project(lens)
    vertices.push([(p.x+1)*n/2,(1-p.y)*n/2])
  }
  const rgba=new Uint8Array(n*n*4).fill(255)
  for(let i=0;i<body.triangles.length;i+=3){
    const [a,b,c]=body.triangles.slice(i,i+3).map(j=>vertices[j])
    const xs=[a[0],b[0],c[0]],ys=[a[1],b[1],c[1]]
    for(let y=Math.floor(Math.min(...ys));y<Math.max(...ys);y++)
      for(let x=Math.floor(Math.min(...xs));x<Math.max(...xs);x++){
        const edge=(u,v)=>(x+.5-u[0])*(v[1]-u[1])-(y+.5-u[1])*(v[0]-u[0])
        const ab=edge(a,b),bc=edge(b,c),ca=edge(c,a)
        if(ab*bc>=0&&bc*ca>=0&&ab*ca>=0)rgba.fill(40,(y*n+x)*4,(y*n+x)*4+3)
      }
  }
  const mask=drawingMask(rgba,n,n)
  return drawingView(body,{key:'reference'+angle,angle,item:()=>item},mask,1.8,origin,true)
}

test('one standing mesh gains a projected near and far foot without changing its shape or the drawing',async()=>{
  const body=scene(),initial=structuredClone(body)
  const view=reference(body,'Side',{...defaults,ortho:false,pitch:4,focal:110,y:.006,size:99})
  const placement={...view.placement}
  const before=view.score(body)
  const cameras=await refineDrawingCameras({body,fitIdentity:()=>body},{},[view],async()=>{})
  const camera=cameras.get(view.key)
  assert.ok(camera?.animeFit)
  assert.ok(Math.abs(camera.pitch)<=10&&Math.abs(camera.yaw)<=4)
  validateReference({...placement,name:'test',flip:false,camera})
  assert.deepEqual(view.placement,placement)
  view.setCamera(camera)
  assert.ok(view.score(body)>before+.01)
  const state={attachments:{[view.key]:{camera}}}
  const repeat=await refineDrawingCameras({body,fitIdentity:()=>body},state,[view],async()=>{})
  assert.equal(repeat.size,0)
  assert.deepEqual(view.placement.camera,camera)
  view.setCamera(undefined)
  assert.equal(view.score(body),before)
  assert.deepEqual(body,initial)
})

test('an exact orthographic match, a manual camera and unavailable data stay untouched',async()=>{
  const body=scene(),ctx={body,fitIdentity:()=>body}
  const view=reference(body,'Back',defaults)
  const none=await refineDrawingCameras(ctx,{},[view],async()=>{})
  assert.equal(none.size,0)
  const state={attachments:{[view.key]:{camera:{...defaults,ortho:false}}}}
  const manual=await refineDrawingCameras({},state,[view,{}],async()=>{})
  assert.equal(manual.size,0)
})

test('a partially hidden far sole can calibrate without shortening the shared foot',async()=>{
  const body=scene(),drawing=scene()
  // The rear sheet stops partway along both toes. Only shorten the
  // reference proxy, leaving the actual fitted geometry intact.
  for(let i=2;i<drawing.positions.length;i+=3){
    if(drawing.positions[i-1]<.10&&drawing.positions[i]>.1)drawing.positions[i]=.15
  }
  const view=reference(drawing,'Back',{...defaults,ortho:false,pitch:6,focal:150})
  const cameras=await refineDrawingCameras({body,fitIdentity:()=>body},{},[view],async()=>{})
  assert.ok(cameras.has(view.key))
  view.setCamera(cameras.get(view.key))
  const {score,regions}=view.scoreShared(body,true)
  assert.ok(score>.992)
  assert.ok(regions.at(-1)>.999)
  assert.deepEqual(body,scene())
})

test('a saved rear camera respects regional scores and cancellation never applies a partial fit',async()=>{
  const body=scene(),ctx={body,fitIdentity:()=>body}
  const view=reference(body,'Back',{...defaults,ortho:false,pitch:6,focal:110})
  const placement={...view.placement}
  await assert.rejects(refineDrawingCameras(ctx,{},[view],async()=>{throw Error('Cancelled')}),/Cancelled/)
  assert.deepEqual(view.placement,placement)
  const {mask}=view
  const cuts=[.845,.495,.076].map(t=>1-(t*1.8-placement.y)/placement.height)
  const score=silhouette(mask,body.triangles,{height:mask.h,cuts})
  function measure(){
    const {xy}=view.frameFor(body)
    const bands=[]
    const full=score(xy,placement,bands)
    return {bands,full}
  }
  const base=measure()
  const cameras=await refineDrawingCameras(ctx,{},[view],async()=>{})
  const camera=cameras.get(view.key)
  assert.ok(camera?.animeFit)
  view.setCamera(camera)
  const next=measure()
  assert.ok(next.full>base.full+.001)
  assert.ok(next.bands.every((v,i)=>v>=base.bands[i]-.002))
})
