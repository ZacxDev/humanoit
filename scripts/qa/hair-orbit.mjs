// Uses the local procedural bob on a dev server. Count scene
// draws independently of monitor refresh, then report a warmed orbit.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'

const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1740,height:1060},deviceScaleFactor:2,reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  const url=new URL('editor.html?qa=1&preset=asian&tab=Hair&motion=off',process.env.HUMANOIT_URL||'http://127.0.0.1:5848/')
  await page.goto(url.href)
  await page.waitForFunction(()=>window.humanoit&&!humanoit.loading)
  await page.evaluate(async()=>{
    const {settings}=await import('/src/hair-studio/curves.js')
    humanoit.edit(s=>Object.assign(s.look,{hair:'studio',showHair:true,
      groom:{...settings('bob'),density:20000,renderMode:'strands'}}))
  })
  await page.waitForFunction(()=>!humanoit.loading&&humanoit.stage.figure.studio.view?.mesh.visible)
  const result=await page.evaluate(async()=>{
    const {stage,view}=humanoit,{renderer,orbit,figure:{studio}}=stage
    const {mesh,fibers}=studio.view
    const frame=()=>new Promise(requestAnimationFrame)
    view.focus('head','front',false)
    await frame()
    await frame()
    let draws=0,shadows=0
    const render=renderer.render
    renderer.render=function(...args){
      if(renderer.shadowMap.needsUpdate)shadows++
      return render.apply(this,args)
    }
    stage.onRender.add(()=>draws++)
    view.rotate(10,0)
    const gizmo=draws
    await frame()
    const extra=draws-gizmo
    draws=0
    for(let i=0;i<5;i++){stage.camera.position.x+=.005;orbit.update()}
    await frame()
    const burst=draws
    const index=mesh.geometry.index.version
    for(let i=0;i<12;i++){view.rotate(4,0);await frame()}
    draws=0
    const times=[]
    const start=performance.now()
    let last=start
    for(let i=0;i<96;i++){
      view.rotate(2*Math.PI/(.009*96),0)
      await frame()
      const now=performance.now()
      times.push(now-last)
      last=now
    }
    times.sort((a,b)=>a-b)
    const orbitStats={draws,frames:times.length,fps:1000*times.length/(last-start),
      median:times[48],p95:times[91],calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,
      fibers:fibers.ids.length,reorders:mesh.geometry.index.version-index}
    shadows=draws=0
    studio.shake()
    const worker=studio.simulation instanceof Worker
    const version=studio.view.motion.version
    for(let i=0;i<30;i++){
      stage.camera.position.x+=.005
      orbit.update()
      await frame()
    }
    const shake={draws,shadows,updates:studio.view.motion.version-version,worker}
    studio.stop()
    const stopped=studio.view.motion.version
    await frame()
    await frame()
    if(studio.view.motion.version!==stopped)throw Error('Stopped simulation delivered a late frame')

    // Draw the same fitted knots through the expanded ribbon path used by
    // edited cuts. Compare the actual framebuffer, including the silhouette.
    const {strands}=await import('/src/hair-studio/render.js')
    const look=stage.look
    const {N}=await import('/src/hair-studio/curves.js')
    const sample={...fibers,inner:new Uint8Array(fibers.ids.length),widths:new Uint8Array(fibers.ids.length*N).fill(180)}
    const reference=anchors=>strands({...studio.base,anchors},studio.styled,look.groom,studio.scalp,sample,studio.contact)
    const ref=reference(null),shared=reference(true)
    ref.update(look);shared.update(look)
    mesh.parent.add(ref.mesh,shared.mesh)
    mesh.visible=false
    const gl=renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight
    const a=new Uint8Array(w*h*4),b=new Uint8Array(a.length)
    function read(buffer){
      shared.mesh.visible=buffer===a
      ref.mesh.visible=!shared.mesh.visible
      stage.render()
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,buffer)
    }
    let difference=0
    try{
      for(const angle of ['front','left','back']){
        view.orient(angle,false)
        read(a);read(b)
        for(let i=0;i<a.length;i++)difference+=Math.abs(a[i]-b[i])
      }
    }finally{
      mesh.visible=true
      orbitStats.instances=shared.mesh.geometry.instanceCount
      ref.dispose();shared.dispose()
    }
    return {gizmo,extra,burst,orbitStats,shake,meanError:difference/(3*a.length),glError:gl.getError()}
  })
  console.log(result)
  assert.deepEqual(errors,[])
  assert.equal(result.gizmo,1)
  assert.equal(result.extra,0)
  assert.equal(result.burst,1)
  assert.equal(result.orbitStats.draws,result.orbitStats.frames)
  assert.equal(result.orbitStats.fibers,20000)
  assert.equal(result.orbitStats.instances,result.orbitStats.fibers)
  assert.equal(result.orbitStats.reorders,0)
  assert.ok(result.shake.updates>0)
  assert.ok(result.shake.worker)
  assert.equal(result.shake.draws,30)
  assert.equal(result.shake.shadows,0)
  assert.equal(result.glError,0)
  assert.ok(result.meanError<.001,'Shared and expanded ribbons should match to framebuffer precision')
}finally{await browser.close()}
