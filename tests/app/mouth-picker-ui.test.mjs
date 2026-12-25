// The mouth picker's viewport UI (src/app/mouth-picker.js) on a fake DOM and
// fake probes: preparing beside the editor, stopping and resuming, errors,
// the probe wiring (restoring the project's figure), the
// owner check and the keyboard.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {register} from 'node:module'
import {editorTask} from '../../src/app/editor-task.js'
import {Vector3} from 'three'
import {installDom} from './fixtures/fake-dom.mjs'

register('./fixtures/vite-url-loader.mjs',import.meta.url)
const doc=installDom()
const {mouthPicker}=await import('../../src/app/mouth-picker.js')

const tick=()=>new Promise(r=>setTimeout(r,0))
const detected={smile:.5}
// A project and its offer: a width target, so every non-matched option fits its width.
function setup({onContact,onWidth,onThumb,onLoad,opening,estimate=async()=>null}={}){
  const calls=[],errors=[]
  const ctx={s:{head:{expression:{...detected},rawExpression:{},values:{mouthWidth:6}}},undo:[],loading:false,
    stage:{figure:{group:{position:new Vector3()}}},
    error(e){errors.push(e.message)},
    edit(write){write(ctx.s)}}
  const probe={side:()=>null,contact:async(c,s)=>{calls.push(['contact',c.name]);await onContact?.(c);return {geometry:{curve:0,eye:.3,span:1},contact:{touching:5,paired:5}}},
    thumbnail:async s=>{calls.push(['thumbnail']);await onThumb?.(s);return 'data:x'},dispose(){calls.push(['dispose'])}}
  probe.width=async(s,target,stop)=>{calls.push(['width',target]);stop();await onWidth?.(s);return 20}
  const load=async()=>(await onLoad?.(),{
    mouthChoiceProbe:(c,state,camera)=>{calls.push(['probe',state===offer.state,camera]);return probe}})
  const picker=mouthPicker(ctx,{load,opening,estimate})
  const viewport=doc.createElement('div');viewport.append(picker.root)
  const offer={opening:!!opening,state:structuredClone(ctx.s),camera:{yaw:1},start:4,photo:null,widthTarget:.8}
  picker.offer(offer)
  const cell=id=>picker.root.querySelector(`[data-family=${id}]`)
  const view=()=>['matched','closed','smile','bite','open'].map(id=>id+(cell(id).disabled?':off':':on')+(cell(id).classList.contains('ready')?'+img':'')+(cell(id).classList.contains('stopped')?'+stopped':''))
  return {ctx,picker,calls,errors,cell,view,status:()=>picker.root.querySelector('.mp-status').textContent,
    chip:picker.root.querySelector('.mp-chip'),panel:picker.root.querySelector('.mp-panel'),probe}
}

test('prepare: all five options from the match\'s state and camera; the width fit is isolated',async()=>{
  const t=setup()
  await t.picker.expand()
  assert.deepEqual(t.view(),['matched:on+img','closed:on+img','smile:on+img','bite:on+img','open:on+img'])
  assert.equal(t.status(),'')
  assert.deepEqual(t.calls[0],['probe',true,{yaw:1}])
  assert.deepEqual(t.calls.filter(c=>c[0]==='width'),Array(4).fill(['width',.8]))
  assert.equal(t.calls.filter(c=>c[0]==='dispose').length,1)
  assert.equal(t.chip.textContent,'MouthMatchedChange')
  // Clicking an option applies it.
  t.cell('bite').click()
  assert.equal(t.chip.textContent,'MouthLip biteChange')
})

