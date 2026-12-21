import assert from 'node:assert/strict'
import test from 'node:test'
import {scanDistance} from '../../src/conform/scan-error.js'
import {commands} from '../../src/automation/fit-protocol.js'

const fit=new Float32Array([0,0,0, 1,0,0, 0,1,0])
const indices=new Uint32Array([0,1,2])

test('scan coverage exposes a missing surface even when every fit vertex touches the scan',()=>{
  // The scan has a second triangle 3 cm above the fit and one unused OBJ point.
  const target={variant:'combined',triangles:new Uint32Array([0,1,2,4,5,6]),
    positionsCm:new Float32Array([...fit, 0,0,100, 0,0,3, 1,0,3, 0,1,3])}
  const q=scanDistance(fit,target,indices)
  assert.equal(q.rms,0)
  assert.equal(q.mm.length,3)
  assert.equal(q.worstScanIndex,4)
  assert.deepEqual(q.reverseGaps,{rmsMm:Math.sqrt(450),p95Mm:30,maxMm:30,over5mm:3,samples:6})
  const {outputSchema}=commands.humanoit_fit_mesh
  const report={fitId:crypto.randomUUID(),axis:'y',units:'cm',heightCm:180,faceFitted:false,
    initialRmsMm:1,fittedRmsMm:0,finalRmsMm:0,gaps:{rmsMm:0,p95Mm:0,maxMm:0,over5mm:0,samples:3}}
  assert.deepEqual(outputSchema.parse(report),report)
  assert.deepEqual(outputSchema.parse({...report,reverseGaps:q.reverseGaps}).reverseGaps,q.reverseGaps)
  for(const extra of [{samples:8193},{p95Mm:-1},{stray:true}]){
    assert.equal(outputSchema.safeParse({...report,reverseGaps:{...q.reverseGaps,...extra}}).success,false)
  }
})

test('scan coverage samples across the working mesh deterministically and hits triangle interiors',()=>{
  // The first half lies inside the fit. A prefix sample would miss the second half.
  const n=18000,positionsCm=new Float32Array(n*3)
  for(let i=0;i<n;i+=3){
    const z=i<n/2?0:2
    positionsCm.set([.1,.1,z, .4,.1,z, .1,.4,z],i*3)
  }
  const target={variant:'combined',positionsCm,triangles:Uint32Array.from({length:n},(_,i)=>i)}
  const {reverseGaps}=scanDistance(fit,target,indices)
  assert.equal(reverseGaps.samples,8192)
  assert.equal(reverseGaps.over5mm,4096)
  assert.equal(reverseGaps.maxMm,20)
  assert.deepEqual(scanDistance(fit,target,indices).reverseGaps,reverseGaps)
})

test('headless scans keep the original body-only sample range and omit reverse checks',()=>{
  const positionsCm=new Float32Array(24049*3+9)
  positionsCm.set(fit,24049*3)
  const q=scanDistance(positionsCm,{variant:'body',positionsCm:fit,triangles:indices},indices)
  assert.equal(q.count,3)
  assert.equal(q.first,24049)
  assert.equal(q.reverseGaps,undefined)
})
