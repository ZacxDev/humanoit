import test from 'node:test'
import assert from 'node:assert/strict'
import {register} from 'node:module'
import {Vector3} from 'three'

register('./fixtures/vite-url-loader.mjs',import.meta.url)
register('./fixtures/stub-detect-loader.mjs',import.meta.url)
const {captureCandidates}=await import('../../scripts/qa/match-eval/mouth-capture.js')

for(const loaded of [true,false])test('capture restores the committed pose with a '+(loaded?'loaded':'missing')+' custom wig',async t=>{
  const g={createImageData:()=>({})}
  const previous=globalThis.document
  globalThis.document={createElement:()=>({getContext:()=>g})}
  t.after(()=>{if(previous)globalThis.document=previous;else delete globalThis.document})

  const groom={cut:'custom'},studio={asset:loaded?{}:null}
  const committed={head:{},look:{hair:'studio',groom,showHair:true}}
  const state={head:{},look:{hair:'none'}}
  let lastGroom=groom,restored=false
  const figure={studio,group:{position:new Vector3()},update(model,look){
    // Mirror hair-studio.update: removing the groom drops its attached asset.
    if(lastGroom&&!look.groom)studio.asset=null
    lastGroom=look.groom
    const fitting=look.hair==='studio'&&look.showHair!==false&&look.groom?.cut==='custom'
    if(fitting&&!studio.asset)throw Error('Reopen the project file containing this wig.')
    if(model.committed){
      restored=true
      assert.equal(fitting,loaded)
    }else assert.equal(fitting,false)
  }}
  const renderer={getRenderTarget:()=>null,setRenderTarget(){},clear(){},render(){throw Error('probe interrupted')}}
  const ctx={s:committed,stage:{figure,renderer},body:{jointNames:['head']},
    fitIdentity:(_,s)=>({joints:[0,1.6,0],committed:s===committed})}
  const points=[]
  for(const [i,x] of [[61,-.3],[291,.3],[33,-.5],[263,.5]])points[i]={x,y:0}
  const before=structuredClone({committed,state})
  // The finally block must restore the model without masking probe errors.
  await assert.rejects(captureCandidates(ctx,{state,tried:[{name:'baseline'}]},points),/probe interrupted/)
  assert.equal(restored,true)
  assert.equal(!!studio.asset,loaded)
  assert.deepEqual({committed,state},before)
})
