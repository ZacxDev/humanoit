import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {lashTypes} from '../../src/portrait/head-properties.js'
import {lashCoverage,lashSize} from '../../src/portrait/lash-coverage.js'

// Two synthetic cards with unrelated vertex and atlas orders.
const layout={
  lashAtlas:{
    vertex:[3,6,4,0,7,5,2,1],
    uv:[[72,240],[104,170],[104,10],[16,32],[144,170],[144,10],[16,240],[72,32]]
      .flatMap(([x,y])=>[x/lashSize,1-y/lashSize])
  },
  strips:[0,1,2,3,4,5,6,7],stripTop:[1,0],stripCounts:[2,2]
}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')

test('all six card styles produce distinct repeatable upper and lower lash coverage',()=>{
  const hashes=new Set()
  for(const id of lashTypes.slice(1)){
    const data=lashCoverage(id,layout)
    assert.equal(data.length,lashSize*lashSize*4)
    const fingerprint=hash(data)
    assert.equal(hash(lashCoverage(id,layout)),fingerprint)
    hashes.add(fingerprint)
    let upper=0,lower=0
    for(let y=0;y<260;y++)for(let x=0;x<160;x++){
      const k=(lashSize*y+x)*4
      if(!data[k+3])continue
      assert.equal(data[k]+data[k+1]+data[k+2],3*255)
      if(x>=16&&x<72&&y>=32&&y<240)upper++
      else if(x>=104&&x<144&&y>=10&&y<170)lower++
      else assert.fail(id+' painted outside its lash card')
    }
    assert.ok(upper>0&&lower>0,id)
  }
  assert.equal(hashes.size,6)
  for(const id of ['none','default','toString'])assert.throws(()=>lashCoverage(id,layout))
})
