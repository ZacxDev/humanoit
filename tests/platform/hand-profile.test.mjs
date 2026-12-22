import test from 'node:test'
import assert from 'node:assert/strict'
import {handProfiles} from '../../scripts/fit/hand-profile.mjs'

function frame(sample){
  const width=100,height=80,data=new Uint8ClampedArray(width*height*4)
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)
    data.set(sample(x+.5,y+.5)??[0,0,0,0],(y*width+x)*4)
  return {width,height,data}
}
const options={mask:'alpha',fingers:{index:[[24,20],[24,60],10]}}
const finger=(warmth,mask=()=>true)=>frame((x,y)=>Math.abs(x-24)<10&&mask(x,y)?
  [110+Math.sign(x-24)*warmth,100,90,255]:null)

test('a local fill reversal survives equal means, reversed finger direction and a third trial',()=>{
  const images=[finger(8),finger(-8),finger(6)]
  for(const ends of [[[24,20],[24,60]],[[24,60],[24,20]]]){
    const {summary,fingers:{index}}=handProfiles({images,options:{mask:'alpha',fingers:{index:[...ends,10]}}})
    assert.equal(index.axis,'right minus left')
    assert.equal(index.reference.skin.redGreen,16)
    assert.equal(index.before.skinDelta.redGreen,-32)
    assert.equal(index.before.skinDelta.meanLuma,0)
    assert.deepEqual(summary.before.reversedRedGreen,['index'])
    assert.deepEqual(summary.after.reversedRedGreen,[])
    assert.equal(summary.after.meanAbsGradientError,4)
  }
})

test('horizontal digits read top to bottom and distinguish weak gradients from a reversal',()=>{
  const flat=frame((x,y)=>[101,100,100,255])
  const vertical=frame((x,y)=>[101+Math.sign(y-30)*10,100,100,255])
  const {summary,fingers:{index}}=handProfiles({images:[vertical,flat],options:{
    mask:'light',threshold:80,fingers:{index:[[70,30],[20,30]]}
  }})
  assert.equal(index.axis,'bottom minus top')
  assert.equal(index.reference.skin.redGreen,20)
  assert.deepEqual(summary.before.uncertainRedGreen,['index'])
  assert.deepEqual(summary.before.reversedRedGreen,[])
  assert.equal(summary.before.widths,0)
})

test('offset and opposing width errors remain visible for distinct fingers',()=>{
  const make=offset=>frame((x,y)=>{
    const side=x<50?1:-1
    const radius=Math.abs(y-20)<4?10+side*offset:10
    return Math.abs(x-(50-26*side+offset))<radius?[20,20,20,255]:[250,250,250,255]
  })
  const {summary,fingers:{index,middle}}=handProfiles({images:[make(0),make(2)],options:{
    mask:'dark',threshold:135,fingers:{...options.fingers,middle:[[76,20],[76,60],10]}
  }})
  assert.equal(index.before.pipDriftPx,2)
  assert.equal(index.before.pip.widthPx,24)
  assert.equal(index.before.shaft.widthPx,20)
  assert.equal(Math.round(index.before.ratioErrorPp),20)
  assert.equal(Math.round(middle.before.ratioErrorPp),-20)
  assert.equal(Math.round(summary.before.meanAbsRatioErrorPp),20)
  assert.equal(summary.before.widths,2)
})

test('one missing flank removes paired pixels for every render, clipped sections stay unreported',()=>{
  const half=finger(8,x=>x>=24),a=finger(10)
  const {summary,fingers:{index}}=handProfiles({images:[a,a,half],options})
  assert.equal(index.pairs,0)
  assert.equal(index.before.skin,null)
  assert.equal(summary.before.meanAbsGradientError,null)
  const cropped=frame((x,y)=>x<15?[100,100,100,255]:null)
  const result=handProfiles({images:[a,cropped],options:{mask:'alpha',fingers:{tip:[[8,20],[8,60],10]}}})
  assert.equal(result.fingers.tip.before.pip,null)
  assert.equal(result.summary.before.widths,0)
})

test('validate matched dimensions, mask, radius and marks',()=>{
  const a=finger(4),images=[a,a]
  assert.throws(()=>handProfiles({images:[a,{...a,width:99}],options}),/identical/)
  for(const bad of [undefined,{...options,mask:'blue'},{...options,x:6},{...options,threshold:0},
    {mask:'alpha',fingers:{}},...[[[1,2],[2,3]],[[10,30],[40,0],-1],[[1,4],[101,70]],[[5,5],[60,40],null]]
      .map(marks=>({mask:'alpha',fingers:{digit:marks}}))])
    assert.throws(()=>handProfiles({images,options:bad}))
})

test('alpha sections resolve partial coverage and respect fully opaque threshold',()=>{
  const block=a=>frame((x,y)=>[90,90,90,Math.abs(x-24)<10?255:Math.abs(x-24)<11?a:0])
  const images=[block(0),block(120)]
  const {fingers:{index}}=handProfiles({images,options})
  assert.equal(index.reference.pip.widthPx,20)
  assert.ok(index.before.pip.widthPx>20.8&&index.before.pip.widthPx<21)
  const result=handProfiles({images,options:{...options,threshold:255}})
  assert.equal(result.summary.before.widths,1)
})

test('alpha comparison requires below-threshold background in every image',()=>{
  const ramp=sign=>frame(x=>[120+sign*x,100,80,255])
  const valid=finger(8),opaque=ramp(1)
  const partial=frame(x=>[100,100,100,x<10?128:255])
  for(const images of [[opaque,ramp(-1)],[opaque,valid],[valid,opaque],[valid,valid,opaque],[valid,partial]])
    assert.throws(()=>handProfiles({images,options}),/alpha.*threshold/i)
  assert.doesNotThrow(()=>handProfiles({images:[valid,partial],options:{...options,threshold:129}}))
})
