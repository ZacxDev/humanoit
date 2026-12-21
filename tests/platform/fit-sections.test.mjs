import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {measureBackSection,measureSection} from '../../scripts/fit/sections.mjs'

const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-9,`${actual} vs ${expected}`)

test('a flat section loses relief despite matching endpoints',()=>{
  const {current,reference,delta}=measureSection({
    pointsMm:[[0,0],[1,0],[16,0]],referenceMm:[[0,0],[8,-6],[16,0]],depthAxis:1
  })
  assert.equal(current.turn.deg,0)
  assert.equal(current.maxStepMm,15)
  assert.deepEqual(reference.excursion,{mm:6,atMm:10,pointMm:[8,-6]})
  assert.deepEqual(reference.valley,{mm:3,atMm:10,pointMm:[8,-6]})
  assert.equal(delta.lengthMm,-4)
  assert.equal(delta.excursionMm,-6)
  assert.equal(delta.valleyMm,-3)
  close(delta.turnDeg,-2*Math.atan(6/8)*180/Math.PI)
})

test('a 3D bend has the same angle and position with uneven samples and duplicates',()=>{
  const {current,reference,delta}=measureSection({
    pointsMm:[[1,2,3],[1,2,10],[1,2,10],[1,3,10],[1,11,10]],
    referenceMm:[[1,2,3],[1,2,10],[1,11,10]]
  })
  assert.deepEqual(current.turn,{deg:90,atMm:7,pointMm:[1,2,10]})
  assert.deepEqual(reference.turn,current.turn)
  close(current.excursion.mm,63/Math.hypot(7,9))
  assert.equal(delta.turnDeg,0)
  assert.equal('valley' in current,false)
})

test('a full-length gauge interpolates the midpoint and retains a signed crest',()=>{
  const {current}=measureSection({pointsMm:[[0,0],[0,2],[8,2]],depthAxis:1})
  assert.deepEqual(current.turn.pointMm,[3,2])
  close(current.turn.deg,Math.atan2(2,3)*180/Math.PI)
  assert.equal(current.valley.mm,-1)
})

test('invalid or unmeasurable sections fail before reporting a score',()=>{
  const pointsMm=[[0,0],[4,0],[9,0]]
  assert.throws(()=>measureSection({pointsMm}),/spanMm/)
  assert.throws(()=>measureSection({pointsMm,spanMm:0}),/positive/)
  assert.throws(()=>measureSection({pointsMm,depthAxis:2}),/depthAxis/)
  assert.throws(()=>measureSection({pointsMm:[[0,0],[2,3],[0,0]]}),/distinct/)
  assert.throws(()=>measureSection({pointsMm:[[0,0],[2,NaN],[20,0]]}),/finite/)
  assert.throws(()=>measureSection({pointsMm,spanMm:5,referenceMm:[[0,0,0],[4,0,0],[10,0,0]]}),/dimensions/)
})

test('the CLI accepts private JSON on stdin and rejects malformed measurements',()=>{
  const path=fileURLToPath(new URL('../../scripts/fit/sections.mjs',import.meta.url))
  const run=input=>spawnSync(process.execPath,[path],{input:JSON.stringify(input),encoding:'utf8'})
  const input={pointsMm:[[0,0],[6,-2],[12,0]],depthAxis:1}
  const ok=run(input)
  assert.equal(ok.status,0,ok.stderr)
  assert.deepEqual(JSON.parse(ok.stdout),measureSection(input))
  const bad=run({...input,spanMm:50})
  assert.equal(bad.status,1)
  assert.match(bad.stderr,/spanMm/)
  assert.equal(bad.stdout,'')
})

// A folded sheet behind a flat anterior patch. The anchor is flat too.
test('the unposed posterior envelope uses outward depth in mm and rejects missed rays',()=>{
  const positions=[-.02,0,-.01, 0,0,-.005, .02,0,-.01,
                   -.02,1,-.01, 0,1,-.005, .02,1,-.01,
                   -.02,0,.01, .02,0,.01, 0,1,.01]
  const body={anchor:positions.map((v,i)=>i%3===2?0:v),triangles:[0,1,3,1,4,3,1,2,4,2,5,4,6,7,8]}
  const strip={body,positions,y:.25,xs:new Float64Array([-.01,0,.01])}
  const {current,pointsMm}=measureBackSection(strip)
  const expected=[-10,7.5,0,5,10,7.5]
  pointsMm.flat().forEach((v,i)=>close(v,expected[i]))
  close(current.excursion.mm,2.5)
  assert.ok(current.valley.mm>0)
  assert.equal(measureBackSection({...strip,referenceMm:pointsMm}).delta.turnDeg,0)
  assert.throws(()=>measureBackSection({...strip,xs:[-.01,0,.03]}),/Incomplete/)
  assert.throws(()=>measureBackSection({...strip,xs:[0,-.01,.01]}),/increasing/)
})
