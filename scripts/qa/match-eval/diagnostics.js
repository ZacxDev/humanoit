// Loaded only by the opt-in eval page. No trial is committed to the project.
import {reviewFrame} from './hair-frame.js'
import {grid,compareMasks} from '../../../src/app/match-image/hair-score.js'
import * as T from 'three'
import {features,variants,poseStatus,visibleSkin} from './trace.js'
import {faceRatios,skinLab,labDelta} from './measures.js'
import {blendshapesOf,expressionFromBlendshapes} from '../../../src/app/match-image/expression.js'
import {frontProbe} from '../../../src/app/auto-align/fit-iris.js'
import {detect,segmentHair} from '../../../src/app/auto-align/detect.js'
import {styleSmile} from '../../../src/head/dental-identity.js'
import {HEAD} from '../../../src/head/archive.js'
import {defaults} from '../../../src/app/match-image/index.js'
import {oval,pickHairStyle,FRINGE} from '../../../src/app/match-image/hair.js'
import {pigmentGroom} from '../../../src/app/match-image/hair-pigment.js'
import {createFigure} from '../../../src/studio/figure.js'

const snapshot=head=>head?{expression:{...head.expression},raw:{...head.rawExpression},width:head.values?.mouthWidth??0}:null
function read(face){
  const b=face?.blendshapes
  return {retry:!!face?.retry,error:face?.error,rawSmile:[b?.mouthSmileLeft??null,b?.mouthSmileRight??null],
    measures:features(face),ratios:faceRatios(face?.points)}
}
export function traceLog(){
  const data={stages:{},trials:[],scale:null,rig:null,final:null,pose:{status:'skipped',elapsedMs:0}}
  return {data,
    stage(region,head){data.stages[region]=snapshot(head)},
    trial(scale,smile,face,reading,ctx,model,view,head){
      const trial={scale,smile,reading,...read(face)}
      try{trial.rig=projection(ctx,model,view,head)}
      catch(e){trial.rig={error:e.message}}
      data.trials.push(trial)
    },
    selected(scale,target){data.scale=scale;data.target=target},
    committed(head,face){
      data.photo=read(face)
      data.mapped=expressionFromBlendshapes(blendshapesOf(face))
      data.committed=snapshot(head)
    },
    pose(r,ms){data.pose=poseStatus(r,ms)},
    rig(ctx,m,view){
      try{data.rig=projection(ctx,m,view,ctx.s.head)}
      catch(e){data.rig={error:e.message}}
    },
    final(face){data.final=read(face)}
  }
}

function projection(ctx,m,view,head){
  const rig=ctx.body.head,raw=(m.head??m.rest?.head)?.raw
  const names=rig.rawControls
  if(!raw||!names)throw Error('No posed rig channels')
  // The head caches the input channels. styleSmile applies the final
  // per-side overrides immediately before joint evaluation.
  const posed=styleSmile({raw:names},raw,head.smileStyle)
  const channels={}
  for(const [i,name] of names.entries())if(/^(mouthCornerPull|mouthCornerUp|mouthCornerDown|eyeCheekRaise|eyeBlink|eyeSquintInner)[LR]$/.test(name))
    channels[name]=posed?.[i]??null
  const points={},world=ctx.stage.figure.mesh.matrixWorld
  const vertex=i=>new T.Vector3().fromArray(m.positions,3*i).applyMatrix4(world)
  const project=(i,k)=>{
    const v=vertex(i).project(view)
    points[k]={x:v.x*640/1536,y:v.y/2}
  }
  // Same LOD0 correspondences as features.js, with cheek and jaw proxies.
  const spans={}
  for(const [i,l,r,key] of [[3896,263,33,'eyes'],[4009,362,133],[4050,386,159],[7636,374,145],
    [6135,291,61,'mouth'],[9921,454,234,'face'],[5339,365,136,'jaw'],[5369,280,50]]){
    const j=rig.mirrorVertex(i)
    project(i,l);project(j,r)
    if(key)spans[key]={mm:1000*vertex(i).distanceTo(vertex(j)),px:768*Math.hypot(points[l].x-points[r].x,points[l].y-points[r].y)}
  }
  project(2905,13);project(12691,14)
  return {channels,points,spans,measures:features({points})}
}

function canvas(w,h,rgba){
  const c=Object.assign(document.createElement('canvas'),{width:w,height:h})
  const g=c.getContext('2d'),im=g.createImageData(w,h)
  for(let y=0;y<h;y++)im.data.set(rgba.subarray((h-y-1)*w*4,(h-y)*w*4),y*w*4)
  g.putImageData(im,0,0)
  return {canvas:c,pixels:im}
}
function mask(im,channel){
  const {width,height}=im,data=new Uint8Array(width*height)
  for(let i=0;i<data.length;i++)data[i]=im.data[4*i+channel]
  return {width,height,data}
}
function maskPNG({width,height,data}){
  const c=Object.assign(document.createElement('canvas'),{width,height})
  const g=c.getContext('2d'),im=g.createImageData(width,height)
  for(let i=0;i<data.length;i++){
    im.data[4*i]=im.data[4*i+1]=im.data[4*i+2]=data[i]
    im.data[4*i+3]=255
  }
  g.putImageData(im,0,0)
  return c.toDataURL()
}

