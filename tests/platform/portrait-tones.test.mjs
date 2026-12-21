import test from 'node:test'
import assert from 'node:assert/strict'
import {faceFrame,portraitTones,toneDifference} from '../../scripts/fit/front-landmarks.mjs'

function portrait(reverse=false){
  const width=320,height=240,data=new Uint8ClampedArray(width*height*4)
  const points=[]
  for(const [id,x,y] of [
    [33,75,60],[133,125,60],[362,195,60],[263,245,60],
    [468,104,60],[473,218,60],[145,100,70],[374,220,71],[159,100,50],[386,220,47],
    [2,160,148],[13,160,179],[152,160,221],
    [205,96,120],[425,224,120],[61,115,177],[291,205,177],[14,160,180],[17,160,200]
  ])points[id]={x:(x-width/2)/height,y:.5-y/height,confidence:1}
  if(reverse)for(const [a,b] of [[33,263],[133,362],[468,473],[145,374],[159,386],[61,291],[205,425]]){
    const previous=points[a]
    points[a]=points[b]
    points[b]=previous
  }
  for(let j=0;j<height;j++)for(let i=0;i<width;i++){
    const rgb=j<160?(i<160?[110,100,100]:[140,130,130]):[130,90,90]
    const glint=j>=160&&i%4===0
    data.set(glint?[220,220,220,255]:[...rgb,255],4*(j*width+(reverse?width-1-i:i)))
  }
  return {photo:{width,height,ratio:width/height,reverse,data},points}
}

test('cheek contrast stays signed on a horizontally retried detection',()=>{
  const expected=portraitTones(portrait())
  const retry=portrait(true)
  assert.deepEqual(portraitTones(retry),expected)
  assert.deepEqual(faceFrame(retry.points,320,240,true),faceFrame(portrait().points,320,240))
  assert.ok(Math.abs(expected.cheekBalance+30)<1e-6)
  assert.ok(Math.abs(expected.lipHighlights-(220-90-40*.2126))<1e-6)
  assert.ok(Math.abs(expected.lipBrightness-(-25+30*.2126))<1e-6)
  assert.equal(expected.lipRedness,30)
})

test('unmeasured regions never count as matches or as zero-tone skin',()=>{
  const input=portrait(),whole=portraitTones(input)
  input.points[205].confidence=0
  const cropped=portraitTones(input)
  assert.deepEqual(cropped,{rightCheek:whole.rightCheek,lipHighlights:whole.lipHighlights})
  assert.deepEqual(toneDifference(whole,cropped),{rightCheek:0,lipHighlights:0})
  assert.deepEqual(toneDifference({cheekBalance:-40},{cheekBalance:-20}),{cheekBalance:-20})
  input.photo.data.fill(0)
  assert.deepEqual(portraitTones(input),{})
  assert.deepEqual(portraitTones({points:[]}),{})
})
