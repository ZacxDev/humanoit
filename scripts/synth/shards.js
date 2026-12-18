// Dataset shards: plain POSIX (ustar) tar files, readable by `tar`,
// Python's tarfile and WebDataset. One sample is three members sharing a
// key (the zero-padded seed):
//   <key>.jpg   the image
//   <key>.lbl   binary labels (below)
//   <key>.json  the full spec, camera and per-sample measurements
//
// .lbl layout, little-endian:
//   bytes 0-3   magic 'HNL1'
//   bytes 4-7   uint32 vertex count n (vertices.json order)
//   bytes 8-11  uint32 image width, 12-15 uint32 image height
//   then float32 x[n], float32 y[n] (pixels, origin at the top-left corner
//   of the top-left pixel, y down; see project.js), then uint8 vis[n]
//   (0 hidden or outside, 1 contour, 2 visible).
// Pure apart from Buffer (Node) / Uint8Array: no file I/O here.

const enc=new TextEncoder(),dec=new TextDecoder()

export function encodeLabels(labels,width,height){
  const n=labels.length,buf=new ArrayBuffer(16+9*n),v=new DataView(buf)
  v.setUint8(0,0x48);v.setUint8(1,0x4e);v.setUint8(2,0x4c);v.setUint8(3,0x31)
  v.setUint32(4,n,true);v.setUint32(8,width,true);v.setUint32(12,height,true)
  for(let i=0;i<n;i++){
    v.setFloat32(16+4*i,labels[i][0],true)
    v.setFloat32(16+4*n+4*i,labels[i][1],true)
    v.setUint8(16+8*n+i,labels[i][2])
  }
  return new Uint8Array(buf)
}

export function decodeLabels(bytes){
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  if(dec.decode(bytes.subarray(0,4))!=='HNL1')throw Error('Not a label record')
  const n=v.getUint32(4,true),width=v.getUint32(8,true),height=v.getUint32(12,true)
  if(bytes.byteLength!==16+9*n)throw Error(`Label record length ${bytes.byteLength} != ${16+9*n}`)
  const x=new Float32Array(n),y=new Float32Array(n),vis=new Uint8Array(n)
  for(let i=0;i<n;i++){
    x[i]=v.getFloat32(16+4*i,true)
    y[i]=v.getFloat32(16+4*n+4*i,true)
    vis[i]=v.getUint8(16+8*n+i)
  }
  return {n,width,height,x,y,vis}
}

const octal=(value,width)=>value.toString(8).padStart(width-1,'0')+'\0'

// One ustar header block (512 bytes). Names up to 100 bytes.
export function tarHeader(name,size,mtime=0){
  const h=new Uint8Array(512),put=(s,off)=>h.set(enc.encode(s),off)
  if(enc.encode(name).length>100)throw Error('Tar member name too long: '+name)
  put(name,0)
  put(octal(0o644,8),100);put(octal(0,8),108);put(octal(0,8),116)
  put(octal(size,12),124);put(octal(mtime,12),136)
  h.fill(0x20,148,156) // checksum is computed with this field as spaces
  h[156]=0x30 // '0' regular file
  put('ustar\0',257);put('00',263)
  let sum=0
  for(let i=0;i<512;i++)sum+=h[i]
  put(sum.toString(8).padStart(6,'0')+'\0 ',148)
  return h
}

// members: [{name, data: Uint8Array}] -> one tar archive (Uint8Array),
// with the two zero end-of-archive blocks.
export function writeTar(members){
  let size=1024
  for(const m of members)size+=512+Math.ceil(m.data.length/512)*512
  const out=new Uint8Array(size)
  let off=0
  for(const m of members){
    out.set(tarHeader(m.name,m.data.length),off);off+=512
    out.set(m.data,off);off+=Math.ceil(m.data.length/512)*512
  }
  return out
}

// tar archive -> [{name, data}] (regular files only). Verifies each
// header checksum.
export function readTar(bytes){
  const out=[]
  let off=0
  while(off+512<=bytes.length){
    const h=bytes.subarray(off,off+512)
    if(h.every(b=>b===0))break
    let sum=0
    for(let i=0;i<512;i++)sum+=i>=148&&i<156?0x20:h[i]
    const field=(a,b)=>dec.decode(h.subarray(a,b)).replace(/\0.*$/s,'').trim()
    if(parseInt(field(148,156),8)!==sum)throw Error(`Bad tar header checksum at ${off}`)
    const name=field(0,100),size=parseInt(field(124,136),8),type=h[156]
    off+=512
    if(type===0x30||type===0)out.push({name,data:bytes.slice(off,off+size)})
    off+=Math.ceil(size/512)*512
  }
  return out
}

export const sampleKey=seed=>String(seed).padStart(8,'0')

// One sample's three members.
export function sampleMembers({seed,jpeg,labels,width,height,meta}){
  const key=sampleKey(seed)
  return [{name:key+'.jpg',data:jpeg},{name:key+'.lbl',data:encodeLabels(labels,width,height)},
    {name:key+'.json',data:enc.encode(JSON.stringify(meta))}]
}

// Group a shard's members back into samples by key.
export function readSamples(bytes){
  const by=new Map()
  for(const {name,data} of readTar(bytes)){
    const dot=name.lastIndexOf('.'),key=name.slice(0,dot),ext=name.slice(dot+1)
    if(!by.has(key))by.set(key,{key})
    const s=by.get(key)
    if(ext==='jpg')s.jpeg=data
    else if(ext==='lbl')s.labels=decodeLabels(data)
    else if(ext==='json')s.meta=JSON.parse(dec.decode(data))
  }
  return [...by.values()]
}
