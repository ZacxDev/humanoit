// Run against Vite with HUMANOIT_URL. Only a synthetic plane is drawn.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {shaderPage} from './shader-page.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  const {page,errors}=await shaderPage(browser)
  await page.route('**/src/epic/tables.js*',route=>route.fulfill({contentType:'application/javascript',body:'export default {}'}))
  const result=await page.evaluate(async()=>{
    const T=await import('/node_modules/three/build/three.module.js')
    const {templates,createGarment}=await import('/src/clothing/wardrobe.js')
    const {createGarmentMaterial,readyGarmentMaps}=await import('/src/clothing/shader.js')
    const {createMetal,updateMetal}=await import('/src/clothing/metal.js')
    const {previewMaterials}=await import('/src/studio/preview-materials.js')
    const {resolvePipeline}=await import('/src/studio/preview-pipelines.js')
    const materials=[]
    for(const type of Object.keys(templates)){
      for(const [region,r] of Object.entries(createGarment(type).regions)){
        const m=createGarmentMaterial(r.material,{type,region,precompile:true})
        m.name=type+'/'+region
        materials.push(m)
      }
    }
    const regions=materials.length
    const pleats=createGarmentMaterial({shader:'woven'},{pleated:true,precompile:true})
    pleats.defines.CLOTH_LAYER_CONTACT=1
    const finish={color:'#b0b0b0',roughness:.21,metalness:1}
    materials.push(pleats,createMetal(finish),updateMetal(createMetal(finish),finish,true))
    // One synthetic red pixel serves as both a print and a 50% opacity mask.
    const stamp=document.createElement('canvas')
    stamp.width=stamp.height=1
    const ctx=stamp.getContext('2d')
    ctx.fillStyle='#800000'
    ctx.fillRect(0,0,1,1)
    const map=stamp.toDataURL()
    const print=createGarmentMaterial({shader:'woven',color:'#ffffff',colorMap:map,opacityMap:map})
    materials.push(print)
    const renderer=new T.WebGLRenderer({alpha:true}),gl=renderer.getContext(),size=96
    renderer.setSize(size,size)
    const pass=previewMaterials(),figure={group:new T.Group()},scene=new T.Scene()
    const mesh=new T.Mesh(new T.PlaneGeometry(),materials)
    const camera=new T.OrthographicCamera(-.5,.5,.5,-.5,.05,2)
    camera.position.z=1
    figure.group.add(mesh)
    scene.add(figure.group,new T.DirectionalLight(),new T.HemisphereLight())
    await readyGarmentMaps(figure.group)
    function prepare(renderStyle,surfaceDetail=0){
      const pipeline=resolvePipeline({shade:'studio',renderStyle,pipelineSettings:{anime:{surfaceDetail}}})
      pass.prepare({pipeline,figure,renderer,camera})
    }
    // compile() visits every material in the array. Query both sides of
    // transparent programs, including those never selected by a draw.
    function compile(style){
      prepare(style)
      renderer.compile(scene,camera)
      const seen=new Set()
      for(const m of mesh.material){
        const {programs}=renderer.properties.get(m)
        if(!programs?.size)throw Error('Skipped '+m.name)
        for(const {program} of programs.values()){
          if(seen.has(program))continue
          seen.add(program)
          if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
            const log=gl.getAttachedShaders(program).map(s=>gl.getShaderInfoLog(s)).join('\n')
            throw Error(m.name+' '+gl.getProgramInfoLog(program)+' '+log)
          }
          const anime=!!gl.getUniformLocation(program,'animeShadow')
          if(anime!==(style==='anime'))throw Error('Wrong lighting for '+style+' on '+m.name)
        }
      }
      pass.restore()
      return seen.size
    }
    const anime=compile('anime'),realistic=compile('realistic')
    // Denim has conspicuous procedural abrasion. On a flat, evenly lit
    // patch it should only appear when Fabric texture is turned up.
    function draw(material,detail){
      mesh.material=material
      prepare('anime',detail)
      renderer.render(scene,camera)
      const rgba=new Uint8Array(size*size*4)
      gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,rgba)
      pass.restore()
      return rgba
    }
    function spread(detail){
      const rgba=draw(materials.find(m=>m.name==='cargo/whole'),detail)
      const red=rgba.filter((_,i)=>i%4===0)
      if(!Math.max(...red)||rgba[3]!==255)throw Error('Missing denim swatch')
      return Math.max(...red)-Math.min(...red)
    }
    const flat=spread(0),textured=spread(100),pixel=[...draw(print,0).slice(0,4)]
    // Look through a clear surface at two different backings. Compiling
    // a custom optical shader alone cannot catch a lens turning opaque.
    const lens=materials.find(m=>m.transmission===1)
    const backing=new T.Mesh(mesh.geometry,new T.MeshBasicMaterial())
    backing.position.z=-.25
    scene.add(backing)
    function through(color){
      backing.material.color.set(color)
      const offset=4*(size/2*size+size/2)
      return [...draw(lens,0).slice(offset,offset+4)]
    }
    const red=through(0xff0000),blue=through(0x0000ff)
    backing.material.dispose()
    pass.dispose()
    for(const m of materials)m.dispose()
    mesh.geometry.dispose()
    renderer.dispose()
    return {regions,anime,realistic,flat,textured,pixel,red,blue}
  })
  assert.deepEqual(errors,[])
  console.log(result)
  assert.ok(result.flat<=1&&result.textured>10,'Fabric texture did not control denim grain')
  const [r,g,b,a]=result.pixel
  assert.ok(r>Math.max(g,b)+24&&Math.abs(a-128)<=1,'Print color or opacity was lost')
  assert.ok(result.red[0]>result.blue[0]+80&&result.blue[2]>result.red[2]+80,'Clear optics hid the backing')
}finally{await browser.close()}
