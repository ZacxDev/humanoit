import test from 'node:test'
import assert from 'node:assert/strict'
import {Color} from 'three'
import {lashPalette} from '../../src/app/lash-palette.js'
import {lashColor} from '../../src/portrait/lash-color.js'

test('eyelash palette displays the undyed pigment range with redness increasing downwards',()=>{
  const size=128,last=size-1,pixels=lashPalette(size)
  const channel=(x,y,c)=>pixels[4*(y*size+x)+c]
  assert.equal(pixels.length,size*size*4)
  for(let y=0;y<size;y++){
    for(let x=0;x<size;x++){
      assert.equal(channel(x,y,3),255)
      if(x)assert.ok(channel(x,y,1)<=channel(x-1,y,1))
    }
  }
  assert.ok(channel(last,last,0)>channel(last,0,0))
  for(const x of [0,last])for(const y of [0,last]){
    const pigment=lashColor({Melanin:x/last,Redness:y/last,DyeColor:[1,1,1,1]})
    const rgb=channel(x,y,0)*65536+channel(x,y,1)*256+channel(x,y,2)
    assert.equal(rgb,new Color(...pigment).getHex())
  }
})
