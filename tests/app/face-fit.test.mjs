import {test} from 'node:test'
import assert from 'node:assert/strict'
import {profileEdges} from '../../src/app/auto-align/face-outline.js'
import {fitFace,portraitResidual} from '../../src/app/auto-align/fit-face.js'

function photo(sign,reverse,contrast=140){
  const width=240,height=320,ratio=width/height
  const data=new Uint8ClampedArray(width*height*4)
  const path=[9,8,168,6,197,195,5,4,1,2,164,0,13,17,200,199,175,152]
  const points=[]
  const edge=y=>72-Math.max(0,30-Math.abs(y-145)*.55)
  path.forEach((id,i)=>{
    const row=65+i*10
    points[id]={x:sign*(edge(row)+6-width/2)/height,y:.5-row/height,confidence:1}
  })
  for(let y=0;y<236;y++)for(let x=0;x<width;x++){
    const u=sign*(reverse?-1:1)>0?x:width-1-x
    if(x>=edge(y))data[4*(y*width+u)]=contrast
  }
  return {points,photo:{width,height,ratio,reverse,data}}
}
test('finds the visible bridge and tip outside the predicted points, in either profile and detection orientation',()=>{
  for(const sign of [1,-1])for(const reverse of [false,true]){
    const edges=profileEdges(photo(sign,reverse),sign===1?'Left':'Right')
    const nose=edges.filter(p=>p.region==='nose')
    assert(nose.length>=10)
    const tip=Math.min(...nose.map(p=>120+p.x*320*sign))
    assert(Math.abs(tip-42)<3)
    assert(edges.some(p=>p.region==='under'&&Math.abs(160-p.y*320-236)<2))
  }
  assert.deepEqual(profileEdges(photo(1,false,3),'Left'),[])
  assert.deepEqual(profileEdges(photo(1,false),'Right'),[])
})

function setup(target){
  const state={head:{},angles:{head:[3,2,0],spine_04:[2,0,5]}}
  const ctx={body:{triangles:[]},fitIdentity:(_,s)=>({head:{anchor:[]},pitch:s.angles.head[2]})}
  const xy=[[-.014,.08],[.02,.045],[.009,.016],[0,-.017],[-.02,-.06]]
  function rotate([x,y],degrees){
    const a=degrees*Math.PI/180
    return {x:x*Math.cos(a)-y*Math.sin(a),y:x*Math.sin(a)+y*Math.cos(a)}
  }
  const view={key:'left',angle:'Left',rotation:target,pixels:400,
    outline:{samples:[],measure:()=>[]},
    landmarks:m=>({rows:xy.map((p,id)=>({
      id,weight:1,photo:rotate(p,target),model:rotate(p,m.pitch)
    }))})}
  return {state,ctx,view}
}

test('recovers known pitch from upright profile, including after a photo-only fit',async()=>{
  for(const target of [6,-8]){
    const {state,ctx,view}=setup(target)
    const fit=await fitFace(ctx,state,[view],'face',()=>{})
    assert(Math.abs(fit.info.pitch-target)<.5)
    assert.equal(fit.placements[0][1].rotation,0)
    assert.deepEqual(fit.state.angles.head.slice(0,2),[3,2])
    assert.deepEqual(fit.state.angles.spine_04,state.angles.spine_04)
    assert.equal(state.angles.head[2],0)
    assert(fit.info.end<fit.info.start*.01)
    assert.equal(fit.info.changed,1)
  }
})

test('shape-only, front-only and missing profile edges leave posture alone',async()=>{
  const {state,ctx,view}=setup(7)
  for(const [scope,source] of [['shape',view],['face',{...view,angle:'Front'}],['face',{...view,outline:null}]]){
    const fit=await fitFace(ctx,state,[source],scope,()=>{})
    assert.deepEqual(fit.state.angles,state.angles)
    assert(Math.abs(fit.placements[0][1].rotation-7)<1e-5)
    assert.equal(fit.info.changed,0)
  }
})

test('outline region weights scale only the named regions of the outline residual',()=>{
  const rows=[[-.02,.03],[.02,.03],[0,-.03]].map(([x,y],id)=>({id,weight:1,photo:{x,y},model:{x,y}}))
  const regions=['brow','mouth','jaw','chin','nose']
  const outline={samples:regions.map(region=>({region})),measure:()=>regions.map(()=>2)}
  const view=w=>({angle:'Front',frame:.3,outline,regionWeights:w,landmarks:()=>({rows,point:()=>({})})})
  const tail=r=>r.residual.slice(-regions.length)
  const plain=tail(portraitResidual(view(null),{},[0,0,0]))
  const scaled=tail(portraitResidual(view({mouth:0,jaw:.5,chin:0}),{},[0,0,0]))
  assert.deepEqual(scaled.map((v,i)=>+(v/plain[i]).toFixed(6)),[1,0,.5,0,1])
})

test('per-sample outline weights take precedence over region weights',()=>{
  const rows=[[-.02,.03],[.02,.03],[0,-.03]].map(([x,y],id)=>({id,weight:1,photo:{x,y},model:{x,y}}))
  const outline={samples:[{region:'jaw'},{region:'jaw'},{region:'jaw'}],measure:()=>[2,2,2]}
  const view=(regionWeights,sampleWeights)=>({angle:'Front',frame:.3,outline,regionWeights,sampleWeights,landmarks:()=>({rows,point:()=>({})})})
  const tail=r=>r.residual.slice(-3)
  const plain=tail(portraitResidual(view(null,null),{},[0,0,0]))
  const w=tail(portraitResidual(view({jaw:0},[1,.5,0]),{},[0,0,0]))
  assert.deepEqual(w.map((v,i)=>+(v/plain[i]).toFixed(6)),[1,.5,0])
})