for(const [name,interrupt] of [
  ['another task starts (ctx.loading)',t=>{t.ctx.loading=true}],
  ['the figure moves (compare mode places it by the camera)',t=>{t.ctx.stage.figure.group.position.x=.4}],
  ['another project is opened (a new undo history)',t=>{t.ctx.undo=[]}]]){
  test('stop: '+name+' stops preparing without an error; reopening resumes the rest',async()=>{
    let n=0,t
    t=setup({onThumb:()=>{if(++n===2)interrupt(t)}})
    await t.picker.expand()
    assert.deepEqual(t.errors,[])
    assert.equal(t.status(),'')
    if(name.startsWith('another project')){
      assert.equal(t.picker.root.hidden,true)
      return
    }
    // Matched and Lip bite were prepared; the rest stopped waiting.
    assert.deepEqual(t.view(),['matched:on+img','closed:off+stopped','smile:off+stopped','bite:on+img','open:off+stopped'])
    t.ctx.loading=false;t.ctx.stage.figure.group.position.x=0
    const before=t.calls.length
    t.picker.hide();await t.picker.expand()
    assert.deepEqual(t.view(),['matched:on+img','closed:on+img','smile:on+img','bite:on+img','open:on+img'])
    // Only the missing three are prepared again.
    assert.deepEqual(t.calls.slice(before).filter(c=>c[0]==='thumbnail').length,3)
  })
}

test('errors: a probe failure goes to ctx.error, the status clears, prepared options stay usable and reopening retries',async()=>{
  let fail=true
  const t=setup({onContact:c=>{if(fail&&c.name==='bite')throw Error('render lost')}})
  await t.picker.expand()
  assert.deepEqual(t.errors,['render lost'])
  assert.equal(t.status(),'')
  assert.deepEqual(t.view(),['matched:on+img','closed:off+stopped','smile:off+stopped','bite:off+stopped','open:off+stopped'])
  t.cell('matched').click()
  fail=false
  t.picker.hide();await t.picker.expand()
  assert.deepEqual(t.view(),['matched:on+img','closed:on+img','smile:on+img','bite:on+img','open:on+img'])
})

test('keyboard: opening focuses the panel, Escape or the close button closes it and returns focus to the chip; status is live',async()=>{
  const t=setup()
  assert.equal(t.chip.getAttribute('aria-controls'),'mouth-picker-panel')
  assert.equal(t.panel.id,'mouth-picker-panel')
  assert.deepEqual([t.panel.getAttribute('role'),t.panel.getAttribute('aria-label'),t.panel.getAttribute('tabindex')],['dialog','Mouth choices','-1'])
  const status=t.picker.root.querySelector('.mp-status')
  assert.deepEqual([status.getAttribute('role'),status.getAttribute('aria-live')],['status','polite'])
  assert.equal(t.chip.getAttribute('aria-expanded'),'false')
  await t.picker.expand()
  assert.equal(doc.activeElement,t.panel)
  assert.equal(t.chip.getAttribute('aria-expanded'),'true')
  // Escape from inside the panel (an option has focus) closes it and does not reach the window.
  let leaked=false
  t.picker.root.parentElement.addEventListener('keydown',()=>{leaked=true})
  t.cell('bite').dispatchEvent({type:'keydown',key:'Escape'})
  assert.equal(t.panel.hidden,true)
  assert.equal(doc.activeElement,t.chip)
  assert.equal(leaked,false)
  // Other keys do nothing.
  await t.picker.expand()
  t.cell('bite').dispatchEvent({type:'keydown',key:'Enter'})
  assert.equal(t.panel.hidden,false)
  doc.activeElement=t.cell('bite')
  t.picker.root.querySelector('.tool').click()
  assert.equal(t.panel.hidden,true)
  assert.equal(doc.activeElement,t.chip)
  // A new match closes it without taking focus.
  await t.picker.expand()
  doc.activeElement=null
  t.picker.offer({state:structuredClone(t.ctx.s),camera:null,start:4,photo:null,widthTarget:null})
  assert.equal(t.panel.hidden,true)
  assert.equal(doc.activeElement,null)
})

