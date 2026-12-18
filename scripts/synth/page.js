// Browser side of run.mjs, served by the dev server and imported into
// editor.html (window.humanoit). Renders random head variants from random
// cameras with exact vertex labels.
//
// Own scene, figure, lights and render targets; only the WebGL context and
// the loaded body are shared with the editor (the portrait sampler pattern).
import * as T from 'three'
import {createFigure} from '../../src/studio/figure.js'
import {makeLight} from '../../src/studio/rig-light.js'
import {evaluatePortrait} from '../../src/app/auto-align/portrait-sampler.js'
import {sliders} from '../../src/precision/solve/parameters.js'
import {allExpressionPresets} from '../../src/head/catalog.js'
import {projectVertices,multiply,visibility,depthResidual} from './project.js'
import {sampleSpec,applySliders,skinHex} from './sample.js'

const FULL_W=3000,FULL_H=2000 // full-frame sensor units (3:2), for setViewOffset

let S
export async function setup({size=384,ids,draws=1,stopEditorLoop=true}){
  const ctx=window.humanoit
  // Anatomy sliders (the Nose group) only deform once the Creator solver is
  // loaded; without it they silently do nothing.
  if(typeof ctx.body.head?.enableCreator!=='function')throw Error('No head Creator solver to enable.')
  await ctx.body.head.enableCreator()
  const {renderer}=ctx.stage
  if(stopEditorLoop)renderer.setAnimationLoop(null)
  const scene=new T.Scene(),light=makeLight(scene)
  const figure=await createFigure(ctx.body)
  scene.add(figure.group)
  const color=new T.WebGLRenderTarget(size,size,{colorSpace:T.SRGBColorSpace,samples:4})
  const depth=new T.WebGLRenderTarget(size,size,{type:T.FloatType,format:T.RGBAFormat,depthBuffer:true})
  const depthMaterial=new T.ShaderMaterial({side:T.FrontSide,
    // World position (rgb) and depth-buffer value (a) of the drawn surface.
    vertexShader:'varying vec3 vWorld;void main(){vec4 w=modelMatrix*vec4(position,1.);vWorld=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
    fragmentShader:'varying vec3 vWorld;void main(){gl_FragColor=vec4(vWorld,gl_FragCoord.z);}'})
  const neutral=structuredClone(ctx.s.head)
  const params=sliders(neutral)
  S={ctx,renderer,scene,light,figure,color,depth,depthMaterial,size,ids:Int32Array.from(ids),draws,params,neutral,
    rgba:new Uint8Array(4*size*size),zbuf:new Float32Array(4*size*size),
    canvas:new OffscreenCanvas(size,size),camera:new T.PerspectiveCamera(40,FULL_W/FULL_H,.05,10)}
  return {params:params.map(({key,label,region,lo,hi,side,shape})=>({key,label,region,lo,hi,side:side??null,shape:!!shape})),
    renderer:renderer.getContext().getParameter(renderer.getContext().getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)}
}

// Largest head-vertex displacement (mm) when each listed slider is set to its
// upper limit, against the neutral head. A zero means the slider is inert here.
export function sensitivity(keys){
  const {ctx,params,neutral}=S
  const at=sliders=>evaluatePortrait(ctx,{...ctx.s,head:{...applySliders(neutral,params,sliders),expression:{}}}).positions
  const base=at({}),out={}
  for(const key of keys){
    const p=params.find(p=>p.key+(p.side?':'+p.side:'')===key),m=at({[key]:p.hi})
    let max=0
    for(let v=0;v<24049;v++)max=Math.max(max,Math.hypot(m[3*v]-base[3*v],m[3*v+1]-base[3*v+1],m[3*v+2]-base[3*v+2]))
    out[key]=+(1000*max).toFixed(2)
  }
  return out
}

