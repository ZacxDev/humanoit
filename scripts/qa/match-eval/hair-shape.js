import * as T from 'three'
import {family} from './hair-family.js'
import {simulate,dt,shakeForce} from '../../../src/hair-studio/dynamics.js'
import {faceSettings} from '../../../src/head/catalog.js'
import {encodeAsset} from '../../../src/hair-studio/import.js'
import {N,stride} from '../../../src/hair-studio/curves.js'

function checks(points,groups,scalp,ties){
  const p=new T.Vector3(),a=p.clone(),b=p.clone(),line=new T.Line3(a,b),tmp=p.clone()
  let inside=0,deepest=0,example
  const misses=ties.map(()=>0),worst=ties.map(()=>0)
  for(const group of groups)for(const id of group.guides){
    const side=group.name.startsWith('West')?0:ties.length-1
    let d=Infinity
    if(ties.length)p.fromArray(ties[side]).multiplyScalar(.001).add(new T.Vector3(0,1.61,.01))
    for(let i=1;i<N;i++){
      const k=id*stride+3*i
      a.fromArray(points,k-3);b.fromArray(points,k)
      if(ties.length){
        d=Math.min(d,1000*p.distanceTo(line.closestPointToPoint(p,true,tmp)))
      }
      // Screen knots against the same fitted radial field used in motion.
      if(b.z>.05&&b.y>1.49&&b.y<1.67)for(const f of [.25,.5,.75,1]){
        const v=tmp.lerpVectors(a,b,f)
        if(v.z<=.065||v.y<=1.526||v.y>=1.628||Math.abs(v.x)>=.082)continue
        const q=v.toArray()
        scalp.project(q,0,0)
        const mm=Math.hypot(v.x-q[0],v.y-q[1],v.z-q[2])*1000
        if(mm>1)inside++
        if(mm>deepest){example=[group.name,i,...b.toArray().map(v=>Math.round(1000*v))];deepest=mm}
      }
    }
    if(ties.length&&group.name.includes('fall')){
      if(d>25)misses[side]++
      worst[side]=Math.max(worst[side],Math.round(d))
    }
  }
  return {misses,worst,example,inside,deepest:+deepest.toFixed(2)}
}

// Software diagnostic: depth buffer of settled fibre segments and fitted
// scalp samples. No strand shader, clothing or material inference here.
function diagram(studio,angle,canvas,delta){
  const {width:w,height:h}=canvas,g=canvas.getContext('2d')
  const depth=new Float32Array(w*h).fill(-1),image=g.createImageData(w,h)
  const sn=Math.sin(angle*Math.PI/180),cs=Math.cos(angle*Math.PI/180)
  const size=w/.44
  function dot(x,y,z,tone,skin){
    const u=Math.floor(w/2+size*(x*cs-z*sn)),v=Math.floor(size*(1.82-y))
    if(u<0||u>=w||v<0||v>=h)return
    const i=v*w+u,d=sn*x+cs*z
    if(d<depth[i])return
    depth[i]=d
    const k=i*4
    image.data[k]=tone
    image.data[k+1]=skin?165:tone*.68
    image.data[k+2]=skin?126:tone*.51
    image.data[k+3]=255
  }
  const {data,w:cols,h:rows}=studio.scalp
  for(let i=0;i<data.length;i++){
    const lat=((Math.floor(i/cols)+.5)/rows-.5)*Math.PI,az=((i%cols+.5)/cols-.5)*2*Math.PI
    const r=data[i]*.2/255
    for(let j=-2;j<=2;j++)for(let n=-2;n<=2;n++){
      const t=lat+j*.007,l=az+n*.008
      dot(r*Math.sin(l)*Math.cos(t),1.61+r*Math.sin(t),r*Math.cos(l)*Math.cos(t),226,true)
    }
  }
  const {out,ids}=studio.view.fibers
  for(let i=0;i<out.length;i+=stride){
    let x,y,z
    for(let j=0;j<N;j++){
      const k=i+j*3,q=4*(ids[i/stride]*N+j)
      const a=out[k]+(delta?.[q]??0),b=out[k+1]+(delta?.[q+1]??0),c=out[k+2]+(delta?.[q+2]??0)
      if(j){
        const steps=Math.ceil(size*1.3*Math.max(Math.abs(a-x),Math.abs(b-y),Math.abs(c-z)))
        for(let t=0;t<steps;t++){
          const f=t/steps
          dot(x+(a-x)*f,y+(b-y)*f,z+(c-z)*f,72+(i%37)+100*(cs*c+sn*a),false)
        }
      }
      x=a;y=b;z=c
    }
  }
  let bare=0
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    if(Math.abs(x-w/2)<size*.05&&y>size*.08&&y<size*.14&&image.data[(y*w+x)*4]===226)bare++
  }
  g.putImageData(image,0,0)
  return bare
}

