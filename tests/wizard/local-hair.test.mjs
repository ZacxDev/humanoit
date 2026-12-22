import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fitHair} from '../../src/wizard/local-hair.js'
import {createWizard} from '../../src/wizard/model.js'
import {decodeAsset,validateGroomAsset} from '../../src/hair-studio/import.js'

// Simple synthetic spherical cap, in mm. No model files or portrait data.
function cap(){
  const n=480,buffer=new ArrayBuffer(16+28*n)
  new Uint32Array(buffer,0,4).set([n,2,0x322105,0x31464853])
  const ids=new Uint32Array(buffer,16,n),points=new Float32Array(buffer,16+n*4)
  for(let i=0;i<n;i++){
    ids[i]=i
    const y=40+i/10,r=Math.sqrt(10000-y*y),x=r*Math.sin(i),z=r*Math.cos(i)
    points.set([x,y+35,z-20,x*1.2,y-5,z-12],i*6)
  }
  return buffer
}

function fixture(t,respond){
  const state=createWizard(),controller=new AbortController(),calls=[]
  state.started=state.allowHair=true
  state.nodes.hair.status='working'
  state.nodes.previews.status='approved'
  state.nodes.previews.outputs={'hair-front':'front','hair-side':'side'}
  state.images.front={id:'front'}
  const ctx={
    s:{engine:'epic',attachments:{},look:{head:'hat',hair:'none'}},origin:{},stage:{figure:{studio:{scalpRadius:()=>100}}},
    task:(_,fn)=>fn(),snapshot:()=>structuredClone(ctx.s),undo:[],
    replace(next){ctx.undo.push(ctx.s);ctx.s=next;return true}
  }
  globalThis.Image=class{naturalWidth=4;naturalHeight=6;async decode(){}}
  globalThis.document={querySelector:()=>null,createElement:()=>({
    getContext:()=>({fillRect(){},drawImage(){}}),toDataURL:()=>'data:image/jpeg;base64,AQ=='
  })}
  t.after(()=>{delete globalThis.Image;delete globalThis.document;delete globalThis.localStorage})
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push([url,options.body&&JSON.parse(options.body)])
    if(respond)return respond(url,ctx)
    if(url.endsWith('/status'))return Response.json({safeHair:true,safeHairSetup:{pigment:1}})
    if(url.endsWith('/safe-start'))return Response.json({task:'local'})
    return new Response(cap(),{headers:{'Content-Type':'application/octet-stream'}})
  })
  const options={state,ctx,imageUrl:id=>{assert.equal(id,'front');return 'blob:front'},signal:controller.signal}
  return {options,controller,calls,ctx,state}
}

test('missing setup, hidden research and incomplete previews cannot start a fitting job',async t=>{
  const {options,calls,state,ctx}=fixture(t,()=>Response.json({safeHair:false}))
  await assert.rejects(fitHair({...options,state:{...state,allowHair:false}}),/Enable internal research/)
  state.paused=true
  await assert.rejects(fitHair(options),/resume the Hair node/)
  state.paused=false
  globalThis.localStorage={getItem:()=> 'true'}
  await assert.rejects(fitHair(options),/Research-only hair is hidden/)
  delete globalThis.localStorage
  await assert.rejects(fitHair(options),/Review setup/)
  assert.deepEqual(calls,[['/api/forma-hair/status',undefined]])
  assert.equal(ctx.undo.length,0)
})

test('revocation and changes to project or hair block replacement',async t=>{
  const {options,controller,ctx}=fixture(t)
  for(const change of [()=>ctx.origin={},()=>ctx.s.look.hairColor='#ff0000',()=>controller.abort()]){
    options.onProgress=text=>{if(text.startsWith('Binding'))change()}
    await assert.rejects(fitHair(options),/changed|aborted/)
    assert.equal(ctx.undo.length,0)
  }
})

test('worker details stay private when local processing fails',async t=>{
  const {options}=fixture(t,()=>Response.json({error:'secret path'},{status:400}))
  await assert.rejects(fitHair(options),e=>e.message.includes('local hair service')&&!e.message.includes('secret'))
})

test('approved front view becomes a private editable attachment through one undoable replace',async t=>{
  const {options,ctx,calls}=fixture(t)
  let bytes
  globalThis.indexedDB={open(){
    const req={result:{transaction(){
      // get: the library's write guard reads the sweep pass (draft-sweep.js guard); none here.
      const tx={objectStore:()=>({put(data){bytes=data;return {}},get:()=>({})})}
      queueMicrotask(()=>tx.oncomplete())
      return tx
    }}}
    queueMicrotask(()=>req.onsuccess())
    return req
  }}
  t.after(()=>{delete globalThis.indexedDB})
  options.onProgress=()=>{ctx.s.unrelatedEdit=7}
  await fitHair(options)
  assert.deepEqual(calls,[
    ['/api/forma-hair/status',undefined],
    ['/api/forma-hair/safe-start',{image:'data:image/jpeg;base64,AQ=='}],
    ['/api/forma-hair/safe-poll',{task:'local',pigment:1}]
  ])
  assert.equal(ctx.undo.length,1)
  assert.equal(ctx.s.unrelatedEdit,7)
  assert.equal(ctx.s.look.head,'hat')
  assert.equal(ctx.s.look.hair,'studio')
  assert.equal(ctx.s.look.hairColor,'#322105')
  assert.equal(ctx.s.look.groom.strandOnly,true)
  assert.ok(ctx.s.attachments.groom.id)
  validateGroomAsset(ctx.s.look.groom,decodeAsset(bytes))
})
