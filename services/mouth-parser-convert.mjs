// EasyPortrait BiSeNetV2 face parsing (hukenovs/easyportrait, EasyPortrait
// licence, see public/licenses/EasyPortrait.txt) -> a flat weights file for
// src/app/match-image/mouth-parser.js. Reads the PyTorch checkpoint (a zip of
// a pickle plus raw storages) without Python, folds every BatchNorm into the
// convolution next to it, and drops the training-only auxiliary heads and the
// optimizer state. The classifier keeps the 8 trained classes: the config's
// head has 19 outputs, but the dataset and the auxiliary heads have 8, so
// outputs 8-18 were never a training target. This is a format change: the
// weights are not retrained and the 8 class scores are unchanged.
//
// Output: 'HMPR' + u32 header length + JSON header + float32 little-endian
// data. Header: {version, arch, classes, size, mean, std, layers:{name:
// {shape, offset, bias}}}. Offsets and lengths are in floats.
import {unzipSync} from 'fflate'

// The package service verifies the exact source hash before any decoding.
const CLASSES=['background','skin','left brow','right brow','left eye','right eye','lips','teeth']
// The checkpoint's test pipeline (configs/easyportrait_experiments_v2).
const MEAN=[143.55267075,132.96705975,126.94924335],STD=[60.2625333,60.32740275,59.30988645]
const EPS=1e-5

// A pickle reader for the opcodes a torch zip checkpoint uses. Classes it
// does not know become {global:'module.name', args} records; tensors become
// {storage, offset, shape, stride}.
export function readPickle(bytes,storages){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const stack=[],memo=new Map(),marks=[]
  let p=0
  const u8=()=>bytes[p++],u16=()=>{const v=view.getUint16(p,true);p+=2;return v},u32=()=>{const v=view.getUint32(p,true);p+=4;return v}
  const i32=()=>{const v=view.getInt32(p,true);p+=4;return v}
  const str=n=>{const s=new TextDecoder().decode(bytes.subarray(p,p+n));p+=n;return s}
  const line=()=>{let e=p;while(e<bytes.length&&bytes[e]!==10)e++;if(e===bytes.length)throw Error('Truncated checkpoint');const s=new TextDecoder().decode(bytes.subarray(p,e));p=e+1;return s}
  const popMark=()=>{const m=marks.pop();return stack.splice(m)}
  const build=(fn,args)=>{
    if(fn.global==='torch._utils._rebuild_tensor_v2'){
      const [storage,offset,shape,stride]=args
      return {tensor:true,storage,offset,shape,stride}
    }
    if(fn.global==='collections.OrderedDict')return new Map()
    return {global:fn.global,args}
  }
  for(;;){
    const op=u8()
    switch(op){
      case 0x80:u8();break // PROTO
      case 0x2e:return stack.pop() // STOP
      case 0x28:marks.push(stack.length);break // MARK
      case 0x63:{const mod=line(),name=line();stack.push({fn:true,global:mod+'.'+name});break} // GLOBAL
      case 0x51:{const pid=stack.pop();stack.push(storages(pid));break} // BINPERSID
      case 0x52:{const args=stack.pop(),fn=stack.pop();stack.push(build(fn,args));break} // REDUCE
      case 0x62:{const state=stack.pop(),obj=stack.at(-1);if(obj&&typeof obj==='object'&&!(obj instanceof Map))obj.state=state;break} // BUILD
      case 0x7d:stack.push(new Map());break // EMPTY_DICT
      case 0x5d:stack.push([]);break // EMPTY_LIST
      case 0x29:stack.push([]);break // EMPTY_TUPLE
      case 0x74:stack.push(popMark());break // TUPLE
      case 0x85:stack.push([stack.pop()]);break // TUPLE1
      case 0x86:{const b=stack.pop(),a=stack.pop();stack.push([a,b]);break} // TUPLE2
      case 0x87:{const c=stack.pop(),b=stack.pop(),a=stack.pop();stack.push([a,b,c]);break} // TUPLE3
      case 0x61:{const v=stack.pop();stack.at(-1).push(v);break} // APPEND
      case 0x65:{const items=popMark();stack.at(-1).push(...items);break} // APPENDS
      case 0x73:{const v=stack.pop(),k=stack.pop(),d=stack.at(-1);if(d instanceof Map)d.set(k,v);break} // SETITEM
      case 0x75:{const items=popMark(),d=stack.at(-1);if(d instanceof Map)for(let i=0;i<items.length;i+=2)d.set(items[i],items[i+1]);break} // SETITEMS
      case 0x71:memo.set(u8(),stack.at(-1));break // BINPUT
      case 0x72:memo.set(u32(),stack.at(-1));break // LONG_BINPUT
      case 0x68:stack.push(memo.get(u8()));break // BINGET
      case 0x6a:stack.push(memo.get(u32()));break // LONG_BINGET
      case 0x4b:stack.push(u8());break // BININT1
      case 0x4d:stack.push(u16());break // BININT2
      case 0x4a:stack.push(i32());break // BININT
      case 0x47:{const v=view.getFloat64(p,false);p+=8;stack.push(v);break} // BINFLOAT
      case 0x58:stack.push(str(u32()));break // BINUNICODE
      case 0x8c:stack.push(str(u8()));break // SHORT_BINUNICODE
      case 0x4e:stack.push(null);break // NONE
      case 0x88:stack.push(true);break // NEWTRUE
      case 0x89:stack.push(false);break // NEWFALSE
      case 0x8a:{const n=u8();let v=0n;for(let i=0;i<n;i++)v|=BigInt(bytes[p+i])<<BigInt(8*i);p+=n;stack.push(Number(v));break} // LONG1
      default:throw Error('Unsupported pickle opcode 0x'+op.toString(16)+' at '+(p-1))
    }
  }
}

