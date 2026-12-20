// Browser side of run.mjs, served by the dev server and imported into
// editor.html (window.humanoit). Renders random head variants from random
// cameras with exact vertex labels.
//
// Own scene, figure, lights and render targets; only the WebGL context and
// the loaded body are shared with the editor (the portrait sampler pattern).
//
// P1 realism: the body stands in the relaxed pose (arms down), sometimes
// with a hand raised in front of the face; a CC0 HDRI is both the
// background (seen through the same camera) and image-based light, mixed
// with the studio rig; the colour pass is linear half-float, metered on the
// face, tone-mapped with a filmic curve and degraded like a camera
// (tone.js). The labels and the visibility pass are unchanged from P0.
import * as T from 'three'
import {HDRLoader} from 'three/examples/jsm/loaders/HDRLoader.js'
import {createFigure} from '../../src/studio/figure.js'
import {makeLight} from '../../src/studio/rig-light.js'
import {evaluatePortrait} from '../../src/app/auto-align/portrait-sampler.js'
import {sliders} from '../../src/precision/solve/parameters.js'
import {allExpressionPresets} from '../../src/head/catalog.js'
import {projectVertices,multiply,visibility,depthResidual} from './project.js'
import {sampleSpec,sampleRealism,handAngles,applySliders,skinHex,rng,pairExpression} from './sample.js'
import {meterExposure,luminance,srgbDecode,lightness,tonePixel,toneImage,vignette,gaussianBlur,sensorNoise,skinStats,halfTable} from './tone.js'

const FULL_W=3000,FULL_H=2000 // full-frame sensor units (3:2), for setViewOffset
// Label regions that count as skin for metering and the skin measure.
const skinRegions=new Set(['nose','cheek_L','cheek_R','cheekbone_L','cheekbone_R','forhead_L','forhead_R','chin','jaw','jaw_L','jaw_R'])
// How much of the HDRI's colour cast the white balance removes, by light mode.
const envShare={rig:.3,mixed:.7,env:1}

let S
export async function setup({size=384,ids,regions,draws=1,envs=[],gestures=null,stopEditorLoop=true}){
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
  // Linear colour: no output conversion and no tone mapping (three.js tone
  // maps only the default framebuffer), so tone.js owns image formation.
  const color=new T.WebGLRenderTarget(size,size,{type:T.HalfFloatType,colorSpace:T.LinearSRGBColorSpace,samples:4})
  const depth=new T.WebGLRenderTarget(size,size,{type:T.FloatType,format:T.RGBAFormat,depthBuffer:true})
  const depthMaterial=new T.ShaderMaterial({side:T.FrontSide,
    // World position (rgb) and depth-buffer value (a) of the drawn surface.
    vertexShader:'varying vec3 vWorld;void main(){vec4 w=modelMatrix*vec4(position,1.);vWorld=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
    fragmentShader:'varying vec3 vWorld;void main(){gl_FragColor=vec4(vWorld,gl_FragCoord.z);}'})
  const neutral=structuredClone(ctx.s.head)
  const params=sliders(neutral)
  S={ctx,renderer,scene,light,figure,color,depth,depthMaterial,size,ids:Int32Array.from(ids),draws,params,neutral,envs,gestures,
    skin:Uint8Array.from(regions??[],r=>skinRegions.has(r)?1:0),
    half:new Uint16Array(4*size*size),lin:new Float32Array(4*size*size),table:halfTable(),
    zbuf:new Float32Array(4*size*size),pmrem:new T.PMREMGenerator(renderer),env:null,
    canvas:new OffscreenCanvas(size,size),camera:new T.PerspectiveCamera(40,FULL_W/FULL_H,.05,10)}
  return {params:params.map(({key,label,region,lo,hi,side,shape})=>({key,label,region,lo,hi,side:side??null,shape:!!shape})),
    renderer:renderer.getContext().getParameter(renderer.getContext().getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)}
}

