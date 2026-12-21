import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createPattern,cutPanel,meshPattern,sampleEdge,edgeLength,validatePattern} from '../../src/clothing/pattern.js'
import {
  panelBounds,transformPanel,edgeParameter,setLength,seamLength,
  nextPanelId,dropPanel,reversedSeam
} from '../../src/clothing/draft-tools.js'

const close=(x,y,tol=1e-6)=>assert.ok(Math.abs(x-y)<tol,x+' ≈ '+y)

test('pattern bounds include the visible quadratic hem rather than its control point',()=>{
  const [p]=createPattern('skirt').panels
  const b=panelBounds(p)
  close(b.w,662);close(b.h,506)
  assert.ok(b.h+b.y<p.points[3].cy)
  const q=structuredClone(p)
  transformPanel(q,[],{x:b.x,y:b.y,sx:440/b.w,sy:625/b.h})
  const next=panelBounds(q)
  close(next.w,440);close(next.h,625);close(next.x,b.x);close(next.y,b.y)
})

test('picking, measuring a partial seam and typing an exact edge length share curve coordinates',()=>{
  const [p]=createPattern('skirt').panels
  for(const i of [0,1,3,5])for(const t of [0,.15,.42,.7,.999,1]){
    close(edgeParameter(p,i,sampleEdge(p,i,t)),t)
  }
  const start={...p.points[3]},before=edgeLength(p,3),old=sampleEdge(p,3,.6)
  setLength(p,3,720)
  close(edgeLength(p,3),720)
  close(sampleEdge(p,3,.6).x,start.x+(old.x-start.x)*720/before)
  close(sampleEdge(p,3,.6).y,start.y+(old.y-start.y)*720/before)
  close(seamLength(p,{edge:3,start:.25,end:.6}),edgeLength(p,3,.6,.25))
  assert.throws(()=>setLength(p,3,0))
})

test('cut pieces move on paper independently and keep their original placement and pins',()=>{
  const p=createPattern('skirt')
  const id=cutPanel(p,'front',{edge:0,t:.45},{edge:3,t:.6})
  const other=p.panels.find(panel=>panel.id===id),front=p.panels[0]
  const base=structuredClone(front.layout),corner={...other.points[0]}
  p.pins=[{panel:id,x:100,y:20},{panel:'front',x:200,y:20}]
  transformPanel(other,p.pins,{dx:400,dy:-100})
  assert.deepEqual(front.layout,base)
  close(other.points[0].x-other.layout.x,corner.x-base.x)
  close(other.points[0].y-other.layout.y,corner.y-base.y)
  assert.deepEqual(p.pins,[{panel:id,x:500,y:-80},{panel:'front',x:200,y:20}])
  assert.ok(validatePattern(p))
})

test('pins on the outline stay with the piece they hold after a cut',()=>{
  const held=p=>{
    const {pins:[i],positions}=meshPattern(p)
    return positions.slice(3*i,3*i+3)
  }
  const corners=[[215,30],[515,30],[515,350],[215,350]]
  const sides=[[290,30],[440,30],[515,110],[515,270],[440,350],[290,350],[215,270],[215,110]]
  const inside=[[290,110],[440,110],[440,270],[290,270]]
  for(const cut of [[{edge:0,t:.5},{edge:2,t:.5}],[{edge:1,t:.5},{edge:3,t:.5}]])for(const [x,y] of [...corners,...sides,...inside]){
    const p=createPattern('custom')
    p.panels[0].points[0].pin=false
    p.pins=[{panel:'front',x,y}]
    const before=held(p)
    cutPanel(p,'front',...cut)
    const b=panelBounds(p.panels.find(panel=>panel.id===p.pins[0].panel))
    assert.ok(x>=b.x&&x<=b.x+b.w&&y>=b.y&&y<=b.y+b.h,'pin '+x+', '+y+' moved to '+p.pins[0].panel)
    // Side pins snap to the nearest stitch, which a cut can respace.
    if(!sides.some(q=>q[0]===x&&q[1]===y))assert.deepEqual(held(p),before)
  }
})

test('sewing direction considers shared anatomical coordinates independently of layout',()=>{
  const [front,back]=createPattern('skirt').panels
  transformPanel(back,[],{dx:700,dy:-2000})
  assert.equal(reversedSeam(front,2,back,2),false)
  assert.equal(reversedSeam(front,2,back,4),true)
})

test('removing a panel prunes seams and pins, preserving the last piece',()=>{
  const p=createPattern('skirt')
  p.pins=[{panel:'front',x:350,y:250},{panel:'back',x:1150,y:120}]
  dropPanel(p,'back')
  assert.equal(p.panels.length,1)
  assert.deepEqual(p.seams,[])
  assert.deepEqual(p.pins,[{panel:'front',x:350,y:250}])
  assert.ok(validatePattern(p))
  assert.throws(()=>dropPanel(p,'front'))
  p.panels[0].id='panel-1'
  assert.equal(nextPanelId(p),'panel-2')
})
