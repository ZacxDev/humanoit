import test from 'node:test'
import assert from 'node:assert/strict'
import {dressForm} from '../../scripts/clothing-cards/form.mjs'
import {addGarmentPreset} from '../../src/clothing/atelier.js'
import {cutPanels} from '../../src/clothing/stretch-fit.js'
import {pose} from '../../src/clothing/night/motoJacket.js'

test('the rider replaces only the outer layer and retains the displaced coat edits',()=>{
  for(const first of [true,false]){
    const state={look:{}}
    const coat=addGarmentPreset(state,'checkShirt')
    coat.regions.sleeves.fit.ease=9
    for(const id of first?['motoJacket','sandTop']:['sandTop','motoJacket'])addGarmentPreset(state,id)
    assert.deepEqual(state.wardrobe.items.filter(i=>i.visible).map(i=>i.type),['motoJacket','sandTop'])
    assert.equal(coat.regions.sleeves.fit.ease,9)
  }
})

test('the two belt ends have distinct lengths and fold forward when seated',()=>{
  const {body,frame}=dressForm(),item=addGarmentPreset({look:{}},'motoJacket')
  const cut=cutPanels(body,frame,item)
  const seated={...frame,joints:frame.joints.slice()}
  for(const side of ['l','r']){
    const knee=body.jointNames.indexOf('calf_'+side)*3
    const hip=body.jointNames.indexOf('thigh_'+side)*3
    seated.joints[knee+1]=frame.joints[hip+1]
    seated.joints[knee+2]+=.43
  }
  const p=cut.positions.slice()
  pose(cut,frame,seated,body,p,item)
  const lowest=[Infinity,Infinity]
  for(let k=0;k<cut.regions.length;k++){
    if(cut.regions[k]!=='belt')continue
    const i=k*3,side=Number(cut.positions[i]>0)
    if(cut.positions[i+1]<lowest[side])lowest[side]=cut.positions[i+1]
    if(cut.positions[i+1]<.86)assert.ok(p[i+2]>cut.positions[i+2]+.05)
  }
  assert.ok(lowest[0]<.86&&lowest[1]-lowest[0]>.048)
  assert.ok(p.every(Number.isFinite))
})
