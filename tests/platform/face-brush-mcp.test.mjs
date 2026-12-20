import assert from 'node:assert/strict'
import test from 'node:test'
import {PerspectiveCamera,Vector3} from 'three'
import {runEditorCommand} from '../../src/automation/editor.js'
import {commands,permission} from '../../src/automation/protocol.js'
import {relaxFixture} from '../fixtures/face-relax.mjs'

const tool='humanoit_smooth_face'
const point={x:.6,y:.52}
const brush=(ctx,args,options={})=>runEditorCommand(ctx,'control',tool,args,options)

test('face brush accepts one bounded target and advertises defaults for a single local dab',()=>{
  const {inputSchema}=commands[tool]
  const settings={radiusMm:12,strength:40,passes:1,mirror:false,preview:false,mode:'smooth'}
  assert.deepEqual(inputSchema.parse({vertex:0}),{vertex:0,...settings})
  assert.deepEqual(inputSchema.parse({point}),{point:{...point,focus:'head',side:'both',angle:'front',width:1024,height:1024},...settings})
  assert.equal(permission(tool,{point}),'capture')
  assert.equal(permission(tool,{vertex:1}),'control')
  for(const args of [{},{point,vertex:1},{vertex:1,expectedVertex:1},{vertex:-1},{vertex:24049},
    {vertex:1.5},{point:{x:1.1,y:0}},{point:{...point,angle:'back'}},{point:{...point,width:4096}},
    {point:{...point,focus:'full'}},{point:{...point,side:'bothEyes'}},
    {point,mode:'erase'},{point,passes:0},{point,passes:33},{point,passes:1.5},{point,radiusMm:1},
    {point,radiusMm:41},{point,strength:0},{point,strength:101},{point,mirror:1},{point,save:true}])
    assert.equal(inputSchema.safeParse(args).success,false,JSON.stringify(args))
})

function editor(t){
  const original=globalThis.document
  globalThis.document={
    querySelector:()=>null,
    createElement:()=>({getContext:()=>({fillRect(){},drawImage(){}}),toDataURL:()=>'data:image/png;base64,AAAA'})
  }
  t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document})
  const {ctx,center}=relaxFixture()
  ctx.s.look={backdrop:'#112233'}
  ctx.undo=[]
  ctx.edit=function(write,phase){
    assert.equal(phase,'commit')
    this.undo.push(structuredClone(this.s))
    write(this.s)
  }
  return {ctx,center}
}

test('the brush checks control, capture, editor locks and the original character before picking',async t=>{
  const {ctx}=editor(t),args={point,preview:true},options={capture:true}
  assert.throws(()=>runEditorCommand(ctx,'inspect',tool,args,options),/Inspect only/)
  assert.throws(()=>runEditorCommand(ctx,'inspect',tool,{vertex:0}),/Inspect only/)
  assert.throws(()=>brush(ctx,args,{files:true}),/allow viewport captures/)
  ctx.pending={}
  assert.throws(()=>brush(ctx,args,options),/active edit/)
  ctx.pending=null
  ctx.s.engine='momentum'
  await assert.rejects(brush(ctx,args,options),/fitted face/)
  ctx.s.engine='epic'
  ctx.dom={references:{active:true}}
  await assert.rejects(brush(ctx,args,options),/character view/)
  ctx.dom.references.active=false
  ctx.s.rig={version:1,mode:'joints'}
  await assert.rejects(brush(ctx,args,options),/rig/)
  delete ctx.s.rig
  ctx.motion={active:true}
  await assert.rejects(brush(ctx,args,options),/motion/)
  ctx.motion.active=false
  const pending=brush(ctx,{vertex:0})
  ctx.s=structuredClone(ctx.s)
  await assert.rejects(pending,/character changed/)
  const abort=new AbortController()
  ctx.body.head.enablePicking=async()=>abort.abort()
  await assert.rejects(brush(ctx,{point},{...options,signal:abort.signal}),{name:'AbortError'})
  ctx.body.head.enablePicking=async()=>{ctx.s.head.scale=1.1}
  await assert.rejects(brush(ctx,{point},options),/character changed/)
  ctx.body.head.enablePicking=async()=>{ctx.s.camera={ortho:true}}
  await assert.rejects(brush(ctx,{point},options),/character changed/)
  ctx.body.head.enablePicking=async()=>{ctx.pending={}}
  await assert.rejects(brush(ctx,{point},options),/active edit/)
  assert.equal(ctx.undo.length,0)
})

// Capture a camera instead of an image. The projected pick must land at
// the requested fraction of the corresponding independently drawn tile.
function viewport(ctx,center){
  const camera=new PerspectiveCamera(32,2,.01,10),target=new Vector3(.12,1.55,.1)
  const renderer={
    domElement:{},getSize:v=>v.set(800,400),getPixelRatio:()=>2,
    setDrawingBufferSize(width,height,ratio){
      this.size=[width,height,ratio]
      Object.assign(this.domElement,{width:width*ratio,height:height*ratio})
    }
  }
  const orbit={target,update(){camera.lookAt(target);camera.updateMatrixWorld()}}
  camera.position.set(.43,1.68,1.3)
  orbit.update()
  const frames=[],initial=camera.position.clone(),rays=[],framing=[]
  ctx.stage={camera,renderer,orbit,model:{...ctx.model},figure:{group:{position:new Vector3(.12,0,0)}},
    render(){frames.push(camera.clone())}}
  ctx.view={
    save:()=>camera.position.clone(),
    restore(saved){camera.position.copy(saved);orbit.update()},
    focus(crop,angle,animated,side){
      framing.push([crop,animated,side])
      const yaw={front:0,threeQuarter:.65,left:Math.PI/2,right:-Math.PI/2}[angle]
      camera.position.set(Math.sin(yaw),0,Math.cos(yaw)).add(target)
      orbit.update()
    }
  }
  const head=ctx.body.head
  head.enablePicking=async()=>{}
  head.picker={query(model,ray,position){
    assert.equal(model,ctx.stage.model)
    assert.equal(position,ctx.stage.figure.group.position)
    rays.push(ray.clone())
    return {id:center,face:true,normal:ray.direction.clone().negate()}
  }}
  return {frames,rays,framing,restored(){
    assert.deepEqual(renderer.size,[800,400,2])
    assert.deepEqual(camera.position,initial)
    assert.equal(camera.aspect,2)
  }}
}

