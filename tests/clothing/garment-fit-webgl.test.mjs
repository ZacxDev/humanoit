// CLOTH_WEBGL=1 node --test tests/clothing/garment-fit-webgl.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'

if(process.env.CLOTH_WEBGL==='1')test('signed strain and body contact render distinctly and restore the translucent material',async()=>{
  const code=`
    export * as T from 'three'
    export {addGarment,createWardrobe} from './src/clothing/wardrobe.js'
    export {createLoose} from './src/clothing/loose.js'
    export {run} from './src/automation/garment-fit.js'
    export {versionOf} from './src/automation/outfit.js'
    export {commands} from './src/automation/garment-fit-protocol.js'
    export {photo} from './src/app/photo.js'
  `
  const {outputFiles}=await build({stdin:{contents:code,resolveDir:process.cwd()},format:'esm',bundle:true,write:false,
  plugins:[{name:'empty-pack',setup(b){
    b.onLoad({filter:/wizard\/controller\.js$/},()=>({contents:"export function wizardCommand(){}"}))
    b.onLoad({filter:/epic\/tables\.js$/},()=>({contents:'export default {}'}))
  }}]})
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage(),errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await page.route('**/*',route=>new URL(route.request().url()).pathname==='/shader.js'?
      route.fulfill({contentType:'text/javascript',body:outputFiles[0].text}):
      route.fulfill({contentType:'text/html',body:'<link rel="icon" href="data:,">'}))
    await page.goto('https://garment.test/')
    const data=await page.evaluate(async()=>{
      const {T,addGarment,createWardrobe,createLoose,run,versionOf,commands,photo}=await import('/shader.js')
      const wardrobe=createWardrobe(),item=addGarment(wardrobe,'shirt')
      item.regions.front.material.opacity=.6
      const positions=new Float32Array([-.16,0,.1,.16,0,.1,0,2,.1])
      const body={triangles:new Uint32Array([0,1,2]),anchor:positions}
      const frame={positions,restPositions:positions,rotations:[0,0,0,1]}
      const instance=createLoose(body,item,frame)
      const p=instance.cloth.positions
      instance.pull(0,[p[0]+.015,p[1]+.022,p[2]])
      instance.update(frame,item,0)
      const renderer=new T.WebGLRenderer({alpha:true,preserveDrawingBuffer:true})
      renderer.setSize(384,384)
      const scene=new T.Scene(),camera=new T.PerspectiveCamera(37,1,.01,10)
      camera.position.set(0,1.19,1.14)
      camera.lookAt(0,1.19,0)
      scene.add(new T.HemisphereLight(0xffffff,0xddddee,1),instance.group)
      const ctx={
        s:{engine:'epic',look:{backdrop:'#333333'},wardrobe},motion:{},view:{},
        clothing:{hasDraft:()=>false,restStatus:()=>'Waiting',instances:()=>[{item,instance}]},
        stage:{model:frame,camera,renderer,render(){renderer.render(scene,camera)}}
      }
      const spec=commands.humanoit_garment_fit_map
      const call=map=>{
        const input=spec.inputSchema.parse({map,id:item.id,version:versionOf(ctx),angle:'current',width:384,height:384})
        return spec.outputSchema.parse(run(ctx,'humanoit_garment_fit_map',input,{progress(){}}))
      }
      const original=photo(ctx).toDataURL()
      const strain=call('strain'),contact=call('contact')
      const restored=photo(ctx).toDataURL()
      const pixels=async({image})=>{
        const im=new Image(); im.src='data:image/png;base64,'+image.data; await im.decode()
        const c=document.createElement('canvas'); c.width=c.height=384
        const g=c.getContext('2d'); g.drawImage(im,0,0)
        return g.getImageData(0,0,384,384).data
      }
      const a=await pixels(strain), b=await pixels(contact)
      let changed=0,teal=0,red=0,blue=0
      for(let i=0;i<a.length;i+=4){
        if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>20)changed++
        if(a[i+1]-a[i]>75&&a[i+2]-a[i]>75)teal++
        if(b[i]-b[i+2]>100)red++
        if(b[i+2]-b[i]>75)blue++
      }
      const result={changed,teal,red,blue,restored:original===restored,gl:renderer.getContext().getError()}
      instance.dispose();renderer.dispose()
      return result
    })
    assert.deepEqual(errors,[])
    assert.ok(data.changed>1000&&data.teal>1000&&data.red>500&&data.blue>500,JSON.stringify(data))
    assert.ok(data.restored)
    assert.equal(data.gl,0)
  }finally{await browser.close()}
})
