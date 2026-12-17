// Nostril wings in the photo-match face fit, with the REAL head rig.
// Needs the local character packages and Epic runtime, like upper-body-fit.test.mjs.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {rig} from '../../scripts/qa/shape.mjs'
import {calculate,project,faceSettings} from '../../src/app/models.js'
import {createView,faceMarks} from '../../src/app/auto-align/features.js'
import {fitFace} from '../../src/app/auto-align/fit-face.js'
import {facePlacement} from '../../src/app/reference-data.js'
import {petiteCard} from '../../src/survey/petite-fit.js'
import {mouthIndices} from '../../src/app/match-image/expression.js'
import {detected} from './fixtures/match-image-real.mjs'

const body=await rig()
await body.enableHead()
const model=s=>calculate(body,s)
const ctx={body,fitIdentity:(_,s)=>model(s),stage:{figure:{group:{position:new Vector3()},geometry:{boundingBox:{max:{y:1.69}}}}}}
const pair={angle:'Front',key:'f',item:()=>({name:'p',...facePlacement(),flip:false})}
const smiling={mouthSmileLeft:.6,mouthSmileRight:.6}

// The real Mona Lisa detection with its nostril-wing points (129, 358) moved
// outward along the eye line by `spread` of the inner-canthus distance each.
function detection(blendshapes,spread=0){
  const face=structuredClone(detected('face').face)
  const p=face.points,c=Math.hypot(p[362].x-p[133].x,p[362].y-p[133].y)
  const ux=(p[362].x-p[133].x)/c,uy=(p[362].y-p[133].y)/c
  for(const [i,s] of [[129,-1],[358,1]])p[i]={...p[i],x:p[i].x+s*spread*c*ux,y:p[i].y+s*spread*c*uy}
  return {...face,blendshapes}
}
async function noseWidth(found){
  const state=petiteCard({...project('asian'),head:faceSettings()})
  const view=createView(ctx,pair,found,true,'face',{mouthAware:true})
  const fit=await fitFace(ctx,state,[view],'face',async()=>{})
  return fit.state.head.values?.noseWidth??0
}

test('the nostril-wing landmarks follow the mouth pose: their weight falls with the mouth weight',()=>{
  const found=detection({})
  const wing=mouth=>faceMarks(body,'Front',found,mouth).filter(r=>r.index===129||r.index===358).map(r=>r.weight)
  // A fully posed mouth drops them, like the lip corners.
  assert.deepEqual(wing(0),[])
  assert.deepEqual(wing(.5),[.425,.425])
  assert.deepEqual(wing(1),[.85,.85])
  // The eye corners do not follow the mouth.
  assert.equal(faceMarks(body,'Front',found,0).filter(r=>r.index===33||r.index===263).length,2)
  assert.ok(mouthIndices.has(129)&&mouthIndices.has(358))
})

test('smiling photo: wider detected nostril wings no longer widen the fitted nose',async()=>{
  const before=await noseWidth(detection(smiling,0))
  const after=await noseWidth(detection(smiling,.12))
  assert.equal(after,before,`noseWidth ${before} -> ${after}`)
})

test('neutral photo (positive control): wider detected nostril wings still widen the fitted nose',async()=>{
  const before=await noseWidth(detection({},0))
  const after=await noseWidth(detection({},.12))
  assert.ok(after>=before+5,`noseWidth ${before} -> ${after}`)
})
