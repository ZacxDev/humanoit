import {attr,button,div,h,pressed,span,tool} from './ui.js'
import {FAMILIES,openingFamily,chooseMouth,currentChoice,prepareChoices} from './match-image/mouth-picker.js'
import './mouth-picker.css'

// After a photo match: a small "Mouth" chip in the viewport. Opening it
// renders the mouth choices (match-image/mouth-picker.js) as thumbnails of
// this character; one click applies a choice as one undoable edit.
// load: the probe module (a test seam; auto-align/fit-iris.js).
async function estimateOpening(source,signal,stop){
  const {parse}=await import('./auto-align/opening-choice.js')
  return parse(source,signal,stop)
}
async function prepareOpening(...args){
  const {openingChoice}=await import('./auto-align/opening-choice.js')
  return openingChoice(...args)
}
export function mouthPicker(ctx,{opening=prepareOpening,estimate=estimateOpening,load=()=>import('./auto-align/fit-iris.js')}={}){
  const label=span('mp-current')
  const open=button('',()=>expand(),'Smile','mp-chip floating')
  open.append(span('','Mouth'),label,span('mp-change','Change'))
  const status=attr(span('mp-status'),{role:'status','aria-live':'polite'})
  const close=tool('X','Close mouth choices',()=>hide(true))
  const grid=div('mp-grid')
  const before=attr(h('img',''),{alt:'Matched'})
  const after=attr(h('img',''),{alt:'Match opening'})
  const cancel=button('Cancel',()=>dismiss(true),'','mp-cancel')
  const apply=button('Apply',()=>{
    if(pending&&owner===ctx.undo&&!ctx.loading&&chooseMouth(ctx,pending,choices)){
      dismiss(true)
      sync()
    }
  },'','mp-apply')
  const comparison=div('mp-comparison',div('',before,span('','Matched')),div('',after,span('','Match opening')),
    div('mp-actions',cancel,apply))
  comparison.hidden=true
  const panel=attr(div('mp-panel',div('mp-head',h('strong','','Mouth'),status,close),grid,comparison),
    {id:'mouth-picker-panel',role:'dialog','aria-label':'Mouth choices',tabindex:'-1'})
  attr(open,{'aria-expanded':'false','aria-controls':panel.id})
  panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();hide(true)}})
  panel.hidden=true
  const root=div('mouth-picker',open,panel)
  root.hidden=true
  // choices: the options ready so far (each clickable as soon as it is here).
  let controller,info=null,choices=[],preparing=null,owner=null,generation=0
  const cells=new Map()
  let unavailable=new Set(),pending=null
  function dismiss(focus=false){
    pending=null
    comparison.hidden=true
    if(focus)cells.get('opening')?.b.focus()
  }

  function cell({id,label:name,hint}){
    const img=h('img','mp-thumb')
    img.alt=''
    const reason=span('mp-reason')
    const b=h('button','mp-choice',div('mp-frame',img,span('mp-wait'),reason),span('mp-label',name),hint?span('mp-hint',hint):null)
    b.type='button';b.disabled=true;b.dataset.family=id
    b.onclick=()=>{
      if(!info||owner!==ctx.undo||ctx.loading||b!==cells.get(id)?.b)return
      const c=choices.find(x=>x?.family===id)
      if(c&&id==='opening'){
        pending=c
        before.src=c.before
        after.src=c.preview
        comparison.hidden=false
        cancel.focus()
        return
      }
      dismiss()
      if(c&&chooseMouth(ctx,c,choices))sync()
    }
    cells.set(id,{b,img,reason,name})
    return b
  }
  grid.replaceChildren(...FAMILIES.map(cell))

  // The match toast sits above the open panel rather than over it.
  const lift=()=>root.parentElement?.style.setProperty('--mouth-picker-h',panel.hidden?'0px':panel.offsetHeight+'px')
  if(typeof ResizeObserver==='function')new ResizeObserver(lift).observe(panel)

  // Clickable once its pose and width exist; the thumbnail follows.
  function ready(choice){
    choices=[...choices.filter(c=>c.family!==choice.family),choice]
    cells.get(choice.family).b.disabled=false
    sync()
  }
  function shown(choice){
    const c=cells.get(choice.family)
    if(choice.thumbnail)c.img.src=choice.thumbnail
    c.b.classList.add('ready')
  }

  async function expand(){
    if(!info)return
    panel.hidden=false;open.hidden=true
    attr(open,{'aria-expanded':'true'})
    panel.focus()
    lift()
    if(preparing&&controller.signal.aborted){
      await preparing
      if(!panel.hidden)return expand()
      return
    }
    if(preparing)return preparing
    if(!info.opening&&choices.length+unavailable.size>=FAMILIES.length&&choices.every(c=>'thumbnail' in c))return sync()
    const mine=generation
    controller=new AbortController()
    const current=controller
    preparing=prepare(current.signal).finally(()=>{
      current.abort()
      if(mine===generation){preparing=null;sync()}
    })
    return preparing
  }

  // Runs beside the editor rather than as a blocking task, so each option
  // can be clicked as it arrives. The probes are isolated (fit-iris.js
  // frontProbe): after every fit and render the live model and the figure are
  // the project's again, so nothing else ever sees a probe pose. It stops when another task starts (a new photo match, a save,
  // a capture), a new match replaces the offer, the project changes, or the
  // figure moves (compare mode places it by the camera, and the probe camera
  // was aimed at the old place); opening again resumes. Other errors go to
  // ctx.error.
  async function prepare(signal){
    if(ctx.loading)return
    const mine=generation,place=ctx.stage.figure.group.position.clone()
    for(const {b} of cells.values())b.classList.remove('stopped')
    status.textContent='Rendering…'
    let probe
    const stop=()=>{
      signal.throwIfAborted()
      if(panel.hidden||ctx.loading||mine!==generation||ctx.undo!==owner||!ctx.stage.figure.group.position.equals(place))
        throw new DOMException('Stopped','AbortError')
    }
    const checked=fn=>(...a)=>{stop();return fn(...a)}
    try{
      const {mouthChoiceProbe}=await load()
      stop()
      probe=mouthChoiceProbe(ctx,info.state,info.camera)
      await prepareChoices({...info,prepared:choices,unavailable},{
        unavailable:checked(id=>{
          unavailable.add(id)
          const {b,reason,name}=cells.get(id)
          b.classList.add('unavailable')
          reason.textContent='No clear bite'
          b.setAttribute('aria-label',name+'. No clear bite on this side.')
        }),
        idle:()=>new Promise(resolve=>{
          if(globalThis.requestIdleCallback)globalThis.requestIdleCallback(resolve,{timeout:100})
          else setTimeout(resolve,0)
        }),
        pause:()=>new Promise(r=>setTimeout(r,0)),
        side:checked(s=>probe.side(s)),
        contact:checked((c,s)=>probe.contact(c,s)),
        width:checked((s,target)=>probe.width(s,target,stop)),
        thumbnail:checked(s=>probe.thumbnail(s)),
        progress:async text=>{
          stop()
          status.textContent=text.replace('Preparing mouth choices · ','Rendering ')+'…'
          await new Promise(r=>setTimeout(r,0))
        },
        ready:c=>{if(mine===generation)ready(c)},
        shown:c=>{if(mine===generation)shown(c)}
      })
      stop()
      if(info.opening){
        // The opening search owns another render target and key shadow.
        probe.dispose()
        probe=null
        status.textContent='Checking opening…'
        await new Promise(resolve=>setTimeout(resolve,0))
        stop()
        // Worker inference competes with the picker on two-core systems.
        // Defer even the parser import until the seven are ready or unavailable.
        const c=await opening(ctx,info,stop,source=>estimate(source,signal,stop))
        stop()
        info={...info,opening:null}
        if(c){
          const extra=cell(openingFamily)
          const [first,...rest]=grid.children
          grid.replaceChildren(first,extra,...rest)
          ready(c)
          shown(c)
        }
      }
    }catch(e){if(e?.name!=='AbortError')ctx.error(e)}
    finally{probe?.dispose()}
    if(mine!==generation)return
    status.textContent=''
    // The options not ready stop waiting; opening again retries them.
    for(const {b} of cells.values())if(!b.classList.contains('ready')&&!b.classList.contains('unavailable'))b.classList.add('stopped')
  }

  function cancelPreparation(){controller?.abort()}

  // focus: back to the chip (closed by the user); not when a new match or
  // another project closes it.
  function hide(focus=false){
    cancelPreparation()
    dismiss()
    const was=!panel.hidden
    panel.hidden=true;open.hidden=false;attr(open,{'aria-expanded':'false'});lift()
    if(focus&&was)open.focus()
  }

  function offer(next){
    cells.get('opening')?.b.remove()
    cells.delete('opening')
    before.removeAttribute('src')
    after.removeAttribute('src')
    info=next;choices=[];owner=ctx.undo;generation++
    preparing=null;unavailable=new Set()
    status.textContent=''
    for(const {b,img,reason} of cells.values()){
      b.disabled=true
      b.classList.remove('ready','stopped','unavailable')
      b.removeAttribute('aria-label')
      reason.textContent=''
      img.removeAttribute('src')
    }
    root.hidden=false
    hide()
    sync()
  }

  function sync(){
    if(!info)return
    // Another project (each session keeps its own undo history) hides it.
    if(ctx.undo!==owner){root.hidden=true;info=null;hide();return}
    const {expression,rawExpression,values}=info.state.head
    const current=currentChoice(ctx.s,choices.length?choices:[{family:'matched',expression,raw:rawExpression,mouthWidth:values?.mouthWidth}])
    label.textContent=[openingFamily,...FAMILIES].find(f=>f.id===current)?.label??'Edited'
    for(const [id,{b}] of cells)pressed(b,id===current)
  }

  return {root,offer,sync,expand,hide,cancelPreparation}
}
