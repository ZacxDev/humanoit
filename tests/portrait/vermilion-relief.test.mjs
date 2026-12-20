import test from 'node:test'
import assert from 'node:assert/strict'
import {makeLipRelief} from '../../src/portrait/lip-relief.js'
import {lipMapWidth as width,lipMapHeight as height} from '../../src/lips/map.js'

test('default lip relief has repeatable folds on both lips with a neutral seam and rim',()=>{
  const map=makeLipRelief()
  assert.deepEqual(makeLipRelief(),map)
  assert.equal(map.length,width*height)
  for(const row of [0,height/2-1,height/2,height-1]){
    assert.ok(map.subarray(row*width,(row+1)*width).every(v=>v===128))
  }
  const top=map.subarray(0,map.length/2),bottom=map.subarray(map.length/2)
  assert.notDeepEqual(top,bottom)
  for(const lip of [top,bottom]){
    assert.ok(lip.some(v=>v>152)&&lip.some(v=>v<104))
    // Fold ridges and recesses should balance at a distance.
    assert.ok(Math.abs(lip.reduce((sum,v)=>sum+v-128,0)/lip.length)<1)
    let across=0,along=0
    for(let i=width;i<lip.length;i++){
      across+=Math.abs(lip[i]-lip[i-1])
      along+=Math.abs(lip[i]-lip[i-width])
    }
    assert.ok(across>along,'Most furrows run from the opening toward the rim')
  }
})
