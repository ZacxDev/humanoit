// The mouth-state face parser: the local converter (torch checkpoint ->
// flat weights with BatchNorm folded) and the plain-JS network operations.
// The full network was checked against PyTorch on a real face crop (max |score
// difference| 3.4e-5, identical class map); that needs the downloaded weights,
// so it is not run here.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readCheckpoint,foldLayers,convertMouthParser} from '../../services/mouth-parser-convert.mjs'
import {readMouthParser,conv,resize,pool,argmax} from '../../src/app/match-image/mouth-parser.js'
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

test('converter output reads back as named layers',()=>{
  const m=readMouthParser(convertMouthParser(fixture))
  assert.deepEqual(m.classes,['background','skin','left brow','right brow','left eye','right eye','lips','teeth'])
  assert.equal(m.size,384)
  close(m.layers.a.w,[1,3]);close(m.layers.a.b,[-.25,-3])
  assert.deepEqual(m.layers['decode_head.conv_seg'].shape,[1,2,1,1])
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

test('ops: bilinear resize (align_corners false), adaptive average pool, argmax',()=>{
  close(resize(map(1,2,2,[0,1,2,3]),4,4).d,[0,.25,.75,1,.5,.75,1.25,1.5,1.5,1.75,2.25,2.5,2,2.25,2.75,3])
  close(pool(map(1,2,3,[1,2,3,4,5,6]),1).d,[3.5])
  // 3 -> 2 bins: [0,2) and [1,3) in each axis.
  close(pool(map(1,3,3,[1,2,3,4,5,6,7,8,9]),2).d,[3,4,6,7])
  assert.deepEqual([...argmax(map(3,1,2,[0,5,1,1,2,0]))],[2,0])
})
