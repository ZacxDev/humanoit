import {Vector3} from 'three'
import {cameraForReference} from '../reference-camera.js'

// The probe camera: the reference camera of a front photo (`camera` from its face placement) aimed at the head of
// `model`, for a w x h frame. Shared by frontProbe (fit-iris.js) and the nose fit's native views
// (match-image/nose/probe.js).
export function probeView(ctx,model,camera,w,h){
  const view=cameraForReference()('Front',camera,w,h,w/.20,w/2,h/2)
  const center=new Vector3().fromArray(model.joints,ctx.body.jointNames.indexOf('head')*3)
  center.y+=.052;center.z+=.024
  view.position.add(center).add(ctx.stage.figure.group.position)
  view.updateMatrixWorld()
  return view
}
