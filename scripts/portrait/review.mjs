/**
 * Head-only preview, with no network listener or duplicate model files.
 * Run EXPORT=1 node scripts/portrait/review.mjs to verify the GLB round trip.
 * Optional views use name=yaw,hair,frame,crop,hairHex,skinHex,pitch,mode,mood.
 * STUDIO=0 uses neutral room lighting, BASE=1 skips the accessories.
 */
import {resolveAsset} from '../../services/epic-paths.mjs'
import {loadTables} from '../../services/epic-data.mjs'
import runtime from '../../services/epic-runtime.json' with {type:'json'}
import {chromium} from 'playwright-core'
import {mkdirSync,existsSync,readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {readEpic} from '../../src/epic/archive.js'

// Keep the original landmark indices. Send only head and neck geometry to the
// renderer, leaving the rest of the vertex array unreferenced and empty.
async function headOnly(){
  const {anchor,triangles}=await readEpic({bytes:readFileSync(resolveAsset(new URL('../../public/epic/form-v1.bin',import.meta.url)))})
  const indices=[]
  for(let i=0;i<triangles.length;i+=3){
    const tri=triangles.subarray(i,i+3)
    if(tri.every(id=>anchor[id*3+1]>1.445))indices.push(...tri)
  }
  const ids=Uint32Array.from(new Set(indices))
  const xyz=new Float32Array(ids.length*3)
  ids.forEach((id,j)=>xyz.set(anchor.subarray(3*id,3*id+3),3*j))
  const header=Uint32Array.of(anchor.length/3,ids.length,indices.length)
  return Buffer.concat([header,ids,xyz,Uint32Array.from(indices)].map(a=>Buffer.from(a.buffer)))
}
const head=await headOnly()
const headSettings=process.env.HEAD?JSON.parse(process.env.HEAD):null
const out=resolve(headSettings?'output/head/qa':'output/portrait')
mkdirSync(out,{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true})
try {
  const page=await browser.newPage({viewport:{width:+process.env.W||780,height:+process.env.H||882}})
  const errors=[]
  page.on('console',m=>{if(m.type()==='error'||m.text().includes('GL_INVALID'))errors.push(m.text());console.log(m.text().slice(0,1000))})
  page.on('pageerror',e=>{errors.push(e.stack);console.error(e.stack.slice(0,750))})
  const resources=new Set(['studio/micro-normal.bin',
    ...runtime.filter(key=>/^(studio|head|epic\/eyes)\//.test(key))])
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.origin!=='http://127.0.0.1'||route.request().method()!=='GET')return route.abort()
    if(url.pathname==='/api/humanoit/epic-tables')return route.fulfill({json:loadTables()})
    if(url.pathname==='/head.bin')return route.fulfill({body:head,contentType:'application/octet-stream'})
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>*{margin:0}canvas{display:block}</style><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js"}}</script>'})
    const key=url.pathname.slice(1)
    const module=/^(src|node_modules\/three)\/.*\.(js|json)$/.test(key)
    if(!module&&!resources.has(key))return route.abort()
    const path=resolveAsset(module?key:'public/'+key)
    if(!existsSync(path))return route.fulfill({status:404,body:''})
    return route.fulfill({path})
  })
  await page.goto('http://127.0.0.1/')
  await page.evaluate(async ({usePortrait,studio,loadFace})=>{
    const T=await import('three')
    const {RoomEnvironment}=await import('/node_modules/three/examples/jsm/environments/RoomEnvironment.js')
    const scene=new T.Scene()
    const gl=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true})
    document.body.appendChild(gl.domElement)
    gl.setSize(innerWidth,innerHeight)
    gl.toneMapping=T.ACESFilmicToneMapping
    gl.toneMappingExposure=1.05
    scene.background=new T.Color('#e7e9ed')
    const env=new T.PMREMGenerator(gl).fromScene(new RoomEnvironment(),.04)
    scene.environment=env.texture
    scene.environmentIntensity=.44
    const camera=new T.PerspectiveCamera(18,innerWidth/innerHeight,.012,5)
    function light(c,x,y,z,k){
      const l=new T.DirectionalLight(c,k)
      l.position.set(x,y,z)
      l.target.position.set(0,1.6,0)
      scene.add(l,l.target)
    }
    light(0xfff2e2,-1.1,3,1.45,2.12)
    light(0xdde6ff,1.8,1.95,.6,.74)
    light(0xffe3cc,.91,2.5,-1.2,2.4)
    let lights,surface,look
    if(studio){
      scene.clear()
      scene.environment=null
      gl.toneMapping=T.NoToneMapping
      scene.background=null
      gl.shadowMap.enabled=true
      gl.shadowMap.type=T.PCFSoftShadowMap
      const {makeLight}=await import('/src/studio/rig-light.js')
      lights=makeLight(scene)
    }
    const buffer=await (await fetch('/head.bin')).arrayBuffer()
    const [nv,np,nt]=new Uint32Array(buffer,0,3)
    const ids=new Uint32Array(buffer,12,np)
    const xyz=new Float32Array(buffer,12+4*np,np*3)
    const anchor=new Float32Array(nv*3)
    for(let i=0;i<np;i++)anchor.set(xyz.subarray(3*i,3*i+3),3*ids[i])
    const triangles=new Uint32Array(buffer,12+16*np,nt)
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.BufferAttribute(anchor,3))
    g.setIndex(new T.BufferAttribute(triangles,1))
    g.computeVertexNormals()
    const skin=new T.Color('#cc8a6b'),hairColor=new T.Color('#3f261d')
    const material=new T.MeshStandardMaterial({color:skin,roughness:.55})
    const obj=new T.Mesh(g,material)
    scene.add(obj)
    const empty=new Float32Array(nv)
    const regions={bicep:empty,elbow:empty,forearm:empty,wrist:empty,hand:empty}
    const data={anchor,triangles,engine:'epic',regions}
    if(studio){
      const {createSurface,studioLook}=await import('/src/studio/fabric.js')
      look=studioLook
      surface=await createSurface(data)
      obj.material=surface.material
      obj.castShadow=obj.receiveShadow=true
      for(const [key,attr] of Object.entries(surface.attributes))g.setAttribute(key,attr)
    }
    let m={positions:anchor,normals:g.attributes.normal.array}
    let face
    if(loadFace){
      const {loadHead}=await import('/src/head/index.js')
      face=await loadHead(data)
    }
    let portrait
    if(usePortrait){
      const {createPortrait}=await import('/src/portrait/index.js')
      const t=performance.now()
      portrait=createPortrait(data)
      console.log('create',Math.round(performance.now()-t),'ms')
      scene.add(portrait.group)
      if(portrait.tint){
        g.setAttribute('color',new T.BufferAttribute(portrait.tint,3))
        material.vertexColors=true
      }
    }
    window.exportOverlay=async()=>{
      const {GLTFExporter}=await import('/node_modules/three/examples/jsm/exporters/GLTFExporter.js')
      const {GLTFLoader}=await import('/node_modules/three/examples/jsm/loaders/GLTFLoader.js')
      const bytes=await new GLTFExporter().parseAsync(portrait.group,{binary:true,onlyVisible:true})
      const len=new DataView(bytes).getUint32(12,true)
      const info=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,len)))
      const gltf=await new GLTFLoader().parseAsync(bytes,'')
      const positions=[]
      gltf.scene.traverse(v=>{if(v.isMesh)positions.push(v.geometry.attributes.position.count)})
      const ctx=gl.getContext()
      function read(){
        const width=ctx.drawingBufferWidth,height=ctx.drawingBufferHeight
        const bytes=new Uint8Array(width*height*4)
        ctx.readPixels(0,0,width,height,ctx.RGBA,ctx.UNSIGNED_BYTE,bytes)
        return bytes
      }
      const original=read()
      scene.remove(portrait.group)
      scene.add(gltf.scene)
      gl.render(scene,camera)
      const restored=read()
      scene.remove(gltf.scene)
      scene.add(portrait.group)
      let difference=0
      for(let i=0;i<original.length;i++)difference+=Math.abs(original[i]-restored[i])
      const meanError=difference/original.length
      return {bytes:bytes.byteLength,meshes:info.meshes.length,restored:positions.length,maps:info.images?.length||0,meanError}
    }
    window.draw=(settings,angle='0',hair='none',frame='-1',view='head',color='302328',tone='e4b7a6',pitch='0',mode='studio',mood='nocturne')=>{
      angle=Number(angle);pitch=Number(pitch)
      skin.set('#'+tone);hairColor.set('#'+color)
      material.color.copy(skin)
      if(face){
        m=face.apply({positions:anchor},settings)
        g.attributes.position.array=m.positions
        g.attributes.position.needsUpdate=true
        g.computeVertexNormals()
        g.computeBoundingSphere()
      }
      if(portrait){
        portrait.update(m,{...look,...settings.look,skin,hairColor,frame:Number(frame),hair,mode})
        if(g.attributes.color)g.attributes.color.needsUpdate=true
      }
      if(surface){
        document.body.style.background=lights.setMood(mood).bg
        surface.update({...look,...settings.look,skin:'#'+tone,shade:mode},portrait?.tint)
      }
      const [x,y,z,radius]=({head:[0,1.616,.019,.699],nape:[0,1.635,-.006,.663],wide:[0,1.619,.004,.775],face:[0,1.575,.103,.474],eyes:[0,1.599,.107,.299],eye:[.032,1.602,.105,.15],lips:[0,1.524,.116,.245],teeth:[0,1.524,.116,.168],scalp:[0,1.656,.025,.548]})[view]
      const r=radius*Math.tan(12*Math.PI/180)/Math.tan(camera.fov*Math.PI/360)
      camera.position.set(x+r*Math.sin(angle)*Math.cos(pitch),y+r*Math.sin(pitch),z+r*Math.cos(angle)*Math.cos(pitch))
      camera.lookAt(x,y,z)
      gl.render(scene,camera)
      const error=gl.getContext().getError()
      if(error)throw Error('WebGL '+error)
      return [gl.info.render.triangles,gl.info.render.calls]
    }
  },{usePortrait:existsSync('src/portrait/index.js')&&!process.env.BASE,studio:process.env.STUDIO!=='0',loadFace:!!headSettings})
  const args=process.argv.slice(2)
  const views=[
    'Bun=.325,bun,-.76,head,302328,e4b7a6,.024',
    'Crop=-.37,crop,.815,head,402b23,a76d52,.027',
    'Eyes=0,bun,-.76,eyes',
    'Profile=1.324,bun,-.76,wide,432e25,d19c81,.082,studio,graphite',
    'Crown=2.74,crop,1,nape,664331,b87d5f,.35',
    'Chignon=2.65,bun,-1,nape,755137,c28f75,.27,studio,sand',
    'Clay=.3,crop,1,head,302328,e4b7a6,.024,clay',
    'Unstyled=.212,none,-.76,head,483126,daab8f,.024,studio,daylight'
  ]
  for(const arg of (args.length?args:views)){
    const [name,spec]=arg.split('=')
    if(!/^[A-Za-z0-9_-]+$/.test(name))throw Error('Bad view')
    const state=await page.evaluate(params=>window.draw(...params),[headSettings?.[name]??{},...spec.split(',')])
    await page.screenshot({path:resolve(out,name+'.png')})
    if(process.env.EXPORT){
      const state=await page.evaluate(()=>window.exportOverlay())
      if(state.restored!==state.meshes)throw Error('Missing portrait mesh in GLB')
      if(!(state.meanError<3))throw Error('Rendered GLB diverged from the portrait')
      console.log(state)
    }
    console.log(name,state)
    if(errors.length)throw Error(errors.join('\n').slice(0,2000))
  }
}finally{await browser.close()}