test('stop between an option\'s width fit and its thumbnail (the first width fit): reopening adds the thumbnail, every option ends with one',async()=>{
  let n=0,t
  t=setup({onWidth:()=>{if(++n===1)t.ctx.loading=true}})
  await t.picker.expand()
  // Lip bite was ready (clickable) when the task started; its thumbnail was not drawn.
  assert.deepEqual(t.view(),['matched:on+img','closed:off+stopped','smile:off+stopped','bite:on+stopped','open:off+stopped'])
  t.ctx.loading=false
  const before=t.calls.length
  t.picker.hide();await t.picker.expand()
  assert.deepEqual(t.view(),['matched:on+img','closed:on+img','smile:on+img','bite:on+img','open:on+img'])
  for(const id of ['matched','closed','smile','bite','open'])assert.equal(t.cell(id).querySelector('.mp-thumb').src,'data:x',id)
  // The bite is not probed or width-fitted again: one thumbnail for it, three new options.
  const again=t.calls.slice(before)
  assert.equal(again.filter(c=>c[0]==='contact').length,0)
  assert.equal(again.filter(c=>c[0]==='width').length,3)
  assert.equal(again.filter(c=>c[0]==='thumbnail').length,4)
})

test('stop right after the probe module loads (a task started meanwhile): no probe is made, nothing is prepared, no error',async()=>{
  let t
  t=setup({onLoad:()=>{t.ctx.loading=true}})
  await t.picker.expand()
  assert.deepEqual(t.calls,[])
  assert.deepEqual(t.errors,[])
  assert.equal(t.status(),'')
  assert.deepEqual(t.view(),['matched:off+stopped','closed:off+stopped','smile:off+stopped','bite:off+stopped','open:off+stopped'])
})

test('corner buttons are anatomical, stay disabled without contact and do not edit on preview',async()=>{
  const t=setup(),before=structuredClone(t.ctx.s)
  const free={touching:0,visible:0,incisor:0,clear:40,height:15,lower:0}
  const bitten={touching:30,visible:22,incisor:110,clear:10,height:9,lower:0}
  t.probe.side=s=>({L:s.head.rawExpression.mouthLowerLipBiteL?bitten:free,R:free})
  await t.picker.expand()
  assert.deepEqual(t.ctx.s,before)
  assert.equal(t.cell('biteRight').disabled,true)
  assert.equal(t.cell('biteLeft').disabled,false)
  t.cell('biteLeft').click()
  assert.equal(t.ctx.s.head.rawExpression.mouthLowerLipBiteL,1)
  assert.equal(t.ctx.s.head.rawExpression.mouthUpperLipRaiseL,.35)
  assert.equal(t.ctx.s.head.values.mouthWidth,20)
  t.cell('matched').click()
  assert.deepEqual(t.ctx.s,before)
})

test('closing during side selection cancels further reads and leaves Matched untouched',async()=>{
  const t=setup(),before=structuredClone(t.ctx.s)
  let n=0
  t.probe.side=()=>{
    n++
    t.picker.hide()
    return null
  }
  await t.picker.expand()
  assert.equal(n,1)
  assert.deepEqual(t.ctx.s,before)
  assert.deepEqual(t.errors,[])
  assert.equal(t.cell('biteLeft').disabled,true)
  assert.equal(t.calls.at(-1)[0],'dispose')
})

test('leaving a side bite retires only its unchanged raise, even after editing the other side',async()=>{
  const t=setup()
  const free={touching:0,visible:0,incisor:0,clear:40,height:15,lower:0}
  t.probe.side=s=>({L:s.head.rawExpression.mouthLowerLipBiteL?
    {...free,touching:30,visible:22,incisor:100}:free,R:free})
  await t.picker.expand()
  t.cell('biteLeft').click()
  t.ctx.s.head.rawExpression.mouthUpperLipRaiseR=.43
  t.cell('closed').click()
  assert.deepEqual(t.ctx.s.head.rawExpression,{mouthUpperLipRaiseR:.43})
  t.cell('biteLeft').click()
  t.ctx.s.head.rawExpression.mouthUpperLipRaiseL=.52
  t.cell('open').click()
  assert.deepEqual(t.ctx.s.head.rawExpression,{mouthUpperLipRaiseL:.52})
})

