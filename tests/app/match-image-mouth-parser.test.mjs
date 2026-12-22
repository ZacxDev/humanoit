// The mouth-state face parser (EasyPortrait BiSeNetV2): the local converter
// (torch checkpoint -> flat weights with BatchNorm folded) and the plain-JS
// network. The real weights were checked against PyTorch on 3 photo crops
// (identical class maps, max |score difference| 4.8e-3); they are a download,
// so here the whole network runs on hash-generated weights at the real
// checkpoint's shapes and is compared with PyTorch's output for the same
// weights (fixtures/mouth-parser-bisenet-tiny.json, from a transcription of
// mmseg 0.30's BiSeNetV2 + FCNHead).
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {readCheckpoint,foldLayers,foldInputNorm,buildMouthParser,convertMouthParser} from '../../services/mouth-parser-convert.mjs'
import {readMouthParser,parseFace,conv,resize,pool,pool3,argmax} from '../../src/app/match-image/mouth-parser.js'
import {tinyCheckpoint as fixture} from './fixtures/tiny-checkpoint.mjs'

const close=(a,b)=>assert.deepEqual([...a].map(v=>+v.toFixed(4)),b)

test('converter: reads the float tensors of a torch zip checkpoint, contiguous slices included',()=>{
  const s=readCheckpoint(fixture)
  assert.deepEqual([...s.keys()],['a.conv.weight','a.bn.weight','a.bn.bias','a.bn.running_mean','a.bn.running_var',
    'decode_head.conv_seg.weight','decode_head.conv_seg.bias','auxiliary_head.0.conv_seg.weight','b.view.weight'])
  assert.deepEqual(s.get('a.conv.weight').shape,[2,1,1,1])
  // A clone of rows 1..2 of a 3x4 arange: values 4..11.
  close(s.get('b.view.weight').data,[4,5,6,7,8,9,10,11])
})

test('converter: folds BatchNorm into the conv, keeps biases, drops auxiliary heads',()=>{
  const l=foldLayers(readCheckpoint(fixture))
  assert.deepEqual([...l.keys()],['a','decode_head.conv_seg','b.view'])
  // k = gamma/sqrt(var+1e-5): .5 and 1. w' = w*k, b' = beta - mean*k.
  close(l.get('a').w,[1,3]);close(l.get('a').bias,[-.25,-3])
  close(l.get('decode_head.conv_seg').w,[1.5,-2]);close(l.get('decode_head.conv_seg').bias,[.75])
  close(l.get('b.view').bias,[0,0])
})

const t=(shape,d)=>({shape,data:Float32Array.from(d)})
test('converter: the context block BatchNorm (before conv_gap) folds into conv_gap\'s input side',()=>{
  // conv_gap: 2 -> 2, w [[1,2],[3,4]], b [.5,-.5]; norm k = gamma/sqrt(var+1e-5) = [2, .5],
  // shift beta - mean*k = [1-2*1, 0-.5*-2] = [-1, 1].
  const layers=new Map([['c',{shape:[2,2,1,1],w:Float32Array.from([1,2,3,4]),bias:Float32Array.from([.5,-.5])}]])
  const state=new Map([['n.weight',t([2],[2,.5])],['n.bias',t([2],[1,0])],['n.running_mean',t([2],[1,-2])],['n.running_var',t([2],[.99999,.99999])]])
  foldInputNorm(layers,state,'c','n.')
  // w' = w * k per input: [[2,1],[6,2]]; b' = b + w.shift: [.5 + (-1+2), -.5 + (-3+4)] = [1.5, .5].
  close(layers.get('c').w,[2,1,6,2]);close(layers.get('c').bias,[1.5,.5])
  // The fold is exact: conv(norm(x)) == folded(x) for x = [3, 7].
  const x=[3,7],nx=[2*3-1,.5*7+1],raw=[[1,2],[3,4]],b=[.5,-.5]
  const want=[0,1].map(o=>b[o]+raw[o][0]*nx[0]+raw[o][1]*nx[1])
  const l=layers.get('c'),got=[0,1].map(o=>l.bias[o]+l.w[2*o]*x[0]+l.w[2*o+1]*x[1])
  close(got,want.map(v=>+v.toFixed(4)))
})

test('converter: no context block or no classifier is an error, not a silent file',()=>{
  assert.throws(()=>convertMouthParser(fixture),/context block/)
})

// Hash weights (mirrors tools' mkfixture.py exactly): t = tensor index in the
// fixture's name list, i = element index; values in [-.5, .5).
const val=(ti,i)=>((Math.imul(i+1,2654435761)^Math.imul(ti+1,40503))>>>0)/2**32-.5
const tiny=JSON.parse(readFileSync(new URL('./fixtures/mouth-parser-bisenet-tiny.json',import.meta.url)))
function hashState(){
  const state=new Map()
  tiny.names.forEach(([name,shape],ti)=>{
    const n=shape.reduce((a,b)=>a*b,1),d=new Float32Array(n),fan=shape.slice(1).reduce((a,b)=>a*b,1)
    for(let i=0;i<n;i++){
      const v=val(ti,i)
      d[i]=name.endsWith('running_var')?.5+(v+.5):/(bn|gap\.1)\.weight$/.test(name)?1+.5*v:
        /(running_mean|bn\.bias|gap\.1\.bias)$/.test(name)?.2*v:name.endsWith('.bias')?.1*v:v*2*Math.sqrt(6)/Math.sqrt(fan)
    }
    state.set(name,{shape,data:d})
  })
  return state
}
function tinyInput(n){
  const rgba=new Uint8ClampedArray(4*n*n)
  for(let i=0;i<n*n;i++){for(let c=0;c<3;c++)rgba[4*i+c]=Math.floor((val(999,3*i+c)+.5)*256);rgba[4*i+3]=255}
  return rgba
}

