// frontProbe's draw protocol, on a stub stage. The detector itself needs a
// browser; what is checked here is which model each render shows.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {register} from 'node:module'
import {Vector3} from 'three'

register('./fixtures/vite-url-loader.mjs',import.meta.url)
const ROOT=process.env.MATCH_ROOT?'file://'+process.env.MATCH_ROOT+'/':new URL('../../',import.meta.url).href

// A 2D context that accepts every call; image data of the requested size.
const context=()=>new Proxy({},{get:(_,k)=>k==='createImageData'||k==='getImageData'?(w,h)=>({data:new Uint8ClampedArray(4*(w||1)*(h||1))}):()=>{}})
globalThis.document??={createElement:()=>({getContext:context,width:0,height:0})}
const {frontProbe}=await import(ROOT+'src/app/auto-align/fit-iris.js')

// The measured browser behaviour: the first update after the viewport drew
// (the switch to the probe's studio look) shows only from the next render on;
// every later update shows at once.
function stage(){
  const renders=[]
  let shown='viewport',queued=null,first=true
  const figure={group:{position:new Vector3()},update(m){if(first){queued=m.id;first=false}else shown=m.id}}
  const renderer={getRenderTarget:()=>null,setRenderTarget(){},clear(){},readRenderTargetPixels(){},
    render(){renders.push(shown);if(queued){shown=queued;queued=null}}}
  const ctx={stage:{renderer,figure,scene:{}},body:{jointNames:['head']},fitIdentity:(_,s)=>({id:s.id,joints:[0,1.6,0]})}
  return {ctx,renders}
}

test('a probe draws its first model twice, so the frame it reads shows that model',async()=>{
  const {ctx,renders}=stage()
  const probe=frontProbe(ctx,{id:'base',look:{}},undefined)
  // The detector rejects under node; the renders are what is checked.
  await probe.read({id:'a'}).catch(()=>{})
  // The frame read back is the last one rendered.
  assert.deepEqual(renders,['viewport','a'])
  await probe.read({id:'b'}).catch(()=>{})
  await probe.read({id:'a'}).catch(()=>{})
  assert.deepEqual(renders,['viewport','a','b','a'])
})
