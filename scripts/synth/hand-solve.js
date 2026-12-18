import * as T from 'three'
import {createFigure} from '../../src/studio/figure.js'
import {makeLight} from '../../src/studio/rig-light.js'
import {evaluatePortrait} from '../../src/app/auto-align/portrait-sampler.js'

// Hand-occluder gestures for the synthetic generator (browser module, run
// in an editor page like page.js; produced scripts/synth/hands.json).
//
// Solve arm offsets (degrees, on top of the 'relaxed' pose) that bring the
// palm to a point `ahead` metres in front of face vertex `vertex`, palm
// facing the face. Coordinate descent with shrinking steps.
export async function run(ctx,gestures,{render=true}={}){
  const J=n=>ctx.body.jointNames.indexOf(n)
  const out={solutions:{},__png:{}}
  const base={...ctx.s,pose:'relaxed',angles:{}}
  const neutral=evaluatePortrait(ctx,base)
  const t0=performance.now()
  for(const g of gestures){
    const s=g.side
    const keys=[['clavicle_'+s,1],['clavicle_'+s,2],['upperarm_'+s,0],['upperarm_'+s,1],['upperarm_'+s,2],['lowerarm_'+s,2],['lowerarm_'+s,0],['hand_'+s,0],['hand_'+s,1],['hand_'+s,2]]
    const lim=[[-20,20],[-25,25],[-80,80],[-80,80],[-100,60],[-145,-20],[-80,80],[-60,60],[-45,45],[-60,60]]
    const x=keys.map((_,i)=>g.init?.[i]??(i===5?-100:0))
    const P=neutral.positions,N=neutral.normals
    const v=g.vertex
    const target=new T.Vector3(P[3*v],P[3*v+1],P[3*v+2]).addScaledVector(new T.Vector3(N[3*v],N[3*v+1],N[3*v+2]).normalize(),g.ahead)
    const faceDir=new T.Vector3(N[3*v],N[3*v+1],N[3*v+2]).normalize().negate()
    let evals=0
    function cost(x){
      const angles={}
      keys.forEach(([j,a],i)=>{(angles[j]??=[0,0,0])[a]+=x[i]})
      const m=evaluatePortrait(ctx,{...base,angles});evals++
      const p=k=>new T.Vector3().fromArray(m.joints,3*J(k))
      const hand=p('hand_'+s),mid=p('middle_01_'+s),idx=p('index_01_'+s),pin=p('pinky_01_'+s)
      const palm=hand.clone().lerp(mid,.6)
      let normal=new T.Vector3().subVectors(idx,hand).cross(new T.Vector3().subVectors(pin,hand)).normalize()
      if(s==='r')normal.negate()
      const d=palm.distanceTo(target)
      const facing=1-normal.dot(faceDir) // 0 when the palm faces the face
      const reg=x.reduce((a,v)=>a+v*v,0)*1e-6
      return {c:d*d*1e4+g.face*facing+reg,d,facing,angles,palm:palm.toArray(),normal:normal.toArray()}
    }
    let best=cost(x)
    for(let step=24;step>=1;step/=2){
      let improved=true
      while(improved){
        improved=false
        for(let i=0;i<x.length;i++)for(const sgn of [1,-1]){
          const y=x.slice();y[i]+=sgn*step
          if(y[i]<lim[i][0]||y[i]>lim[i][1])continue
          const c=cost(y)
          if(c.c<best.c){best=c;x.splice(0,x.length,...y);improved=true}
        }
        if(evals>3000)break
      }
    }
    out.solutions[g.name]={angles:best.angles,x:x.map(v=>+v.toFixed(1)),d:+best.d.toFixed(4),facing:+best.facing.toFixed(3),evals,ms:Math.round(performance.now()-t0)}
  }
  if(!render)return out
  const {renderer}=ctx.stage // previews: written by the caller from out.__png
  renderer.setAnimationLoop(null)
  const scene=new T.Scene();const light=makeLight(scene)
  const figure=await createFigure(ctx.body);scene.add(figure.group)
  scene.background=new T.Color(0x556677)
  const size=320
  const rt=new T.WebGLRenderTarget(size,size,{colorSpace:T.SRGBColorSpace,samples:4})
  const cam=new T.PerspectiveCamera(30,1,.05,20)
  for(const [name,sol] of Object.entries(out.solutions))for(const yaw of [0,40]){
    const m=evaluatePortrait(ctx,{...base,angles:sol.angles})
    const look={...ctx.s.look,shade:'studio'}
    light.setMood('daylight',look)
    figure.update(m,look);figure.studio?.stop?.()
    const p=new T.Vector3().fromArray(m.joints,3*J('head')).add(new T.Vector3(0,.05,.02))
    const r=yaw*Math.PI/180
    cam.position.set(p.x+.9*Math.sin(r),p.y,p.z+.9*Math.cos(r));cam.lookAt(p);cam.updateMatrixWorld()
    renderer.setRenderTarget(rt);renderer.clear();renderer.render(scene,cam)
    const px=new Uint8Array(4*size*size);renderer.readRenderTargetPixels(rt,0,0,size,size,px);renderer.setRenderTarget(null)
    const c=new OffscreenCanvas(size,size),gg=c.getContext('2d'),img=gg.createImageData(size,size)
    for(let y=0;y<size;y++)img.data.set(px.subarray(4*size*(size-1-y),4*size*(size-y)),4*size*y)
    gg.putImageData(img,0,0)
    const b=new Uint8Array(await (await c.convertToBlob({type:'image/png'})).arrayBuffer());let str='';for(let i=0;i<b.length;i+=32768)str+=String.fromCharCode(...b.subarray(i,i+32768))
    out.__png[`/tmp/hd-nose-synth/p1/probe/hand-${name}-${yaw}.png`]=btoa(str)
  }
  return out
}
