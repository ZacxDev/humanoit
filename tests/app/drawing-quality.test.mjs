import {test} from 'node:test'
import assert from 'node:assert/strict'
import {drawingQuality,preservesQuality} from '../../src/app/auto-align/drawing-quality.js'

test('quality snapshots the shared model and its region scores before a camera or rig update',()=>{
  const regions=[.95,.93,.94,.97,.98,.92]
  const model={}
  const views=[{angle:'Front',scoreShared(m,detail){
    assert.equal(m,model)
    assert.equal(detail,true)
    return {score:.96,regions}
  },score(){assert.fail('used an observation pose')}},{angle:'Side',score:()=>.64}]
  const result=drawingQuality({},views,model)
  regions[0]=0
  assert.deepEqual(result,[
    {angle:'Front',full:.96,bands:[.95,.93,.94,.97,.98,.92],hand:null},
    {angle:'Side',full:.64,bands:[],hand:null}
  ])
})

test('a better overall score cannot pay for a worse existing fit or a missing crop',()=>{
  const good={angle:'Side',full:.96,bands:[.95,.96,.97,.98,.93,.94],
    arm:.91,upperArm:.95,forearm:.92,wrist:.91,palm:.94,hand:.87,fingers:.78}
  const safe=delta=>preservesQuality([good],[{...good,full:.99,...delta}])
  assert.ok(safe({hand:.865,fingers:.77,bands:good.bands.map(x=>x-.005)}))
  for(const key of ['arm','upperArm','forearm','wrist','palm','hand','fingers']){
    assert.equal(safe({[key]:good[key]-(key==='fingers' ? .011 : .006)}),false,key)
    assert.equal(safe({[key]:null}),false,key)
  }
  for(let i=0;i<good.bands.length;i++){
    assert.equal(safe({bands:good.bands.with(i,good.bands[i]-.006)}),false)
    assert.equal(safe({bands:good.bands.with(i,undefined)}),false)
  }
  assert.equal(safe({full:.95}),false)
  assert.equal(safe({hand:NaN}),false)
  assert.equal(preservesQuality([good],[]),false)
})

test('initial fitting accepts sparse or low-confidence observations and recognizes reordered views',()=>{
  const rough={angle:'Side',full:.69,bands:[null,.61,.78],hand:.48,fingers:.25}
  const good={angle:'Front',full:.96,bands:[.96,.93],hand:.88}
  assert.ok(preservesQuality([rough,good],[good,{angle:'Side',full:.87,bands:[.76,.58,.77]}]))
  assert.ok(preservesQuality([],[]))
  assert.ok(preservesQuality([{full:.63}],[{full:.84}]))
  assert.equal(preservesQuality([good],[{...good,hand:.87}]),false)
  assert.equal(preservesQuality([good],[{...good,hand:.87,leftHand:.87}]),false)
  const partial={...good,leftHand:.88}
  assert.ok(preservesQuality([partial],[{...partial,hand:.79,rightHand:.70}]))
  assert.equal(preservesQuality([partial],[{...partial,hand:.84,leftHand:.86,rightHand:.82}]),false)
})

// Rectangles with one skin weight per vertex. Distinct horizontal and
// depth directions, a nonzero origin and mirrored projections make a
// screen-side or double-offset error detectable without external assets.
function rig(angle){
  const w=512,h=512,step=.004,origin={x:.17,y:-.19},stature=2
  const side=angle==='Side',sign=angle==='Back'?-1:1
  const body={jointNames:['root','upperarm_l','upperarm_r','hand_l','hand_r'],
    parents:[-1,0,0,1,2],offsets:[0],jointIds:[],weights:[],triangles:[],vertexCount:0}
  const positions=[],joints=new Float32Array(15)
  const rows=Array.from({length:h},()=>[])
  const view={side,angle,origin,stature,mask:{w,h,rows},pixel:h,
    scoreShared:()=>({score:.99,regions:[.99,.99,.99,.99,.99,.99]}),
    placement:{x:origin.x,y:origin.y,height:h*step},
    pointFor:()=>(p,i)=>({x:origin.x+(side?p[3*i+2]:sign*p[3*i]),y:origin.y+p[3*i+1]}),
    cuts(t){
      const y=Math.floor(h-t*stature/step)
      return (rows[y]??[]).map(run=>run.map(x=>(x-w/2)*step))
    }}
  function box(owner,left,right,top,bottom){
    const k=body.vertexCount,d=owner===3?1:-1
    const u=d*sign
    if(!side)for(let y=top;y<bottom;y++)rows[y].push(u===1?[left,right]:[w-right,w-left])
    for(const y of [top,bottom])for(const x of [left,right]){
      const v=(x-256)*step
      positions.push(side ? .4 : v*d,(h-y)*step,side?v:0)
      body.jointIds.push(owner)
      body.offsets.push(body.weights.push(1))
      body.vertexCount++
    }
    for(const i of [0,2,1,2,3,1])body.triangles.push(k+i)
  }
  if(side){
    box(3,249,265,150,303)
    joints.set([.4,1.026,.004],9)
    const g=new Uint8Array(w*h).fill(255)
    for(let y=150;y<=302;y++)g[w*y+249]=g[w*y+264]=60
    for(let x=249;x<=264;x++)g[w*255+x]=g[w*302+x]=60
    for(let y=283;y<302;y++)for(const x of [253,257,261])g[w*y+x]=60
    view.ink={w,h,g,origin,stature}
  }else{
    for(const id of [3,4]){
      joints.set([id===3 ? .32 : -.32,1.024,0],3*id)
      box(id,333,345,224,258)
      box(id,325,345,258,273)
      box(id,334,345,273,303)
      box(id,325,330,273,284)
    }
    for(const row of rows)row.sort(([a],[b])=>a-b)
  }
  return {body,view,m:{positions,joints}}
}

test('a high-quality visible hand remains protected independently of its opposite in front and rear views',()=>{
  for(const angle of ['Front','Back']){
    const {body,view,m}=rig(angle)
    const before=drawingQuality(body,[view],m)
    for(const key of ['hand','leftHand','rightHand','leftFingers','rightFingers'])assert.equal(before[0][key],1,key)
    const changed=m.positions.map((v,i)=>i%3===0&&v>0?v+.008:v)
    const after=drawingQuality(body,[view],{...m,positions:changed})
    assert.equal(after[0].rightHand,1)
    assert.ok(after[0].leftHand<.9)
    assert.equal(preservesQuality(before,after),false)
    m.joints[9]=.75
    const lost=drawingQuality(body,[view],m)
    assert.equal(lost[0].leftHand,undefined)
    assert.equal(lost[0].hand,1)
    assert.equal(preservesQuality(before,lost),false)
  }
})

test('the hidden profile arm is scored from the ink and its loss cannot be hidden in the body silhouette',()=>{
  const {body,view,m}=rig('Side')
  const before=drawingQuality(body,[view],m)
  for(const key of ['arm','upperArm','forearm','wrist','hand','palm','fingers'])assert.ok(before[0][key]>.98,key)
  const positions=m.positions.map((v,i)=>i%3===2?v+.012:v)
  const after=drawingQuality(body,[view],{...m,positions})
  assert.equal(before[0].full,after[0].full)
  assert.ok(after[0].hand<.8)
  assert.equal(preservesQuality(before,after),false)
  const noInk=drawingQuality(body,[{...view,ink:null}],m)
  assert.equal(noInk[0].hand,null)
  assert.equal(preservesQuality(before,noInk),false)
})
