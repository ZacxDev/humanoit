import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {propose} from '../../scripts/fit/propose.mjs'

const features={widthMm:{baseline:12,target:13,tolerance:.2},tipPx:{baseline:40,target:40,tolerance:1}}
const probe={id:'width',value:0,min:-20,max:20,step:1,trial:4,measured:{widthMm:12.8,tipPx:40.3}}
const run=(p,f=features)=>propose({features:f,probes:[{...probe,...p}]})
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} vs ${b}`)

test('one probe magnitude is the trust limit, with collateral damage reported by name',()=>{
  const result=run({})
  assert.deepEqual(result.changes,[{id:'width',expected:0,value:4}])
  assert.deepEqual(result.regressions,['tipPx'])
  assert.equal(result.residuals.widthMm.before,-1)
  close(result.residuals.widthMm.predicted,-.2)
  close(result.residuals.tipPx.predicted,.3)
  const guarded=run({}, {...features,tipPx:{...features.tipPx,tolerance:.01}})
  assert.deepEqual(guarded.changes,[])
})

test('coupled probes compensate, preserve off-grid inactive controls and respect descending trials',()=>{
  const data={features,probes:[
    {...probe,trial:-4,measured:{widthMm:13,tipPx:44}},
    {...probe,id:'tip',measured:{widthMm:12,tipPx:44}},
    {...probe,id:'other',value:1.3,measured:{widthMm:12,tipPx:40}}
  ]}
  const clone=structuredClone(data)
  const result=propose(data)
  assert.deepEqual(data,clone)
  assert.deepEqual(result.changes,[{id:'width',expected:0,value:-4},{id:'tip',expected:0,value:-4}])
  assert.deepEqual(result.noResponse,['other'])
  assert.deepEqual(result.oppositeDirection,['tip'])
  assert.deepEqual(result.regressions,[])
  close(result.residuals.tipPx.predicted,0)
})

test('round on the control grid inside asymmetric limits, re-evaluate actual snapped changes',()=>{
  const result=run({value:.15,min:-.2,step:.1,trial:.65,measured:{widthMm:11,tipPx:40}})
  assert.deepEqual(result.changes,[{id:'width',expected:.15,value:-.2}])
  close(result.residuals.widthMm.predicted,-.3)
  assert.deepEqual(run({value:20,trial:16,measured:{widthMm:11,tipPx:40}}).changes,[])
  const inactive=run({value:1.3,measured:{widthMm:12,tipPx:40}})
  assert.deepEqual(inactive.changes,[])
  assert.deepEqual(inactive.noResponse,['width'])
})

test('withhold a rounded coupled move that would worsen total normalized error',()=>{
  const result=propose({features:{...features,widthMm:{...features.widthMm,target:12.6}},probes:[
    {...probe,trial:1,measured:{widthMm:13,tipPx:50}},
    {...probe,id:'tip',trial:1,measured:{widthMm:12,tipPx:20}}
  ]})
  assert.deepEqual(result.changes,[])
  assert.deepEqual(result.regressions,[])
  assert.equal(result.residuals.tipPx.predicted,0)
})

test('invalid or mismatched inputs fail before proposing changes',()=>{
  for(const p of [{trial:0},{trial:21},{trial:2.5},{value:NaN},{step:0},{step:-1},{readOnly:true},{id:' '},
    {measured:{widthMm:12}},{measured:{widthMm:12,tipPixels:41}},{measured:{widthMm:13,tipPx:Infinity}}])
    assert.throws(()=>run(p))
  for(const tolerance of [0,-1,Number.MIN_VALUE])
    assert.throws(()=>run({}, {...features,tipPx:{...features.tipPx,tolerance}}))
  assert.throws(()=>propose({features,probes:[probe,probe]}),/Duplicate/)
  assert.throws(()=>propose({features:{},probes:[probe]}))
  assert.throws(()=>propose({features,probes:[]}))
})

test('CLI reads an isolated study on stdin and prints a single non-mutating proposal',()=>{
  const path=fileURLToPath(new URL('../../scripts/fit/propose.mjs',import.meta.url))
  const result=spawnSync(process.execPath,[path],{input:JSON.stringify({features,probes:[probe]}),encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
  assert.deepEqual(JSON.parse(result.stdout),run({}))
})
