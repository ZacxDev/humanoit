import {attr,button,div,h,icon,pressed,span,tool} from './ui.js'
import {FAMILIES,chooseMouth,currentChoice,prepareChoices} from './match-image/mouth-picker.js'
import {cancellable} from './auto-align/progress.js'
import './mouth-picker.css'

// After a photo match: a small "Mouth" chip in the viewport. Opening it
// renders the four mouth choices (match-image/mouth-picker.js) as thumbnails
// of this character; one click applies a choice as one undoable edit.
export function mouthPicker(ctx){
  const label=span('mp-current')
  const open=button('',()=>expand(),'Smile','mp-chip floating')
  open.append(span('','Mouth'),label,span('mp-change','Change'))
  attr(open,{'aria-expanded':'false'})
  const status=span('mp-status')
  const close=tool('X','Close mouth choices',()=>hide())
  const grid=div('mp-grid')
  const panel=div('mp-panel',div('mp-head',h('strong','','Mouth from the photo'),status,close),grid)
  panel.hidden=true
  const root=div('mouth-picker',open,panel)
  root.hidden=true
  let info=null,choices=[],preparing=null,owner=null
  const cells=new Map()

  function cell({id,label:name,hint}){
    const img=h('img','mp-thumb')
    img.alt=''
    const badge=span('mp-badge','Matched')
    const b=h('button','mp-choice',div('mp-frame',img,span('mp-wait')),span('mp-label',name),hint?span('mp-hint',hint):null,badge)
    b.type='button';b.disabled=true;b.dataset.family=id
    b.onclick=()=>{
      const c=choices.find(x=>x?.family===id)
      if(c&&chooseMouth(ctx,c))sync()
    }
    cells.set(id,{b,img,badge})
    return b
  }
  grid.replaceChildren(...FAMILIES.map(cell))

  function show(choice){
    const c=cells.get(choice.family)
    if(choice.thumbnail)c.img.src=choice.thumbnail
    c.b.disabled=false
    c.b.classList.add('ready')
  }

  async function expand(){
    if(!info)return
    panel.hidden=false;open.hidden=true
    attr(open,{'aria-expanded':'true'})
    if(choices.length===FAMILIES.length&&choices.every(Boolean)||preparing)return sync()
    preparing=prepare().finally(()=>{preparing=null;sync()})
    return preparing
  }

  async function prepare(){
    const started=performance.now(),timing={}
    status.textContent='Rendering…'
    const original=ctx.s
    const watch=cancellable(ctx,original)
    await ctx.task('Preparing mouth choices…',async()=>{
      watch.start()
      const [{mouthChoiceProbe,fitMouthWidth}]=await Promise.all([import('./auto-align/fit-iris.js')])
      const probe=mouthChoiceProbe(ctx,info.state,info.camera,info.parse)
      // Where the time goes (ms and calls per kind), for the console line below.
      const timed=(kind,fn)=>async(...a)=>{
        const t=performance.now()
        try{return await fn(...a)}finally{const k=timing[kind]??={ms:0,n:0};k.ms+=Math.round(performance.now()-t);k.n++}
      }
      try{
        choices=await prepareChoices(info,{
          measure:timed('measure',(c,s)=>probe.measure(c,s)),
          width:timed('width',async(s,target)=>(await fitMouthWidth(ctx,s,target,info.camera,watch.progress))?.result.value??null),
          thumbnail:timed('thumbnail',s=>probe.thumbnail(s)),
          progress:async text=>{
            status.textContent=text.replace('Preparing mouth choices · ','Rendering ')+'…'
            await watch.progress(text,true)
          },
          ready:show
        })
      }catch(e){if(e?.name!=='AbortError')throw e}
      finally{
        probe.dispose()
        watch.stop()
        // The probes posed the shared figure; draw the project again.
        ctx.draw()
      }
    })
    const ms=Math.round(performance.now()-started)
    status.textContent=''
    root.dataset.prepareMs=String(ms)
    console.info('[mouth-picker] choices ready in '+ms+' ms '+JSON.stringify({timing,choices:choices.map(c=>c&&
      {family:c.family,name:c.name,score:c.score,touching:c.touching,mouthWidth:c.mouthWidth,probes:c.probes})}))
  }

  function hide(){panel.hidden=true;open.hidden=false;attr(open,{'aria-expanded':'false'})}

  function offer(next){
    info=next;choices=[];owner=ctx.undo
    for(const {b,img} of cells.values()){b.disabled=true;b.classList.remove('ready');img.removeAttribute('src')}
    root.hidden=false
    hide()
    sync()
  }

  function sync(){
    if(!info)return
    // Another project (each session keeps its own undo history) hides it.
    if(ctx.undo!==owner){root.hidden=true;info=null;return}
    const current=choices.length?currentChoice(ctx.s,choices):null
    const shown=current??(choices.length?null:info.auto)
    label.textContent=FAMILIES.find(f=>f.id===shown)?.label??'Edited'
    for(const [id,{b,badge}] of cells){
      pressed(b,id===current)
      badge.hidden=id!==info.auto
    }
  }

  return {root,offer,sync,expand}
}
