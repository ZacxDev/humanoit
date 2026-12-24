// Candidate renders for the nose fit: the state drawn from the photo's front camera (auto-align/fit-iris.js
// probeView, as the mouth and iris fits draw it) with the matched look in studio shade, re-aimed at a native nose or
// chin view — the framing the networks were trained on (feat/nose-synth page.js noseCamera): a square centred on the
// midpoint of nasion and subnasale (or on the chin), NOSE_SIDE x MARGIN outer-canthus distances wide, axis-aligned,
// NATIVE px. Returns the view's pixels and the exact projected measure points in the view's px.
import {SRGBColorSpace,Vector3,WebGLRenderTarget} from 'three'
import {probeView} from '../../auto-align/probe-view.js'
import {POINTS,VERTEX} from './points.js'
import {NOSE_SIDE} from './frame.js'

export const NATIVE=512,MARGIN=1.6,FRAME_W=640,FRAME_H=768

// Network index -> head vertex id for every measure point.
export const PAIRS=Object.entries(POINTS).flatMap(([k,v])=>Array.isArray(v)?v.map((i,j)=>[i,VERTEX[k][j]]):[[v,VERTEX[k]]])

// The native view square (full-frame px) for projected points p (network-indexed): [x0, y0, side].
export function viewSquare(p,kind,margin=MARGIN){
  const c=kind==='chin'?p[POINTS.chin]:[(p[POINTS.nasion][0]+p[POINTS.base][0])/2,(p[POINTS.nasion][1]+p[POINTS.base][1])/2]
  const side=NOSE_SIDE*margin*Math.hypot(p[POINTS.ex[0]][0]-p[POINTS.ex[1]][0],p[POINTS.ex[0]][1]-p[POINTS.ex[1]][1])
  return [c[0]-side/2,c[1]-side/2,side]
}

// Points in full-frame px -> the native view's px, and back.
export const toView=(p,[x0,y0,s],n=NATIVE)=>p.map(q=>q&&[(q[0]-x0)*n/s,(q[1]-y0)*n/s])
export const toFrame=(p,[x0,y0,s],n=NATIVE)=>p.map(q=>q&&[q[0]*s/n+x0,q[1]*s/n+y0])

// A frame the fit must not read: the WebGL context was lost (now or at any
// point since the probe was made: frames drawn around a loss and restore can be
// black or stale), or the frame is blank. The nose step skips on it (step.js).
export class RenderLost extends Error{
  constructor(message){super(message);this.name='RenderLost'}
}
// Every pixel the same value: nothing was drawn (a rendered face never is).
export function blankFrame(buf){
  for(let i=4;i<buf.length;i++)if(buf[i]!==buf[i&3])return false
  return true
}

export function noseProbe(ctx,state,camera,freshShadows=true){
  const {renderer,figure,scene}=ctx.stage
  const surface=new WebGLRenderTarget(NATIVE,NATIVE,{colorSpace:SRGBColorSpace,samples:4})
  const buf=new Uint8Array(NATIVE*NATIVE*4)
  const v=new Vector3()
  let drawn=0
  // The event can fire between two renders and the context come back before the
  // next one; isContextLost() alone would miss that.
  const canvas=renderer.domElement
  let lost=false
  const onLost=()=>{lost=true}
  canvas?.addEventListener?.('webglcontextlost',onLost)
  const isLost=()=>lost||renderer.getContext?.()?.isContextLost?.()===true
  // Full-frame px of the measure points of model m under view (no view offset).
  function project(m,view){
    const p=[]
    for(const [i,id] of PAIRS){
      v.fromArray(m.positions,3*id).applyMatrix4(figure.mesh.matrixWorld).project(view)
      p[i]=[(v.x+1)/2*FRAME_W,(1-v.y)/2*FRAME_H]
    }
    return p
  }
  // m: ctx.fitIdentity(false, candidate). Returns {rgba, w, h, points (view px), square (full-frame px)}.
  async function render(m,kind){
    const view=probeView(ctx,m,camera,FRAME_W,FRAME_H)
    const p=project(m,view)
    const square=viewSquare(p,kind)
    view.setViewOffset(FRAME_W,FRAME_H,square[0],square[1],square[2],square[2])
    view.updateProjectionMatrix()
    if(isLost())throw new RenderLost('WebGL context lost')
    const prev=renderer.getRenderTarget()
    try{
      // The first frame a probe draws can show the figure as the viewport last left it (fit-iris.js): draw twice.
      do{
        figure.update(m,{...state.look,shade:'studio'})
        renderer.setRenderTarget(surface)
        renderer.clear()
        // The stage disables automatic shadow updates. Each candidate
        // owns its lighting, regardless of earlier discarded probes.
        if(freshShadows&&renderer.shadowMap)renderer.shadowMap.needsUpdate=true
        renderer.render(scene,view)
      }while(!drawn++)
      renderer.readRenderTargetPixels(surface,0,0,NATIVE,NATIVE,buf)
    }finally{
      renderer.setRenderTarget(prev)
      if(freshShadows&&renderer.shadowMap)renderer.shadowMap.needsUpdate=true
    }
    if(isLost())throw new RenderLost('WebGL context lost')
    if(blankFrame(buf))throw new RenderLost('blank render')
    const rgba=new Uint8ClampedArray(NATIVE*NATIVE*4)
    for(let i=0;i<NATIVE;i++)rgba.set(buf.subarray(4*NATIVE*i,4*NATIVE*(i+1)),4*NATIVE*(NATIVE-1-i))
    return {rgba,w:NATIVE,h:NATIVE,points:toView(p,square),square}
  }
  return {render,lost:isLost,dispose:()=>{
    canvas?.removeEventListener?.('webglcontextlost',onLost)
    surface.dispose()
  }}
}
