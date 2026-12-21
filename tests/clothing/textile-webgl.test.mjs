// CLOTH_WEBGL=1 node --test tests/clothing/textile-webgl.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'

if(process.env.CLOTH_WEBGL==='1')test('textile finishes, registered maps and live shader changes on a synthetic folded panel',async()=>{
  const {outputFiles}=await build({
    stdin:{contents:`
      export * from './src/clothing/shader.js'
      export {garmentMaterials} from './src/clothing/export.js'
      export {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
      export * as T from 'three'`,resolveDir:process.cwd()},
    format:'esm',bundle:true,write:false,
    plugins:[{name:'empty-pack',setup(b){
      b.onLoad({filter:/epic\/tables\.js$/},()=>({contents:'export default {}'}))
    }}]
  })
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage(),errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await page.route('**/*',route=>new URL(route.request().url()).pathname==='/shader.js'?
      route.fulfill({contentType:'text/javascript',body:outputFiles[0].text}):
      route.fulfill({contentType:'text/html',body:'<link rel="icon" href="data:,">'}))
    await page.goto('http://textile.test/')
    const data=await page.evaluate(async()=>{
      const {T,createGarmentMaterial,updateGarmentMaterial,garmentMapStatus,readyGarmentMaps,
        shaderOptions,isTextile,garmentMaterials,GLTFExporter}=await import('/shader.js')
      const renderer=new T.WebGLRenderer({alpha:true,preserveDrawingBuffer:true})
      const size=256,gl=renderer.getContext()
      renderer.setSize(size,size)
      const camera=new T.OrthographicCamera(-.5,.5,.5,-.5,.01,5)
      camera.position.z=2
      const scene=new T.Scene(),light=new T.DirectionalLight(0xfff5e8,2.6)
      light.position.set(-1,.7,1)
      scene.add(new T.HemisphereLight(0xffffff,0xd6d8ff,1.25),light)
      const g=new T.PlaneGeometry(1,1,192,8),{uv,position}=g.attributes
      for(let i=0;i<position.count;i++){
        const x=position.getX(i),y=position.getY(i)
        position.setZ(i,.108*Math.sin(15*x+y)+.019*Math.sin(29*x))
      }
      g.computeVertexNormals()
      const m=createGarmentMaterial({shader:'woven'},{type:'custom',region:'front'})
      const mesh=new T.Mesh(g,m)
      scene.add(mesh)
      const pixels=new Uint8Array(size*size*4)
      async function draw(shader,patch={},span=.063){
        for(let i=0;i<uv.count;i++)uv.setXY(i,span*position.getX(i),span*position.getY(i))
        uv.needsUpdate=true
        updateGarmentMaterial(m,{shader,...patch})
        await readyGarmentMaps(scene)
        renderer.render(scene,camera)
        gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
        return {hash:pixels.reduce((a,v)=>Math.imul(a,31)+v,0),sum:pixels.reduce((a,v)=>a+v,0)}
      }
      const tile=document.createElement('canvas')
      tile.width=tile.height=8
      tile.getContext('2d').fillRect(0,0,8,8)
      const uri=tile.toDataURL(),rows=[]
      for(const [shader] of shaderOptions){
        const base=await draw(shader)
        if(!isTextile(shader))continue
        const changes=[]
        for(const patch of [{rotation:70},{fiberNap:0},{specularStrength:0},{yarnPitch:2.2},{dyeVariation:0},{weaveNormalStrength:0}]){
          changes.push((await draw(shader,patch)).hash)
        }
        const broad=await draw(shader,{},.65)
        const occluded=await draw(shader,{occlusionMap:uri})
        const status=garmentMapStatus(m,'occlusionMap')
        const fabrics=garmentMaterials()
        const portable=fabrics.portable(m,g)
        const glb=await new GLTFExporter().parseAsync(new T.Mesh(g,portable),{binary:true})
        const length=new DataView(glb).getUint32(12,true)
        const exported=JSON.parse(new TextDecoder().decode(new Uint8Array(glb,20,length))).materials[0]
        fabrics.dispose()
        const restored=await draw(shader)
        rows.push({shader,base,changes,broad,occluded,status,exported,restored,cleared:garmentMapStatus(m,'occlusionMap')})
      }
      updateGarmentMaterial(m,{shader:'washedTwill',colorMap:'data:image/png;base64,YQ=='})
      await readyGarmentMaps(scene).catch(()=>{})
      const failed=garmentMapStatus(m,'colorMap')
      const error=gl.getError()
      m.dispose();g.dispose();renderer.dispose()
      return {error,rows,failed}
    })
    assert.deepEqual(errors,[])
    assert.equal(data.error,0)
    assert.equal(data.rows.length,3)
    for(const {shader,base,changes,broad,occluded,status,exported,restored,cleared} of data.rows){
      assert.deepEqual(base,restored)
      assert.equal(new Set([base.hash,...changes,broad.hash]).size,changes.length+2,shader)
      assert.ok(occluded.sum<base.sum,shader)
      assert.deepEqual(status,{configured:true,project:true,ready:true,failed:false,width:8,height:8})
      assert.deepEqual(cleared,{configured:false,project:false,ready:false,failed:false})
      const scale=tex=>tex.extensions.KHR_texture_transform.scale
      const period={fineWoven:32*.31,washedTwill:32*.62,brushedKnit:12*1.65}[shader]
      assert.deepEqual(scale(exported.normalTexture),[1000/period,1000/period])
      assert.deepEqual(scale(exported.pbrMetallicRoughness.baseColorTexture),scale(exported.normalTexture))
      assert.deepEqual(scale(exported.occlusionTexture),[4,4])
    }
    assert.deepEqual(data.failed,{configured:true,project:true,ready:false,failed:true})
  }finally{await browser.close()}
})
