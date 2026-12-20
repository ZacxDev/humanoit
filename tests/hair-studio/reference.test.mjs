import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {PerspectiveCamera,OrthographicCamera} from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {cameraTools} from '../../src/studio/view.js'

const hooks=registerHooks({load(url,ctx,next){
  if(url.endsWith('/hair-studio/reference.css'))return {format:'module',source:'',shortCircuit:true}
  return next(url,ctx)
}})
const {alignPhoto,saveReferenceView,restoreReferenceView}=await import('../../src/hair-studio/reference.js')
hooks.deregister()

function screen({size,x,y,angle},u,v){
  const a=angle*Math.PI/180
  return {x:x+size*(u*Math.cos(a)-v*Math.sin(a)),y:y+size*(u*Math.sin(a)+v*Math.cos(a))}
}

test('two matching landmarks align translation, rotation and scale from any current placement',()=>{
  const start=Object.freeze({size:120,x:30,y:12,angle:-171})
  for(const end of [{size:126,x:1,y:-3,angle:176},{size:77,x:17,y:-12,angle:-2},{size:64,x:0,y:0,angle:0}]){
    const marks=v=>[screen(v,-.18,-.09),screen(v,.21,-.13)]
    const result=alignPhoto(start,[...marks(start),...marks(end)])
    for(const key of Object.keys(end))assert.ok(Math.abs(result[key]-end[key])<1e-9,key)
  }
})

test('degenerate or extreme landmark pairs cannot replace an existing registration',()=>{
  const v={size:100,x:0,y:0,angle:0},a={x:0,y:0},b={x:1,y:1},far={x:20,y:25}
  for(const marks of [[a,a,a,b],[a,b,a,a],[a,b,a,far],[a,b,a,{x:NaN,y:0}]])
    assert.equal(alignPhoto(v,marks),undefined)
})

test('saved cameras restore projection, lens, target and orbit zoom without refitting',t=>{
  const cancel=globalThis.cancelAnimationFrame
  globalThis.cancelAnimationFrame=()=>{}
  t.after(()=>{if(cancel)globalThis.cancelAnimationFrame=cancel;else delete globalThis.cancelAnimationFrame})
  const camera=new PerspectiveCamera(21),orbit=new OrbitControls(camera)
  const stage={camera,orbit,render(){},
    setCropDepth(depth,gate){this.cropDepth=depth;this.cropGate=gate},
    setOptics({fov}){this.camera.fov=fov},
    setProjection(ortho){
      const next=ortho?new OrthographicCamera():new PerspectiveCamera()
      next.fov=this.camera.fov
      this.camera=orbit.object=next
    }}
  const ctx={s:{camera:{fov:21,ortho:false}},stage,view:cameraTools(stage,{}),
    inspector:{refresh(){}},updateView(){},crop:'head',side:'both'}
  orbit.target.set(.012,1.55,.02)
  stage.camera.position.set(.012,1.55,.85)
  orbit.update()
  const front=saveReferenceView(ctx)
  stage.setProjection(true)
  ctx.s.camera={ortho:true,fov:36,speed:2}
  stage.setOptics(ctx.s.camera)
  stage.setCropDepth(.1,1.25)
  orbit.target.set(.04,1.6,-.01)
  stage.camera.position.set(1.1,1.6,-.01)
  orbit.update()
  const profile=saveReferenceView(ctx)
  for(const shot of [front,profile,front]){
    assert.equal(restoreReferenceView(ctx,shot),1)
    assert.equal(!!stage.camera.isOrthographicCamera,shot.ortho)
    assert.equal(ctx.s.camera.speed,2)
    assert.equal(stage.camera.fov,shot.fov)
    assert.deepEqual(orbit.target.toArray(),shot.point.target)
    assert.ok(stage.camera.position.toArray().every((n,i)=>Math.abs(n-shot.point.position[i])<1e-9))
    assert.equal(stage.cropDepth,shot.point.depth??0)
    assert.equal(stage.cropGate,shot.point.gate)
  }
})

