import test from 'node:test'
import assert from 'node:assert/strict'
import {comparePixels,validateStudy} from '../../scripts/fit/compare.mjs'

function image(width,height,pixel){
  const data=new Uint8ClampedArray(width*height*4)
  for(let i=0;i<width*height;i++)data.set(pixel(i%width,Math.floor(i/width)),i*4)
  return {data,width,height}
}

test('opposite gradients survive matching averages, with render minus reference sign',()=>{
  const ramp=sign=>image(6,3,(x,y)=>[90+sign*(y-1)*10,70,50+10*x,255])
  const {regions:{finger}}=comparePixels({images:[ramp(1),ramp(-1)],options:{regions:{finger:[1,0,3,3]}}})
  assert.equal(finger.common,9)
  assert.equal(finger.delta.r,0)
  assert.equal(finger.reference.redGreenY,20)
  assert.equal(finger.render.redGreenY,-20)
  assert.equal(finger.delta.redGreenY,-40)
  assert.equal(finger.delta.lumaX,0)
  assert.ok(finger.delta.lumaY<0)
  assert.equal(finger.reference.b,70)
})

test('bright tail uses nearest rank on common pixels, missing bands remain unknown',()=>{
  const a=image(100,1,x=>[0,0,0,x===99?0:255])
  const b=image(100,1,x=>x>95?[255,255,255,255]:[0,0,0,255])
  const {regions:{full}}=comparePixels({images:[a,b]})
  assert.equal(full.common,99)
  assert.equal(full.delta.p98,255)
  assert.equal(full.delta.lumaY,null)
})

test('scan rows distinguish shifted edges, changing negative space and merged toes',()=>{
  const mask=range=>image(10,5,(x,y)=>[0,0,0,y&&range.includes(x)?255:0])
  const compare=b=>comparePixels({images:[mask([1,2,5,6,7]),mask(b)],
    options:{mask:'alpha',rows:[0,2],regions:{toes:[1,1,9,4]}}}).regions.toes
  const shifted=compare([2,3,5,6,7,8,9])
  assert.equal(shifted.iou,4/8)
  assert.equal(shifted.rows.length,1)
  assert.deepEqual(shifted.rows[0].delta,{left:1,right:2,width:1,gaps:[-1]})
  assert.equal(compare([2,3,4]).rows[0].delta.gaps,null)
  const missing=compare([])
  assert.equal(missing.rows[0].delta.left,null)
  assert.equal(missing.delta,null)
  assert.equal(missing.iou,0)
})

test('luma thresholds are complementary and an empty union is not perfect overlap',()=>{
  const a=image(4,3,x=>[127+x,127+x,127+x,255])
  const check=mask=>comparePixels({images:[a,a],options:{mask}}).regions.full
  assert.equal(check('light').common,9)
  assert.equal(check('dark').common,3)
  const empty=comparePixels({images:[a,a],options:{mask:'light',threshold:255}}).regions.full
  assert.equal(empty.iou,null)
})

test('reject mismatched registration sizes and invalid regions or scan requests',()=>{
  const a=image(3,3,()=>[0,0,0,255])
  assert.throws(()=>comparePixels({images:[a,{...a,width:4}]}),/identical/)
  for(const options of [{regions:{bad:[0,1,3,3]}},{rows:[1]},{mask:'alpha',rows:[-1]},{mask:'blue'}])
    assert.throws(()=>comparePixels({images:[a,a],options}))
})

test('batch camera checks require explicit matching keys for a keyed view',()=>{
  const photo={name:'front',reference:'original.png',render:'front.png'}
  const profile={...photo,name:'side',cameraKeys:['side-1','side-1']}
  const study={revision:'a1',views:[photo,profile]}
  assert.doesNotThrow(()=>validateStudy(study))
  for(const cameraKeys of [null,[],['one'],['',''],[' ',' '],['A','B'],[1,1],['a','a','a']])
    assert.throws(()=>validateStudy({...study,views:[photo,{...profile,cameraKeys}]}),/side.*cameraKeys/)
  for(const invalid of [{revision:''},{views:[]},{views:[photo,photo]},{views:[{...photo,reference:''}]}])
    assert.throws(()=>validateStudy({...study,...invalid}))
})

