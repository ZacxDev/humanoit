// Render just the procedural skull and lip ribbon. Measure the painted
// stroke over a flat white surface, including any pixels outside the chin.
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'

const {outputFiles}=await build({
  stdin:{resolveDir:process.cwd(),contents:`
    import * as T from 'three'
    import {createAnimeSurface} from './src/portrait/anime-surface.js'
    import {createAnimeMouth} from './src/portrait/anime-mouth.js'
    window.parts={T,createAnimeSurface,createAnimeMouth}
  `},bundle:true,write:false
})
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage(),errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await page.addScriptTag({content:outputFiles[0].text})
  const views=await page.evaluate(()=>{
    const {T,createAnimeSurface,createAnimeMouth}=window.parts
    const scene=new T.Scene(),white=new T.MeshBasicMaterial()
    const head=createAnimeSurface(white),mouth=createAnimeMouth(head.depth)
    const [line,nose]=mouth.group.children
    nose.visible=false
    scene.add(head.group,mouth.group)
    const w=128,h=80,renderer=new T.WebGLRenderer({alpha:true,antialias:true})
    renderer.setSize(w,h,false)
    const gl=renderer.getContext()
    const {lipEdge,position}=line.geometry.attributes
    const result={}
    function measure(name,yaw,pitch,size=300,perspective=false,channels={}){
      head.update(channels)
      mouth.update(channels)
      const target=new T.Vector3().fromBufferAttribute(position,Math.floor(position.count/2))
      const camera=perspective?new T.PerspectiveCamera(360/Math.PI*Math.atan(h/(6*size)),w/h,.01,12):
        new T.OrthographicCamera(-w/(2*size),w/(2*size),h/(2*size),-h/(2*size),.01,12)
      const a=yaw*Math.PI/180,b=pitch*Math.PI/180
      camera.position.set(Math.sin(a)*Math.cos(b),Math.sin(b),Math.cos(a)*Math.cos(b))
        .multiplyScalar(3).add(target)
      camera.lookAt(target)
      function draw(visible){
        line.visible=visible
        renderer.render(scene,camera)
        const pixels=new Uint8Array(w*h*4)
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
        return pixels
      }
      const plain=draw(false),marked=draw(true)
      const saved=lipEdge.array.slice()
      lipEdge.array.fill(0)
      lipEdge.needsUpdate=true
      const uncorrected=draw(true)
      lipEdge.array.set(saved)
      lipEdge.needsUpdate=true
      let changed=0,columns=0,spill=0,peak=0
      for(let x=0;x<w;x++){
        let coverage=0
        for(let y=0;y<h;y++){
          const i=(y*w+x)*4
          if(plain[i+3]===0)spill=Math.max(spill,marked[i+3])
          else coverage+=plain[i+1]-marked[i+1]
          if(marked[i+1]!==uncorrected[i+1])changed++
        }
        // A full-strength lip pixel absorbs .72 * (255 - 89) green.
        if(coverage>=.8*.72*(255-89))columns++
        peak=Math.max(peak,coverage)
      }
      result[name]={columns,changed,spill,peak}
    }
    measure('front',0,0)
    measure('low',-42,-35)
    measure('side',90,20)
    measure('high',0,50)
    measure('oblique',12,55)
    measure('perspective',-12,50,300,true)
    measure('overhead',0,65)
    measure('back',180,20)
    measure('distant',0,50,48)
    measure('speech',0,50,300,false,{jawOpen:.8,smile:.2})
    mouth.dispose();head.dispose();white.dispose();renderer.dispose()
    return result
  })
  console.log(views)
  assert.deepEqual(errors,[])
  for(const key of ['front','low','side','speech'])assert.equal(views[key].changed,0,key)
  for(const key of ['high','oblique','perspective'])assert.ok(views[key].columns>=8,key)
  for(const key of ['back','overhead','distant'])assert.equal(views[key].columns,0,key)
  for(const [key,v] of Object.entries(views))assert.ok(v.spill<12,key)
}finally{await browser.close()}
