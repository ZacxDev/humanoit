import {listHairstyles,saveHairstyle,removeHairstyle,saveAsset,listRecentHairstyles,removeRecentHairstyle,saveRecentHairstyle} from '../app/storage.js'
import {attr,h,div,span,info,button,tool,titleRow,pressed,icon} from '../app/ui.js'
import {validHairstyle,hairstyleLimit} from '../platform/hairstyles.js'
import {settings,validateGroom} from './curves.js'
import {installedGrooms} from './epic-grooms.js'
import {hairThumbnail} from './mannequin.js'
import {hairPackages,installed,readLibraryFile} from '../content/character-library.js'

async function readHairBytes(name,bytes){
  const {readStyle}=await import('./bake.js')
  // readStyle wraps an ArrayBuffer without copying and validates the solved
  // wig. Preserve the exact range if an adapter returned a partial view.
  const source=bytes instanceof Uint8Array&&bytes.byteLength===bytes.buffer.byteLength?bytes.buffer:bytes
  const {groom,color,asset}=readStyle(source)
  const item=asset?await saveAsset(asset,name):null
  return {groom,color,item,name:name.replace(/\.hair$/i,'')}
}

export async function readHairFile(file){
  return readHairBytes(file.name,await file.arrayBuffer())
}

// An installed library hair pack, read exactly as its Library card applies
// it: the editable groom, its colour and the saved wig asset (the project
// attachment). Shared with the photo match.
export async function libraryHairstyle(item,signal){
  const bytes=await readLibraryFile(item.keys[1],signal)
  if(signal?.aborted)return
  return {...await readHairBytes(item.title+'.hair',bytes),id:'library:'+item.id}
}

// Capture the finished preview while its strand mesh is still mounted.
// Color changes update that same row. A refit gets its own row on completion.
export function rememberPreview(ctx,draft){
  const {renderer,figure}=ctx.stage
  const thumb=hairThumbnail(renderer,figure.studio,draft.color)
  return saveRecentHairstyle(ctx.s.hairHistoryId,{...draft,thumb})
}

// Restoring attachments through setup keeps undo/redo, the fitted source
// mesh and the current project's other assets in sync.
export function applyStyle(ctx,entry){
  return ctx.task('Applying hairstyle…',async()=>{
    // Large workspace archives are opened only on demand. Read through the
    // ordinary importer so undo and saved projects own a copy of the asset.
    const state=ctx.s
    const style=entry.load?await entry.load():entry
    if(!style||state!==ctx.s)return
    const {groom,color,item,name,id,recentId}=style
    validateGroom(groom,!!item)
    const next=ctx.snapshot()
    Object.assign(next.look,{hair:'studio',groom:{...structuredClone(groom),title:name,libraryId:id||'',recentId:id?'':recentId||''},
      hairColor:color,showHair:true,head:'none',shade:'studio'})
    if(item)next.attachments.groom=item
    else delete next.attachments.groom
    await ctx.replace(next,{fit:false,id:ctx.saveId})
    ctx.focus('head')
  })
}

export function saveRow(ctx,entry,done){
  const name=attr(h('input','hair-name'),{'aria-label':'Hairstyle name',maxlength:64,placeholder:'Name this hairstyle'})
  name.value=entry.name||''
  const save=button('Save to library',async()=>{
    if(!name.value.trim()){name.focus();return}
    save.disabled=true
    try{
      const {renderer,figure}=ctx.stage
      const item=entry.item
      const color=entry.color
      const thumb=entry.thumb||hairThumbnail(renderer,figure.studio,color)
      const row=await saveHairstyle({name:name.value,thumb,groom:structuredClone(entry.groom),color,item})
      if(save.isConnected)done(row)
      ctx.notify('Saved '+row.name+' to the hair library')
    }catch(e){ctx.error(e)}
    finally{save.disabled=false}
  },'Save','primary')
  name.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();save.click()}}
  const box=div('groom-row hair-save',name,save)
  if(!entry.thumb)ctx.watch(()=>{box.hidden=!ctx.stage.figure.studio.root.visible})
  return box
}