// Draw the real strand shader against the ordinary occluder depth, with
// non-hair color writes disabled. Alpha now contains effective coverage.
// Reuse that depth with only the welded head writing white for skin.
function render(ctx,figure,view,w=640,h=768){
  const {renderer,scene}=ctx.stage
  const rt=new T.WebGLRenderTarget(w,h,{colorSpace:T.SRGBColorSpace,samples:4})
  // Three's pixel readback binds the resolved buffer of a multisampled
  // target. Use a separate single-sample target for the shared depth pass.
  const masks=new T.WebGLRenderTarget(w,h)
  const prepare=scene.onBeforeRender
  const prev=renderer.getRenderTarget(),auto=renderer.autoClear,background=scene.background
  const color=renderer.getClearColor(new T.Color()),alpha=renderer.getClearAlpha()
  const buf=new Uint8Array(w*h*4),writes=new Map()
  const read=(target=rt)=>{
    renderer.readRenderTargetPixels(target,0,0,w,h,buf)
    return canvas(w,h,buf)
  }
  const white=new T.ShaderMaterial({
    vertexShader:`attribute vec3 lipBand;
      varying float head;
      void main(){
        head=gl_VertexID<${HEAD}&&lipBand.x<0.?1.:0.;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:'varying float head; void main(){gl_FragColor=vec4(vec3(step(.999,head)),1.);}',
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1
  })
  try{
    renderer.setRenderTarget(rt)
    for(let draw=0;draw<2;draw++){
      renderer.shadowMap.needsUpdate=true
      renderer.clear()
      renderer.render(scene,view)
    }
    const rgb=read()
    const hairObjects=new Set()
    for(const root of [figure.studio?.root,figure.group.getObjectByName('Classic hair')])
      root?.traverse(o=>hairObjects.add(o))
    renderer.setRenderTarget(masks)
    // The stage substitutes preview materials in onBeforeRender.
    scene.onBeforeRender=function(...args){
      prepare.apply(this,args)
      scene.traverseVisible(o=>{
        if(!o.material||hairObjects.has(o))return
        for(const mat of [o.material].flat()){
          if(!writes.has(mat))writes.set(mat,mat.colorWrite)
          mat.colorWrite=false
        }
      })
    }
    scene.background=null
    renderer.autoClear=false
    renderer.setClearColor(0,0)
    renderer.clear()
    renderer.render(scene,view)
    const hair=mask(read(masks).pixels,3)
    renderer.clear(true,false,false)
    const face=new T.Mesh(figure.geometry,white)
    face.matrixAutoUpdate=false
    face.matrix.copy(figure.mesh.matrixWorld)
    renderer.render(face,view)
    const skin=mask(read(masks).pixels,0)
    return {...rgb,hair,skin}
  }finally{
    for(const [mat,v] of writes)mat.colorWrite=v
    renderer.setClearColor(color,alpha)
    renderer.autoClear=auto
    scene.onBeforeRender=prepare
    scene.background=background
    renderer.setRenderTarget(prev)
    renderer.shadowMap.needsUpdate=true
    white.dispose();rt.dispose();masks.dispose()
  }
}

// Exclude the scalp and neck using the same detector frame as the sites.
function trimFace(skin,detection){
  const {width,height,data}=skin
  if(oval.some(i=>!detection.points?.[i])){data.fill(0);return}
  const c=Object.assign(document.createElement('canvas'),{width,height})
  const g=c.getContext('2d')
  g.beginPath()
  for(const i of oval){
    const p=detection.points[i]
    g.lineTo(width/2+p.x*height,(.5-p.y)*height)
  }
  g.fill()
  const coverage=g.getImageData(0,0,width,height).data
  for(let i=0;i<data.length;i++)if(coverage[i*4+3]!==255)data[i]=0
}

async function preset(measure,look){
  const styles=await defaults.hairStyles()
  const best=pickHairStyle(measure,styles.filter(s=>measure?.fringe>=FRINGE||s.fringe!==true))
  if(!best?.id)return null
  const {hairPackages,readLibraryFile}=await import('../../../src/content/character-library.js')
  const {readStyle}=await import('../../../src/hair-studio/bake.js')
  const item=hairPackages.find(p=>'library:'+p.id===best.id)
  const {asset,groom}=readStyle(await readLibraryFile(item.keys[1]))
  return {asset,name:best.name,look:{...look,hair:'studio',head:'none',showHair:true,groom:pigmentGroom(groom,look.hairColor)}}
}

export async function ablateFit(ctx,found,camera,steps,data,pngs){
  const {figure,scene}=ctx.stage,state=ctx.s,face=found.face
  const photo={pixels:face.photo,points:face.points,retry:face.retry,skin:found.segment,hair:found.hair}
  const probe=frontProbe(ctx,state,camera,true,true)
  const hair=steps.find(s=>s.hair)?.hair,results=data.variants={}
  async function run(name,s,other){
    try{
      const {frame,rig}=probe.posed(s,m=>{
        const shown=figure.group.visible
        try{
          if(other){
            figure.group.visible=false
            scene.add(other.group)
            other.group.position.copy(figure.group.position)
            other.update(m,{...s.look,shade:'studio'})
          }
          const frame=render(ctx,other??figure,probe.view)
          return {frame,rig:projection(ctx,m,probe.view,s.head)}
        }finally{
          if(other)other.group.removeFromParent()
          figure.group.visible=shown
        }
      })
      pngs[name]=frame.canvas.toDataURL()
      pngs[name+'-hair']=maskPNG(frame.hair)
      const detection=await detect(frame.canvas,true)
      trimFace(frame.skin,detection)
      pngs[name+'-skin']=maskPNG(frame.skin)
      const predicted=await segmentHair(frame.canvas).catch(()=>null)
      const skin=skinLab(frame.pixels,detection.points,predicted)
      results[name]={rig,detector:read(detection),
        skinRaw:labDelta(skinLab(face.photo,face.points),skin),
        skinMasked:labDelta(skinLab(face.photo,face.points,found.hair),skin),
        visible:visibleSkin(photo,{...frame,points:detection.points,retry:detection.retry})}
    }catch(e){results[name]={error:e.message}}
  }
  try{
    for(const [name,s] of Object.entries(variants(state,data.mapped,blendshapesOf(face))))await run(name,s)
    for(const variant of Object.values(results)){
      for(const source of ['rig','detector']){
        const row=variant[source]?.measures,off=results.off?.[source]?.measures
        if(row&&off)for(const side of ['left','right']){
          const a=row[side].cheek,b=off[side].cheek
          row[side].cheekRise=a!=null&&b!=null?+(a-b).toFixed(6):null
        }
      }
    }
    results.draft=hair?.path==='draft'?{sameAs:'current',family:hair.style.family}:{skipped:'No draft selected'}
    // Preserve the live draft attachment. Load an alternate asset only on
    // the spare figure and never persist it to the project library.
    const other=await createFigure(ctx.body)
    try{
      await run('hidden',{...state,look:{...state.look,showHair:false}},other)
      const alt=await preset(hair?.measure,state.look)
      if(alt){
        if(alt.asset)other.studio.attach('eval',alt.asset)
        await run('preset',{...state,look:alt.look},other)
        results.preset.name=alt.name
      }else results.preset={skipped:'No eligible installed preset'}
    }finally{other.dispose()}
  }finally{probe.dispose()}
}

// Read the committed hairstyle, including its real attachment. The mesh eye
// frame stays fixed when a curtain shifts the detector's outer contour.
export function reviewHair(ctx,found,camera,measure){
  const probe=frontProbe(ctx,ctx.s,camera,true,true)
  try{
    return probe.posed(ctx.s,m=>{
      const {view}=probe,figure=ctx.stage.figure
      figure.group.updateMatrixWorld(true)
      const l=3896,r=ctx.body.head.mirrorVertex(l)
      const eye=i=>new T.Vector3().fromArray(m.positions,i*3).applyMatrix4(figure.mesh.matrixWorld).project(view)
      const a=eye(r),b=eye(l)
      const span=Math.hypot((b.x-a.x)*640/768,b.y-a.y)
      const height=measure?.length==='long'?10:6
      const {sx,sy,tx,ty}=reviewFrame(span,(a.x+b.x)/2,(a.y+b.y)/2,height)
      view.projectionMatrix.premultiply(new T.Matrix4().set(sx,0,0,tx,0,sy,0,ty,0,0,1,0,0,0,0,1))
      view.projectionMatrixInverse.copy(view.projectionMatrix).invert()
      const point=i=>{const p=eye(i);return {x:p.x/3,y:p.y/2}}
      const frame=render(ctx,figure,view,960,1440)
      const photo=grid(found.hair,found.face.points)
      const style=grid(frame.hair,{33:point(r),263:point(l)},255)
      const clipped=frame.hair.data.some((v,i)=>v>25&&(i<960||i>=960*1439||i%960===0||i%960===959))
      return {png:frame.canvas.toDataURL(),mask:maskPNG(frame.hair),score:compareMasks(photo,style),clipped,height}
    })
  }finally{probe.dispose()}
}
