import test from 'node:test'
import assert from 'node:assert/strict'
import {chestGaps,depthProbes,napeStrip,sideChest,torsoDepth} from '../../scripts/fit/body-depth.mjs'
import {measureSection} from '../../scripts/fit/sections.mjs'

// Synthetic walls with a medial recess, a flat abdomen and two projecting
// chest panels. Keep the atlas distinct from the deformable surface.
function fixture({lead=20,recess=3}={}){
  const vertices=[],triangles=[]
  const names=['thigh_l','upperarm_l','upperarm_r','neck_01']
  const joints=[.08,1,0,.15,1.5,0,-.15,1.5,0,0,1.56,0]
  const xs=[-.14,-.075,-.03,0,.03,.075,.14],ys=[1,1.28,1.31,1.7]
  for(const front of [true,false])for(const y of ys)for(const x of xs){
    const i=vertices.length/3
    const chest=(lead-(x===0?10:0))/1000,groove=x===0?recess/1000:0
    vertices.push(x,y,front?.1+(y>1.3?chest:0):-.1+groove)
    if(x!==xs[0]&&y!==ys[0]){
      const prev=i-xs.length
      triangles.push(prev-1,prev,i,i,i-1,prev-1)
    }
  }
  return {body:{jointNames:names,triangles,anchor:vertices.slice(),vertexCount:vertices.length/3},
    model:{restPositions:vertices,positions:vertices,restJoints:joints,joints}}
}
const near=(v,target)=>assert.ok(Math.abs(v-target)<1e-6,v+' vs '+target)

test('chest lead separates paired volume from midline and measures signed back relief',()=>{
  const {body,model}=fixture({lead:-40,recess:3})
  const snapshot=structuredClone(model)
  const result=torsoDepth(body,model)
  near(result.chestLeadMm,-40)
  near(result.midlineLeadMm,-50)
  near(result.bladeRecessMm,3)
  near(result.lumbarRecessMm,3)
  for(const {strip} of result.back){
    near(strip.rangeMm,3)
    near(strip.sideDifferenceMm,0)
  }
  assert.deepEqual(model,snapshot)
  assert.equal(sideChest(body,model,[]),null)
})

test('missing front surface does not measure the far wall as a successful profile',()=>{
  const {body,model}=fixture()
  body.triangles=body.triangles.slice(body.triangles.length/2)
  const report=torsoDepth(body,model)
  assert.equal(report.chestLeadMm,null)
  near(report.bladeRecessMm,3)
  body.jointNames=[]
  assert.equal(torsoDepth(body,model),null)
  assert.equal(napeStrip(body,model),null)
})

test('posed nape uses replacement surface and its own triangle list',()=>{
  const {body,model}=fixture()
  const positions=model.positions.slice()
  for(let i=0;i<positions.length;i+=3){
    if(positions[i+2]<0)positions[i+2]+=.45*(positions[i+1]-1.5)
  }
  const alternate=Object.assign(()=>({positions}),{triangles:body.triangles})
  const native=napeStrip(body,model)
  const section=napeStrip({...body,triangles:[]},model,alternate)
  near(native[0][1],97)
  near(section[0][1],124)
  near(measureSection({pointsMm:section}).current.turn.deg,0)
  assert.equal(napeStrip({...body,triangles:[]},model),null)
})

test('bounded independent body probes report actual changes and restore on success or failure',()=>{
  const {body,model}=fixture()
  const detail={proportions:{ribZ:40},breasts:{left:{projection:19},right:{projection:5}}}
  const seen=[]
  let redraws=0
  const ctx={body,model,snapshot:()=>({detail}),draw(){redraws++},fitIdentity(follow,s){
    seen.push(s.detail)
    return fixture({lead:20+(s.detail.proportions.ribZ-40)}).model
  }}
  const after=torsoDepth(body,model)
  const probes=depthProbes(ctx,[{angle:'Front',scoreShared:()=>.99}],after)
  assert.equal(probes.length,8)
  assert.equal(probes[0].delta,-5)
  near(probes[0].chestLeadDeltaMm,-5)
  assert.equal(probes[0].overlap[0].full,.99)
  const paired=seen[probes.findIndex(p=>p.id==='projection')]
  assert.deepEqual(paired.breasts,{left:{projection:14},right:{projection:0}})
  assert.equal(detail.breasts.left.projection,19)
  assert.equal(seen[1].proportions.ribZ,40)
  assert.equal(redraws,1)
  ctx.fitIdentity=()=>{throw Error('test probe stopped')}
  assert.throws(()=>depthProbes(ctx,[],after),/probe stopped/)
  assert.equal(redraws,2)
})

test('side gaps pair original stations despite occlusion, missing spans and new rows',()=>{
  const edge=(station,gap,sign=1)=>({region:'Chest',axis:{station},sign,gap})
  const baseline=chestGaps([edge(19,20),edge(20,null),edge(21,-3),edge(23,5)],1)
  const candidate=chestGaps([edge(19,null),edge(20,0),edge(21,4),edge(22,0),edge(23,-6),edge(23,50,-1)],1,baseline)
  assert.equal(candidate.n,4)
  assert.ok(candidate.meanAbsMm<baseline.meanAbsMm)
  assert.deepEqual(candidate.paired,{n:2,stations:[21,23],baselineMaeMm:4,probeMaeMm:5,deltaMaeMm:1})
  const unseen=chestGaps([edge(22,0)],1,baseline)
  assert.deepEqual(unseen.paired,{n:0,stations:[],baselineMaeMm:null,probeMaeMm:null,deltaMaeMm:null})
  assert.throws(()=>chestGaps([edge(undefined,2)],1),/station/)
})
