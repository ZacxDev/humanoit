import test from 'node:test'
import assert from 'node:assert/strict'
import {height,layout,width} from '../../src/wizard/graph-layout.js'

function wardrobe(count){
  return layout(Object.fromEntries(Array.from({length:count},(_,i)=>['apparel-'+i,{}])))
}

test('apparel pairs flank Clothing and the unpaired piece sits directly below',()=>{
  for(let count=1;count<=64;count++){
    const {byId,pieces}=wardrobe(count)
    const {clothing}=byId
    for(let i=0;i+1<count;i+=2){
      const left=byId[pieces[i]],right=byId[pieces[i+1]]
      assert.ok(left.x+width<clothing.x)
      assert.equal(clothing.x-left.x,right.x-clothing.x)
      assert.equal(left.y,right.y)
      if(i===0)assert.equal(left.y,clothing.y)
      else assert.ok(left.y>byId[pieces[i-2]].y+height)
      assert.equal(left.inputs[0].endEdge,'right')
      assert.equal(right.inputs[0].endEdge,'left')
    }
    if(count%2){
      const below=byId[pieces.at(-1)]
      assert.equal(below.x,clothing.x)
      assert.ok(below.y>clothing.y+height)
      if(count>3)assert.equal(below.y,byId[pieces[2]].y)
      assert.equal(below.inputs[0].endEdge,'top')
    }
  }
})

test('each wire has its own evenly spaced ports per edge and fits the scene',()=>{
  for(let count=0;count<=64;count++){
    const {cards,wires,byId,pieces,top,right,bottom}=wardrobe(count)
    assert.equal(byId.previews.outputs.length,4)
    assert.equal(byId.clothing.outputs.length,count||1)
    assert.equal(byId.assembly.inputs.length,3+(count||1))
    if(!count)assert.equal(byId.clothing.outputs[0].to,'assembly')
    for(const id of pieces){
      assert.equal(byId[id].inputs[0].from,'clothing')
      assert.equal(byId[id].outputs[0].to,'assembly')
    }
    for(const card of cards){
      for(const [links,anchor] of [[card.inputs,'end'],[card.outputs,'start']]){
        for(const edge of ['left','right','top','bottom']){
          const group=links.filter(w=>w[anchor+'Edge']===edge)
          const vertical=edge==='left'||edge==='right'
          const spacing=(vertical?height:width)/(group.length+1)
          group.forEach((wire,i)=>{
            const point=wire[anchor]
            assert.equal(point.x,card.x+point.left)
            assert.equal(point.y,card.y+point.top)
            assert.equal(vertical?point.left:point.top,{left:0,right:width,top:0,bottom:height}[edge])
            assert.equal(vertical?point.top:point.left,spacing*(i+1))
          })
        }
      }
    }
    for(const {start,end,d} of wires){
      const coords=d.replace(/[MLCQ]/g,'').split(' ').map(Number)
      assert.deepEqual(coords.slice(0,2),[start.x,start.y])
      assert.deepEqual(coords.slice(-2),[end.x,end.y])
      for(let i=0;i<coords.length;i+=2){
        assert.ok(coords[i]>=0&&coords[i]<=right)
        assert.ok(coords[i+1]>=top&&coords[i+1]<=bottom)
      }
    }
  }
})