// Orbit the face centre at the spec's distance, then turn the camera so the
// face lands off the optical axis, then crop a square around the face.
function placeCamera(model,spec,headJoint){
  const {camera}=S,c=spec.camera
  const pivot=new T.Vector3().fromArray(model.joints,3*headJoint)
  pivot.y+=.052;pivot.z+=.024
  const vfov=2*Math.atan(12/c.focal),hfov=2*Math.atan(18/c.focal)
  camera.fov=T.MathUtils.radToDeg(vfov)
  camera.aspect=FULL_W/FULL_H
  camera.near=Math.max(.02,c.distance-.4);camera.far=c.distance+.6
  camera.clearViewOffset()
  const yaw=T.MathUtils.degToRad(c.yaw),pitch=T.MathUtils.degToRad(c.pitch)
  camera.position.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)).multiplyScalar(c.distance).add(pivot)
  camera.up.set(0,1,0)
  camera.lookAt(pivot)
  camera.rotateY(c.aimX*hfov/2)
  camera.rotateX(-c.aimY*vfov/2)
  camera.rotateZ(T.MathUtils.degToRad(c.roll))
  camera.updateProjectionMatrix();camera.updateMatrixWorld()
  // Face bounds in full-frame units from the labelled vertices.
  const vp=multiply(camera.projectionMatrix.elements,camera.matrixWorldInverse.elements)
  const p=projectVertices(model.positions,S.ids,S.figure.mesh.matrixWorld.elements,vp,FULL_W,FULL_H)
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity
  for(let i=0;i<p.length;i+=4){x0=Math.min(x0,p[i]);x1=Math.max(x1,p[i]);y0=Math.min(y0,p[i+1]);y1=Math.max(y1,p[i+1])}
  const side=Math.max(x1-x0,y1-y0)/c.fill
  const cx=(x0+x1)/2+c.jitterX*side,cy=(y0+y1)/2+c.jitterY*side
  camera.setViewOffset(FULL_W,FULL_H,cx-side/2,cy-side/2,side,side)
  camera.updateProjectionMatrix()
  return {crop:[cx-side/2,cy-side/2,side],pivot:pivot.toArray()}
}

function lookFor(spec){
  const l=spec.look
  return {...S.ctx.s.look,shade:'studio',light:l.light,lightAngle:l.lightAngle,keyElevation:l.keyElevation,exposure:l.exposure,
    skin:skinHex(l.skinTone),hair:l.hair,hairColor:l.hairColor,browColor:l.hairColor,eyeColor:l.eyeColor}
}

