// In the local development editor after a Front photo alignment and Solve
// Appearance → Skin, import this module and await previewMark(humanoit,
// {x,y,radius,amount}). Use original image pixels, including the editor's
// mirror setting, before board zoom or pan. Inspect preview.png (a data URL,
// before at left and after at right). Call preview.apply() only to keep it.
import {mapSize as N,unpackFaceMap,packFaceMap} from '../../src/skin/face-map.js'
import {confidence,location} from '../../src/app/appearance/transfer.js'

export function pigmentMark(look,uv,photo,{x,y,radius,amount},width,height){
  if(!look.faceMap||!(look.skinMapDepth>0)||(look.skinSource??'studio')!=='studio'||look.shade!=='studio'||look.renderStyle==='anime')
    throw Error('Use Realistic Full, solve Skin and enable Photo freckles first.')
  if(![x,y,radius,amount,width,height].every(Number.isFinite)||x<0||x>=width||y<0||y>=height||
    radius<=0||radius>Math.min(width,height)*.04||amount<=0||amount>1)
    throw Error('Choose a center inside the image, a small positive radius and amount in (0, 1].')
  const map=unpackFaceMap(look.faceMap),changed=[]
  let nearest=Infinity
  // Use the existing anatomical confidence mask without rejecting dark
  // pigment as a shadow. Leave redness and sheen completely untouched.
  const neutral=[160,130,110]
  for(let i=0;i<uv.depth.length;i++){
    if(!uv.depth[i])continue
    const px=photo.reverse?photo.width-1-uv.px[i]:uv.px[i]
    const dx=(px+.5)*width/photo.width-.5-x,dy=(uv.py[i]+.5)*height/photo.height-.5-y
    const r=Math.hypot(dx,dy)/radius
    if(!(r<1)||confidence(...location(i),neutral,neutral)<.5)continue
    nearest=Math.min(nearest,r)
    const t=Math.min(1,(1-r)*2)
    const value=Math.round(255*amount*t*t*(3-2*t))
    if(value<=map[3*i])continue
    map[3*i]=value
    changed.push(i)
  }
  if(nearest>.5||!changed.length)throw Error('No stronger mark on visible skin. Check the center, size or existing pigment.')
  return {faceMap:packFaceMap(map),changed}
}

function previewImage(before,after,changed){
  const canvas=document.createElement('canvas')
  canvas.width=2*N;canvas.height=N
  const g=canvas.getContext('2d'),image=g.createImageData(2*N,N)
  let visible=false
  for(const i of changed)if(before[i]&&after[i]&&before[i].some((v,j)=>v-after[i][j]>1))visible=true
  if(!visible)throw Error('The mark is hidden or has no visible effect. Check coverage and lighting.')
  for(const [side,atlas] of [before,after].entries())atlas.forEach((rgb,i)=>{
    if(rgb)image.data.set([...rgb,255],4*((N-1-Math.floor(i/N))*2*N+side*N+i%N))
  })
  g.putImageData(image,0,0)
  return canvas.toDataURL()
}

export async function previewMark(ctx,mark){
  const pair=ctx.dom.references.facePair('Front'),item=pair.item(),img=pair.layer.querySelector('img')
  if(!item||!img)throw Error('Open an aligned Front reference first.')
  let model=ctx.model
  const {s}=ctx,source=img.src,original=JSON.stringify([s.head,s.look,item])
  function check(){
    if(ctx.pending||ctx.loading||ctx.comparing||ctx.motion.active||ctx.model!==model||ctx.s!==s||
      source!==img.src||JSON.stringify([s.head,s.look,pair.item()])!==original)
      throw Error('Editor busy or changed. Preview again.')
  }
  check()
  const {detect}=await import('../../src/app/auto-align/detect.js')
  const {projection,probe}=await import('../../src/app/appearance/projection.js')
  const data=await detect(img,true,item.flip)
  check()
  if(data.error)throw Error(data.error)
  const {uv}=projection(ctx,pair,data)
  const {faceMap,changed}=pigmentMark(s.look,uv,data.photo,mark,img.naturalWidth,img.naturalHeight)
  const reader=probe(ctx,item,uv)
  try{
    const read=look=>reader.read(look,model,atlas=>atlas)
    const png=previewImage(read(s.look),read({...s.look,faceMap}),changed)
    return {png,count:changed.length,apply(){
      check()
      ctx.edit(state=>{state.look.faceMap=faceMap},'commit',{panel:true})
      if(ctx.s.look.faceMap!==faceMap)throw Error('The editor rejected the edit.')
    }}
  }finally{
    // probe.read temporarily binds the candidate material to the live
    // figure. Restore even if the visibility check rejected the mark.
    reader.dispose()
    ctx.draw()
    model=ctx.model
    ctx.stage.render()
  }
}