export function study(ctx,key,kind,quick,{params,fitted=false,matched=false,checkOnly=false}={}){
  const {figure,renderer,scene}=ctx.stage,studio=figure.studio
  const state=ctx.snapshot()
  if(!fitted)state.head=faceSettings(key)
  const model=ctx.fitIdentity(false,state)
  const {data,groom,color,ties}=matched?{groom:state.look.groom,color:state.look.hairColor,ties:[]}:family(kind,params)
  if(fitted&&!matched){
    for(const k of ['rootColor','accent','gloss','rootFade','strandChroma','shellTint'])
      if(state.look.groom?.[k]!=null)groom[k]=state.look.groom[k]
  }
  const look=matched?state.look:{...state.look,hair:'studio',showHair:true,groom,head:'none',hairColor:fitted?state.look.hairColor:color}
  const w=quick?240:420,h=w*1.5
  const make=(width,height)=>Object.assign(document.createElement('canvas'),{width,height})
  const sheet=make(7*w,h+38),g=sheet.getContext('2d'),frame=make(w,h)
  g.fillStyle='#252832';g.fillRect(0,0,sheet.width,sheet.height)
  g.font='16px sans-serif';g.fillStyle='#fff'
  const rt=quick||checkOnly?null:new T.WebGLRenderTarget(w,h,{colorSpace:T.SRGBColorSpace,samples:4})
  const old=renderer.getRenderTarget()
  if(!matched)studio.attach(kind,encodeAsset(data))
  try{
    figure.update(model,look)
    studio.stop()
    const report={key,kind,ties,bare:[],samples:[]}
    function draw(i,angle,label,delta){
      if(checkOnly)return
      if(!matched)report.bare.push(diagram(studio,angle,frame,delta))
      if(!quick){
        // Rotate about the fitted skull even when the match tilted the head.
        studio.root.updateWorldMatrix(true,false)
        const basis=studio.root.matrixWorld
        const view=new T.OrthographicCamera(-.245,.245,.3675,-.3675,.01,25)
        const yaw=angle*Math.PI/180
        const center=new T.Vector3(0,1.49,.01).applyMatrix4(basis)
        view.position.set(5*Math.sin(yaw),1.49,.01+5*Math.cos(yaw)).applyMatrix4(basis)
        view.up.set(0,1,0).transformDirection(basis)
        view.lookAt(center)
        view.zoom=1/new T.Vector3().setFromMatrixScale(basis).x
        view.updateProjectionMatrix();view.updateMatrixWorld()
        renderer.setRenderTarget(rt)
        for(let j=0;j<2;j++){
          renderer.shadowMap.needsUpdate=true;renderer.clear();renderer.render(scene,view)
        }
        const buf=new Uint8Array(w*h*4)
        renderer.readRenderTargetPixels(rt,0,0,w,h,buf)
        const c=frame.getContext('2d'),img=c.createImageData(w,h)
        for(let y=0;y<h;y++)img.data.set(buf.subarray(y*w*4,(y+1)*w*4),(h-y-1)*w*4)
        c.putImageData(img,0,0)
      }
      g.fillStyle='#252832';g.fillRect(i*w,0,w,h+38);g.fillStyle='#fff'
      g.fillText(label,i*w+9,25)
      g.drawImage(frame,i*w,38)
    }
    const front=()=>g.getImageData(0,38,w,h).data
    const diff=(a,b)=>{
      let pixels=0,max=0
      for(let k=0;k<a.length;k+=4){
        const d=Math.max(...[0,1,2].map(j=>Math.abs(a[k+j]-b[k+j])))
        if(d)pixels++
        max=Math.max(max,d)
      }
      return {pixels,max}
    }
    const inspect=(step,p)=>report.samples.push({step,...checks(p,groom.lockGroups,studio.scalp,ties)})
    if(!matched)inspect(0,studio.styled.out)
    const angles=[0,-45,45,90,180]
    angles.forEach((angle,i)=>draw(i,angle,i?angle+'°':key+' / '+kind))
    if(matched)return {report,png:sheet.toDataURL()}
    const initial=front()
    const fixed=studio.styled.out.slice(),fibres=studio.view.fibers.out.slice()
    draw(0,0,key+' / '+kind)
    const repeat=front()
    report.rotationOnly=diff(initial,repeat)
    const solver=simulate(studio.styled,groom,studio.colliders,studio.scalp,studio.contact)
    let peak=0
    for(let i=0;i<432;i++){
      solver.step(i*dt,shakeForce(i*dt))
      if((i+1)%36===0){
        inspect(i+1,solver.p)
        for(let j=0;j<solver.p.length;j++)peak=Math.max(peak,Math.abs(solver.p[j]-studio.styled.out[j]))
      }
    }
    if(!Number.isFinite(peak)||!peak)throw Error('Invalid shake')
    report.peakComponentMM=1000*peak
    studio.view.motion.image.data.set(solver.delta)
    studio.view.motion.needsUpdate=true
    draw(5,180,'Shake end · rear',solver.delta)
    studio.stop()
    report.resetExact=studio.view.motion.image.data.every(v=>v===0)&&
      fixed.every((v,i)=>v===studio.styled.out[i])&&fibres.every((v,i)=>v===studio.view.fibers.out[i])
    draw(6,0,'Rest · front')
    if(checkOnly)return {report}
    report.restDiff=diff(repeat,g.getImageData(6*w,38,w,h).data)
    return {report,png:sheet.toDataURL()}
  }finally{
    renderer.setRenderTarget(old);rt?.dispose()
    renderer.shadowMap.needsUpdate=true
    studio.attach(null,null)
  }
}
