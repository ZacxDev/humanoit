import {Group} from 'three'
import {hairStudio} from './index.js'
import {hairThumbnail} from './mannequin.js'
import {applyStyle} from './library.js'
import {saveAsset} from '../app/storage.js'
import {attr,button,div,h,span,info} from '../app/ui.js'
import {createGather,styles,settingsFor} from './gathers.js'
import {ranges,validGather} from './gather-settings.js'
import {recordGather} from './gather-registry.js'
import './gather-shelf.css'

// Never attach a preview to the character, even for the duration of a draw.
export function previewGather(ctx,entry,angle){
  const {renderer,figure,model}=ctx.stage
  const parent=new Group()
  parent.matrix.copy(figure.studio.root.parent.matrix)
  const studio=hairStudio(ctx.body,parent)
  const pending=renderer.shadowMap.needsUpdate
  try{
    studio.attach('preview',entry.bytes)
    studio.update(model,{...ctx.s.look,hair:'studio',showHair:true,head:'none',groom:entry.groom},true)
    return hairThumbnail(renderer,studio,entry.color,angle)
  }finally{
    renderer.shadowMap.needsUpdate=pending
    studio.dispose()
  }
}

export async function storeGather(entry,options){
  const {bytes,name,color,groom}=entry
  const item=await saveAsset(bytes,name)
  await recordGather(item.id)
  return {name,color,item,groom:{...groom,gather:{...options,asset:item.id}}}
}

export function gatherShelf(ctx,signal,{preview=previewGather,store=storeGather}={}){
  const state=ctx.s,owner=ctx.undo
  const box=div('stack gather-shelf')
  const launch=button('Gathered styles',open,'Sparkles','secondary fill')
  launch.dataset.gathers='open'
  const status=attr(span('hint'),{'aria-live':'polite'})
  const grid=div('gather-grid')
  const image=attr(h('img','gather-view'),{alt:'Gathered hairstyle on a mannequin'})
  const fields=div('stack')
  const apply=button('Apply',commit,'Check','primary')
  const cancel=button('Cancel',()=>close(true),'','secondary')
  const angles=[Math.PI/4,Math.PI,0,-Math.PI/4]
  const views=['Right 45°','Rear view','Front view','Left 45°']
  const turn=button('Rear view',()=>{
    if(!alive()||!selected?.entry)return
    angle=(angle+1)%angles.length
    try{show()}catch(e){status.textContent=e.message}
  },'Rotate3D','secondary')
  const panel=div('stack',grid,status,image,turn,fields,
    info('Apply replaces the hairstyle and its strand edits. Undo restores them.'),div('groom-row',cancel,apply))
  panel.hidden=true
  box.append(launch,panel)
  const rows=new Map()
  let selected,angle=0,session=0
  const alive=()=>!signal.aborted&&ctx.s===state&&ctx.undo===owner&&box.isConnected&&!panel.hidden
  function close(focus=false){
    session++
    for(const row of rows.values())clearTimeout(row.timer)
    rows.clear()
    selected=null
    grid.replaceChildren()
    fields.replaceChildren()
    image.removeAttribute('src')
    launch.hidden=false
    panel.hidden=true
    if(focus)launch.focus()
  }
  signal.addEventListener('abort',()=>close(),{once:true})
  function open(){
    const saved=state.look.groom?.gather
    panel.hidden=false
    launch.hidden=true
    apply.disabled=turn.disabled=true
    image.hidden=true
    angle=0
    for(const style of styles){
      const thumb=h('img')
      thumb.alt=''
      const options=settingsFor(style.id)
      if(validGather(saved)&&saved.id===style.id&&saved.asset===state.attachments.groom?.id){
        for(const key of Object.keys(ranges))options[key]=saved[key]
      }
      const row={options,thumb}
      row.tile=button('',()=>select(row))
      row.tile.append(thumb,span('',style.name))
      row.tile.dataset.gather=style.id
      row.tile.disabled=true
      rows.set(style.id,row)
      grid.append(row.tile)
    }
    status.textContent='Preparing styles…'
    const mine=++session
    const queue=[...rows.values()]
    function next(){
      if(!alive()||session!==mine)return
      if(ctx.loading){setTimeout(next,80);return}
      const row=queue.shift()
      if(!row){
        if(!selected&&rows.size&&[...rows.values()].every(r=>r.entry))status.textContent='Choose a style to adjust it.'
        return
      }
      render(row)
      setTimeout(next,0)
    }
    setTimeout(next,0)
  }
  function render(row){
    try{
      const entry=createGather(row.options,state.look.hairColor)
      row.thumb.src=preview(ctx,entry,angles[0])
      row.entry=entry
      row.images=[row.thumb.src]
      row.tile.disabled=false
      if(selected===row)show()
    }catch(e){status.textContent=e.message}
  }
  function show(){
    const row=selected
    if(!row?.entry)return
    row.images[angle]??=preview(ctx,row.entry,angles[angle])
    image.src=row.images[angle]
    image.hidden=false
    turn.textContent=views[(angle+1)%views.length]
    apply.disabled=turn.disabled=false
    status.textContent='Mannequin preview'
  }
  function select(row){
    if(!alive()||!row?.entry||rows.get(row.options.id)!==row)return
    selected=row
    for(const r of rows.values())r.tile.setAttribute('aria-pressed',String(row===r))
    fields.replaceChildren()
    const set=(key,value)=>{
      if(!alive()||row!==selected)return
      row.options[key]=value
      row.entry=null
      row.tile.disabled=true
      apply.disabled=turn.disabled=true
      status.textContent='Updating…'
      clearTimeout(row.timer)
      const mine=session
      row.timer=setTimeout(function refresh(){
        if(mine!==session||!alive())return
        if(ctx.loading){row.timer=setTimeout(refresh,80);return}
        render(row)
      },120)
    }
    for(const [key,label] of Object.entries({drop:'Tie drop',spacing:'Tie spacing',length:'Length',part:'Part'})){
      if(key==='spacing'&&row.options.id==='low')continue
      const [min,max]=ranges[key],scale=key==='spacing'?2:1
      const input=attr(h('input'),{type:'range',min,max,'aria-label':label})
      const value=h('output')
      input.value=row.options[key]
      const update=()=>{value.textContent=input.value*scale+' mm'}
      update()
      input.oninput=()=>{update();set(key,+input.value)}
      fields.append(h('label','',label,value,input))
    }
    const fringe=attr(h('select'),{'aria-label':'Fringe'})
    for(const [v,name] of [[2,'Open'],[0,'Wispy'],[-1,'Sweep left'],[1,'Sweep right']])
      fringe.append(attr(h('option','',name),{value:v}))
    fringe.value=row.options.fringe
    fringe.onchange=()=>set('fringe',+fringe.value)
    fields.append(h('label','','Fringe',fringe))
    try{show()}catch(e){status.textContent=e.message}
  }
  async function commit(){
    if(!alive()||ctx.loading||!selected?.entry)return
    const {entry,options}=selected,mine=session
    if(state.look.hairColor!==entry.color){
      status.textContent='Hair colour changed. Cancel and reopen the styles to refresh.'
      return
    }
    await applyStyle(ctx,{load:async()=>{
      const style=await store(entry,options)
      if(alive()&&mine===session&&entry===selected?.entry)return style
    }})
  }
  return box
}
