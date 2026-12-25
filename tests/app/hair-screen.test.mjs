import test from 'node:test'
import assert from 'node:assert/strict'
import {hairStatus} from '../../scripts/qa/match-eval/hair-status.js'

const face={height:.12,band:'front',yaw:6,roll:-1}
const found={face:{photo:{height:1024},points:{33:{x:-.1,y:0},263:{x:.1,y:0},1:{x:.05,y:-.1}}},
  hair:{width:1600,height:1600}}
const fit={step:{face:true},applied:{}}
const hair=(path,draftError)=>({step:{region:'hair'},applied:{path,draftError}})
const run=(...steps)=>({steps,classified:{face,closeUp:true}})

test('only a fitted face with an attached draft qualifies',()=>{
  const ok=run(fit,hair('draft'))
  assert.equal(hairStatus(ok,found,{}).eligible,true)
  assert.equal(hairStatus(ok,found,null).eligible,false)
  assert.equal(hairStatus(run(hair('draft')),found,{}).eligible,false)
  const alt=hairStatus(run(fit,hair('library','scan failed')),found,{})
  assert.equal(alt.eligible,false)
  assert.equal(alt.faceFit,true)
  assert.equal(alt.baseline,'library')
  assert.match(alt.reason,/scan failed/)
  assert.equal(alt.scan.eyePx,160)
  assert.equal(alt.scan.tilt,0)
  assert.equal(alt.scan.roll,0)
  assert.ok(Math.abs(alt.scan.nose-.25)<1e-12)
})

test('an omitted hair step distinguishes crop recovery and a small full-frame detection',()=>{
  const skip={steps:[],classified:{face,closeUp:false}}
  const small=hairStatus(skip,found)
  assert.match(small.reason,/below 128 px/)
  assert.equal(small.facePx,122.88)
  assert.equal(small.scale,.12)
  const crop=hairStatus(skip,{face:{...found.face,crop:{}}})
  assert.match(crop.reason,/pose crop/)
  assert.equal(crop.facePx,null)
  assert.equal(hairStatus(undefined,undefined,null,'Decode failed').eligible,false)
})

test('screen and scanner use the same signed eye frame and levelled nose',async()=>{
  const {scanHair}=await import('../../src/app/match-image/hair-draft.js')
  const hair={width:400,height:400,data:new Uint8Array(400*400).fill(1)}
  const pixels={...hair,data:new Uint8Array(400*400*4)}
  for(const sign of [-1,1]){
    // 96 by 28 px eye line, 100 px span. Nose is 75 px below it.
    const points={33:{x:-.12,y:-sign*.035},263:{x:.12,y:sign*.035},1:{x:sign*.0525,y:-.18}}
    const read=()=>hairStatus(run(),{hair,face:{points}}).scan
    const frame=read()
    assert.ok(Math.abs(frame.nose)<1e-12)
    assert.ok(Math.abs(frame.eyePx-100)<1e-12)
    assert.ok(Math.abs(frame.roll-sign*16.2602047083)<1e-8)
    assert.doesNotThrow(()=>scanHair(hair,points,pixels))
    points[1]={x:0,y:-.2}
    assert.ok(Math.abs(read().nose-.224)<1e-12)
    assert.throws(()=>scanHair(hair,points,pixels),/upright frontal crop/)
  }
})
