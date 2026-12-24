import {Color,Matrix4,Vector3,WebGLRenderTarget} from 'three'
import {frontProbe} from '../auto-align/fit-iris.js'
import {createFigure} from '../../studio/figure.js'
import {directLibrary,cachedFile} from '../../platform/library-cache.js'
import {hairPackages,installed,readLibraryFile} from '../../content/character-library.js'
import {readStyle} from '../../hair-studio/bake.js'
import {grid,compareMasks,preferPreset} from './hair-score.js'

// The direct web library reports downloadable styles as installed.
// Demand verified cached bytes there. Keep preview assets out of storage.
export async function previewStyles(){
  const rows=await Promise.allSettled(hairPackages.map(async item=>{
    const key=item.keys[1]
    const bytes=directLibrary&&item.distributable?await cachedFile(key):
      await installed(item)?await readLibraryFile(key):null
    if(!bytes)return null
    const {asset,groom}=readStyle(bytes)
    if(!asset)return null
    return {source:'library',id:'library:'+item.id,name:item.title,...item.traits,groom,asset}
  }))
  return rows.flatMap(r=>r.value?[r.value]:[])
}

// Commit exactly the winner that was scored, without reading a pack again.
export async function selectedPreset({asset,groom,name}){
  const {assetId,saveAsset}=await import('../storage.js')
  const item={id:await assetId(asset),name:name+'.hair'}
  return {groom,item,persist:()=>saveAsset(asset,item.name)}
}

// Use the frozen head anchors, so a change in hair cannot move the frame.
// Remap clip space to leave room for the crown and below-chin ends.
function frame(ctx,figure,{view,model}){
  figure.group.updateMatrixWorld(true)
  const eye=i=>new Vector3().fromArray(model.positions,i*3).applyMatrix4(figure.mesh.matrixWorld).project(view)
  const l=3896,r=ctx.body.head.mirrorVertex(l)
  const a=eye(r),b=eye(l)
  const span=Math.hypot((b.x-a.x)*640/768,b.y-a.y)
  if(!(span>0))throw Error('Missing eye span')
  const sy=.38/span,sx=sy*(640/768)*(512/384)
  view.projectionMatrix.premultiply(new Matrix4().set(
    sx,0,0,-sx*(a.x+b.x)/2,
    0,sy,0,.19-sy*(a.y+b.y)/2,
    0,0,1,0,0,0,0,1))
  view.projectionMatrixInverse.copy(view.projectionMatrix).invert()
  const point=i=>{const p=eye(i);return {x:p.x*384/1024,y:p.y/2}}
  return {33:point(r),263:point(l)}
}

// Only strands write colour. Keep the normal depth test against skin,
// clothing and ears. All changes to the shared stage are synchronous.
function opacity(stage,figure,view){
  const {renderer,scene}=stage,live=stage.figure.group
  const target=new WebGLRenderTarget(384,512),rgba=new Uint8Array(384*512*4)
  const prev=renderer.getRenderTarget(),auto=renderer.autoClear,bg=scene.background
  const color=renderer.getClearColor(new Color()),alpha=renderer.getClearAlpha()
  const prepare=scene.onBeforeRender,visible=live.visible,writes=new Map(),hair=new Set()
  try{
    live.visible=false
    scene.add(figure.group)
    figure.studio.root.traverse(o=>hair.add(o))
    scene.onBeforeRender=function(...args){
      prepare.apply(this,args)
      scene.traverseVisible(o=>{
        if(!o.material||hair.has(o))return
        for(const mat of [o.material].flat()){
          if(!writes.has(mat))writes.set(mat,mat.colorWrite)
          mat.colorWrite=false
        }
      })
    }
    scene.background=null
    renderer.autoClear=false
    renderer.setRenderTarget(target)
    renderer.setClearColor(0,0)
    for(let i=0;i<2;i++){
      renderer.shadowMap.needsUpdate=true
      renderer.clear()
      renderer.render(scene,view)
    }
    renderer.readRenderTargetPixels(target,0,0,384,512,rgba)
    const data=new Uint8Array(384*512)
    for(let y=0;y<512;y++)for(let x=0;x<384;x++)data[y*384+x]=rgba[4*((511-y)*384+x)+3]
    return {width:384,height:512,data}
  }finally{
    for(const [mat,value] of writes)mat.colorWrite=value
    scene.onBeforeRender=prepare
    scene.background=bg
    figure.group.removeFromParent()
    live.visible=visible
    renderer.setRenderTarget(prev)
    renderer.setClearColor(color,alpha)
    renderer.autoClear=auto
    renderer.shadowMap.needsUpdate=true
    target.dispose()
  }
}

export async function compareHair(ctx,{state,camera,mask,face,draft,styles,lookFor,progress}){
  const photo=grid(mask,face.points)
  if(!photo||!draft.asset||!styles.length)return null
  await progress('Comparing hairstyles',true)
  const figure=await createFigure(ctx.body)
  let probe
  try{
    probe=frontProbe(ctx,state,camera,true,true)
    figure.group.position.copy(ctx.stage.figure.group.position)
    const eyes=frame(ctx,figure,probe)
    function score(style){
      figure.studio.attach(style.id||draft.item.id,style.asset)
      figure.update(probe.model,lookFor(style))
      return compareMasks(photo,grid(opacity(ctx.stage,figure,probe.view),eyes,255))
    }
    const base=score(draft)
    if(!base)return {skipped:'Insufficient visible hair'}
    const candidates=[]
    let winner=null,best=base.loss
    for(const style of styles){
      await progress('Checking '+style.name,true)
      try{
        const result=score(style)
        candidates.push({id:style.id,result})
        if(preferPreset(base,result)&&result.loss<best){winner=style.id;best=result.loss}
      }catch(e){
        if(e.name==='AbortError')throw e
        candidates.push({id:style.id,skipped:'Unavailable preset'})
      }
    }
    return {draft:base,candidates,winner}
  }finally{probe?.dispose();figure.dispose()}
}
