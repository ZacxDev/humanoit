export function triangle(){
  const points=new Float32Array([0,0,0, 1,0,0, 0,1,0])
  const json=JSON.stringify({
    asset:{version:'2.0'},nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3'}],
    bufferViews:[{buffer:0,byteLength:points.byteLength}],buffers:[{byteLength:points.byteLength}]
  })
  const scene=new TextEncoder().encode(json.padEnd(Math.ceil(json.length/4)*4))
  const size=28+scene.length+points.byteLength
  return new Blob([new Uint32Array([0x46546c67,2,size,scene.length,0x4e4f534a]),scene,
    new Uint32Array([points.byteLength,0x004e4942]),points],{type:'model/gltf-binary'})
}
