import test from 'node:test'
import assert from 'node:assert/strict'
import {hairStatus} from '../../scripts/qa/match-eval/hair-status.js'

const face={height:.12,band:'front',yaw:6,roll:-1}
const found={face:{photo:{height:1024},points:{33:{x:-.1,y:0},263:{x:.1,y:0},1:{x:.05}}},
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
  assert.deepEqual(alt.scan,{eyePx:160,tilt:0,nose:.25})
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