export function libraryPanel(ctx,{open,generate,edit,remove,forget,signal}){
  const state=ctx.s,{look,attachments}=state,groom=look.groom
  const area=div('stack'),grid=div('hair-library')
  const active=look.hair==='studio'&&groom&&!groom.pending
  if(look.hair!=='none'){
    const current=active?(groom.title||attachments.groom?.name||'Current hairstyle'):'Current hairstyle'
    const actions=div('groom-row')
    if(active)actions.append(button('Edit hairstyle',edit,'Scissors','secondary'))
    actions.append(button('Remove hair',remove,'X','secondary'))
    area.append(titleRow(current),actions)
    if(active){
      const save=button('Save to library',()=>{
        const editor=saveRow(ctx,{groom,item:attachments.groom,get color(){return look.hairColor}},row=>{
          ctx.edit(st=>Object.assign(st.look.groom,{title:row.name,libraryId:row.id}),'commit',{panel:true,scene:false})
        })
        save.replaceWith(editor)
        const input=editor.querySelector('input')
        input.value=current==='Current hairstyle'?'':current
        input.select()
      },'Save','secondary fill')
      ctx.watch(()=>{save.disabled=!ctx.stage.figure.studio.root.visible})
      area.append(save)
    }
  }
  const recentGrid=div('hair-library hair-recent')
  const recent=div('stack',titleRow('Recent',span('hint','This project')),recentGrid)
  recent.hidden=true
  function promote(entry){
    const {main,close}=ctx.modal('Add to library')
    const editor=saveRow(ctx,entry,row=>{
      close()
      if(grid.isConnected)grid.prepend(card(row))
    })
    main.append(info('Name this copy to use it across projects. The original stays in Recent.'),editor)
    editor.querySelector('input').select()
  }
  function recentOptions(box,entry){
    const options=tool('Ellipsis','Manage '+entry.name,()=>ctx.showMenu(options,[
      ['Add to library','Library',()=>promote(entry)],
      ['Remove from project','Trash2',async()=>{
        if(!window.confirm('Remove “'+entry.name+'” from Recent? This keeps the current hairstyle and any library copies.'))return
        try{
          await removeRecentHairstyle(state.hairHistoryId,entry.recentId)
          forget(entry.recentId)
          box.remove()
          recent.hidden=!recentGrid.childElementCount
        }catch(e){ctx.error(e)}
      },'','danger']
    ]),'hair-options')
    options.setAttribute('aria-haspopup','menu')
    box.append(options)
    box.oncontextmenu=e=>{e.preventDefault();options.click()}
  }
  function card(entry){
    const {id,name,thumb}=entry
    const image=attr(h('img'),{alt:''})
    // Locally compiled grooms can ship without a machine-specific preview.
    const placeholder=()=>div('hair-preview',icon('Scissors',22))
    if(entry.builtIn)image.onerror=()=>image.replaceWith(placeholder())
    if(thumb)image.src=thumb
    // A native project has no browser folder ID. Resolve its relative style
    // only inside the workspace that supplied the open project file.
    const source=entry.workspace
    const local=source?.folderId&&ctx.origin?.file&&source.folderId===ctx.origin.folderId&&
      groom?.libraryId==='folder:local:'+source.file
    const selected=active&&(entry.recentId?!groom.libraryId&&groom.recentId===entry.recentId:groom.libraryId===id||local)
    const pick=pressed(attr(h('button','hair-card',thumb?image:placeholder(),span('',name)),{'aria-label':'Apply '+name,title:'Apply '+name}),selected)
    pick.onclick=()=>applyStyle(ctx,entry)
    const box=div('hair-tile',pick)
    if(entry.recentId)recentOptions(box,entry)
    else if(!entry.builtIn){
      box.append(tool('Trash2','Delete '+name+' from library',async()=>{
        if(!window.confirm('Remove “'+name+'” from the hair library? Saved projects will keep their copies.'))return
        try{await removeHairstyle(id);box.remove()}catch(e){ctx.error(e)}
      },'hair-trash'))
    }
    return box
  }
  const add=button('Generate new',generate,'Plus','hair-new')
  grid.append(add)
  const offers=div('stack')
  // Only the small mannequin portrait is loaded while browsing. Applying
  // the cut follows the same editable, project-owned path as a .hair file.
  for(const item of hairPackages)(async()=>{
    if(!await installed(item,signal)){
      if(!signal.aborted)offers.append(button(item.title+' · Packages',()=>ctx.preferences('packages'),'Download','secondary fill'))
      return
    }
    const bytes=await readLibraryFile(item.keys[0],signal)
    if(signal.aborted)return
    const thumb=URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'}))
    signal.addEventListener('abort',()=>URL.revokeObjectURL(thumb),{once:true})
    grid.prepend(card({name:item.title,id:'library:'+item.id,thumb,builtIn:true,async load(){
      const style=await libraryHairstyle(item,signal)
      if(!signal.aborted)return style
    }}))
  })().catch(e=>{if(!signal.aborted)ctx.error(e)})
  installedGrooms().then(rows=>{
    if(!grid.isConnected)return
    for(const {cut,name,color,id,thumb} of rows)
      grid.insertBefore(card({id,name,color,thumb,groom:settings(cut),builtIn:true}),add)
  }).catch(e=>ctx.error(e))
  listHairstyles().then(rows=>{
    if(grid.isConnected)grid.prepend(...rows.map(card))
  }).catch(e=>ctx.error(e))
  listRecentHairstyles(state.hairHistoryId).then(rows=>{
    if(!recent.isConnected||!rows.length)return
    recentGrid.append(...rows.map(card))
    recent.hidden=false
  }).catch(e=>ctx.error(e))
  const workspace=div('stack hair-workspace')
  workspace.hidden=true
  area.append(workspace,recent,titleRow('Hairstyles',open),offers,grid,info('Saved hairstyles are available to all projects in this browser.'))
  workspaceStyles(workspace,card,signal)
  return area
}

