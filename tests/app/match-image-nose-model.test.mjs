// Private tier: the nose-fit networks (HUMANOIT_PACKAGES_ROOT, catalog-verified bytes) through the editor's own runner
// (createNet: crop warp -> tensor -> onnxruntime-web WASM -> xy). Skips when the models are not installed.
// Expected points: the PyTorch checkpoint the ONNX file was exported from (stage2L last.pt, nose-synth P3d), on the
// same input, read with torch on CPU.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readModel} from '../../services/package-store.mjs'
import {createNet} from '../../src/app/match-image/nose/reader.js'
import {cropMatrix} from '../../src/app/match-image/nose/frame.js'

const installed=await readModel('nose-crop').then(()=>true,()=>false)

// 256 x 256 RGBA: channel c at row i, column j = (j (c + 1) + 3 i) mod 256. Read through the identity crop it is
// exactly the tensor torch was given.
function pattern(){
  const rgba=new Uint8ClampedArray(256*256*4)
  for(let i=0;i<256;i++)for(let j=0;j<256;j++){
    const k=4*(256*i+j)
    for(let c=0;c<3;c++)rgba[k+c]=(j*(c+1)+3*i)%256
    rgba[k+3]=255
  }
  return {rgba,w:256,h:256}
}

test('nose-crop network: the editor runner reproduces the PyTorch checkpoint',{skip:!installed},async()=>{
  const ort=await import('onnxruntime-web')
  ort.env.wasm.numThreads=1
  const net=await createNet(id=>readModel(id),ort)
  try{
    const xy=await net('nose-crop',pattern(),cropMatrix(128,128,256))
    const expected={83:[150.3759,111.6883],456:[159.585,158.1199],462:[122.0234,162.0344],311:[138.5153,152.2854],
      105:[112.3385,133.2466],86:[81.1896,244.5946]}
    for(const [k,[x,y]] of Object.entries(expected)){
      assert.ok(Math.abs(xy[2*k]-x)<.01&&Math.abs(xy[2*k+1]-y)<.01,`point ${k}: ${xy[2*k]}, ${xy[2*k+1]} vs ${x}, ${y}`)
    }
    assert.equal(xy.length,607*2)
  }finally{await net.release()}
})
