// onnxruntime-web (wasm, as the browser uses) logits for crops, for the parity check against PyTorch/onnxruntime.
// usage: node parity-web.mjs model.onnx out.json crop.f32 [...]   (crop: Float32 3x96x96 from mouthCrop)
import * as ort from 'onnxruntime-web'
import {readFile,writeFile} from 'node:fs/promises'
const [model,out,...crops]=process.argv.slice(2)
ort.env.wasm.numThreads=1
const session=await ort.InferenceSession.create(new Uint8Array(await readFile(model)),{executionProviders:['wasm']})
const res={}
for(const f of crops){
  const b=await readFile(f),x=new Float32Array(b.buffer,b.byteOffset,b.length/4)
  const r=await session.run({crop:new ort.Tensor('float32',x,[1,3,96,96])})
  res[f]=Array.from(r.logits.data)
}
await writeFile(out,JSON.stringify(res))
console.log(Object.keys(res).length,'crops')
