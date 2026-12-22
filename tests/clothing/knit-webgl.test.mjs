import {fabricPage} from './fabric-page.mjs'
// CLOTH_WEBGL=1 node --test tests/clothing/knit-webgl.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {knitCoverage} from '../../src/clothing/shader-settings.js'

if(process.env.CLOTH_WEBGL==='1')test('revised sheerness, reverse face and cast shadow agree on lift and damage',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage(),errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await fabricPage(page)
    const result=await page.evaluate(async()=>{
      const {T,createGarmentMaterial,updateGarmentMaterial,garmentUniforms,syncKnitShadow,disposeKnitShadow}=await import('/shader.js')
      const renderer=new T.WebGLRenderer({alpha:true}),gl=renderer.getContext()
      renderer.setSize(64,64)
      renderer.shadowMap.enabled=true
      const camera=new T.OrthographicCamera(-.05,.05,.05,-.05,.01,3)
      camera.position.z=1
      const scene=new T.Scene(),key=new T.DirectionalLight(),point=new T.PointLight()
      scene.add(new T.HemisphereLight())
      for(const light of [key,point]){
        light.castShadow=true
        light.position.z=1
        light.position.y=0
        light.shadow.mapSize.set(64,64)
        scene.add(light)
      }
      Object.assign(key.shadow.camera,{left:-.05,right:.05,top:.05,bottom:-.05})
      const g=new T.PlaneGeometry(.1,.1),options={type:'stocking',region:'leg'}
      const base={shader:'hosiery',knitVersion:2,opacity:1,frostBodyCoverage:.8}
      const m=createGarmentMaterial(base,options),mesh=new T.Mesh(g,[m])
      g.addGroup(0,6,0)
      scene.add(mesh)
      const bytes=new Uint8Array(64*64*4)
      function draw({strain=0,knitMagnitude=0,lift=0,damage=0,reverse=false,...settings}={}){
        for(const [name,x] of Object.entries({strain,knitMagnitude,lift,damage,foot:0})){
          if(!g.attributes[name])g.setAttribute(name,new T.BufferAttribute(new Float32Array(4),1))
          g.attributes[name].array.fill(x)
          g.attributes[name].needsUpdate=true
        }
        updateGarmentMaterial(m,{...base,...settings},options)
        mesh.rotation.y=reverse?Math.PI:0
        syncKnitShadow(mesh,lift>0)
        renderer.render(scene,camera)
        gl.readPixels(0,0,64,64,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
        const alpha=bytes[4*(32*64+32)+3]/255
        renderer.readRenderTargetPixels(key.shadow.map,0,0,64,64,bytes)
        const shadow=bytes.some(x=>x!==255)
        return {alpha,shadow}
      }
      const rest=draw(),mixed=draw({knitMagnitude:.26}),taut=draw({strain:.25,knitMagnitude:.25})
      const later=draw({strain:.25,knitMagnitude:.25,thinningStretch:100})
      const paused=draw({strain:.25,knitMagnitude:.25,tensionMode:false})
      const back=draw({reverse:true}),lifted=draw({lift:.02})
      // With a uniform lifted sheet every soft PCF footprint should cover
      // the same fraction of the receiver, independent of yarn coordinates.
      const taps=new Set()
      for(let y=0;y<62;y++)for(let x=0;x<62;x++){
        let n=0
        for(let row=y;row<y+3;row++)for(let col=x;col<x+3;col++){
          if(bytes[4*(row*64+col)+3]!==255)n++
        }
        taps.add(n)
      }
      const reverse=draw({lift:.02,reverse:true})
      const torn=draw({lift:.02,damage:1}),settled=draw()
      // Move the sheet across the probe on both sides of the release.
      // A stale vertex upload exposes the background for exactly one draw.
      const release=[]
      for(const direction of [1,-1]){
        if(direction<0)g.translate(.066,0,0)
        for(const [x,lift] of [[.066,.02],[-.066,0],[.066,0],[-.066,0]]){
          g.translate(direction*x,0,0)
          release.push(draw({lift}))
        }
        if(direction<0)g.translate(-.066,0,0)
      }
      const tile=document.createElement('canvas')
      tile.width=tile.height=4
      tile.getContext('2d').fillRect(0,0,4,4)
      const mapped={lift:.02,opacityMap:tile.toDataURL()}
      draw(mapped)
      for(let i=0;i<100&&!garmentUniforms(m).g_opacityMapSet.value;i++)await new Promise(r=>setTimeout(r,10))
      const transparent=draw(mapped)
      const sparkle=pearlStrength=>{
        draw({lift:.006,pearlStrength,pearlGrainScale:35,pearlGlintDensity:1})
        gl.readPixels(0,0,64,64,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
        return bytes.reduce((sum,x)=>sum+x,0)
      }
      const lit=[sparkle(0),sparkle(1)]
      key.intensity=point.intensity=0
      const unlit=[sparkle(0),sparkle(1)]
      const error=gl.getError()
      disposeKnitShadow(mesh)
      m.dispose();g.dispose();renderer.dispose()
      return {rest,mixed,taut,later,paused,back,lifted,reverse,torn,settled,release,transparent,lit,unlit,error,taps:[...taps]}
    })
    assert.deepEqual(errors,[])
    const {rest,mixed,taut,later,paused,back,lifted,reverse,torn,settled,error}=result
    assert.equal(error,0)
    for(const [shot,x,c,pct] of [[rest,0,0,25],[mixed,.13,.13,25],[taut,.25,0,25],[later,.25,0,100]]){
      assert.ok(Math.abs(shot.alpha-knitCoverage(.8,0,pct,x,c))<1/255)
    }
    assert.deepEqual(paused,rest)
    assert.deepEqual(back,{alpha:0,shadow:false})
    assert.ok(lifted.alpha<rest.alpha&&lifted.alpha>reverse.alpha&&reverse.alpha>0)
    assert.ok(lifted.shadow&&reverse.shadow)
    assert.equal(result.taps.length,1)
    assert.ok(result.taps[0]>0&&result.taps[0]<9)
    assert.deepEqual(torn,back)
    assert.deepEqual(result.transparent,back)
    assert.ok(result.lit[1]>result.lit[0])
    assert.equal(result.unlit[1],result.unlit[0])
    assert.deepEqual(settled,rest)
    assert.deepEqual(result.release.map(s=>s.alpha),[0,rest.alpha,0,rest.alpha,lifted.alpha,0,rest.alpha,0])
  }finally{await browser.close()}
})
