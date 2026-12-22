// CLOTH_WEBGL=1 node --test tests/clothing/garment-capture-webgl.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'

if(process.env.CLOTH_WEBGL==='1')test('synthetic sewn patch renders native cropped pixels, matched reference and opposing highlights',async()=>{
  const {outputFiles}=await build({
    stdin:{contents:`
      export * as T from 'three'
      export {captureGarmentDetail} from './src/automation/garment-capture.js'
      export {versionOf} from './src/automation/outfit.js'
      export {makeLight} from './src/studio/rig-light.js'
      export {qualityPipeline} from './src/studio/quality-pipeline.js'
      export {qualitySet} from './src/studio/quality.js'
    `,resolveDir:process.cwd()},
    format:'esm',bundle:true,write:false,
    plugins:[{name:'synthetic',setup(b){
      b.onLoad({filter:/epic\/tables\.js$/},()=>({contents:'export default {}'}))
      b.onLoad({filter:/wizard\/controller\.js$/},()=>({contents:'export function wizardCommand(){}'}))
    }}]
  })
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage(),errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await page.route('**/*',route=>new URL(route.request().url()).pathname==='/capture.js'?
      route.fulfill({contentType:'text/javascript',body:outputFiles[0].text}):
      route.fulfill({contentType:'text/html',body:'<link rel="icon" href="data:,">'}))
    await page.goto('https://detail.test/')
    const proof=await page.evaluate(async()=>{
      const {T,captureGarmentDetail,versionOf,makeLight,qualityPipeline,qualitySet}=await import('/capture.js')
      const renderer=new T.WebGLRenderer({alpha:true,preserveDrawingBuffer:true})
      renderer.setSize(640,480)
      const camera=new T.PerspectiveCamera(30,4/3,.01,30),scene=new T.Scene()
      camera.position.z=4
      const light=makeLight(scene),quality=qualityPipeline(renderer),look={light:'daylight',quality:qualitySet()}
      look.quality.profiles[0].optics.fstop=4
      const geometry=new T.PlaneGeometry(.5,.4,200,8),p=geometry.attributes.position
      for(let i=0;i<p.count;i++)p.setZ(i,.012*Math.cos(p.getX(i)*100))
      geometry.computeVertexNormals()
      const cloth=new T.Mesh(geometry,new T.MeshStandardMaterial({color:0x965b31}))
      cloth.position.x=.3
      const id='panel'
      cloth.userData.ultrahumanGarment={id}
      scene.add(cloth)
      const shots=[]
      const stage={model:{},camera,renderer,light,figure:{group:scene,surface:{library:{ready(){}}}},
        render(){
          if(camera.view?.enabled)shots.push([renderer.domElement.width,renderer.domElement.height,camera.projectionMatrix.elements[0]])
          quality.draw(scene,camera,{getDistance:()=>4},look,true)
        }}
      const ctx={stage,view:{focus(){},save(){},restore:stage.render},s:{look,wardrobe:{items:[{id,visible:true,regions:{}}]}}}
      const reference=document.createElement('canvas')
      reference.width=200;reference.height=100
      const g=reference.getContext('2d')
      g.fillStyle='#1bc0ac';g.fillRect(0,0,100,100)
      g.fillStyle='red';g.fillRect(100,0,100,100)
      const file=await new Promise(resolve=>reference.toBlob(resolve))
      const args={id,version:versionOf(ctx),angle:'front',size:512,lighting:'sweep',
        roi:{x:.58,y:.42,width:.18,height:.16},wizard:{referenceRoi:{x:0,y:0,width:.5,height:1}}}
      const options={signal:new AbortController().signal,guard(){},progress(){}}
      const result=await captureGarmentDetail(ctx,args,options,file)
      const decode=async shot=>createImageBitmap(await (await fetch('data:image/png;base64,'+shot.image.data)).blob())
      const image=await decode(result)
      reference.width=image.width;reference.height=image.height
      g.drawImage(image,0,0)
      const ref=Array.from(g.getImageData(256,294,1,1).data)
      const hash=(x,y)=>g.getImageData(x,y,512,512).data.reduce((a,v)=>Math.imul(a,31)+v,0)
      const hashes=[[512,38],[0,588],[512,588]].map(([x,y])=>hash(x,y))
      const standalone=await captureGarmentDetail(ctx,{...args,wizard:undefined,
        lighting:'current',expectedCameraKey:result.cameraKey},options)
      const current=await decode(standalone)
      g.drawImage(current,0,0)
      const repeated=hash(0,0)
      current.close()
      const gl=renderer.getContext().getError()
      const size=[image.width,image.height],restored=[camera.view,renderer.domElement.width,renderer.domElement.height,cloth.visible]
      image.close();geometry.dispose();cloth.material.dispose();light.dispose();quality.dispose();renderer.dispose()
      return {size,ref,hashes,repeated,gl,restored,shots}
    })
    assert.deepEqual(errors,[])
    assert.equal(proof.gl,0)
    assert.deepEqual(proof.size,[1024,1100])
    assert.deepEqual(proof.ref,[27,192,172,255])
    assert.equal(new Set(proof.hashes).size,3)
    assert.equal(proof.hashes[0],proof.repeated)
    assert.equal(proof.shots.length,6)
    for(const frame of proof.shots){
      assert.deepEqual(frame.slice(0,2),[512,512])
      assert.ok(frame[2]>20)
    }
    assert.deepEqual(proof.restored,[null,640,480,true])
  }finally{await browser.close()}
})
