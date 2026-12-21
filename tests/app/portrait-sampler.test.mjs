import {test} from 'node:test'
import assert from 'node:assert/strict'
import {makeLight} from '../../src/studio/rig-light.js'
import {resolvePipeline} from '../../src/studio/preview-pipelines.js'
import {Scene,Vector3} from 'three'
import {portraitCamera,bindPortraitLook} from '../../src/app/auto-align/portrait-sampler.js'
import {cameraForReference} from '../../src/app/reference-camera.js'

// Independent board-space transform including the CSS reference rotation,
// the non-square effective detector pixels, and its optional fallback flip.
test('sampled portrait landmarks stay on the board in whole frames, crops and mirrored retries',()=>{
  const pivot=new Vector3(.07,1.58,.039)
  for(const ortho of [false,true])for(const reverse of [false,true]){
    const photo={width:904,height:1125,ratio:901/1125,reverse}
    const camera={ortho,focal:68,size:96,yaw:2.8,pitch:8,roll:-.45,x:.012,y:.006,frame:.31,pivot:0}
    const item={camera,height:.393,x:-.0057,y:-.0436,rotation:1.53}
    const reference=cameraForReference()('Front',camera,730,810,2870,355,432)
    for(const rect of [undefined,{x:29,y:305,width:641,height:103}]){
      const sampler=portraitCamera(item,photo,pivot,rect)
      for(const v of [[0,0,.1],[.052,.02,.084],[-.048,.01,.12]]){
        const pt=new Vector3(...v),p=pt.clone().project(reference)
        const x=((1+p.x)*365-355)/2870-item.x
        const y=(432-(1-p.y)*405)/2870-item.y
        const theta=item.rotation*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta)
        const expectedX=photo.width*(.5+(reverse?-1:1)*(x*c-y*s)/(item.height*photo.ratio))
        const expectedY=photo.height*(.5-(x*s+y*c)/item.height)
        const q=pt.add(pivot).project(sampler)
        const u=(1+(reverse?-q.x:q.x))*(rect??photo).width/2+(rect?.x??0)
        const w=(1-q.y)*(rect??photo).height/2+(rect?.y??0)
        assert.ok(Math.abs(u-expectedX)<1e-6)
        assert.ok(Math.abs(w-expectedY)<1e-6)
      }
    }
  }
})

test('portrait lighting matches viewport gains and spot shadows without editing the next trial',()=>{
  const source={shade:'studio',light:'softbox',exposure:.25,keyPower:88,fillPower:34,edgePower:80,
    ambientPower:74,showHair:true,browDensity:50,browFill:23,keySpot:true,keyDiameter:26,
    pipelineSettings:{realistic:{exposure:-.75,key:125,fill:50,ambient:75,edge:75}}}
  const original=structuredClone(source)
  const sample=makeLight(new Scene()),viewport=makeLight(new Scene())
  let disk,applied
  const figure={update:(_,look)=>{applied=look},surface:{keyDisk:{update:scale=>{disk=scale}}}}
  try{
    const expected=resolvePipeline(source).look
    viewport.setMood(expected.light,expected)
    bindPortraitLook(figure,sample,{},source,{hideHair:true,hideBrows:true})
    assert.equal(applied.exposure,-.5)
    assert.equal(applied.keyPower,110)
    assert.equal(applied.fillPower,17)
    assert.equal(applied.browDensity,0)
    assert.equal(applied.showHair,false)
    for(const lamp of ['activeKey','activeFill','edge','hemi'])
      assert.equal(sample[lamp].intensity,viewport[lamp].intensity)
    assert.ok(disk>0)
    bindPortraitLook(figure,sample,{},source,{})
    assert.deepEqual(applied,expected)
    assert.deepEqual(source,original)
    bindPortraitLook(figure,sample,{},{...source,keySpot:false},{})
    assert.equal(disk,0)
  }finally{sample.dispose();viewport.dispose()}
})
