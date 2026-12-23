import test from 'node:test'
import assert from 'node:assert/strict'
import {register} from 'node:module'
import {Vector3,BufferGeometry,Float32BufferAttribute,Mesh} from 'three'
import {scene,parse} from './fixtures/mouth-scene.mjs'

register('./fixtures/vite-url-loader.mjs',import.meta.url)
register('./fixtures/stub-detect-loader.mjs',import.meta.url)
const {fitMouthState}=await import('../../src/app/auto-align/fit-iris.js')
const {mouthRecorder}=await import('../../scripts/qa/match-eval/mouth-capture.js')
const {buildDentition}=await import('../../src/head/dentition.js')

function fixture(t){
  const g={createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData(){},drawImage(){}}
  const previous=globalThis.document
  globalThis.document={createElement:()=>({getContext:()=>g,toDataURL:()=>''})}
  t.after(()=>{if(previous)globalThis.document=previous;else delete globalThis.document;delete globalThis.stubDetect})
  const {pixels,points}=scene([])
  const pt=(x,y)=>({x,y})
  Object.assign(points,{33:pt(-.3,.2),263:pt(.3,.2),133:pt(-.1,.2),362:pt(.1,.2),
    159:pt(-.2,.22),145:pt(-.2,.18),386:pt(.2,.22),374:pt(.2,.18)})
  let detections=0
  globalThis.stubDetect=async()=>({points,photo:pixels,index:detections++})
  const state={head:{expression:{smile:.4}},look:{hair:'none'}}
  const figure={group:{position:new Vector3()},update(m,look){
    assert.equal(look.hair,'none')
    this.last=m
  }}
  const renderer={getRenderTarget:()=>null,setRenderTarget(){},clear(){},render(){},readRenderTargetPixels(){}}
  // A later committed look must never be fitted during capture or cleanup.
  const ctx={get s(){throw Error('Accessed committed wig')},stage:{figure,renderer},body:{jointNames:['head']},
    fitIdentity:(_,s)=>({joints:[0,1.6,0],head:s.head})}
  const run=capture=>fitMouthState(ctx,state,{mouthLabel:{label:'upper',confidence:'high'},teethCols:0,grid:Array(27).fill('6'.repeat(60))},
    undefined,async()=>{},parse,capture)
  return {ctx,state,points,figure,run}
}

test('capture observes each original detection in order on one probe before width fitting',async t=>{
  const {run}=fixture(t)
  const seen=[]
  let first,finished=false
  const pick=await run({
    before(probe,r){
      first??=probe
      assert.equal(probe,first)
      seen.push(r.index)
    },
    async finish(probe,tried){
      assert.equal(probe,first)
      assert.equal(seen.length,tried.length)
      finished=true
    }
  })
  assert.deepEqual(seen,[0,1])
  assert.equal(finished,true)
  assert.deepEqual(pick,await run())
})

test('inline width capture restores the last search pose without accessing the committed wig',async t=>{
  const {run,ctx,state,points,figure}=fixture(t)
  const body=new BufferGeometry()
  body.setAttribute('position',new Float32BufferAttribute([0,1,0,.01,1,0,0,1.01,0],3))
  body.setAttribute('lipBand',new Float32BufferAttribute([1,-1,1,1,-1,1,1,-1,1],3))
  body.setIndex([0,1,2])
  figure.mesh=new Mesh(body)
  const dental=buildDentition(),g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(dental.positions,3))
  g.setIndex(Array.from(dental.indices))
  g.userData.dental=true
  const teeth=new Mesh(g)
  figure.group.getObjectByName=()=>teeth
  const recorder=mouthRecorder(ctx,state,parse,points)
  const pick=await run(recorder)
  const frames=recorder.result.frames
  assert.equal(frames.length,2*pick.tried.length)
  for(const [i,row] of pick.tried.entries()){
    assert.equal(frames[i].stage,'before')
    assert.deepEqual(frames[i].read,row.read)
    assert.notEqual(frames[i].read,row.read)
    assert.equal(frames[i+pick.tried.length].stage,'after')
  }
  assert.deepEqual(figure.last.head.expression,pick.tried.at(-1).expression)
  assert.equal(figure.last.head.values,undefined)
  const broken=mouthRecorder(ctx,state,parse,points)
  const finish=broken.finish.bind(broken)
  broken.finish=(probe,tried)=>finish({...probe,read:async()=>{throw Error('probe interrupted')}},tried)
  await assert.rejects(run(broken),/probe interrupted/)
  assert.deepEqual(figure.last.head.expression,pick.tried.at(-1).expression)
  assert.equal(figure.last.head.values,undefined)
})
