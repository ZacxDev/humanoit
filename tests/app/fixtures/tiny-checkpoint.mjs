// Minimal torch ZIP built from synthetic tensors. Only the subset of
// pickle opcodes used by the converter is needed here.
import {zipSync} from 'fflate'

export function checkpoint(state){
  const files={},p=[0x80,4,0x7d,0x28] // PROTO, EMPTY_DICT, MARK
  const text=s=>p.push(0x8c,s.length,...Buffer.from(s))
  const tuple=values=>{
    p.push(0x28)
    for(const n of values)p.push(0x4b,n)
    p.push(0x74)
  }
  for(const [name,{shape,data,offset=0}] of state){
    text(name)
    p.push(...Buffer.from('ctorch._utils\n_rebuild_tensor_v2\n(('))
    text('storage')
    p.push(...Buffer.from('ctorch\nFloatStorage\n'))
    text(name)
    p.push(0x74,0x51,0x4b,offset) // TUPLE, BINPERSID, BININT1
    tuple(shape)
    tuple(shape.map((_,i)=>shape.slice(i+1).reduce((a,b)=>a*b,1)))
    p.push(0x74,0x52) // TUPLE, REDUCE
    files['tiny/data/'+name]=new Uint8Array(Float32Array.from(data).buffer)
  }
  files['tiny/data.pkl']=Uint8Array.of(...p,0x75,0x2e)
  return zipSync(files)
}

export const tinyCheckpoint=checkpoint(new Map([
  ['a.conv.weight',{shape:[2,1,1,1],data:[2,3]}],
  ['a.bn.weight',{shape:[2],data:[1,.5]}],
  ['a.bn.bias',{shape:[2],data:[.25,-1]}],
  ['a.bn.running_mean',{shape:[2],data:[1,2]}],
  ['a.bn.running_var',{shape:[2],data:[3.99999,.24999]}],
  ['decode_head.conv_seg.weight',{shape:[1,2,1,1],data:[1.5,-2]}],
  ['decode_head.conv_seg.bias',{shape:[1],data:[.75]}],
  ['auxiliary_head.0.conv_seg.weight',{shape:[1,2,1,1],data:[1,1]}],
  ['b.view.weight',{shape:[2,4,1,1],data:Array.from({length:12},(_,i)=>i),offset:4}]
]))