test('no qualifying bite finishes the disabled cell until the next offer',async()=>{
  const t=setup()
  let calls=0
  t.probe.side=()=>{calls++;return null}
  await t.picker.expand()
  const b=t.cell('biteLeft')
  assert.equal(b.disabled,true)
  assert.match(b.textContent,/No clear bite/)
  assert.equal(b.getAttribute('aria-label'),'Left bite. No clear bite on this side.')
  assert.ok(b.classList.contains('unavailable'))
  t.picker.hide()
  const before=t.calls.length
  await t.picker.expand()
  assert.equal(calls,2)
  assert.equal(t.calls.length,before)
  t.picker.offer({state:structuredClone(t.ctx.s),start:4})
  assert.doesNotMatch(b.textContent,/No clear bite/)
  assert.equal(b.hasAttribute('aria-label'),false)
  await t.picker.expand()
  assert.equal(calls,4)
})

test('replacement during the final width read cannot publish the previous pose',async()=>{
  let release,entered
  const blocked=new Promise(resolve=>{release=resolve})
  const started=new Promise(resolve=>{entered=resolve})
  const t=setup({onWidth:async s=>{
    if(s.head.expression.jawOpen&&s.head.expression.smile===.5){entered();await blocked}
  }})
  const old=t.picker.expand()
  await started
  t.ctx.s.head.expression.smile=.8
  t.picker.offer({state:structuredClone(t.ctx.s),start:4,widthTarget:.8})
  const fresh=t.picker.expand()
  release()
  await old
  assert.equal(t.cell('open').disabled,true)
  assert.equal(t.cell('open').querySelector('.mp-thumb').src,undefined)
  await fresh
  assert.equal(t.cell('open').disabled,false)
  assert.deepEqual(t.errors,[])
})

test('replacement during a thumbnail read cannot show the stale image',async()=>{
  let t
  t=setup({onThumb:()=>t.picker.offer({state:structuredClone(t.ctx.s),start:4})})
  await t.picker.expand()
  const b=t.cell('matched')
  assert.equal(b.disabled,true)
  assert.equal(b.querySelector('.mp-thumb').src,undefined)
  assert.equal(b.classList.contains('ready'),false)
})

test('a completed unavailable side stays terminal when the other side must resume',async()=>{
  const t=setup()
  let reads=0
  t.probe.side=()=>{
    if(++reads===2)t.picker.hide()
    return null
  }
  await t.picker.expand()
  assert.equal(reads,2)
  assert.ok(t.cell('biteLeft').classList.contains('unavailable'))
  assert.ok(t.cell('biteRight').classList.contains('stopped'))
  await t.picker.expand()
  assert.equal(reads,3)
  assert.ok(t.cell('biteRight').classList.contains('unavailable'))
})

const suggestion=()=>({family:'opening',thumbnail:'thumb',preview:'after',before:'before',
  expression:{smile:.5,jawOpen:.1},raw:{mouthUpperLipRaiseL:.4,mouthUpperLipRaiseR:.2},mouthWidth:6})

test('Match opening is offered last, previews without an edit and cancels or applies explicitly',async()=>{
  let t
  t=setup({opening:async()=>{
    assert.equal(t.cell('open').disabled,false)
    assert.equal(t.calls.at(-1)[0],'dispose')
    assert.equal(t.cell('opening'),null)
    return suggestion()
  }})
  const original=structuredClone(t.ctx.s)
  await t.picker.expand()
  assert.equal(t.chip.textContent,'MouthMatchedChange')
  t.cell('opening').click()
  assert.deepEqual(t.ctx.s,original)
  t.panel.querySelector('.mp-cancel').click()
  assert.deepEqual(t.ctx.s,original)
  t.cell('opening').click()
  t.picker.hide()
  await t.picker.expand()
  assert.deepEqual(t.ctx.s,original)
  t.cell('opening').click()
  t.panel.querySelector('.mp-apply').click()
  assert.equal(t.chip.textContent,'MouthMatch openingChange')
  assert.equal(t.ctx.s.head.rawExpression.mouthUpperLipRaiseL,.4)
  t.cell('matched').click()
  assert.deepEqual(t.ctx.s,original)
})

