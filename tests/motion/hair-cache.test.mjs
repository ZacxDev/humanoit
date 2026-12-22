import {test} from 'node:test'
import assert from 'node:assert/strict'
import {motionSettings} from '../../src/motion/preview-rest-settings.js'
import {previewBodyKey,previewHairKey,previewKey,splitPreview} from '../../src/motion/preview-store.js'
import {previewBake} from '../../src/app/preview-bake.js'
import {previewDecoder} from '../../src/motion/preview-decode.js'
import {packLockMotion,unpackLockMotion} from '../../src/hair-studio/locks/codec.js'
import {supportBytes} from '../../src/hair-studio/locks/support.js'

function example(){
  return {body:{engine:'epic',triangles:Uint32Array.of(0,1,2),anchor:new Float32Array(9)},
    model:{restPositions:new Float32Array(9),head:{anchor:new Float32Array(9)}},
    state:{dynamics:{legs:40}},items:[{id:'collar',pattern:{spacing:14}}],
    template:'standard',bodyVersion:'body A',bakeVersion:'hair A',
    groom:{settings:{cut:'custom',hold:40,width:115,edits:[{op:'Comb',hits:[[0,.3]]}]},
      lockKey:'fit A',rig:{frames:{centers:new Float32Array(6),holds:Float32Array.of(.5)},
        parent:Uint16Array.of(0),parentCount:1}}}
}

test('a warm decoder and a stored track both ignore pigment, finish and drawing toggles',async()=>{
  const a=example(),b=structuredClone(a)
  Object.assign(b.groom.settings,{renderMode:'hybrid',friction:100,width:30,gloss:50,roots:80,tips:60,accent:'#eeeeee',coverage:41,wire:true})
  b.groom.settings.edits.push({op:'Tint',hits:[[0,1]]},{op:'Untint',hits:[[0,.4]]})
  assert.deepEqual(motionSettings(a.groom.settings),motionSettings(b.groom.settings))
  assert.equal(b.groom.settings.edits.length,3)
  assert.equal(await previewKey(a,{}),await previewKey(b,{}))
})

test('changing the locks, scalp or motion reuses body and clothing, never stale hair',async()=>{
  const input=example()
  const body=await previewBodyKey(input,{}),hair=await previewHairKey(input,body)
  assert.equal(hair,await previewKey(input,{}))
  assert.equal(body,await previewKey({...input,groom:undefined},{}))
  for(const mutate of [
    a=>a.groom.lockKey='fit B',a=>a.groom.rig.frames.centers[0]=.001,
    a=>a.groom.rig.parent[0]=1,a=>a.groom.settings.hold++,
    a=>a.groom.settings.edits.push({op:'Scissors',cuts:[1,12]}),
    a=>a.groom.settings.wind=20,a=>a.groom.settings.stiffness=19,a=>a.groom.settings.friction=0,
    a=>a.model.head.anchor[0]=.001,a=>a.bakeVersion='hair B']){
    const next=structuredClone(input)
    mutate(next)
    assert.equal(await previewBodyKey(next,{}),body)
    assert.notEqual(await previewKey(next,{}),hair)
  }
  for(const mutate of [
    a=>a.items[0].pattern.spacing++,a=>a.model.restPositions[1]=.01,
    a=>a.state.dynamics.legs++,a=>a.bodyVersion='body B']){
    const next=structuredClone(input)
    mutate(next)
    assert.notEqual(await previewBodyKey(next,{}),body)
    assert.notEqual(await previewKey(next,{}),hair)
  }
})

test('strand trim times affect the hair track and seam corrections travel only with hair',async()=>{
  const a=example()
  a.groom={settings:{renderMode:'strands'},fibers:{ids:Uint16Array.of(0),times:Float32Array.of(1.1)}}
  const key=await previewKey(a,{})
  a.groom.fibers.times[0]=1.2
  assert.notEqual(await previewKey(a,{}),key)
  const sample={id:0,motion:Float32Array.of(1),contact:Uint32Array.of(1,2),contactSize:4096,
    joinContacts:[undefined,Uint32Array.of(1,3)]}
  const {base,hair}=splitPreview([sample],key)
  assert.deepEqual(base,[{id:0}])
  assert.deepEqual({...base[0],...hair[0]},sample)
  assert.throws(()=>splitPreview([{id:0}],key),/Incomplete hair/)
})