// HAIR_BROWSER=1 node --test tests/hair-studio/reference.test.mjs
if(process.env.HAIR_BROWSER==='1')test('session photo overlay is separate from the scene and survives brush rebuilds',async t=>{
  const {build}=await import('esbuild'),{chromium}=await import('playwright-core')
  const bundle=await build({entryPoints:['src/hair-studio/reference.js'],bundle:true,format:'esm',outdir:'out',write:false})
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  page.setDefaultTimeout(5000)
  const requests=[],errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname
    const file=bundle.outputFiles.find(f=>f.path.endsWith(path))
    if(file)return route.fulfill({body:file.text,contentType:path.endsWith('.css')?'text/css':'text/javascript'})
    if(path==='/')return route.fulfill({contentType:'text/html',body:`
      <link rel="icon" href="data:,"><link rel="stylesheet" href="reference.css"><style>body{margin:0}main{float:right;width:340px}
      #host{position:absolute;width:600px;height:400px}canvas{display:block}[hidden]{display:none!important}</style>
      <main></main><div id="host"><canvas width="600" height="400"></canvas></div>`})
    requests.push(path)
    return route.abort()
  })
  await page.goto('https://editor.test/')
  await page.evaluate(async()=>{
    const {referenceTools}=await import('/reference.js')
    const area=document.querySelector('main'),canvas=document.querySelector('canvas')
    window.before=canvas.toDataURL()
    window.clicks=0
    canvas.onclick=()=>clicks++
    const sample=document.createElement('canvas')
    sample.width=800;sample.height=400
    const paint=sample.getContext('2d')
    paint.fillStyle='red';paint.fillRect(0,0,400,400)
    paint.fillStyle='blue';paint.fillRect(400,0,400,400)
    window.data=Array.from(new Uint8Array(await (await new Promise(ok=>sample.toBlob(ok))).arrayBuffer()))
    window.first={}
    window.ctx={origin:first,s:{hairHistoryId:'a'},stage:{renderer:{domElement:canvas},camera:{fov:20}},
      view:{angle:0,stop(){},save(){return {angle:this.angle}},restore(p){this.angle=p.angle}},
      updateView(){},open:new Map(),error(e){throw e}}
    window.mount=()=>{
      window.dispose?.()
      area.replaceChildren()
      window.dispose=referenceTools(ctx,{},area)
      area.querySelector('details').open=true
    }
    mount()
  })
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const chooser=page.waitForEvent('filechooser')
  await click('Open photo')
  await (await chooser).setFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from(await page.evaluate(()=>data))})
  const plane=page.locator('.hair-reference-plane'),crop=page.locator('.hair-reference-crop')
  await plane.waitFor()
  assert.equal((await crop.boundingBox()).width,600)
  await click('Right half')
  assert.equal((await crop.boundingBox()).width,400)
  assert.equal((await crop.locator('img').boundingBox()).x,-300)
  await page.mouse.click(210,120)
  assert.equal(await page.evaluate(()=>clicks),1)
  await click('Align points')
  for(const [x,y] of [[210,120],[390,120],[220,140],[400,140]])await page.mouse.click(x,y)
  assert.equal(await page.evaluate(()=>clicks),1)
  assert.equal((await crop.boundingBox()).x,110)
  await click('Left half')
  assert.equal((await crop.boundingBox()).x,100)
  await click('Right half')
  await page.evaluate(()=>mount())
  assert.equal((await crop.boundingBox()).x,110)
  assert.ok(await crop.locator('img').evaluate(i=>i.complete&&i.naturalWidth===800))
  await click('Align points')
  await page.keyboard.press('Escape')
  await page.mouse.click(220,140)
  assert.equal(await page.evaluate(()=>clicks),2)
  await click('Hide photo overlay')
  assert.ok(await plane.isHidden())
  await click('Show photo overlay')
  assert.ok(await plane.isVisible())
  assert.ok(await page.evaluate(()=>before===ctx.stage.renderer.domElement.toDataURL()))
  assert.deepEqual(await page.evaluate(()=>ctx.s),{hairHistoryId:'a'})
  await click('Save front')
  await click('Left half')
  await page.evaluate(()=>ctx.view.angle=90)
  await click('Save profile')
  await click('Front')
  assert.equal(await page.evaluate(()=>ctx.view.angle),0)
  assert.equal((await crop.boundingBox()).x,110)
  await click('Profile')
  assert.equal(await page.evaluate(()=>ctx.view.angle),90)
  assert.equal((await crop.boundingBox()).x,100)
  const replacement=page.waitForEvent('filechooser')
  await click('Replace photo')
  await (await replacement).setFiles({name:'other.png',mimeType:'image/png',buffer:Buffer.from(await page.evaluate(()=>data))})
  await page.waitForFunction(()=>document.querySelector('.hair-reference-crop').dataset.part==='whole')
  await click('Update profile view')
  await page.evaluate(()=>{ctx.origin={};ctx.s={hairHistoryId:'a'};mount()})
  assert.equal(await plane.count(),0)
  assert.ok(await page.getByRole('button',{name:'Save front'}).isVisible())
  await page.evaluate(()=>{ctx.origin=first;ctx.s={hairHistoryId:'a'};mount()})
  assert.equal((await crop.boundingBox()).width,600)
  await click('Front')
  assert.equal((await crop.boundingBox()).x,110)
  await click('Profile')
  assert.equal((await crop.boundingBox()).width,600)
  await click('Clear profile view')
  assert.ok(await page.getByRole('button',{name:'Save profile'}).isVisible())
  assert.deepEqual(await page.evaluate(()=>ctx.s),{hairHistoryId:'a'})
  assert.deepEqual(requests,[])
  assert.deepEqual(errors,[])
})