// Render one sample. Returns the JPEG (base64), the labels and timings.
export async function render(seed,{overlay=false,check=false,jpeg=.92,labelShift=0}={}){
  const t0=performance.now()
  const {ctx,renderer,scene,light,figure,color,depth,size,camera}=S
  const spec=sampleSpec(seed,{params:S.params,presets:allExpressionPresets})
  const head={...applySliders(S.neutral,S.params,spec.sliders),expression:spec.expression}
  const look=lookFor(spec)
  const state={...ctx.s,head,look}
  const model=evaluatePortrait(ctx,state)
  const t1=performance.now()
  scene.background=new T.Color(`rgb(${spec.look.background.join(',')})`)
  light.setMood(look.light,look)
  const view=placeCamera(model,spec,ctx.body.jointNames.indexOf('head'))
  const prev=renderer.getRenderTarget()
  try{
    for(let i=0;i<S.draws;i++){
      figure.update(model,look)
      if(figure.studio?.simulation)figure.studio.stop()
      renderer.setRenderTarget(color)
      renderer.shadowMap.needsUpdate=true
      renderer.clear()
      renderer.render(scene,camera)
    }
    renderer.readRenderTargetPixels(color,0,0,size,size,S.rgba)
    // Skin-only depth: the body mesh alone (the head skin is part of it),
    // so lashes, brows, eyes and hair do not count as occluders.
    const hidden=[]
    scene.traverse(o=>{if((o.isMesh||o.isPoints||o.isLine)&&o!==figure.mesh&&o.visible){hidden.push(o);o.visible=false}})
    const bg=scene.background
    scene.background=null;scene.overrideMaterial=S.depthMaterial
    renderer.setRenderTarget(depth)
    const clearColor=renderer.getClearColor(new T.Color()),clearAlpha=renderer.getClearAlpha()
    renderer.setClearColor(0x000000,1)
    renderer.clear()
    renderer.render(scene,camera)
    renderer.setClearColor(clearColor,clearAlpha)
    scene.overrideMaterial=null;scene.background=bg
    for(const o of hidden)o.visible=true
    renderer.readRenderTargetPixels(depth,0,0,size,size,S.zbuf)
  }finally{renderer.setRenderTarget(prev)}
  const t2=performance.now()
  // Labels from the exact matrices used to draw.
  const vp=multiply(camera.projectionMatrix.elements,camera.matrixWorldInverse.elements)
  const labels=projectVertices(model.positions,S.ids,figure.mesh.matrixWorld.elements,vp,size,size)
  // Instrument control only: move every label right by labelShift px so the
  // check below can be seen to report it.
  if(labelShift)for(let i=0;i<labels.length;i+=4)labels[i]+=labelShift
  const zAt=(x,y)=>S.zbuf[4*((size-1-y)*size+x)+3] // row 0 of the buffer is the bottom
  const visible=visibility(labels,zAt,size,size,camera.near,camera.far)
  // Image, flipped to row 0 = top.
  const g=S.canvas.getContext('2d'),img=g.createImageData(size,size)
  for(let y=0;y<size;y++)img.data.set(S.rgba.subarray(4*size*(size-1-y),4*size*(size-y)),4*size*y)
  g.putImageData(img,0,0)
  const image=await blob64(await S.canvas.convertToBlob({type:'image/jpeg',quality:jpeg}))
  let overlayImage=null
  if(overlay){
    for(let i=0;i<S.ids.length;i++){
      const x=labels[4*i],y=labels[4*i+1]
      g.fillStyle=['#ff3355','#ffd400','#00ff66'][visible[i]]
      g.fillRect(x-.5,y-.5,1,1)
    }
    overlayImage=await blob64(await S.canvas.convertToBlob({type:'image/png'}))
  }
  let residual=null,pixel=null
  if(check){
    residual=Array.from(S.ids,(_,i)=>visible[i]?+depthResidual(labels,i,zAt,size,size,camera.near,camera.far).toFixed(5):null)
    const world=new T.Vector3()
    const at=(x,y)=>{const k=4*((size-1-y)*size+x);return S.zbuf[k+3]<1?[S.zbuf[k],S.zbuf[k+1],S.zbuf[k+2]]:null}
    pixel=Array.from(S.ids,(id,i)=>visible[i]?pixelError(labels,i,world.fromArray(model.positions,3*id).applyMatrix4(figure.mesh.matrixWorld),at,size):null)
  }
  const t3=performance.now()
  return {seed,spec,camera:{...view,near:camera.near,far:camera.far,fov:camera.fov,aspect:camera.aspect,
      projection:Array.from(camera.projectionMatrix.elements),world:Array.from(camera.matrixWorld.elements)},
    labels:Array.from(S.ids,(_,i)=>[+labels[4*i].toFixed(3),+labels[4*i+1].toFixed(3),visible[i]]),
    image,overlay:overlayImage,residual,pixel,ms:{model:t1-t0,draw:t2-t1,encode:t3-t2,total:t3-t0}}
}

// Independent label check against the drawn surface: in a 7x7 window around
// the label, find the pixel whose rendered world position is nearest the
// vertex, and return the distance (px) from the label to that pixel's centre.
// Exact labels give at most ~.71 px (half a pixel diagonal); a label shifted
// by k px gives about k.
function pixelError(labels,i,vertex,at,size){
  const x=labels[4*i],y=labels[4*i+1],px=Math.floor(x),py=Math.floor(y)
  let best=Infinity,err=null
  for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
    const u=px+dx,v=py+dy
    if(u<0||v<0||u>=size||v>=size)continue
    const p=at(u,v)
    if(!p)continue
    const d=Math.hypot(p[0]-vertex.x,p[1]-vertex.y,p[2]-vertex.z)
    if(d<best){best=d;err=Math.hypot(u+.5-x,v+.5-y)}
  }
  return err===null?null:+err.toFixed(3)
}

async function blob64(blob){
  const b=new Uint8Array(await blob.arrayBuffer())
  let s=''
  for(let i=0;i<b.length;i+=32768)s+=String.fromCharCode(...b.subarray(i,i+32768))
  return btoa(s)
}
