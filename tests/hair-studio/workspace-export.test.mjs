import test from 'node:test'
import assert from 'node:assert/strict'
import {strFromU8,unzipSync} from 'fflate'
import {bake,readStyle} from '../../src/hair-studio/bake.js'
import {guides,settings,stride} from '../../src/hair-studio/curves.js'
import {fitDefaults,decodeAsset} from '../../src/hair-studio/import.js'
import {strands} from '../../src/hair-studio/render.js'
import {hairstylePreview,hairstyleRows,validHairstyle} from '../../src/platform/hairstyles.js'

// Exercise the real mannequin pass with one synthetic lock, a renderer stub
// and marker bytes from a fake JPEG encoder. No project or GPU is needed.
function fixture(t,cut='custom'){
  const out=Float32Array.from({length:stride},(_,i)=>[.02,1.7-.004*Math.floor(i/3),.09][i%3])
  const asset=cut==='custom'?{positions:Float32Array.of(0,0,0,1,0,1,0,1,0),indices:Uint32Array.of(0,1,2),
    src:out,links:Uint16Array.of(0),fibers:out}:undefined
  const groom={...settings(cut),title:'Crown · Éva.hair',lockGroups:[{name:'Crown',guides:[0]}],
    ...(asset?{fit:{...fitDefaults},pending:false}:{})}
  const fibers={out,ids:Uint16Array.of(0),shade:Float32Array.of(.8)}
  const view=strands({},{out},groom,null,fibers,{data:new Uint8Array(1)})
  view.suspend()
  t.after(()=>view.dispose())
  const state={prompts:[],downloads:[],renders:0,jpeg:'data:image/jpeg;base64,/9j/2Q=='}
  let target
  const renderer={
    getRenderTarget:()=>target,setRenderTarget:value=>{target=value},
    render(scene,camera){
      state.renders++
      assert.ok(camera.isOrthographicCamera)
      assert.ok(scene.children.some(o=>o.isGroup))
      assert.equal(scene.children.find(o=>o.isMesh).geometry,view.mesh.geometry)
    },
    readRenderTargetPixels(buffer,x,y,w,h){
      assert.equal(buffer,target)
      assert.deepEqual([x,y,w,h],[0,0,384,384])
    }
  }
  const studio={view,asset,get contact(){assert.fail('read the character contact field')}}
  state.ctx={stage:{renderer,figure:{studio},get camera(){assert.fail('read the character camera')}},
    s:{name:'Private character',look:{groom,hairColor:'#523120'}}}
  const old=globalThis.document
  globalThis.document={body:{append(){}},createElement(tag){
    if(tag==='dialog')return {setAttribute(){},showModal(){state.prompts.push(this)},remove(){},
      finish(value){this.returnValue=value;this.onclose()}}
    if(tag==='canvas')return {getContext:()=>({
      createImageData:(w,h)=>({data:new Uint8Array(w*h*4)}),putImageData(){}
    }),toDataURL(type){assert.equal(type,'image/jpeg');return state.jpeg}}
    assert.equal(tag,'a')
    return {click(){state.downloads.push({name:this.download,blob:this.href})},remove(){}}
  }}
  t.after(()=>{if(old)globalThis.document=old;else delete globalThis.document})
  t.mock.method(URL,'createObjectURL',blob=>blob)
  t.mock.method(globalThis,'setTimeout',()=>{})
  return state
}
const unpack=async item=>unzipSync(new Uint8Array(await item.blob.arrayBuffer()))

test('a workspace copy pairs the unchanged editable archive with a discoverable mannequin preview',async t=>{
  const state=fixture(t),{ctx,downloads}=state
  const before=structuredClone(ctx.s)
  await bake(ctx,'style')
  assert.equal(state.renders,0)
  assert.equal(downloads[0].name,'Private-character-custom.hair')
  await bake(ctx,'workspace')
  assert.equal(state.renders,1)
  assert.equal(downloads.length,2)
  assert.equal(downloads[1].name,'Crown · Éva.zip')
  assert.equal(downloads[1].blob.type,'application/zip')
  const pair=await unpack(downloads[1]),file='Crown · Éva.hair',jpg=hairstylePreview(file)
  assert.deepEqual(Object.keys(pair).sort(),[file,jpg])
  assert.deepEqual(pair[jpg],Uint8Array.of(255,216,255,217))
  assert.deepEqual(unzipSync(pair[file]),await unpack(downloads[0]))
  const style=readStyle(pair[file])
  assert.deepEqual(style.groom,before.look.groom)
  assert.deepEqual(decodeAsset(style.asset),ctx.stage.figure.studio.asset)
  const rows=await hairstyleRows(Object.keys(pair),name=>({size:pair[name].length,version:'1',updated:1}))
  assert.equal(rows.length,1)
  assert.equal(rows[0].name,'Crown · Éva')
  assert.equal(rows[0].hasThumbnail,true)
  assert.ok(ctx.stage.figure.studio.view.suspended)
  assert.deepEqual(ctx.s,before)
})

test('unsafe and missing titles still produce a flat matching pair without the character name',async t=>{
  const {ctx,downloads}=fixture(t)
  for(const title of ['../a\\b:c','CON','.hidden','a\nb','雪'.repeat(100),undefined]){
    ctx.s.look.groom.title=title
    await bake(ctx,'workspace')
    const item=downloads.pop(),pair=await unpack(item)
    const file=item.name.replace(/\.zip$/,'.hair')
    assert.ok(validHairstyle(file),file)
    assert.doesNotMatch(file,/Private/)
    assert.deepEqual(Object.keys(pair).sort(),[file,hairstylePreview(file)])
  }
})

test('a strand-only workspace copy keeps the research notice and source guides',async t=>{
  const state=fixture(t),{ctx,prompts,downloads}=state
  ctx.s.look.groom.strandOnly=true
  ctx.stage.figure.studio.asset={strandOnly:true,src:new Float32Array(guides*stride),
    fibers:new Float32Array(20000*stride),links:new Uint16Array(20000),follicleIds:new Uint32Array(20000)}
  const declined=bake(ctx,'workspace')
  prompts.pop().finish('cancel')
  await declined
  assert.equal(state.renders,0)
  assert.equal(downloads.length,0)
  const copy=bake(ctx,'workspace')
  const dialog=prompts.pop()
  assert.match(dialog.innerHTML,/SAFE-Hair/)
  dialog.finish('agree')
  await copy
  const file=(await unpack(downloads[0]))['Crown · Éva.hair']
  assert.match(strFromU8(unzipSync(file)['TERMS.txt']),/noncommercial research/)
  assert.equal(decodeAsset(readStyle(file).asset).src.length,guides*stride)
})

test('aborts, unsupported preview encoding and oversized recipes never download a partial pair',async t=>{
  const state=fixture(t),{ctx}=state
  const controller=new AbortController()
  const request=bake(ctx,'workspace',{signal:controller.signal})
  controller.abort()
  await request
  assert.equal(state.renders,0)
  state.jpeg='data:image/png;base64,AAA='
  await assert.rejects(bake(ctx,'workspace'),/JPEG/)
  state.jpeg='data:image/jpeg;base64,AAA='
  await assert.rejects(bake(ctx,'workspace'),/Invalid hairstyle thumbnail/)
  ctx.s.look.groom.title='a'.repeat(2e6)
  await assert.rejects(bake(ctx,'workspace'),/archive too large/)
  assert.ok(ctx.stage.figure.studio.view.suspended)
  assert.equal(state.downloads.length,0)
})
