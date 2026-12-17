import {test} from 'node:test'
import assert from 'node:assert/strict'
import {refineSkin} from '../../src/app/appearance/skin-tone.js'

// Synthetic zone medians (sRGB). The photo's cheek is darker and redder than
// its chin and jaw, as on a side-lit, flushed face; the render, lit by the
// unfitted studio light, shows a brighter cheek over the same base tone.
const goal={
  chin:[204,166,150],jaw:[196,154,136],cheek:[172,124,104],
  under:[150,104,84],lip:[180,100,92],bridge:[186,138,118]
}
const look={skin:'#c8a08c',skinSun:35,skinFlush:30,skinEye:40,lipColor:'#b06060'}
const render=(over={})=>({...goal,cheek:[212,170,150],under:[176,124,112],...over})

test('a shaded, flushed photo cheek does not darken the base tone when chin and jaw already match',()=>{
  const next=refineSkin(look,goal,render(),1)
  assert.equal(next.skin,'#c8a08c')
})

test('the loop leaves sun pigment alone: cheek shading is not read as a tan',()=>{
  for(const gain of [1,.55])assert.equal(refineSkin(look,goal,render(),gain).skinSun,35)
})

test('the base tone follows the lit lower face: render chin 10 and jaw 20 darker → +.96(.35·10+.65·20) per channel',()=>{
  const m=render({chin:goal.chin.map(v=>v-10),jaw:goal.jaw.map(v=>v-20)})
  assert.equal(refineSkin(look,goal,m,1).skin,'#d8b09c')
  // The photo cheek is redder (G-R -48) than the render's (-42): flush +8.1.
  assert.equal(refineSkin(look,goal,m,1).skinFlush,38)
})
