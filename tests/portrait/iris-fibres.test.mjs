import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fibreSize,irisFibres} from '../../src/portrait/iris-fibres.js'

test('nine original irises have distinct, repeatable masks and tangent fields',async()=>{
  const n=fibreSize*fibreSize
  const digest=data=>createHash('sha256').update(data).digest('hex')
  const masks=new Set(),reliefs=new Set()
  for(let index=1;index<=9;index++){
    const data=await irisFibres(index)
    assert.equal(data.length,n*7)
    masks.add(digest(data.subarray(0,n*4)))
    reliefs.add(digest(data.subarray(n*4)))
    const min=[255,255,255,255,255,255],max=[0,0,0,0,0,0]
    for(let y=0;y<fibreSize;y+=4)for(let x=0;x<fibreSize;x+=4){
      const r=Math.hypot(2*x+1-fibreSize,2*y+1-fibreSize)/fibreSize
      if(r<.26||r>.99)continue
      const p=y*fibreSize+x
      for(let c=0;c<6;c++){
        const value=data[c<3?4*p+c:4*n+3*p+c-3]
        min[c]=Math.min(min[c],value)
        max[c]=Math.max(max[c],value)
      }
    }
    assert.ok(max.every((value,c)=>value-min[c]>20),'Each iris needs pigment, depth and directional relief')
  }
  assert.equal(masks.size,9)
  assert.equal(reliefs.size,9)
  const other=await irisFibres(1)
  assert.equal(digest(other.subarray(0,n*4)),masks.values().next().value)
  assert.equal(digest(other.subarray(n*4)),reliefs.values().next().value)
  await assert.rejects(irisFibres(0),/Invalid iris pattern/)
  await assert.rejects(irisFibres(10),/Invalid iris pattern/)
})