// A malformed row must not prevent neighboring styles from loading.
function validWorkspaceRow(row){
  return validHairstyle(row?.file)&&typeof row.name==='string'&&row.name.trim()&&
    typeof row.version==='string'&&row.version&&Number.isFinite(row.updated)&&
    Number.isSafeInteger(row.size)&&row.size>0&&row.size<=hairstyleLimit(false)&&
    (row.folderId===undefined||typeof row.folderId==='string'&&row.folderId)
}

// Files in Projects/Hairstyles belong to the workspace, separately from
// browser saves. Never delete a file or implicitly overwrite a library row.
async function workspaceStyles(area,card,signal){
  const {projectStore}=await import('../app/project-catalog.js')
  if(!projectStore?.listHairstyles||signal.aborted)return
  const grid=div('hair-library'),description=attr(info(''),{role:'status'})
  const refresh=tool('RefreshCw','Refresh workspace hairstyles',list)
  area.append(titleRow('Workspace hairstyles',refresh),grid,description)
  const connect=projectStore.choose?button('',connectFolder,'FolderOpen','secondary fill'):null
  const label=span('')
  if(connect){connect.append(label);area.append(connect)}
  const previews=new Map()
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting)continue
      observer.unobserve(target)
      const row=previews.get(target)
      previews.delete(target)
      if(row)preview(target,row)
    }
  })
  function clear(){
    observer.disconnect()
    previews.clear()
  }
  signal.addEventListener('abort',clear,{once:true})
  window.addEventListener('humanoit-projects-changed',list,{signal})
  let generation=0
  async function connectFolder(){
    if(signal.aborted||projectStore.connected)return
    const current=generation
    connect.disabled=true
    try{
      // The store announces a successful choice or permission change.
      if(projectStore.projectsName)await projectStore.authorize()
      else await projectStore.choose()
    }catch(error){
      if(!signal.aborted&&current===generation&&error.name!=='AbortError')
        description.textContent=error.message||'Could not open the Projects folder.'
    }finally{connect.disabled=false}
  }
  async function preview(target,row){
    try{
      const bytes=await projectStore.readHairstyle(row,true)
      if(!target.isConnected||signal.aborted)return
      const image=attr(h('img'),{alt:''})
      const url=URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'}))
      try{
        image.src=url
        await image.decode()
        if(!signal.aborted)target.querySelector('.hair-preview')?.replaceWith(image)
      }finally{URL.revokeObjectURL(url)}
    }catch{
      // A missing or damaged sidecar leaves the style and its icon usable.
    }
  }
  async function list(){
    const current=++generation
    const active=()=>current===generation&&!signal.aborted
    refresh.disabled=true
    clear()
    grid.replaceChildren()
    grid.hidden=true
    try{
      if(connect){
        connect.hidden=projectStore.connected
        refresh.hidden=!connect.hidden
        if(!connect.hidden){
          const folder=projectStore.projectsName
          area.hidden=false
          label.textContent=folder?'Allow access':'Choose Projects folder'
          description.textContent=folder?'Reconnect “'+folder+'” to see its hairstyles.':
            'Choose your Humanoit projects folder to see its hairstyles.'
          return
        }
      }
      const listed=await projectStore.listHairstyles()
      if(!active())return
      if(!Array.isArray(listed))throw Error('Could not read Projects/Hairstyles.')
      const rows=listed.filter(validWorkspaceRow)
      for(const row of rows){
        const id='folder:'+(row.folderId??'local')+':'+row.file
        const tile=card({id,name:row.name,workspace:row,builtIn:true,async load(){
          if(!active())return
          const bytes=await projectStore.readHairstyle(row)
          if(!active())return
          const entry=await readHairBytes(row.file,bytes)
          if(active())return {...entry,id}
        }})
        grid.append(tile)
        if(row.hasThumbnail===true){previews.set(tile,row);observer.observe(tile)}
      }
      grid.hidden=!rows.length
      area.hidden=!connect&&!rows.length
      const path=(projectStore.projectsName||'Projects')+'/Hairstyles'
      description.textContent=rows.length?'From '+path+'. Save edits to the library to keep a separate copy.':
        'Put .hair files in '+path+', then refresh.'
    }catch(error){
      if(!active())return
      area.hidden=false
      description.textContent=error.message||'Could not read Projects/Hairstyles.'
    }finally{if(current===generation)refresh.disabled=false}
  }
  await list()
}
