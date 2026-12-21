import {test} from 'node:test'
import assert from 'node:assert/strict'
import {drawingMask,drawingView,registerDrawings} from '../../src/app/auto-align/drawing.js'
import {cameraDefaults} from '../../src/app/reference-data.js'

const base={x:0,y:-.1,height:2}
const zero={x:0,y:0,z:0}
const close=(a,b,eps=1e-8)=>assert.ok(Math.abs(a-b)<eps,`${a} versus ${b}`)

// Mirrored turnarounds at 5 mm per source pixel. The lower heel line,
// margins and resolution may differ even with a shared body and pose.
function sheet({scale=1,dx=0,dy=0,heel=0,width=0,reach=0,plain=false,parallel=false}={}){
  const h=400*scale,w=300*scale
  const pixels=new Uint8Array(w*h*4).fill(255)
  function rect(left,top,right,bottom){
    for(let y=(top+dy)*scale;y<(bottom+dy)*scale;y++)
      for(let x=(150+left+dx)*scale;x<(150+right+dx)*scale;x++){
        const i=(y*w+x)*4
        pixels.fill(24,i,i+3)
      }
  }
  if(plain)rect(-32,20,32,380)
  else if(parallel){
    rect(-32,20,32,205)
    rect(-32,205,-6,380)
    rect(6,205,32,380)
  }else{
    rect(-20-width,20,20+width,70)
    rect(-11,70,11,100)
    rect(-53,90,53,112)
    rect(-31-width,111,31+width,168)
    rect(-39-width,168,39+width,206)
    rect(-53,110,-44,214)
    rect(44,110,53+reach,214)
    rect(-35-width,206,-6,380-heel)
    rect(6,206,35+width,380-heel)
  }
  return drawingMask(pixels,w,h)
}

const body={triangles:[0,1,2,0,2,3]}
const view=(angle,item=base,canvas=sheet(),offset=zero,inspect=false,visible)=>
  drawingView(body,{angle,key:angle,item:()=>item},canvas,1.8,offset,inspect,visible)

test('a matching front and back register the torso and legs without aligning heels or moving the side',()=>{
  const f={...base,x:.005},b={height:2.014,y:-.118,x:.01}
  const front=view('Front',f),back=view('Back',b,sheet({heel:4,dx:-1}))
  const side=view('Side',{...base,x:-.04})
  const original=structuredClone([f,b,side.placement])
  assert.equal(registerDrawings([back,side,front]),true)
  assert.deepEqual([f,b,side.placement],original)
  assert.deepEqual(front.placement,base)
  close(back.placement.x,.005)
  close(back.placement.height,base.height)
  close(back.placement.y,base.y)
  close(front.cuts(.65)[1][0],back.cuts(.65)[1][0])
  assert.equal(registerDrawings([back,front]),false)
})

test('calibration survives different page sizes, vertical margins and mirrored figure offsets',()=>{
  const position={x:.04,y:.01,z:-.02}
  const front=view('Front',{...base,x:.037,y:-.09},sheet(),position)
  const back=view('Back',{height:2.01,x:-.039,y:-.09},sheet({scale:2,dy:2,heel:4}),position)
  assert.equal(registerDrawings([front,back]),true)
  close(front.placement.x,.04)
  close(back.placement.x,-.04)
  close(back.placement.y,-.08)
  close(back.placement.height,2)
  assert.equal(back.pixel,800)
  assert.equal(back.stature,1.8)
  assert.equal(registerDrawings([front,back]),false)
})

test('large offsets, asymmetric poses, inconsistent shapes and missing landmarks do not recalibrate',()=>{
  for(const [options,x] of [[{},.015],[{reach:12},.003],[{width:8},.003],[{plain:true},.003]]){
    const views=[view('Front',{...base,x:.005}),view('Back',{...base,x},sheet(options))]
    const before=structuredClone(views.map(v=>v.placement))
    assert.equal(registerDrawings(views),false)
    assert.deepEqual(views.map(v=>v.placement),before)
  }
  assert.equal(registerDrawings([view('Front')]),false)
  const strips=sheet({parallel:true}),item={...base,x:.005}
  assert.equal(registerDrawings([view('Front',item,strips),view('Back',item,strips)]),false)
  assert.equal(registerDrawings([view('Front',item,sheet(),zero,true),view('Back')]),false)
})

test('a side drawing retains the interior ink and its source position',()=>{
  const side=view('Side',base,sheet())
  assert.equal(side.ink.w,300)
  assert.equal(side.ink.h,400)
  assert.equal(side.ink.g[0],255)
  assert.equal(side.ink.g[125*300+150],24)
  assert.equal(view('Front').ink,undefined)
})

test('inspection and fitting measure the current lens before considering camera changes',()=>{
  const camera={...cameraDefaults,yaw:8,pitch:12,frame:2,pivot:.9,ortho:false,animeFit:true}
  const item={...base,camera},image=sheet()
  const inspect=view('Front',item,image,zero,true)
  const fit=view('Front',item,image)
  const point=[.2,.48,.1],project=v=>v.pointFor()(point,0)
  assert.notDeepEqual(project(fit),{x:.2,y:.48})
  assert.deepEqual(project(inspect),project(fit))
  const before=fit.cuts(.6)
  fit.setCamera(camera)
  assert.deepEqual(project(inspect),project(fit))
  assert.deepEqual(fit.cuts(.6),before)
  assert.equal(fit.placement.camera,camera)
  fit.setCamera(null)
  assert.deepEqual(fit.placement,base)
  assert.equal(item.camera,camera)
  assert.throws(()=>view('Front',{...item,camera:{...camera,animeFit:false}},image),/orthographic/)
})

test('scoring and projected contour samples both use the displayed topology',()=>{
  const model={positions:[-.16,0,0, .16,0,0, .16,1,0, -.16,1,0]}
  const visible=m=>({positions:[...m.positions, .16,1.8,0, -.16,1.8,0]})
  visible.triangles=[0,1,4,0,4,5]
  const canvas=sheet({plain:true})
  const source=view('Front',base,canvas)
  const render=view('Front',base,canvas,zero,false,visible)
  assert.ok(source.score(model)<.57)
  assert.ok(render.score(model)>.98)
  const frame=render.frameFor(model)
  assert.equal(frame.triangles,visible.triangles)
  assert.deepEqual(frame.xy.slice(0,8),source.frameFor(model).xy)
  assert.ok(Math.abs(frame.xy[9]-1.8)<1e-6)
  assert.equal(frame.xy.length,12)
})
