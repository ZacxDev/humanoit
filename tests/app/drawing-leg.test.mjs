import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {cameraForReference} from '../../src/app/reference-camera.js'
import {cameraDefaults} from '../../src/app/reference-data.js'
import {estimateShinYaw,shinTrace} from '../../src/app/auto-align/drawing-leg.js'

// Project two planar leg profiles with the board camera. Draw both ink
// boundaries of the nearer leg and only the exposed edge of the farther.
function example(angle,n=1000,perspective=true){
  const w=Math.round(n*.65),h=n,stature=1.8,scale=n/2
  const placement={x:-.045,y:-.08,height:2}
  const camera={...cameraDefaults,frame:2*w/h,pivot:.9,pitch:perspective?4:0,
    ortho:!perspective,focal:125,yaw:.9,size:99.5}
  const offset={x:0,y:0,z:0},origin={x:0,y:0}
  const lens=cameraForReference()('Side',{...camera,yaw:angle},w,h,scale,
    w/2-placement.x*scale,h+placement.y*scale)
  const g=new Uint8Array(w*h).fill(220),rows=Array.from({length:h},()=>[])
  const positions=[],triangles=[]
  const profiles=[]
  for(const side of [1,-1]){
    const i=positions.length/3
    const p=[]
    for(const z of [.055,-.055])for(const y of [0,.9]){
      const x=side*(.103-.018*y)
      positions.push(x,y,z)
      const q=new Vector3(x,y,z).project(lens)
      p.push({x:(q.x+1)*w/2,y:(1-q.y)*h/2})
    }
    triangles.push(i,i+2,i+1,i+2,i+3,i+1)
    profiles.push(p)
  }
  for(let j=0;j<h;j++){
    const edge=(a,b)=>Math.round(a.x+(b.x-a.x)*(j+.5-a.y)/(b.y-a.y))
    const [[nearLo,nearHi],[farLo,farHi]]=profiles.map(([a,b,c,d])=>[edge(a,b),edge(c,d)])
    const lo=Math.min(nearLo,farLo),hi=Math.max(nearHi,farHi)
    rows[j].push([lo,hi])
    g.fill(185,j*w+lo,j*w+hi)
    for(const x of [lo,nearLo,nearHi-1,hi-1])g[j*w+x]=70
  }
  const view={angle:'Side',side:true,mask:{rows},offset,placement,stature,camera,ink:{g,w,h,origin,stature}}
  return {view,body:{triangles,anchor:positions},model:{positions}}
}

test('a continuous near shin yields absolute side yaw in either direction, with and without perspective',()=>{
  for(const [angle,n,perspective] of [[-6.3,1000,true],[7.4,1200,true],[-5.7,800,false],[5,1000,false]]){
    const {view,model,body}=example(angle,n,perspective)
    const before=structuredClone(view.camera)
    const rows=shinTrace(view)
    assert.ok(rows.length>n*.24)
    assert.equal(rows[0].sign,-Math.sign(angle))
    const yaw=estimateShinYaw(view,model,body)
    assert.ok(Math.abs(yaw-angle)<.5,'expected '+angle+' got '+yaw)
    assert.deepEqual(view.camera,before)
  }
})

test('missing, weak, short, double and discontinuous outlines cannot move the camera',()=>{
  for(const kind of ['missing','weak','short','double','disjoint','empty','single']){
    const {view,model,body}=example(-6)
    const {g,w,h}=view.ink
    for(let j=0;j<h;j++){
      const [[lo,hi]]=view.mask.rows[j]
      if(kind==='missing'||kind==='short'&&j<h*.83)g.fill(185,j*w+lo+1,j*w+hi-1)
      if(kind==='weak')g.fill(150,j*w+lo+1,j*w+hi-1)
      if(kind==='double')g[j*w+hi-11]=70
      if(kind==='disjoint')view.mask.rows[j]=[[lo,lo+5],[lo+8,hi]]
    }
    if(kind==='empty')delete view.ink
    if(kind==='single')body.anchor=body.anchor.map(Math.abs)
    assert.equal(estimateShinYaw(view,model,body),undefined,kind)
  }
  assert.equal(estimateShinYaw({side:false}),undefined)
})