test('unsupported opening is absent and terminal for the offer',async()=>{
  let calls=0
  const t=setup({opening:async()=>{calls++;return null}})
  await t.picker.expand();t.picker.hide();await t.picker.expand()
  assert.equal(calls,1)
  assert.equal(t.cell('opening'),null)
})

test('a pending opening cannot publish into a replacement offer',async()=>{
  let release,started
  const entered=new Promise(resolve=>{started=resolve})
  const pending=new Promise(resolve=>{release=resolve})
  const t=setup({opening:async()=>{started();await pending;return suggestion()}})
  const old=t.picker.expand()
  await entered
  t.picker.offer({state:structuredClone(t.ctx.s),start:0})
  release();await old
  assert.equal(t.cell('opening'),null)
})

test('stopping during the seven never starts the parser',async()=>{
  let calls=0
  const t=setup({opening:async()=>suggestion(),estimate:async()=>{calls++},onContact:()=>t.picker.hide()})
  await t.picker.expand()
  assert.equal(calls,0)
  assert.equal(t.cell('opening'),null)
})

for(const interrupt of ['hide','offer','project','task']){
  test('inference waits for all seven terminal cells and aborts on '+interrupt,async()=>{
    let signal,startedAt
    const t=setup({opening:async(ctx,info,stop,estimate)=>{
      await estimate(info.opening)
      stop()
      return suggestion()
    },estimate:async(_,s)=>{
      signal=s
      startedAt=['matched','closed','smile','bite','open','biteLeft','biteRight'].map(id=>
        t.cell(id).classList.contains('ready')?'ready':t.cell(id).classList.contains('unavailable')?'unavailable':'pending')
      const pending=new Promise(resolve=>s.addEventListener('abort',()=>resolve(null)))
      if(interrupt==='hide')t.picker.hide()
      if(interrupt==='offer')t.picker.offer({state:structuredClone(t.ctx.s)})
      if(interrupt==='project'){t.ctx.undo=[];t.picker.sync()}
      if(interrupt==='task'){
        t.ctx.dom={mouthPicker:t.picker,busy:{},root:t.picker.root}
        t.ctx.task=editorTask(t.ctx)
        await t.ctx.task('Reading photo…',async()=>{})
      }
      return pending
    }})
    await t.picker.expand()
    assert.deepEqual(startedAt,['ready','ready','ready','ready','ready','unavailable','unavailable'])
    assert.equal(signal.aborted,true)
    assert.equal(t.cell('opening'),null)
    assert.deepEqual(t.errors,[])
  })
}

test('editor task cancels pending inference before running the task body',async()=>{
  const order=[]
  const ctx={dom:{busy:{},root:{},mouthPicker:{cancelPreparation(){order.push('cancel')}}}}
  ctx.task=editorTask(ctx)
  await ctx.task('Reading photo…',async()=>order.push('body'))
  assert.deepEqual(order,['cancel','body'])
})

test('the pre-worker stop check rejects a figure moved during model loading',async()=>{
  const t=setup({opening:async(ctx,info,stop,estimate)=>{
    await estimate(info.opening)
    return suggestion()
  },estimate:async(source,signal,stop)=>{
    t.ctx.stage.figure.group.position.x++
    stop()
  }})
  await t.picker.expand()
  assert.deepEqual(t.errors,[])
  assert.equal(t.cell('opening'),null)
})
