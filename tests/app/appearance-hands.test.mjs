import {test} from 'node:test'
import assert from 'node:assert/strict'
import {handMask} from '../../src/app/appearance/hands.js'

// A 21-landmark hand on a 1000x1000 photo (ratio 1). toPixel as projection()'s
// for an unmirrored photo: x in [-.5,.5] -> 0..1000 px, y up.
const toPixel=({x,y})=>[(.5+x)*1000-.5,(.5-y)*1000-.5]
// Joints filling the square x .1..0.2, y -.1..0 (frame units). Knuckles 5 and 9
// are .025 apart = 25 px: one finger width.
function hand(dx=0){
  const p=Array.from({length:21},(_,i)=>({x:.1+dx+.1*((i*7)%10)/9,y:-.1+.1*((i*3)%10)/9}))
  p[0]={x:.1+dx,y:-.1};p[1]={x:.2+dx,y:-.1};p[2]={x:.2+dx,y:0};p[3]={x:.1+dx,y:0}
  p[5]={x:.14+dx,y:-.05};p[9]={x:.165+dx,y:-.05}
  return {side:'r',score:.9,points:p}
}

test('a detected hand masks its hull plus one finger width around it, and nothing else',()=>{
  const m=handMask([hand()],toPixel)
  // Hull in px: x 599.5..699.5, y 499.5..599.5; centre (649.5, 549.5).
  assert.equal(m(649.5,549.5),true,'inside the joints')
  assert.equal(m(712,549.5),true,'12.5 px right of the hull: within one finger width (25 px)')
  assert.equal(m(740,549.5),false,'40 px right: outside')
  assert.equal(m(300,300),false,'elsewhere on the photo')
})

test('no hands, or a hand without its 21 landmarks, is no mask; on a mirrored face photo the hand goes where toPixel puts it',()=>{
  assert.equal(handMask(undefined,toPixel),null)
  assert.equal(handMask([{points:[{x:0,y:0}]}],toPixel),null)
  // Invariant guard for handMask's contract. The mirrored-retry bug it pairs
  // with was the caller (solve.js) flipping the hand again; that path runs only
  // in the browser.
  // Mirrored retry: the photo pixels are mirrored and projection()'s toPixel
  // negates x, while the hand stays in the unmirrored frame like the face
  // points. The hand at frame x .1..0.2 sits at mirrored px 299.5..399.5.
  const mirrored=({x,y})=>toPixel({x:-x,y})
  const m=handMask([hand()],mirrored)
  assert.equal(m(349.5,549.5),true,'the hand, where it is in the mirrored pixels')
  assert.equal(m(649.5,549.5),false,'not its mirror image')
})
