import test from 'node:test'
import assert from 'node:assert/strict'
import {irisPalette,paletteWidth as width,paletteHeight as height} from '../../src/portrait/iris-palette.js'

test('iris field covers cool and warm tones from dark to light without seams',()=>{
  const pixels=irisPalette()
  assert.ok(pixels instanceof Uint8Array)
  assert.equal(pixels.length,width*height*4)
  assert.equal(irisPalette(),pixels)
  const stride=width*4
  for(let y=0;y<height;y++){
    const left=y*stride,right=left+stride-4
    assert.ok(pixels[left+2]>pixels[left],'cool left edge')
    assert.ok(pixels[right]>pixels[right+2],'warm right edge')
    for(let i=left;i<=right;i+=4){
      assert.equal(pixels[i+3],255)
      for(let c=i;c<i+3;c++){
        if(i>left)assert.ok(Math.abs(pixels[c]-pixels[c-4])<=1,'continuous hue')
        if(y>0)assert.ok(pixels[c]>=pixels[c-stride]&&pixels[c]-pixels[c-stride]<=1,'continuous value')
      }
    }
  }
  for(let x=0;x<width;x++){
    const top=4*x,bottom=top+(height-1)*stride
    assert.ok(pixels[bottom+1]-pixels[top+1]>60,'usable brightness range')
  }
})
