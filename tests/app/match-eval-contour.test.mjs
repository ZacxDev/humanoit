import test from 'node:test'
import assert from 'node:assert/strict'
import {contour,distance,evidence} from '../../scripts/qa/match-eval/contour.js'

test('contour stations, sagitta and lower height are invariant to rotation, reflection and scale',()=>{
  const rows={10:[0,10],33:[-2,4],263:[2,4],2:[0,0],234:[-5,2],454:[5,2],
    136:[-4,-2],365:[4,-2],148:[-2,-6],377:[2,-6],152:[0,-8]}
  const points=fn=>Object.fromEntries(Object.entries(rows).map(([k,[x,y]])=>[k,fn(x,y)]))
  const p=points((x,y)=>({x,y}))
  const expected={jaw35:82.5,jaw60:60,jaw80:40,chin:50,lower:800/18}
  assert.deepEqual(contour(p),expected)
  assert.deepEqual(contour(points((x,y)=>({x:-3*x-4*y+100,y:-4*x+3*y-27}))),expected)
  assert.equal(distance(expected,{...expected,chin:45}),1)
  p[148].confidence=0
  assert.equal(contour(p),null)
  assert.equal(distance(null,expected),null)
})

test('cutoff and replacement differ, and per-sample weights win over region fallback',()=>{
  const view={angle:'Front',mouth:0,marks:[],regionWeights:{jaw:0},sampleWeights:[1,0],
    outline:{samples:[{region:'jaw',x:1,y:2},{region:'jaw',x:0,y:-2}]}}
  const data={points:{93:{x:1,y:2,confidence:1},152:{x:0,y:-2,confidence:1},234:{confidence:1}},
    blendshapes:{mouthSmileLeft:.6,mouthSmileRight:.4}}
  const full=[{index:234,weight:.6},{index:152,weight:1}]
  const a=evidence(view,data,full)
  assert.equal(a.activation,.5)
  assert.deepEqual(a.marks.map(x=>x.reason),['outline replaces vertex','cutoff'])
  assert.equal(a.silent,.5)
  assert.equal(a.counts.outline.cheek.zero,0)
  assert.equal(a.counts.outline.chin.zero,1)
  view.sampleWeights=null
  assert.equal(evidence(view,data,full).outline[0].reason,'region fallback cutoff')
})

test('the public paired verdict requires both a movement signal and improvement beyond a second solve',async t=>{
  const {mkdtempSync,writeFileSync,readFileSync,rmSync}=await import('node:fs')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const {execFileSync}=await import('node:child_process')
  const dirs=[1,2].map(()=>mkdtempSync(join(tmpdir(),'contour-test-')))
  t.after(()=>dirs.forEach(dir=>rmSync(dir,{recursive:true,force:true})))
  const manifest=JSON.parse(readFileSync('tests/app/fixtures/match-eval-manifest.json')).images
  const vector=n=>({jaw35:n,jaw60:n,jaw80:n,chin:n,lower:n})
  const stage=n=>({mesh:vector(n),detector:vector(n),edgeMM:[n]})
  const row={mode:'study',sha:'test',renderer:'mock',unchanged:true,controls:{},labels:[],
    weights:{angle:'Front',smile:.6,silent:.5,outline:[{weight:0}]},photo:vector(1),identical:vector(2),
    stages:{first:stage(2),pullLift:stage(3),hidden:stage(2),visible:stage(2),control:stage(2),oracle:stage(1)}}
  const verdict=()=>{
    for(const dir of dirs)for(const {key} of manifest)writeFileSync(join(dir,key+'.json'),JSON.stringify(row))
    return execFileSync(process.execPath,['scripts/qa/match-eval/contour-summary.mjs',...dirs],{encoding:'utf8'}).trim().split('\n').at(-1)
  }
  assert.equal(verdict(),'PROCEED')
  row.stages.pullLift=stage(2)
  assert.equal(verdict(),'STOP')
  row.stages.pullLift=stage(3)
  row.stages.control=stage(1)
  assert.equal(verdict(),'STOP')
})