// state_dict of a torch zip checkpoint: name -> {shape, data:Float32Array}.
export function readCheckpoint(bytes){
  const files=unzipSync(bytes)
  const root=Object.keys(files).find(n=>n.endsWith('/data.pkl'))
  if(!root)throw Error('Not a PyTorch zip checkpoint.')
  const base=root.slice(0,-'data.pkl'.length)
  const storages=pid=>{
    const [kind,type,key]=pid
    if(kind!=='storage')throw Error('Unexpected persistent id.')
    return {type:type.global,key}
  }
  const top=readPickle(files[root],storages)
  const state=top instanceof Map?top.get('state_dict')??top:null
  if(!(state instanceof Map))throw Error('No state_dict in the checkpoint.')
  const out=new Map()
  for(const [name,t] of state){
    if(!t?.tensor||t.storage.type!=='torch.FloatStorage')continue
    const raw=files[base+'data/'+t.storage.key]
    const all=new Float32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength))
    const n=t.shape.reduce((a,b)=>a*b,1)
    // Contiguous tensors only (checked against the stride).
    let s=1
    for(let i=t.shape.length-1;i>=0;i--){if(t.shape[i]>1&&t.stride[i]!==s)throw Error('Non-contiguous tensor '+name);s*=t.shape[i]}
    out.set(name,{shape:t.shape,data:all.slice(t.offset,t.offset+n)})
  }
  return out
}

// Fold BN into the preceding convolution: per output channel o,
// w' = w * g/sqrt(v+eps), b' = beta - m * g/sqrt(v+eps).
export function foldLayers(state){
  const layers=new Map()
  for(const [name,{shape,data}] of state){
    if(!name.endsWith('.weight')||shape.length!==4||name.startsWith('auxiliary'))continue
    const prefix=name.slice(0,-'.weight'.length)
    const owner=prefix.endsWith('.conv')?prefix.slice(0,-'.conv'.length):prefix
    const bn=owner+'.bn.'
    const w=Float32Array.from(data),o=shape[0],per=w.length/o
    const bias=new Float32Array(o)
    if(state.has(bn+'weight')){
      const g=state.get(bn+'weight').data,b=state.get(bn+'bias').data,m=state.get(bn+'running_mean').data,v=state.get(bn+'running_var').data
      for(let c=0;c<o;c++){
        const k=g[c]/Math.sqrt(v[c]+EPS)
        for(let i=0;i<per;i++)w[c*per+i]*=k
        bias[c]=b[c]-m[c]*k
      }
    }else if(state.has(prefix+'.bias'))bias.set(state.get(prefix+'.bias').data)
    layers.set(owner,{shape,w,bias})
  }
  return layers
}

// The context block normalises its global pool (BatchNorm, no convolution
// before it) and then applies conv_gap: fold that BatchNorm into conv_gap's
// input side, w'[o,i] = w[o,i]*k[i], b'[o] = b[o] + sum_i w[o,i]*(beta[i]-m[i]*k[i]).
export function foldInputNorm(layers,state,conv,norm){
  const l=layers.get(conv)
  if(!l||l.shape[2]!==1||!state.has(norm+'weight'))throw Error('Unexpected context block in the checkpoint.')
  const [o,ci]=l.shape
  const g=state.get(norm+'weight').data,b=state.get(norm+'bias').data,m=state.get(norm+'running_mean').data,v=state.get(norm+'running_var').data
  const w=Float32Array.from(l.w),bias=Float32Array.from(l.bias)
  for(let i=0;i<ci;i++){
    const k=g[i]/Math.sqrt(v[i]+EPS),c=b[i]-m[i]*k
    for(let r=0;r<o;r++){bias[r]+=l.w[r*ci+i]*c;w[r*ci+i]*=k}
  }
  layers.set(conv,{shape:l.shape,w,bias})
}
export const ARCH='bisenetv2'
export function convertMouthParser(checkpoint){
  return buildMouthParser(readCheckpoint(checkpoint))
}
// state: name -> {shape, data}. size: the input the file declares (384, the
// checkpoint's test size; tests use a smaller one).
export function buildMouthParser(state,{size=384}={}){
  const layers=foldLayers(state)
  const ce='backbone.semantic.stage4_CEBlock.'
  foldInputNorm(layers,state,ce+'conv_gap',ce+'gap.1.')
  const seg=layers.get('decode_head.conv_seg'),k=CLASSES.length
  if(!seg||seg.shape[0]<k)throw Error('Unexpected classifier in the checkpoint.')
  const per=seg.w.length/seg.shape[0]
  layers.set('decode_head.conv_seg',{shape:[k,...seg.shape.slice(1)],w:seg.w.slice(0,k*per),bias:seg.bias.slice(0,k)})
  const header={version:2,arch:ARCH,classes:CLASSES,size,mean:MEAN,std:STD,layers:{}}
  let offset=0
  for(const [name,{shape,w}] of layers){
    header.layers[name]={shape,offset,bias:offset+w.length}
    offset+=w.length+shape[0]
  }
  const data=new Float32Array(offset)
  for(const [name,{w,bias}] of layers){const l=header.layers[name];data.set(w,l.offset);data.set(bias,l.bias)}
  const json=new TextEncoder().encode(JSON.stringify(header))
  const pad=(4-(8+json.length)%4)%4
  const out=new Uint8Array(8+json.length+pad+data.byteLength)
  out.set([72,77,80,82])
  new DataView(out.buffer).setUint32(4,json.length+pad,true)
  out.set(json,8)
  out.fill(32,8+json.length,8+json.length+pad)
  out.set(new Uint8Array(data.buffer),8+json.length+pad)
  return out
}
