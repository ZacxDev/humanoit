import test from 'node:test'
import assert from 'node:assert/strict'
import {traceLipPixels} from '../../src/lips/detect.js'

const width=256,height=168
function sample({tilt=0,open=0,shade=false,blank=false,gray=false,shadow=false}={}){
  const data=new Uint8ClampedArray(width*height*4)
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const u=(x-128)/85,arch=Math.max(0,1-u*u),v=y-84-tilt*u
    let rgb=[228,174,142]
    if(!blank&&arch){
      if(v> -24*arch&&v<30*arch)rgb=v<0?[173,67,81]:[208,94,113]
      if(Math.abs(v)<Math.max(1.5,open*arch))rgb=[39,17,19]
      if(shadow&&v>=30*arch&&v<42*arch)rgb=[114,46,40]
    }
    if(gray)rgb=rgb.map(()=>rgb[0])
    if(shade)rgb=rgb.map(n=>Math.round(n*.47))
    data.set([...rgb,255],4*(x+y*width))
  }
  return {width,height,data}
}
const keys=['upper','innerUpper','innerLower','lower']
function check(t){
  for(const key of keys){
    assert.equal(t[key].length,17)
    assert.deepEqual(t[key][0],t.upper[0])
    assert.deepEqual(t[key].at(-1),t.upper.at(-1))
    t[key].forEach(([x,y],i)=>{
      assert.ok(x>=0&&x<=width&&y>=0&&y<=height)
      assert.equal(x,t.upper[i][0])
      if(i)assert.ok(x>t[key][i-1][0])
    })
  }
  for(let j=0;j<17;j++)for(let k=1;k<keys.length;k++)
    assert.ok(t[keys[k]][j][1]>=t[keys[k-1]][j][1])
  assert.ok(t.confidence>=0&&t.confidence<=1)
}
test('cropped mouths without a face model remain aligned under roll and dark lighting',()=>{
  for(const tilt of [-20,0,20])for(const shade of [false,true]){
    const t=traceLipPixels(sample({tilt,shade}))
    check(t)
    assert.equal(t.face,undefined)
    assert.deepEqual(t.innerUpper,t.innerLower)
    assert.ok(Math.abs(t.upper[0][1]-(84-tilt))<5)
    assert.ok(Math.abs(t.upper.at(-1)[1]-(84+tilt))<5)
    assert.ok(Math.abs(t.upper[8][1]-60)<4)
    assert.ok(Math.abs(t.lower[8][1]-114)<4)
  }
})
test('two distinct inner curves follow an open mouth',()=>{
  const t=traceLipPixels(sample({open:9,tilt:-12}))
  check(t)
  assert.ok(Math.abs(t.innerUpper[8][1]-75)<4)
  assert.ok(Math.abs(t.innerLower[8][1]-93)<4)
})
test('shadow below a lower shelf is not part of the mouth opening',()=>{
  const t=traceLipPixels(sample({shadow:true}))
  check(t)
  assert.deepEqual(t.innerUpper,t.innerLower)
  assert.ok(Math.abs(t.lower[8][1]-114)<5)
})
test('blank or uninformative crops need manual anchors',()=>{
  for(const options of [{blank:true},{gray:true}])
    assert.throws(()=>traceLipPixels(sample(options)),/mark the lips/)
})
test('central teeth do not close a visible aperture',()=>{
  const photo=sample({open:11})
  for(let y=76;y<=90;y++)for(let x=96;x<160;x++)
    photo.data.set([236,231,219,255],4*(x+width*y))
  const t=traceLipPixels(photo)
  check(t)
  assert.ok(t.innerUpper[8][1]<77)
  assert.ok(t.innerLower[8][1]>90)
})
function facePoints(gap=0){
  const points=Array.from({length:478},()=>({x:0,y:0,confidence:1}))
  function set(i,x,y){points[i]={x:(x-width/2)/height,y:.5-y/height,confidence:1}}
  set(33,18,8);set(263,238,14)
  for(const [k,ids] of [
    [-24,[61,185,40,39,37,0,267,269,270,409,291]],
    [30,[61,146,91,181,84,17,314,405,321,375,291]],
    [-gap/2,[61,78,191,80,81,82,13,312,311,310,415,308,291]],
    [gap/2,[61,78,95,88,178,87,14,317,402,318,324,308,291]]
  ])ids.forEach((id,j)=>{
    const t=j*2/(ids.length-1)-1
    set(id,128+85*t,84+k*(1-t*t))
  })
  return points
}
test('face anchors are supplied only with both visible outer eyes, including mirrored input',()=>{
  const points=facePoints()
  for(const mirror of [1,-1]){
    const marked=points.map(p=>({...p,x:mirror*p.x}))
    const t=traceLipPixels(sample({}),marked)
    check(t)
    assert.ok(Math.abs(t.face.eyeWidth-Math.hypot(220,6))<.01)
    assert.ok(Math.abs(t.face.eyeAngle-mirror*Math.atan2(6,220))<.01)
    assert.deepEqual(t.face.eyeCenter.map(Math.round),[128,11])
    marked[263].confidence=0
    assert.equal(traceLipPixels(sample({}),marked).face,undefined)
  }
})
test('rejects tiny, incomplete and ambiguous crops',()=>{
  assert.throws(()=>traceLipPixels({width:24,height:24,data:new Uint8Array(24*24*4)}),/mark the lips/)
  assert.throws(()=>traceLipPixels({width,height,data:new Uint8Array(4)}),/mark the lips/)
  const src=sample({}),dst=sample({blank:true})
  for(let j=0;j<height;j++)for(let i=0;i<width;i++){
    const k=4*(j*width+i),from=4*(j*width+2*(i%128))
    dst.data.set(src.data.subarray(from,from+4),k)
  }
  assert.throws(()=>traceLipPixels(dst),/mark the lips/)
})

test('a graded shadow over a thin dark seam agrees with near-contact landmarks',()=>{
  // A steep core fades into the lip pigment over a much wider band.
  // Dark outer pixels alone would make the solver expose the teeth.
  for(const shade of [1,.55]){
    const photo=sample({shade:shade!==1})
    for(let y=78;y<=90;y++)for(let x=74;x<=182;x++){
      const level=18+9*Math.abs(y-84)
      photo.data.set([Math.round(1.45*level*shade),Math.round(.55*level*shade),Math.round(.72*level*shade),255],4*(x+width*y))
    }
    const t=traceLipPixels(photo,facePoints(1))
    check(t)
    assert.deepEqual(t.innerUpper,t.innerLower)
    assert.equal(t.checkContact,true)
    // An actual opening reported by landmarks must remain editable.
    const parted=traceLipPixels(photo,facePoints(10))
    assert.ok(parted.innerLower[8][1]-parted.innerUpper[8][1]>6)
  }
})
test('a wide dark core or teeth override inaccurate closed face landmarks',()=>{
  for(const teeth of [false,true]){
    const photo=sample({open:9})
    if(teeth)for(let y=79;y<=89;y++)for(let x=60;x<195;x++)
      photo.data.set([235,231,227,255],4*(x+width*y))
    const t=traceLipPixels(photo,facePoints())
    check(t)
    assert.ok(t.innerLower[8][1]-t.innerUpper[8][1]>8)
    assert.ok(!t.checkContact)
  }
})