test('lock tracks store compact poses and matching support fields, including loop and page seams',()=>{
  const sample=i=>({
    id:0,positions:[Float32Array.of(0,0,0,1,0,0,0,1,0)],
    strain:[],loads:[],joints:new Float32Array(3),raw:Float32Array.of(i),rotations:Float32Array.of(0,0,0,1),
    support:new Uint8Array(supportBytes).fill(i),motion:new Float32Array(96).fill(i/10)
  })
  const keys=[sample(1),sample(2)],packets=keys.map(s=>packLockMotion(s.motion))
  const {base,hair}=splitPreview(keys,'locks',packets)
  assert.ok(base.every(p=>!p.motion&&!p.support))
  assert.deepEqual(hair.map(p=>p.motion),packets)
  const samples=base.map((s,i)=>({...s,support:hair[i].support,motion:unpackLockMotion(hair[i].motion)}))
  const decode=previewDecoder(example().body,samples,[{meshes:[]}],3)
  const last=decode({index:5})
  assert.deepEqual(last.supportA,keys[1].support)
  assert.deepEqual(last.supportB,keys[0].support)
  assert.equal(last.supportMix,2/3)
  const boundary=sample(3)
  const first=decode({index:1,boundary,buffer:last.buffer})
  assert.equal(first.buffer,last.buffer)
  assert.deepEqual(first.supportA,keys[0].support)
  assert.deepEqual(first.supportB,boundary.support)
  assert.equal(first.supportMix,1/3)
  first.supportA.fill(0)
  assert.equal(keys[0].support[0],1)
  assert.throws(()=>splitPreview([{...keys[0],support:null}],'locks',packets),/support/)
})

test('a canceled lock preparation cannot acquire a worker even when the same style returns',async t=>{
  const workers=[],errors=[],jobs=[]
  const studio={prepareMotion(){
    if(this.locks)return null
    const job=Promise.withResolvers()
    jobs.push(job)
    return job.promise
  },bakeInput(m,settings){return {settings}}}
  const {model,body}=example()
  Object.assign(body,{parents:[-1],jointNames:['root'],jointBase:new Float32Array(3),
    jointRotation:Float32Array.of(0,0,0,1),regions:{},head:{previewState(){},motionTables(){}}})
  model.rest={}
  const ctx={model,runtime:{root:body},clothing:{previewSnapshot:()=>[]},stage:{figure:{studio}},
    s:{look:{hair:'studio',showHair:false,groom:{cut:'custom',width:40}},attachments:{}},
    dom:{host:{parentElement:{append(){}}}}}
  const baker=previewBake(ctx,()=>{},e=>errors.push(e))
  globalThis.document={baseURI:'http://localhost/',createElement:()=>({append(){},setAttribute(){},remove(){}})}
  globalThis.Worker=class{
    constructor(){workers.push(this)}
    postMessage(input){this.input=structuredClone(input)}
    terminate(){this.terminated=true}
  }
  t.after(()=>{baker.stop(true);delete globalThis.document;delete globalThis.Worker})
  const request=(rebuild=false)=>baker.request('standard',{immediate:true,rebuild})
  request()
  baker.stop(true)
  request(true)
  jobs[0].resolve()
  await Promise.resolve()
  assert.equal(workers.length,0)
  ctx.s.look.groom.width=70
  studio.locks={key:'prepared-fit'}
  jobs[1].resolve()
  await Promise.resolve()
  assert.equal(workers.length,1)
  assert.equal(workers[0].input.groom.settings.width,70)
  assert.deepEqual(workers[0].input.body.jointBase,body.jointBase)
  assert.deepEqual(workers[0].input.body.jointRotation,body.jointRotation)
  assert.equal(workers[0].input.rebuild,true)
  ctx.s.look.showHair=true
  ctx.s.look.groom.width=90
  request()
  assert.equal(jobs.length,2)
  baker.stop(true)
  assert(workers[0].terminated)
  studio.locks=null
  request()
  jobs[2].reject(Error('bad rig'))
  await Promise.resolve()
  assert.deepEqual(errors.map(e=>e.message),['bad rig'])
  assert(!baker.pending)
})