test('upper outline measures a part against tilted peaks, ignoring isolated hairs',()=>{
  const mask=rows=>image(13,14,(x,y)=>[0,0,0,y===0||y>=rows[x-1]?255:0])
  const a=mask([7,5,3,3,5,7,6,5,5,6,8])
  const b=mask([7,3,4,5,7,9,7,6,5,6,8])
  const check=(render,outline)=>comparePixels({images:[a,render],
    options:{mask:'alpha',regions:{crown:[1,0,11,14]},outline}}).regions.crown.outline
  const bounds={crests:[1,5,7,11]}
  const report=check(b,bounds)
  assert.equal(report.columns,11)
  assert.equal(report.reference.spacing,5)
  assert.equal(report.reference.dip,3)
  assert.equal(report.delta.spacing,2)
  assert.equal(report.render.dip,9-(3+8/7))
  assert.equal(report.meanAbsolute,1)
  assert.equal(check(mask([7,3,10,3,5,7,6,5,5,6,8]),bounds).render,null)
  assert.equal(check(a,{}).meanAbsolute,0)
  assert.equal(check(a,{crests:[1,3,7,11]}).delta,null)
  assert.equal(check(mask([]),bounds).meanAbsolute,null)
  assert.equal(check(mask([]),bounds).delta,null)
  for(const bad of [{run:0},{run:14},{crests:[0,3,4,8]},{crests:[1,4,4,7]},null])
    assert.throws(()=>check(a,bad))
  assert.throws(()=>comparePixels({images:[a,b],options:{outline:{}}}),/mask/)
})

test('flow compares unoriented texture on common pixels and flags missing evidence',()=>{
  const stripe=(dx,dy)=>image(9,9,(x,y)=>{
    const l=120+dx*x+dy*y
    return [l,l,l,255]
  })
  const compare=(a,b)=>comparePixels({images:[a,b],options:{flow:true}}).regions.full.flow
  const vertical=stripe(5,0)
  assert.equal(compare(vertical,stripe(-5,0)).deltaDegrees,0)
  const diagonal=compare(vertical,stripe(5,5))
  assert.equal(diagonal.reference.degrees,90)
  assert.equal(diagonal.render.coherence,1)
  assert.equal(diagonal.deltaDegrees,45)
  assert.equal(compare(vertical,stripe(0,0)).deltaDegrees,null)
  const blank=image(9,9,()=>[0,0,0,0])
  assert.equal(compare(vertical,blank).samples,0)
})

test('measure full hair size separately from individual wisps and interior gaps',()=>{
  const cut=(l,r,top,bottom,gap)=>image(22,17,(x,y)=>[0,0,0,
    x===1&&y===1||x>=l&&x<=r&&y>=top&&y<=bottom&&x!==gap?255:0])
  const a=cut(6,15,3,12,9),b=cut(4,17,5,11,10)
  const check=(mass,other=b)=>comparePixels({images:[a,other],
    options:{regions:{cut:[1,1,20,15]},mask:'alpha',mass,rows:[8]}}).regions.cut
  assert.deepEqual(check(3).mass.delta,{left:-2,right:2,top:2,bottom:-1,width:4,height:-3})
  assert.equal(check(3).rows[0].reference.filled,9)
  assert.equal(check(3).rows[0].delta.filled,4)
  assert.equal(check(1).mass.reference.top,1)
  assert.equal(check(3,cut(1,1,2,2,0)).mass.delta,null)
  for(const n of [0,16,2.5])assert.throws(()=>check(n),/mass/)
})