// Load HDRI `index` (kept until a different one is asked for). Normalises
// by the solid-angle-weighted mean luminance with the brightest 1% clipped
// (a sun disc would otherwise set the level), and records the mean colour
// for white balance.
async function useEnv(index){
  if(S.env?.index===index)return S.env
  const e=S.envs[index]
  const tex=await new HDRLoader().setDataType(T.FloatType).loadAsync(e.url)
  tex.mapping=T.EquirectangularReflectionMapping
  const {width:w,height:h,data}=tex.image
  const lum=[],rgb=[0,0,0]
  let wsum=0
  for(let y=0;y<h;y+=4){
    const wt=Math.cos((y+.5)/h*Math.PI-Math.PI/2)
    for(let x=0;x<w;x+=4){
      const k=4*(y*w+x)
      lum.push([luminance(data[k],data[k+1],data[k+2]),wt,k])
    }
  }
  const sorted=lum.map(l=>l[0]).sort((a,b)=>a-b),cap=sorted[Math.floor(.99*sorted.length)]
  let mean=0
  for(const [l,wt,k] of lum){
    const c=Math.min(l,cap),s=l>0?c/l:0
    mean+=wt*c;wsum+=wt
    for(let j=0;j<3;j++)rgb[j]+=wt*data[k+j]*s
  }
  mean/=wsum
  const ry=luminance(...rgb)
  const target=S.pmrem.fromEquirectangular(tex)
  if(S.env){S.env.tex.dispose();S.env.target.dispose()}
  S.env={index,id:e.id,tex,target,mean,color:rgb.map(c=>c/ry)}
  return S.env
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

// The face centre the camera orbits: the head joint, raised and brought forward.
function pivotOf(model,headJoint){
  const pivot=new T.Vector3().fromArray(model.joints,3*headJoint)
  pivot.y+=.052;pivot.z+=.024
  return pivot
}

// Orbit the face centre at the spec's distance, then turn the camera so the
// face lands off the optical axis, then crop a square around the face.
function placeCamera(model,spec,headJoint){
  const {camera}=S,c=spec.camera
  const pivot=pivotOf(model,headJoint)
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

// P2c/P2d native crop view: after placeCamera, re-aim the same camera's view
// offset at a crop framing (centre = mean of the nv.centre labels: nasion and
// subnasale for the nose, the chin vertex for the chin; side = nv.side x
// outer-canthus distance) times nv.margin, axis-aligned, in full-frame sensor
// units. Same camera position, lens and scene.
// nv: {centre: [label indices], ex0, ex1, side, margin}.
function noseCamera(model,nv){
  const {camera}=S
  camera.clearViewOffset();camera.updateProjectionMatrix()
  const vp=multiply(camera.projectionMatrix.elements,camera.matrixWorldInverse.elements)
  const p=projectVertices(model.positions,S.ids,S.figure.mesh.matrixWorld.elements,vp,FULL_W,FULL_H)
  const at=i=>[p[4*i],p[4*i+1]]
  const [ax,ay]=at(nv.ex0),[qx,qy]=at(nv.ex1)
  const cx=nv.centre.reduce((s,i)=>s+at(i)[0],0)/nv.centre.length,cy=nv.centre.reduce((s,i)=>s+at(i)[1],0)/nv.centre.length
  const side=nv.side*Math.hypot(ax-qx,ay-qy)*nv.margin
  camera.setViewOffset(FULL_W,FULL_H,cx-side/2,cy-side/2,side,side)
  camera.updateProjectionMatrix()
  return [cx-side/2,cy-side/2,side]
}

function lookFor(spec,realism){
  const l=spec.look
  return {...S.ctx.s.look,shade:'studio',light:l.light,lightAngle:l.lightAngle,keyElevation:l.keyElevation,
    exposure:Math.log2(realism.light.rigGain),ambientPower:realism.light.ambient,
    skin:skinHex(l.skinTone),hair:l.hair,hairColor:l.hairColor,browColor:l.hairColor,eyeColor:l.eyeColor}
}

// Render one sample. Returns the JPEG (base64), the labels, the sample
// record (spec, realism draws, camera, measurements) and timings.
// override (evaluation sweeps): {sliders, expression} replace the sampled
// ones, {camera, look} are merged into them, angles (joint angles) are added, and realismSeed draws the
// lighting/camera-degradation stream from another seed so paired renders
// (same face, other expression or distance) can share their lighting.
// pair (P2e, 0 or 1): render the seed's sample with its expression replaced by
// sample.js pairExpression (0 neutral, 1 smiling); everything else, realism
// included, is the seed's; only the sensor-noise stream differs (noiseSeed).
// The sample's spec, realism draws and character state (shared by render and worldPoints).
function prepare(seed,override,pair){
  const spec=sampleSpec(seed,{params:S.params,presets:allExpressionPresets})
  if(override){
    if(override.sliders)spec.sliders={...override.sliders}
    if(override.expression)spec.expression={...override.expression}
    if(override.camera)spec.camera={...spec.camera,...override.camera}
    if(override.look)spec.look={...spec.look,...override.look}
  }
  if(pair!==null){
    if(!allExpressionPresets.smile)throw Error('No smile preset in the catalog')
    spec.expression=pairExpression(seed,pair,spec.expression,allExpressionPresets.smile.values)
    spec.pair=pair
  }
  let realism=sampleRealism(override?.realismSeed??seed,{envs:S.envs.length,gestures:S.gestures?.gestures.length??0})
  // override.handSeed (P3d lighting pairs): the hand occluder of another seed's realism draw, so both pair members
  // carry the same hand (or none) while their lighting differs.
  if(override?.handSeed!=null)realism={...realism,hand:sampleRealism(override.handSeed,{envs:S.envs.length,gestures:S.gestures?.gestures.length??0}).hand}
  // override.realism (P3c estimator): explicit lighting/degradation values merged onto the drawn ones.
  if(override?.realism){
    const o=override.realism
    realism={...realism,...o,env:{...realism.env,...o.env},light:{...realism.light,...o.light},
      camera:{...realism.camera,...o.camera,noise:{...realism.camera.noise,...o.camera?.noise}}}
  }
  const head={...applySliders(S.neutral,S.params,spec.sliders),expression:spec.expression}
  const look=lookFor(spec,realism)
  const hand=realism.hand?S.gestures.gestures[realism.hand.gesture]:null
  // override.angles (P3 real-photo fits): joint angles, e.g. a fitted head turn, over the hand's.
  const angles={...hand?handAngles(hand,S.gestures.keys,S.gestures.limits,realism.hand.jitter):{},...override?.angles}
  const state={...S.ctx.s,head,look,pose:'relaxed',angles}
  return {spec,realism,look,hand,state}
}

// P3b: the labelled vertices in world space (metres) and the camera orbit pivot of a sample, without drawing.
export function worldPoints(seed,{override=null,pair=null}={}){
  const {state}=prepare(seed,override,pair)
  const model=evaluatePortrait(S.ctx,state)
  const m=S.figure.mesh.matrixWorld,v=new T.Vector3(),points=[]
  for(const id of S.ids){v.fromArray(model.positions,3*id).applyMatrix4(m);points.push([v.x,v.y,v.z])}
  return {points,pivot:pivotOf(model,S.ctx.body.jointNames.indexOf('head')).toArray()}
}

export async function render(seed,{overlay=false,check=false,labelShift=0,augment=true,override=null,noseView=null,pair=null,noiseSeed=null}={}){
  const t0=performance.now()
  const {ctx,renderer,scene,light,figure,color,depth,size,camera}=S
  // A lost GPU context renders blank frames with valid labels: fail loudly (run.mjs retries on a new page).
  if(renderer.getContext().isContextLost())throw Error('WebGL context lost')
  const {spec,realism,look,hand,state}=prepare(seed,override,pair)
  const model=evaluatePortrait(ctx,state)
  const env=S.envs.length?await useEnv(realism.env.index):null
  const t1=performance.now()
  if(env){
    const k=realism.env.level/env.mean,yaw=T.MathUtils.degToRad(realism.env.yaw)
    scene.environment=env.target.texture;scene.environmentIntensity=k
    scene.background=realism.env.blur>0?env.target.texture:env.tex
    scene.backgroundIntensity=k;scene.backgroundBlurriness=realism.env.blur
    scene.environmentRotation.set(0,yaw,0);scene.backgroundRotation.set(0,yaw,0)
  }else scene.background=new T.Color(`rgb(${spec.look.background.join(',')})`).convertSRGBToLinear()
  light.setMood(look.light,look)
  const view=placeCamera(model,spec,ctx.body.jointNames.indexOf('head'))
  // noseView: keep the face crop for mapping between the two views, then
  // render the native nose view instead (P2c).
  if(noseView){view.faceCrop=view.crop;view.crop=noseCamera(model,noseView)}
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
    renderer.readRenderTargetPixels(color,0,0,size,size,S.half)
    // Skin-only depth: the body mesh alone (the head skin and the hands are
    // part of it), so lashes, brows, eyes and hair do not count as
    // occluders but a raised hand does.
    const hidden=[]
    scene.traverse(o=>{if((o.isMesh||o.isPoints||o.isLine)&&o!==figure.mesh&&o.visible){hidden.push(o);o.visible=false}})
    const bg=scene.background,envMap=scene.environment
    scene.background=null;scene.environment=null;scene.overrideMaterial=S.depthMaterial
    renderer.setRenderTarget(depth)
    const clearColor=renderer.getClearColor(new T.Color()),clearAlpha=renderer.getClearAlpha()
    renderer.setClearColor(0x000000,1)
    renderer.clear()
    renderer.render(scene,camera)
    renderer.setClearColor(clearColor,clearAlpha)
    scene.overrideMaterial=null;scene.background=bg;scene.environment=envMap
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
  // Linear image, flipped to row 0 = top.
  const {half,lin,table}=S
  for(let y=0;y<size;y++){
    const src=4*size*(size-1-y),dst=4*size*y
    for(let i=0;i<4*size;i++)lin[dst+i]=table[half[src+i]]
  }
  // Meter on visible skin labels.
  const points=[]
  for(let i=0;i<S.ids.length;i++)if(visible[i]===2&&S.skin[i])points.push([Math.floor(labels[4*i]),Math.floor(labels[4*i+1])])
  const ys=points.map(([x,y])=>{const k=4*(y*size+x);return luminance(lin[k],lin[k+1],lin[k+2])}).sort((a,b)=>a-b)
  const faceY=ys.length?ys[ys.length>>1]:NaN
  const tone=skinHex(spec.look.skinTone),skinL=lightness(...[1,3,5].map(i=>parseInt(tone.slice(i,i+2),16)))
  const exposure=meterExposure(faceY,skinL,{ev:realism.ev})
  // White balance: remove part of the HDRI's cast, then jitter.
  const cam=realism.camera,share=env?envShare[realism.light.mode]*cam.wbStrength:0
  let wb=[0,1,2].map(c=>env?env.color[c]**-share:1)
  // The face is lit by the sun or a lamp as much as by the HDRI's average
  // (a blue sky's mean would turn a sunlit face yellow), so cap the
  // correction at +-25% per channel before the jitter.
  const w0=luminance(...wb)
  wb=wb.map((c,i)=>Math.min(1.25,Math.max(.8,c/w0))*cam.wbJitter[i])
  const wy=luminance(...wb);wb=wb.map(c=>c/wy)
  // Skin measure on the clean image (before write-time augmentation).
  const px=[0,0,0],clean=new Uint8ClampedArray(4*points.length)
  points.forEach(([x,y],j)=>{const k=4*(y*size+x);tonePixel(lin[k],lin[k+1],lin[k+2],exposure,wb,1,px);clean.set(px,4*j)})
  const skin=skinStats(clean,points.length,points.map((_,j)=>[j,0]))
  // Write-time camera degradation; none of it moves a pixel.
  let jpeg=.92
  if(augment){
    const r=rng((noiseSeed??seed)^0x2545f491)
    vignette(lin,size,size,cam.vignette)
    gaussianBlur(lin,size,size,cam.blur)
    sensorNoise(lin,size,size,{exposure,...cam.noise},r)
    jpeg=cam.jpeg/100
  }
  const rgba=toneImage(lin,size,size,{exposure,wb,saturation:augment?cam.saturation:1})
  const g=S.canvas.getContext('2d')
  g.putImageData(new ImageData(rgba,size,size),0,0)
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
  if(renderer.getContext().isContextLost())throw Error('WebGL context lost')
  const counts=[0,0,0]
  for(const v of visible)counts[v]++
  return {seed,spec,realism,camera:{...view,near:camera.near,far:camera.far,fov:camera.fov,aspect:camera.aspect,
      projection:Array.from(camera.projectionMatrix.elements),world:Array.from(camera.matrixWorld.elements)},
    measure:{env:env?.id??null,envMean:env?+env.mean.toPrecision(4):null,faceY:+faceY.toPrecision(4),skinToneL:+skinL.toFixed(2),
      exposure:+exposure.toPrecision(4),wb:wb.map(c=>+c.toFixed(4)),skin,hand:hand?.name??null,visibility:counts},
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
