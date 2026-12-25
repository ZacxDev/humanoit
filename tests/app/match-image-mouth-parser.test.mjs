import {readMouthParser} from '../../src/app/match-image/mouth-parser.js'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readCheckpoint,foldLayers,foldInputNorm,convertMouthParser} from '../../services/mouth-parser-convert.mjs'
import {tinyCheckpoint as fixture,checkpoint} from './fixtures/tiny-checkpoint.mjs'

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

test('converted header, normalized input and truncated classifier round trip through the shipped reader',()=>{
  const ce='backbone.semantic.stage4_CEBlock.'
  const state=new Map([[ce+'conv_gap.conv.weight',t([1,1,1,1],[2])],
    [ce+'gap.1.weight',t([1],[3])],[ce+'gap.1.bias',t([1],[1])],
    [ce+'gap.1.running_mean',t([1],[2])],[ce+'gap.1.running_var',t([1],[.99999])],
    ['decode_head.conv_seg.weight',t([9,1,1,1],[0,1,2,3,4,5,6,7,8])]])
  const model=readMouthParser(convertMouthParser(checkpoint(state)))
  assert.equal(model.size,384)
  close(model.layers[ce+'conv_gap'].w,[6])
  close(model.layers[ce+'conv_gap'].b,[-10])
  close(model.layers['decode_head.conv_seg'].w,[0,1,2,3,4,5,6,7])
})
