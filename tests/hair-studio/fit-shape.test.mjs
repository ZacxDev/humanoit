import {test} from 'node:test'
import assert from 'node:assert/strict'
import {unzipSync} from 'fflate'
import {fitShape,boxFit} from '../../src/hair-studio/fit-shape.js'
import {settings,style,stride,N,validateGroom} from '../../src/hair-studio/curves.js'
import {commitShape} from '../../src/hair-studio/shape-stroke.js'
import {readStyle} from '../../src/hair-studio/bake.js'
import {resizeHair,fitFromReport} from '../../scripts/fit/resize-hair.mjs'
import {authorArchive} from '../../scripts/fit/author-hair.mjs'

test('broad fit separates crown, front, back and ends while anchoring every root',()=>{
  const src=new Float32Array(stride*3)
  for(let i=0;i<3;i++)for(let j=0;j<N;j++){
    const x=[.1,0,-.1][i],z=[.12,.12,-.09][i]
    src.set([x,j<6?1.72:1.72-(j-5)*.02,z+.02*Math.sin(j)],i*stride+j*3)
  }
  const base={src,strandOnly:true},roots=src.filter((_,i)=>i%stride<3)
  const g=settings(),a=style(base,g,roots)
  const stroke=fitShape(a,{width:-10,part:6,crown:8,depth:20,front:5,lower:5,drop:40,forward:12})
  commitShape(g,stroke)
  validateGroom(g,false)
  const b=style(base,g,roots)
  const diff=(id,j,d,mm)=>{
    const i=id*stride+j*3+d
    assert.ok(Math.abs((b.out[i]-a.out[i])*1000-mm)<.02,JSON.stringify({id,j,d,mm,actual:(b.out[i]-a.out[i])*1000}))
  }
  for(let i=0;i<3;i++)for(let k=0;k<3;k++)diff(i,0,k,0)
  diff(0,5,0,-10);diff(1,5,1,14);diff(0,5,1,8)
  diff(1,5,2,5);diff(2,5,2,(src[stride*2+17]-.01)*200)
  diff(0,N-1,1,-40);diff(2,N-1,0,5);diff(0,N-1,2,12)
  assert.equal(fitShape(a,{}),undefined)
  assert.equal(fitShape(a,{width:5},{guideFilter:new Set()}),undefined)
  assert.equal(fitShape(a,{width:5},{zone:1,guideFilter:new Set([0,2])}).hits.length,1)
  for(const invalid of [null,{bad:1},{width:100},{crown:NaN},[]])assert.throws(()=>fitShape(a,invalid))
})

test('front box and registered masks agree on height, width and drop with bounded changes',()=>{
  const render={left:100,right:299,top:50,bottom:500}
  const reference={left:120,right:279,top:40,bottom:580}
  const expected={width:-20,crown:5,drop:40}
  const report={views:[{name:'wholeFront',width:400,height:600,regions:{full:{mass:{reference,render}}}}]}
  assert.deepEqual(boxFit(render,reference,2),expected)
  assert.deepEqual(fitFromReport(report,2),expected)
  assert.equal(fitFromReport(report,.2).drop,160)
  assert.throws(()=>fitFromReport(report,0))
  assert.throws(()=>boxFit(render,{...reference,left:5,right:25},2),/Align/)
  reference.top=0
  assert.throws(()=>fitFromReport(report,2),/margin/)
})

test('batch fit shares native edits, preserves notices, source, color and protected guides',()=>{
  const a=authorArchive({version:1,name:'Test',locks:[{name:'Left',mirror:'Right',
    points:[[-12,104,21],[-65,94,34],[-107,-140,51]]}]})
  const b=resizeHair(a,{width:12,crown:4},'Right')
  const x=readStyle(a),y=readStyle(b)
  assert.deepEqual(x.asset,y.asset)
  assert.deepEqual(unzipSync(a)['TERMS.txt'],unzipSync(b)['TERMS.txt'])
  const shape=y.groom.edits.pop()
  assert.equal(shape.op,'Shape')
  assert.deepEqual(shape.hits.map(([id])=>id),x.groom.lockGroups[1].guides)
  assert.deepEqual(x.groom,y.groom)
  assert.equal(x.color,y.color)
  assert.throws(()=>resizeHair(a,{width:10},'Unknown'),/Unknown/)
})
