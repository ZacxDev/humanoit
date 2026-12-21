// Run against the Vite server. Only the procedural skull is drawn so every
// pixel darkened by the ink control should be close to the outer contour.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {shaderPage} from './shader-page.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  const {page,errors}=await shaderPage(browser)
  const results=await page.evaluate(async()=>{
    const T=await import('/node_modules/three/build/three.module.js')
    const {createAnimeRig}=await import('/src/portrait/anime.js')
    const rig=createAnimeRig(),scene=new T.Scene(),size=256,count=size*size
    scene.add(rig.group.getObjectByName('Anime face'))
    const renderer=new T.WebGLRenderer({alpha:true}),target=new T.WebGLRenderTarget(size,size)
    renderer.setRenderTarget(target)
    const plain=new Uint8Array(4*count),inked=new Uint8Array(4*count),depth=new Uint16Array(count)
    function draw(camera,ink,out){
      rig.shading({animeShading:{ink}})
      renderer.render(scene,camera)
      renderer.readRenderTargetPixels(target,0,0,size,size,out)
    }
    // Two passes give the number of four-neighbour erosions needed to
    // reach each pixel. Use the uninked alpha mask as independent truth.
    function measure(camera){
      draw(camera,0,plain)
      draw(camera,50,inked)
      let area=0,rim=0,covered=0,changed=0,deep=0,farthest=0
      for(let i=0;i<count;i++){
        const alpha=plain[4*i+3]
        if(alpha!==inked[4*i+3])throw Error('Ink changed the skull silhouette')
        if(!alpha){depth[i]=0;continue}
        if(i<size||i>=count-size||i%size===0||i%size===size-1)throw Error('Skull clipped by test frame')
        area++
        depth[i]=1+Math.min(depth[i-1],depth[i-size])
      }
      for(let i=count-1;i>=0;i--){
        if(!depth[i])continue
        const d=Math.min(depth[i],1+depth[i+1],1+depth[i+size])
        depth[i]=d
        if(d===1)rim++
        // Ignore faint antialiasing. At 256px a default stroke is about
        // 1.4px, with four erosion layers allowing for diagonals and AA.
        if(plain[4*i]-inked[4*i]<24)continue
        changed++
        if(d===1)covered++
        if(d>4)deep++
        farthest=Math.max(farthest,d)
      }
      return {area,coverage:covered/rim,changed,deep,farthest}
    }
    const cameras={
      orthographic:new T.OrthographicCamera(-.72,.72,.72,-.72,.01,10),
      perspective:new T.PerspectiveCamera(34,1,.01,10)
    }
    const poses={neutral:{},smile:{jawOpen:1,smile:1},pucker:{pucker:1}}
    // Pitch, yaw in degrees. The original bands crossed the brow at +55
    // and cut through the jaw at -35, +42. Include profiles and both poles.
    const angles=[[55,0],[-35,42],[-35,-42],[55,-20],[55,42],[45,-66],[70,0],[89,27],
      [-20,75],[-55,0],[-70,-42],[-89,80],[35,165],[0,0],[0,90],[0,-90],[0,180]]
    const views=[]
    for(const [projection,camera] of Object.entries(cameras)){
      for(const [pitch,yaw] of angles){
        const a=yaw*Math.PI/180,b=pitch*Math.PI/180,r=2.35
        camera.position.set(r*Math.sin(a)*Math.cos(b),.46+r*Math.sin(b),r*Math.cos(a)*Math.cos(b))
        camera.lookAt(0,.46,0)
        for(const [expression,channels] of Object.entries(poses)){
          rig.update(channels)
          views.push({projection,pitch,yaw,expression,...measure(camera)})
        }
      }
    }
    rig.dispose();target.dispose();renderer.dispose()
    return views
  })
  assert.deepEqual(errors,[])
  for(const view of results){
    assert(view.area>14000&&view.coverage>.95&&view.deep===0,JSON.stringify(view))
  }
  const coverage=Math.min(...results.map(view=>view.coverage))
  const farthest=Math.max(...results.map(view=>view.farthest))
  const total=key=>results.reduce((sum,view)=>sum+view[key],0)
  console.log(results.length,'skull views passed. Minimum rim coverage',(100*coverage).toFixed(2)+'%',
    'maximum erosion depth',farthest,'deep ink pixels',total('deep'),'of',total('changed'))
}finally{await browser.close()}
