import {test} from 'node:test'
import assert from 'node:assert/strict'
import {topology} from '../../src/math/mesh.js'
import {fairTorso} from '../../src/survey/fair.js'

// A planar patch with a transverse ridge in the fitted surface. Use
// distinct neutral coordinates to check where the relaxation is applied.
function ridge(x=0,y=1.415,z=-.09){
  const width=33,mid=width>>1
  const anchor=new Float32Array(width*width*3),triangles=[]
  for(let j=0;j<width;j++)for(let i=0;i<width;i++){
    const v=j*width+i
    anchor.set([x+(i-mid)*.005,y+(j-mid)*.005,z],v*3)
    if(i&&j)triangles.push(v-width-1,v-1,v,v-width-1,v,v-width)
  }
  const data={anchor,triangles,topology:topology(width*width,triangles)}
  const positions=anchor.slice(),center=(mid*width+mid)*3
  for(let i=-mid;i<=mid;i++)positions[center+i*3+2]-=.008
  const change=(...args)=>{
    const p=positions.slice()
    fairTorso(data,p,...args)
    return p[center+2]-positions[center+2]
  }
  return {data,positions,change}
}

test('posterior smoothing softens a ridge independently from the existing shoulder control',()=>{
  const {data,positions,change}=ridge()
  const initial=data.anchor.slice()
  assert.equal(change(0,0,1),0)
  const half=change(0,0,0,.5),full=change(0,0,0,1)
  assert.ok(half>0&&full>half&&full<.008)
  assert.equal(change(0,0,0,1),full)
  assert.deepEqual(data.anchor,initial)
  const original=positions.slice()
  fairTorso(data,positions,0,0,0)
  assert.deepEqual(positions,original)
})

test('the nape and both shoulder blades relax more than the lumbar centre line',()=>{
  const change=(x,y)=>ridge(x,y).change(0,0,0,1)
  const lower=change(0,1.1),upper=change(.075,1.41)
  assert.ok(lower>0&&upper>lower)
  assert.ok(change(0,1.5)>lower)
  assert.ok(Math.abs(upper-change(-.075,1.41))<1e-6)
})

test('the shoulder crest relaxes lightly and the rear waist stays separate from the abdomen',()=>{
  const change=(x,y,z)=>ridge(x,y,z).change(0,0,0,1)
  const crest=change(.185,1.41,-.01),waist=change(.114,1.12,-.075)
  assert.ok(crest>0&&waist>crest)
  assert.equal(change(.114,1.12,.075),0)
  assert.equal(change(.185,1.26,-.01),0)
})

test('back smoothing leaves the throat, arms, hips and skull alone',()=>{
  for(const coords of [[0,1.41,.065],[.249,1.42,-.09],[0,.91,-.09],[0,1.55,-.09]])
    assert.equal(ridge(...coords).change(0,0,0,1),0)
})
