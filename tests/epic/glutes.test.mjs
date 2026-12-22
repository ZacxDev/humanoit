import test from 'node:test'
import assert from 'node:assert/strict'
import {rig} from '../../scripts/qa/shape.mjs'
import {project,calculate} from '../../src/app/models.js'
import {stateFor} from '../../src/app/runtime.js'
import {applyPetiteFit} from '../../src/survey/petite-fit.js'
import petiteRaw from '../../src/survey/petite.raw.json' with {type:'json'}
import {normalizeProject,bundle,readProject} from '../../src/app/storage.js'
import {gluteControls} from '../../src/epic/glutes.js'
import {softBodyMotion} from '../../src/epic/soft-body.js'
import {loadClip} from '../../src/motion/clip.js'
import {animateIdentity} from '../../src/motion/frame.js'
import {exportBodyDNA,importBodyDNA} from '../../src/dna/index.js'

const b=await rig(),a=b.anchor
const preset=()=>stateFor('asian','epic')

test('Petite preserves its default fit through project and DNA export',async()=>{
  const s=preset(),base=project('asian')
  assert.ok(s.detail.glutes.physics&&s.detail.breasts.physics&&s.look.tailored)
  assert.equal(s.custom,true)
  for(const side of ['left','right']){
    const {projection,roundness,upper,lower}=s.detail.glutes[side]
    assert.deepEqual([projection,roundness,upper,lower],[5.5,71,-30,-21])
  }
  assert.equal(s.detail.survey.napeSlope,12.5)
  assert.equal(s.detail.survey.trapezius,11.6)
  // Keep the authored coefficients exactly, without imposing the original
  // nine constraints on subsequent edits.
  const targets={1:85.97,4:62.7,6:75.49,7:90.19,8:72.73,11:49.67,13:31.21,16:21.47,25:22.73}
  const pinned=normalizeProject({...s,sourceRaw:null,targets})
  assert.deepEqual(pinned.targets,targets)
  assert.deepEqual(s.targets,{})
  assert.deepEqual(s.sourceRaw,petiteRaw)
  assert.equal(s.ranges.showMeasurements,false)
  assert.deepEqual(normalizeProject(base).detail,{})
  const reopened=await readProject(await bundle(s))
  assert.deepEqual(reopened,s)
  // Isolate the tissue pass from the new base measurements and neck sculpt.
  const {breasts,glutes,...detail}=s.detail
  const original=calculate(b,{...s,detail}),m=calculate(b,s)
  assert.deepEqual(m.raw,Float32Array.from(petiteRaw))
  const fitted=calculate(b,pinned)
  // Re-solving the design can round differently. Check coordinates within
  // one micrometre, and require the saved project to reproduce them exactly.
  for(const [key,tolerance] of [['raw',1e-5],['restPositions',1e-6],['restJoints',1e-6],['creatorValues',.0001],['values',.0001]]){
    assert.equal(m[key].length,fitted[key].length)
    const error=m[key].reduce((max,v,i)=>Math.max(max,Math.abs(v-fitted[key][i])),0)
    assert.ok(error<tolerance,`${key} refit error ${error}`)
  }
  const restored=calculate(b,reopened)
  for(const key of ['raw','restPositions','restJoints'])assert.deepEqual(restored[key],m[key])
  assert.deepEqual(original.raw,m.raw)
  assert.deepEqual(original.restJoints,m.restJoints)
  assert.equal(original.values[2],m.values[2])
  const dna=await exportBodyDNA(b,m,{state:s,variant:'body'})
  const file=await importBodyDNA(b,dna)
  const loaded=calculate({...b,evaluate:file.evaluate},normalizeProject(file.state))
  assert.deepEqual(file.state.detail,s.detail)
  assert.equal(softBodyMotion(b,loaded.rest).stats().length,4)
  for(let i=0;i<a.length;i++)assert.ok(Math.abs(loaded.restPositions[i]-m.restPositions[i])<2e-6)
})

test('Applying the fit to an old draft preserves edited regions, pins and custom posture',()=>{
  const s=project('asian')
  s.pose='asianReference'
  const upgraded=applyPetiteFit(structuredClone(s))
  assert.equal(upgraded.pose,'asianFitted')
  assert.deepEqual(upgraded.targets,{})
  assert.deepEqual(upgraded.detail,{breasts:preset().detail.breasts,glutes:preset().detail.glutes})
  s.name='Existing draft'
  s.detail.breasts={left:{lift:12},physics:false}
  s.look.tailored=false
  s.angles={thigh_l:[0,2,0]}
  s.targets={4:65}
  const expected=structuredClone(s)
  expected.detail.glutes=preset().detail.glutes
  assert.deepEqual(applyPetiteFit(s),expected)
  assert.deepEqual(applyPetiteFit(s),expected)
})

test('Each left control affects only the selected side with simulation off',()=>{
  const s=project('asian'),base=calculate(b,s).restPositions
  for(const c of gluteControls){
    s.detail.glutes={left:{[c.id]:c.max},physics:false}
    const p=calculate(b,s).restPositions
    let changed=0
    for(let i=0;i<p.length;i+=3){
      if(p[i]===base[i]&&p[i+1]===base[i+1]&&p[i+2]===base[i+2])continue
      assert.ok(a[i]>0&&a[i+1]>.45&&a[i+1]<1.07,c.id)
      changed++
    }
    assert.ok(changed>30,c.id)
  }
  delete s.detail.glutes
  assert.deepEqual(calculate(b,s).restPositions,base)
})


test('A pelvis step produces independent damped hip motion, and support reduces equilibrium sag',()=>{
  const s=project('asian')
  s.pose='a'
  const k=3*b.jointNames.indexOf('pelvis')
  const y=3*46101+1
  const level=support=>{
    s.detail.glutes={physics:{support}}
    return calculate(b,s).restPositions[y]
  }
  assert.ok(level(95)>level(0))
  const m=calculate(b,s),player=softBodyMotion(b,m.rest)
  const positions=m.positions.slice(),joints=m.joints.slice()
  const offsets=[]
  for(let i=0;i<=60;i++){
    positions.set(m.positions);joints[k+1]=m.joints[k+1]+(i ? .012 : 0)
    player.apply({positions,joints,rotations:m.rotations},i/60)
    offsets.push(positions[y]-m.positions[y])
  }
  assert.ok(offsets[1]<-.001)
  assert.ok(Math.abs(offsets.at(-1))<.0005)
})

test('Both regions stay stable across Idle and reset on a seek',async t=>{
  const s=preset(),m=calculate(b,s)
  const clip=await loadClip('Idle')
  const player=animateIdentity(b,m,s,clip)
  let minJ=1,worst=0
  for(let frame=0;frame<clip.frames;frame++){
    player.pose(frame/clip.fps)
    const stats=player.physics.stats()
    assert.equal(stats.length,4)
    for(const cell of stats){
      worst=Math.max(worst,Math.abs(cell.volumeRatio-1))
      minJ=Math.min(minJ,cell.minJ)
    }
  }
  t.diagnostic(JSON.stringify({frames:clip.frames,minJ,worst}))
  assert.ok(minJ>.45&&worst<.001)
  const cut=player.pose(14.5,true).positions.slice()
  assert.deepEqual(cut,animateIdentity(b,m,s,clip).pose(14.5).positions)
})
