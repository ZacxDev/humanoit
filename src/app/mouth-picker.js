import {attr,button,div,h,pressed,span,tool} from './ui.js'
import {FAMILIES,chooseMouth,currentChoice,prepareChoices} from './match-image/mouth-picker.js'
import './mouth-picker.css'

// After a photo match: a small "Mouth" chip in the viewport. Opening it
// renders the mouth choices (match-image/mouth-picker.js) as thumbnails of
// this character; one click applies a choice as one undoable edit.
export function mouthPicker(ctx){
  const label=span('mp-current')
  const open=button('',()=>expand(),'Smile','mp-chip floating')
  open.append(span('','Mouth'),label,span('mp-change','Change'))
  attr(open,{'aria-expanded':'false'})
  const status=span('mp-status')
  const close=tool('X','Close mouth choices',()=>hide())
  const grid=div('mp-grid')
  const panel=div('mp-panel',div('mp-head',h('strong','','Mouth'),status,close),grid)
  panel.hidden=true
  const root=div('mouth-picker',open,panel)
  root.hidden=true
  // choices: the options ready so far (each clickable as soon as it is here).
  let info=null,choices=[],preparing=null,owner=null,generation=0
  const cells=new Map()

  function cell({id,label:name,hint}){
    const img=h('img','mp-thumb')
    img.alt=''
    const b=h('button','mp-choice',div('mp-frame',img,span('mp-wait')),span('mp-label',name),hint?span('mp-hint',hint):null)
    b.type='button';b.disabled=true;b.dataset.family=id
    b.onclick=()=>{
      const c=choices.find(x=>x?.family===id)
      if(c&&chooseMouth(ctx,c))sync()
    }
    cells.set(id,{b,img})
    return b
  }
  grid.replaceChildren(...FAMILIES.map(cell))

  // The match toast sits above the open panel rather than over it.
  const lift=()=>root.parentElement?.style.setProperty('--mouth-picker-h',panel.hidden?'0px':panel.offsetHeight+'px')
  new ResizeObserver(lift).observe(panel)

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
    lift()
    if(choices.length===FAMILIES.length||preparing)return sync()
    preparing=prepare().finally(()=>{preparing=null;sync()})
    return preparing
  }

  // Runs beside the editor rather than as a blocking task, so each option
  // can be clicked as it arrives. It stops when another task starts (a new
  // photo match) or a new match replaces the offer; opening again resumes.
  async function prepare(){
    if(ctx.loading)return
    const started=performance.now(),timing={},mine=generation
    status.textContent='Rendering…'
    const {mouthChoiceProbe,fitMouthWidth}=await import('./auto-align/fit-iris.js')
    // The probes pose the shared figure: draw the project's own again once each
    // option is done (a draw renders the viewport, too slow after every probe).
    const redraw=()=>{if(!ctx.loading)ctx.draw()}
    const probe=mouthChoiceProbe(ctx,info.state,info.camera)
    const stop=()=>{if(ctx.loading||mine!==generation)throw new DOMException('Stopped','AbortError')}
    // Where the time goes (ms and calls per kind), and when each option was ready.
    const timed=(kind,fn)=>async(...a)=>{
      stop()
      const t=performance.now()
      try{return await fn(...a)}finally{const k=timing[kind]??={ms:0,n:0};k.ms+=Math.round(performance.now()-t);k.n++}
    }
    const at={}
    try{
      await prepareChoices({...info,skip:new Set(choices.map(c=>c.family))},{
        contact:timed('contact',(c,s)=>probe.contact(c,s)),
        width:timed('width',async(s,target)=>(await fitMouthWidth(ctx,s,target,info.camera,async()=>stop(),true))?.result.value??null),
        thumbnail:timed('thumbnail',s=>probe.thumbnail(s)),
        progress:async text=>{
          stop()
          status.textContent=text.replace('Preparing mouth choices · ','Rendering ')+'…'
          await new Promise(r=>setTimeout(r,0))
        },
        ready:c=>{at[c.family]={ready:Math.round(performance.now()-started)};ready(c)},
        shown:c=>{redraw();at[c.family].shown=Math.round(performance.now()-started);shown(c)}
      })
    }catch(e){if(e?.name!=='AbortError')throw e}
    finally{
      probe.dispose()
      redraw()
    }
    if(mine!==generation)return
    const ms=Math.round(performance.now()-started)
    status.textContent=''
    root.dataset.prepareMs=String(ms)
    root.dataset.readyMs=JSON.stringify(at)
    console.info('[mouth-picker] choices ready in '+ms+' ms '+JSON.stringify({timing,at,choices:choices.map(c=>c&&
      {family:c.family,name:c.name,touching:c.touching,mouthWidth:c.mouthWidth,probes:c.probes})}))
  }

  function hide(){panel.hidden=true;open.hidden=false;attr(open,{'aria-expanded':'false'});lift()}

  function offer(next){
    info=next;choices=[];owner=ctx.undo;generation++
    delete root.dataset.prepareMs;delete root.dataset.readyMs
    status.textContent=''
    for(const {b,img} of cells.values()){b.disabled=true;b.classList.remove('ready');img.removeAttribute('src')}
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
    label.textContent=FAMILIES.find(f=>f.id===current)?.label??'Edited'
    for(const [id,{b}] of cells)pressed(b,id===current)
  }

  return {root,offer,sync,expand}
}
