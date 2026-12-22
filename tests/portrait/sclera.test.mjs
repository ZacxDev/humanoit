import test from 'node:test'
import assert from 'node:assert/strict'
import {scleraMaps,shellSize,tearNormals} from '../../src/portrait/sclera.js'

test('the two scleral layers are repeatable, independently varied RGB fields',async()=>{
  const {base,veins}=await scleraMaps()
  assert.equal(shellSize,1024)
  assert.equal(base.length,3*shellSize*shellSize)
  assert.equal(veins.length,base.length)
  assert.deepEqual({base,veins},await scleraMaps())
  const sample=radius=>{
    let warmth=0,min=255,max=0,clear=0,branches=0
    for(let k=0;k<360;k++){
      const a=k*Math.PI/180
      const x=Math.round(shellSize/2+Math.cos(a)*radius)
      const y=Math.round(shellSize/2+Math.sin(a)*radius)
      const i=(x+y*shellSize)*3
      const red=base[i]-base[i+1]
      warmth+=red
      if(red<18)clear++
      if(red>35)branches++
      min=Math.min(min,veins[i+1]);max=Math.max(max,veins[i+1])
    }
    return {warmth:warmth/360,range:max-min,clear,branches}
  }
  // Near 10 mm, keep patches of clear sclera between the red branches.
  const limbus=sample(170),middle=sample(285),edge=sample(360)
  assert.ok(middle.clear>60&&middle.branches>5)
  assert.ok(middle.warmth<26&&edge.warmth>middle.warmth+10)
  assert.ok(edge.warmth>limbus.warmth+10)
  assert.ok(limbus.range>20&&edge.range>20)
})

test('wet film normals are unit length, non-flat, and repeatable',async()=>{
  const {data,width,height}=await tearNormals()
  assert.equal(data.length,4*width*height)
  assert.deepEqual(data,(await tearNormals()).data)
  let relief=0
  for(let k=0;k<data.length;k+=4){
    const x=data[k]/127.5-1,y=data[k+1]/127.5-1,z=data[k+2]/127.5-1
    assert.ok(z>0&&Math.abs(Math.hypot(x,y,z)-1)<.008)
    assert.equal(data[k+3],255)
    relief+=x*x+y*y
  }
  assert.ok(relief/(width*height)>.001)
})
