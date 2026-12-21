// Run against the development editor with the face package installed.
// Keep the starter and all model buffers inside a disposable Chrome profile.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'

const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  const url=new URL('?qa=1&preset=asian&tab=Face&tool=Shape&focus=head&motion=off',
    process.env.HUMANOIT_URL||'http://127.0.0.1:5848/editor.html')
  assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname),'Use a loopback development editor')
  await page.route('**/*',route=>{
    const request=route.request(),target=new URL(request.url())
    if(!['GET','HEAD'].includes(request.method())||target.origin!==url.origin)return route.abort()
    if(target.pathname.startsWith('/api/humanoit/projects'))return route.fulfill({json:{projects:[],hairstyles:[]}})
    return route.continue()
  })
  const ready=()=>page.waitForFunction(()=>window.humanoit?.model&&!humanoit.loading&&!humanoit.pending)
  await page.goto(url.href)
  await ready()
  page.setDefaultTimeout(10000)
  const {mouse,keyboard}=page
  const panel=page.locator('.precision-panel')
  const button=(name,root=page)=>root.getByRole('button',{name,exact:true})
  const mode=(name,group='Brush mode')=>button(name,panel.getByRole('group',{name:group,exact:true}))
  const history=async name=>{
    await page.getByRole('button',{name:new RegExp('^'+name+' ')}).click()
    await ready()
  }
  // Project the editor's named landmarks through its current live camera.
  const cheek=await page.evaluate(async()=>{
    const {groups}=await import('/src/precision/features.js')
    const {camera,figure,renderer}=humanoit.stage
    const {left,top,width,height}=renderer.domElement.getBoundingClientRect()
    const ids=new Map(Object.values(groups).flat().map(([id,name])=>[name,id]))
    const point=label=>{
      const v=camera.position.clone().fromArray(humanoit.model.positions,3*ids.get(label)).add(figure.group.position).project(camera)
      return [left+(1+v.x)*width/2,top+(1-v.y)*height/2]
    }
    return {id:ids.get('Mid cheek'),start:point('Mid cheek'),end:point('Lower cheek'),empty:[left+30,top+height/2],
      protected:['Upper lid','Lower lid','Lip seal'].map(point)}
  })
  // Check the visible geometry as well as the sparse layer.
  const snapshot=()=>page.evaluateHandle(()=>({
    positions:humanoit.model.positions.slice(),head:JSON.stringify(humanoit.s.head),undo:humanoit.undo.length
  }))
  const matches=async before=>assert.ok(await page.evaluate(before=>{
    const {s,model,undo,pending,bodyPreview,stage}=humanoit
    return !pending&&!bodyPreview&&stage.orbit.enabled&&undo.length===before.undo&&
      JSON.stringify(s.head)===before.head&&model.positions.every((v,i)=>v===before.positions[i])
  },before),'Expected the same head, model positions and undo depth with no open gesture')
  const initial=await snapshot()
  const stats=()=>page.evaluate(({before,center})=>{
    const {model,s,undo,pending,stage}=humanoit
    const p=model.positions,q=before.positions,offsets=s.head.localSmoothing??{}
    let peak=0,left=0,right=0,outside=0,spanMm=0
    for(let i=0;i<p.length;i+=3){
      const d=1000*Math.hypot(p[i]-q[i],p[i+1]-q[i+1],p[i+2]-q[i+2])
      if(d===0)continue
      if(!Number.isFinite(d))throw Error('Invalid vertex position')
      peak=Math.max(peak,d)
      spanMm=Math.max(spanMm,1000*Math.hypot(q[i]-q[center],q[i+1]-q[center+1],q[i+2]-q[center+2]))
      if(i>=model.head.anchor.length||!Object.hasOwn(offsets,i/3))outside++
      else if(q[i]>0)left++
      else right++
    }
    return {left,right,outside,spanMm,peak,edits:undo.length-before.undo,pending:!!pending,orbit:stage.orbit.enabled}
  },{before:initial,center:3*cheek.id})
  await button('Surface smoothing').click()
  await page.waitForFunction(()=>!!humanoit.body.head.picker)
  const mirror=panel.getByRole('checkbox',{name:'Mirror'})
  assert.equal(await mode('Smooth').getAttribute('aria-pressed'),'true')
  assert.equal(await mirror.isChecked(),false)
  for(const point of [cheek.empty,...cheek.protected]){
    await mouse.click(...point)
    await matches(initial)
  }
  await mode('Restore').click()
  await mouse.click(...cheek.start)
  await matches(initial)
  await mode('Smooth').click()
  await mouse.move(...cheek.start)
  await page.locator('.overlay .precision-radius').first().waitFor()
  await mouse.down()
  const press=await stats()
  assert.ok(press.pending&&!press.orbit&&press.peak>0,'Press should change the surface immediately')
  const pressed=await snapshot()
  await page.waitForFunction(p=>humanoit.model.positions.some((v,i)=>v!==p.positions[i]),pressed)
  await mouse.move(...cheek.empty)
  await page.locator('.overlay .face-brush.paused').waitFor()
  const paused=await snapshot()
  await mouse.up()
  assert.ok(await page.evaluate(p=>JSON.stringify(humanoit.s.head)===p.head,paused),'An off-face release should preserve the last dab')
  const held=await stats()
  assert.ok(held.peak>press.peak&&held.left>0&&!held.right&&!held.outside,'Holding should deepen only the targeted patch')
  assert.ok(held.spanMm<13,'A stationary 12 mm brush should stay within 1 mm of its radius')
  assert.ok(held.edits===1&&!held.pending&&held.orbit)
  const settled=await snapshot()
  await history('Undo')
  await matches(initial)
  await mode('Restore').click()
  await mouse.click(...cheek.start)
  await matches(initial)
  await history('Redo')
  await matches(settled)
  await mode('Smooth').click()
  await mouse.click(...cheek.start)
  assert.ok((await stats()).peak>held.peak,'A new stroke should smooth the same patch further')
  await history('Undo')
  await matches(settled)
  await mode('Restore').click()
  await mouse.click(...cheek.start)
  assert.ok((await stats()).peak<held.peak,'Restore should reduce local offsets')
  await history('Undo')
  await matches(settled)
  await mode('Smooth').click()
  await mouse.move(...cheek.end)
  await mouse.down()
  await page.waitForFunction(()=>!!humanoit.pending)
  await keyboard.press('Escape')
  await mouse.up()
  await matches(settled)
  assert.equal(await mode('Smooth').getAttribute('aria-pressed'),'true')
  await button('Clear local smoothing',panel).click()
  const cleared=await stats()
  assert.equal(cleared.peak,0)
  await mirror.check()
  await mouse.move(...cheek.start)
  await mouse.down()
  await mouse.move(...cheek.end,{steps:5})
  await mouse.up()
  const drag=await stats()
  assert.ok(drag.left>held.left&&drag.right>0&&!drag.outside&&drag.edits===cleared.edits+1,'One mirrored drag should cover both cheeks')
  await button('Increase Cheeks',panel).click()
  await mode('Paint','Regional brush').click()
  await mouse.click(...cheek.end)
  assert.ok(await page.evaluate(()=>Object.keys(humanoit.s.head.smoothing.paint??{}).length))
  await button('Clear local smoothing',panel).click()
  assert.ok(await page.evaluate(()=>{
    const s=humanoit.s.head.smoothing
    return s.cheeks===1&&Object.keys(s.paint).length&&!humanoit.s.head.localSmoothing
  }),'Clearing local smoothing should keep regional sliders and paint intact')
  const painted=await snapshot()
  await mode('Erase','Regional brush').click()
  await mouse.click(...cheek.end)
  assert.ok(await page.evaluate(p=>JSON.stringify(humanoit.s.head)!==p.head,painted),'Erase should change the paint layer')
  await button('Clear paint',panel).click()
  assert.ok(await page.evaluate(()=>!humanoit.s.head.smoothing.paint&&humanoit.s.head.smoothing.cheeks===1))
  await button('Reset all smoothing',panel).click()
  assert.equal((await stats()).peak,0)
  await mode('Regions','Precision tools').click()
  await mode('Smooth','Precision tools').click()
  assert.equal(await mode('Smooth').getAttribute('aria-pressed'),'true')
  const beforeOrbit=await snapshot()
  const rotation=()=>page.evaluate(()=>humanoit.stage.camera.quaternion.toArray())
  const start=await rotation()
  await keyboard.down('Alt')
  await mouse.move(...cheek.start)
  await mouse.down()
  await mouse.move(...cheek.end,{steps:3})
  await mouse.up()
  await keyboard.up('Alt')
  assert.notDeepEqual(await rotation(),start)
  await matches(beforeOrbit)
  await button('Shape').click()
  assert.ok(await page.evaluate(()=>!humanoit.adding&&!document.querySelector('.overlay .precision-radius')))
  assert.deepEqual(errors,[])
  console.log('Face smoothing, hold, restore, mirrored drag, history, cancel, region controls and orbit passed',{press,held,drag})
}finally{await browser.close()}
