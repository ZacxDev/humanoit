import test from 'node:test'
import assert from 'node:assert/strict'
import {Group,PerspectiveCamera,Scene} from 'three'
import {makeLight} from '../../src/studio/rig-light.js'
import {versionOf} from '../../src/automation/outfit.js'
import {captureGarmentDetail} from '../../src/automation/garment-capture.js'
import {commands} from '../../src/automation/garment-capture-protocol.js'

const {inputSchema,outputSchema}=commands.humanoit_capture_garment_detail
const id='layer',version=crypto.randomUUID()
const roi={x:.32,y:.17,width:.27,height:.24}
const wizard={wizardId:crypto.randomUUID(),revision:5,nodeId:'apparel-2',feature:'Cuff'}

test('detail capture requires one bounded region, paired angles and limited tile budgets',()=>{
  const full={x:0,y:0,width:1,height:1}
  for(const args of [{roi},{roi:full},{area:'cuff',side:'right'},{area:'wrap',wizard,angle:'left',lighting:'sweep'},
    {roi,wizard:{...wizard,referenceRoi:roi},size:1536},{roi,angle:'current',lighting:'grazing'}])
    inputSchema.parse({id,version,...args})
  for(const args of [{},{area:'body'},{roi,area:'cuff'},{roi:{...roi,x:.8}},{roi:{...roi,width:0}},
    {roi,wizard,angle:'back'},{roi,wizard,lighting:'grazing'},{roi,lighting:'sweep',size:1536},
    {roi:full,wizard},{roi,wizard:{...wizard,referenceRoi:full}},{roi:{...roi,width:.01},wizard},
    {roi,wizard:{...wizard,nodeId:'body'}},{roi,wizard:{...wizard,referenceRoi:{...roi,y:-.1}}}])
    assert.equal(inputSchema.safeParse({id,version,...args}).success,false)
  outputSchema.parse({id:wizard.wizardId,revision:6,version,angle:'front',lighting:'current',roi,
    cameraKey:'projection',width:512,height:512})
})

function fixture(t){
  const globalDocument=globalThis.document
  const camera=new PerspectiveCamera(30,1.5,.01,10),group=new Group(),layer=new Group()
  camera.position.z=4
  layer.userData.ultrahumanGarment={id}
  group.add(layer)
  const light=makeLight(new Scene())
  light.setMood('softbox',{keySpot:true})
  t.after(()=>{
    light.dispose()
    if(globalDocument)globalThis.document=globalDocument
    else delete globalThis.document
  })
  const model={joints:[.3,.5,0]},frames=[]
  const renderer={
    getSize:v=>v.set(900,600),getPixelRatio:()=>2,shadowMap:{},domElement:{},
    setDrawingBufferSize(w,h,ratio){this.size=[w,h,ratio];Object.assign(this.domElement,{width:w*ratio,height:h*ratio})}
  }
  const ctx={
    model,s:{look:{backdrop:'#888888'},wardrobe:{items:[{id,visible:true,regions:{}}]}},
    view:{save:()=>camera.position.clone(),restore:p=>camera.position.copy(p),focus(){camera.position.z=3}},
    stage:{light,camera,model,renderer,figure:{body:{jointNames:['upperarm_l']},group,surface:{library:{ready(){}}}},
      render(){
        frames.push({projection:camera.projectionMatrix.toArray(),position:light.key.position.toArray(),size:renderer.size,
          layer:layer.visible,key:light.key.visible})
        if(ctx.fail===frames.length)throw Error('Draw failure')
      }}
  }
  globalThis.document={createElement:()=>{
    const pixels=new Uint8ClampedArray(256).fill(layer.visible&&!ctx.occluded?150:0)
    const g={drawImage(){},fillText(){},fillRect(){},scale(){},translate(){},save(){},restore(){},getImageData:()=>({data:pixels})}
    return {getContext:()=>g,toDataURL:()=>'data:image/png;base64,AAAA'}
  }}
  const options={signal:new AbortController().signal,guard(){},progress(){}}
  const before=()=>[camera.aspect,camera.position.toArray(),camera.view,layer.visible,light.activeKey.visible,
    light.activeKey.isSpotLight,light.key.visible,light.key.position.toArray(),light.hemi.intensity,light.key.intensity]
  const initial=before()
  return {ctx,frames,capture:args=>captureGarmentDetail(ctx,inputSchema.parse({id,version:versionOf(ctx),...args}),options),
    restored(){assert.deepEqual(before(),initial);assert.deepEqual(renderer.size,[900,600,2])}}
}

test('sweep holds one projected shoulder tile through opposite light directions and supports exact recapture',async t=>{
  const {capture,frames,restored}=fixture(t)
  const shot=outputSchema.parse(await capture({area:'shoulder',lighting:'sweep'}))
  assert.equal(shot.width,1024)
  assert.equal(shot.height,1024)
  assert.ok(shot.roi.x>.5)
  assert.deepEqual(frames.map(f=>f.layer),[true,false,true,true])
  assert.deepEqual(frames.map(f=>f.key),[false,false,true,true])
  assert.ok(frames[2].position[0]<0&&frames[3].position[0]>0)
  for(const frame of frames){
    assert.deepEqual(frame.size,[1024,1024,1])
    assert.deepEqual(frame.projection,frames[0].projection)
  }
  restored()
  const repeat=await capture({roi:shot.roi,expectedCameraKey:shot.cameraKey})
  assert.equal(repeat.cameraKey,shot.cameraKey)
  await assert.rejects(capture({roi,expectedCameraKey:shot.cameraKey}),/Camera changed/)
  restored()
})

test('failed hidden layer draw, grazing draw, occluded crop and stale version fail closed and restore the stage',async t=>{
  const {capture,ctx,restored,frames}=fixture(t)
  for(const n of [2,3,4]){
    frames.length=0
    ctx.fail=n
    await assert.rejects(capture({roi,lighting:'sweep'}),/Draw failure/)
    restored()
  }
  ctx.fail=0
  ctx.occluded=true
  await assert.rejects(capture({roi}),/not discernible/)
  restored()
  await assert.rejects(capture({roi,version}),/changed/)
  ctx.view.spin=true
  await assert.rejects(capture({roi}),/spin/)
})