test('network: BiSeNetV2 on hash weights matches PyTorch (mmseg 0.30 transcription) score for score',()=>{
  const bytes=buildMouthParser(hashState(),{size:tiny.size}),model=readMouthParser(bytes)
  assert.equal(model.arch,'bisenetv2')
  // The classifier keeps the 8 trained classes of the 19 outputs.
  assert.deepEqual(model.layers['decode_head.conv_seg'].shape,[8,1024,1,1])
  const s=parseFace(model,tinyInput(tiny.size)),ref=new Float32Array(Buffer.from(tiny.scores,'base64').buffer.slice(0))
  assert.deepEqual([s.c,s.h,s.w],[8,tiny.size,tiny.size])
  let worst=0
  for(let i=0;i<ref.length;i++)worst=Math.max(worst,Math.abs(s.d[i]-ref[i]))
  assert.ok(worst<TOL,'max |JS - PyTorch| '+worst)
})
const TOL=1e-5

test('reader: a file for another network (the round-2 Fast-SCNN layout) is refused',()=>{
  const json=new TextEncoder().encode(JSON.stringify({version:1,classes:[],size:384,mean:[0,0,0],std:[1,1,1],layers:{}}))
  const bytes=new Uint8Array(8+json.length)
  bytes.set([72,77,80,82]);new DataView(bytes.buffer).setUint32(4,json.length,true);bytes.set(json,8)
  assert.throws(()=>readMouthParser(bytes),/another network/)
})

const map=(c,h,w,d)=>({c,h,w,d:Float32Array.from(d)})
test('ops: convolution with padding, stride, groups and ReLU',()=>{
  const x=map(1,3,3,[1,2,3,4,5,6,7,8,9]),ones={shape:[1,1,3],w:new Float32Array(9).fill(1),b:new Float32Array([0])}
  close(conv(x,ones,{pad:1}).d,[12,21,16,27,45,33,24,39,28])
  close(conv(x,ones,{pad:1,stride:2}).d,[12,16,24,28])
  // Depthwise: 2 channels, one 1x1 weight each; a negative output is clamped by ReLU only when asked.
  const two=map(2,1,2,[1,2,3,4]),dw={shape:[2,1,1],w:new Float32Array([2,-1]),b:new Float32Array([0,1])}
  close(conv(two,dw,{relu:false}).d,[2,4,-2,-3])
  close(conv(two,dw).d,[2,4,0,0])
})

test('ops: the dense (ungrouped) path, 9 outputs (one full block of 8 and a partial one), stride 2, padding',()=>{
  // 2 input channels 3x3; output o has 3x3 weights o+1 on channel 0 and -(o+1)/2 on channel 1, bias o/10.
  const x=map(2,3,3,[1,2,3,4,5,6,7,8,9, 9,8,7,6,5,4,3,2,1])
  const w=new Float32Array(9*2*9)
  for(let o=0;o<9;o++)for(let k=0;k<9;k++){w[(o*2)*9+k]=o+1;w[(o*2+1)*9+k]=-(o+1)/2}
  const b=Float32Array.from({length:9},(_,o)=>o/10)
  const y=conv(x,{shape:[9,2,3],w,b},{pad:1,stride:2,relu:false})
  assert.deepEqual([y.c,y.h,y.w],[9,2,2])
  // Window sums (pad 1, stride 2): channel 0 [12,16,24,28], channel 1 [28,24,16,12].
  // Output o = (o+1)*(s0 - s1/2) + o/10.
  const s0=[12,16,24,28],s1=[28,24,16,12]
  close(y.d,Array.from({length:9},(_,o)=>s0.map((v,i)=>+((o+1)*(v-s1[i]/2)+o/10).toFixed(4))).flat())
})

test('ops: bilinear resize (align_corners false), adaptive average pool, 3x3 stride-2 pools, argmax',()=>{
  close(resize(map(1,2,2,[0,1,2,3]),4,4).d,[0,.25,.75,1,.5,.75,1.25,1.5,1.5,1.75,2.25,2.5,2,2.25,2.75,3])
  close(pool(map(1,2,3,[1,2,3,4,5,6]),1).d,[3.5])
  // 3 -> 2 bins: [0,2) and [1,3) in each axis.
  close(pool(map(1,3,3,[1,2,3,4,5,6,7,8,9]),2).d,[3,4,6,7])
  // 3x3 windows centred on (0,0), (0,2), (2,0), (2,2) with padding 1: max ignores the padding, the
  // average divides by 9 (PyTorch count_include_pad). A negative map shows max does not pad with 0.
  const x=map(1,3,3,[1,2,3,4,5,6,7,8,9])
  close(pool3(x,true).d,[5,6,8,9])
  close(pool3(x,false).d,[12/9,16/9,24/9,28/9].map(v=>+v.toFixed(4)))
  close(pool3(map(1,3,3,[-1,-2,-3,-4,-5,-6,-7,-8,-9]),true).d,[-1,-2,-4,-5])
  assert.deepEqual([...argmax(map(3,1,2,[0,5,1,1,2,0]))],[2,0])
})