test('head points match front, angled, side and triptych captures and restore the live camera',async t=>{
  const {ctx,center}=editor(t),{frames,rays,framing,restored}=viewport(ctx,center)
  const options={capture:true},start=structuredClone(ctx.s)
  for(const [angle,focus='head',side='both'] of [
    ['front'],['threeQuarter'],['45'],['left'],['right'],['triptych'],
    ['front','mouth'],['triptych','mouth'],['front','eyes','left'],['45','eyes','right']
  ]){
    const width=angle==='triptych'?1536:800,height=512
    await runEditorCommand(ctx,'control','humanoit_capture',{focus,side,angle,width,height},options)
    const directions=angle==='triptych'?['front','threeQuarter','left']:[angle]
    for(const _ of directions)assert.deepEqual(framing.shift(),[focus,false,side])
    for(const direction of directions){
      const target={...point,focus,side,angle:direction,width:width/directions.length,height}
      const result=await brush(ctx,{point:target,preview:true},options)
      assert.deepEqual(framing.shift(),[focus,false,side])
      assert.equal(result.vertex,center)
      assert.equal(result.applied,false)
      assert.ok(result.count>0&&result.peakMm>0)
      const p=rays.shift().at(.75,new Vector3()).project(frames.shift())
      assert.ok(Math.abs(.5*(p.x+1)-point.x)<1e-8&&Math.abs(.5*(1-p.y)-point.y)<1e-8)
      restored()
    }
  }
  assert.deepEqual(ctx.s,start)
  assert.equal(ctx.undo.length,0)
})

test('misses, back faces, detached parts, stale picks and failed picks never write or leave the camera moved',async t=>{
  const {ctx,center}=editor(t),{restored}=viewport(ctx,center)
  const pick=args=>brush(ctx,{point,...args},{capture:true})
  await assert.rejects(pick({expectedVertex:center+1}),/expected vertex/)
  const picker=ctx.body.head.picker
  for(const hit of [null,{face:false,id:0},{face:true,id:center,normal:new Vector3(0,0,-1)}]){
    picker.query=()=>hit
    await assert.rejects(pick(),/visible point/)
    restored()
  }
  picker.query=()=>{throw Error('Synthetic picker failure')}
  await assert.rejects(pick(),/picker failure/)
  restored()
  assert.equal(ctx.undo.length,0)
})

test('multiple passes commit once, preview predicts the change, and restore only fades brush offsets',async t=>{
  const {ctx,center}=editor(t)
  viewport(ctx,center)
  ctx.s.head.smoothing={cheeks:25,paint:{1:14}}
  const start=structuredClone(ctx.s),target={vertex:center,passes:4}
  const restore={vertex:center,mode:'restore',strength:100,passes:32,radiusMm:40}
  assert.deepEqual(await brush(ctx,restore),{vertex:center,count:0,peakMm:0,applied:false})
  const preview=await brush(ctx,{...target,preview:true})
  assert.ok(preview.count>0&&preview.peakMm>0&&!preview.applied)
  assert.equal(ctx.undo.length,0)
  assert.deepEqual(ctx.s,start)
  const edit=await brush(ctx,{point,passes:4,expectedVertex:center},{capture:true})
  assert.deepEqual(edit,{...preview,applied:true})
  assert.equal(ctx.undo.length,1)
  assert.deepEqual(ctx.undo[0],start)
  assert.ok(ctx.s.head.localSmoothing[center])
  assert.ok((await brush(ctx,restore)).applied)
  assert.equal(ctx.undo.length,2)
  assert.deepEqual(ctx.s,start)
  ctx.edit=()=>{}
  await assert.rejects(brush(ctx,target),/editor rejected/)
  ctx.edit=write=>{const before=structuredClone(ctx.s);write(ctx.s);ctx.s=before}
  await assert.rejects(brush(ctx,target),/editor rejected/)
})

test('pins block direct edits and a small mirrored restore respects strength and radius',async t=>{
  const {ctx,center}=editor(t),other=center+4
  ctx.s.head.precision={points:{[center]:[0,0,0,5]}}
  await assert.rejects(brush(ctx,{vertex:center}),/protected/)
  delete ctx.s.head.precision
  ctx.body.head.mirrorVertex=i=>i===center?other:center
  ctx.s.head.localSmoothing={[center]:[0,0,.2],[other]:[0,0,.4]}
  const args={vertex:center,mode:'restore',radiusMm:2,strength:50}
  assert.deepEqual(await brush(ctx,{...args,preview:true}),{vertex:center,count:1,peakMm:.1,applied:false})
  assert.equal(ctx.undo.length,0)
  assert.deepEqual(await brush(ctx,{...args,mirror:true}),{vertex:center,count:2,peakMm:.2,applied:true})
  assert.deepEqual(ctx.s.head.localSmoothing,{[center]:[0,0,.1],[other]:[0,0,.2]})
  assert.equal(ctx.undo.length,1)
})
