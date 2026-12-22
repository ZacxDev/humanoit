// The camera and the studio key must be independently movable. Sample the
// same object-space point at the center of an odd viewport on every orbit.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {shaderPage} from './shader-page.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  const {page,errors}=await shaderPage(browser)
  const results=await page.evaluate(async()=>{
    const T=await import('/node_modules/three/build/three.module.js')
    const {createAnimeRig}=await import('/src/portrait/anime.js')
    const {animeUniforms,animeLightingGLSL,updateAnimeUniforms}=await import('/src/studio/anime-lighting.js')
    const rig=createAnimeRig(),face=rig.group.getObjectByName('Anime face')
    const material=new T.ShaderMaterial({
      uniforms:animeUniforms(),
      vertexShader:`
        varying vec3 guide;
        void main(){
          guide=normalMatrix*normal;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader:`
        ${animeLightingGLSL}
        varying vec3 guide;
        void main(){
          vec3 color=animeLight(normalize(guide),vec3(0.,0.,1.),vec3(.6,.4,.3),0.,1.,0.,0.,vec2(0.));
          gl_FragColor=vec4(color,1.);
        }`
    })
    const panel=new T.Mesh(new T.PlaneGeometry(1,1),material)
    const renderer=new T.WebGLRenderer({alpha:true}),target=new T.WebGLRenderTarget(129,129)
    const camera=new T.OrthographicCamera(-.4,.4,.4,-.4,.01,10)
    const scene=new T.Scene(),pixel=new Uint8Array(4)
    renderer.setRenderTarget(target)
    function sample(point,azimuth,yaw,pitch,elevation=45,back=false){
      const look={animeShading:{azimuth,elevation,highlight:0,ink:0}}
      rig.shading(look)
      updateAnimeUniforms(material.uniforms,look)
      camera.position.set(yaw,pitch,back?-2:2).add(point)
      camera.lookAt(point)
      renderer.render(scene,camera)
      renderer.readRenderTargetPixels(target,64,64,1,1,pixel)
      if(pixel[3]!==255)throw Error('Missed surface')
      return [...pixel.subarray(0,3)]
    }
    const measures=[]
    for(const object of [face,panel]){
      scene.add(object)
      for(const sign of [-1,1]){
        const ray=new T.Raycaster(new T.Vector3(sign*.18,.30,2),new T.Vector3(0,0,-1))
        const point=object===face?ray.intersectObject(face)[0].point:new T.Vector3()
        if(object===panel)panel.rotation.y=sign*.47
        const orbit=[[-.45,0],[.45,0],[0,.31],[0,-.31]]
        for(const azimuth of [-75,-14,75]){
          const center=sample(point,azimuth,0,0)
          const deltas=orbit.flatMap(([x,y])=>sample(point,azimuth,x,y).map((c,i)=>Math.abs(c-center[i])))
          measures.push({object:object===face?'cheek':'body',sign,azimuth,drift:Math.max(...deltas),center})
        }
        // Both ways of crossing the branch cut, and all directions at
        // the zenith, must agree even on an asymmetric facial landmark.
        for(const [a,b,h] of [[-180,180,45],[-90,90,90]]){
          const ca=sample(point,a,0,0,h),cb=sample(point,b,0,0,h)
          if(ca.some((v,i)=>Math.abs(v-cb[i])>1))throw Error('Light discontinuity '+JSON.stringify({a,b,h,ca,cb}))
        }
      }
      scene.remove(object)
    }
    // A height-only rear shadow can pass the cheek and orbit checks.
    // Sample the same points from behind and move the light separately.
    scene.add(face)
    for(const sign of [-1,1]){
      const ray=new T.Raycaster(new T.Vector3(sign*.18,.40,-2),new T.Vector3(0,0,1))
      const point=ray.intersectObject(face)[0].point
      for(const azimuth of [-75,75]){
        const center=sample(point,azimuth,0,0,45,true)
        const deltas=[[-.36,0],[.36,0],[0,-.54]].flatMap(([x,y])=>
          sample(point,azimuth,x,y,45,true).map((c,i)=>Math.abs(c-center[i])))
        measures.push({object:'rear skull',sign,azimuth,drift:Math.max(...deltas),center})
      }
    }
    const point=new T.Raycaster(new T.Vector3(0,.36,-2),new T.Vector3(0,0,1)).intersectObject(face)[0].point
    const low=sample(point,-14,0,0,15,true),high=sample(point,-14,0,0,75,true)
    if(low[1]<high[1]+20)throw Error('Rear shadow stuck to head '+JSON.stringify({low,high}))
    scene.remove(face)
    panel.geometry.dispose();material.dispose();rig.dispose();target.dispose();renderer.dispose()
    return measures
  })
  assert.deepEqual(errors,[])
  for(const view of results){
    assert(view.drift<=2,JSON.stringify(view))
    if(view.azimuth===75*view.sign){
      const opposite=results.find(v=>v.object===view.object&&v.sign===view.sign&&v.azimuth===-view.azimuth)
      assert(view.center[1]>opposite.center[1]+12,JSON.stringify([view,opposite]))
    }
  }
  console.log('Camera orbits and directional reversals passed. Maximum channel drift',Math.max(...results.map(r=>r.drift)),'of 255')
}finally{await browser.close()}
