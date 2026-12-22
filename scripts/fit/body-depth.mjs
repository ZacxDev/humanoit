// Read-only diagnostics for standing Creator models. A drawing has no
// measurements of the surface between its outlines. Keep these independent
// of silhouette scores and use the actual preview geometry for the nape.
import {backFrame} from '../../src/epic/back-surface.js'
import {edgeSamples,outlineRows} from '../../src/app/auto-align/outline.js'
import {backSection} from '../../src/app/auto-align/drawing-back.js'
import {primaryProportions,editProportions} from '../../src/epic/proportions.js'
import {contourControls} from '../../src/epic/contour.js'
import {breastControls} from '../../src/epic/breasts.js'
import {folded} from '../../src/precision/solve/step.js'

const diff=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?a-b:null

// One 96 mm strip with a 60 mm inner chord. This distinguishes a recessed
// spine from a sloping or simply wide back. Reject a ray that only hit the
// far wall or a limb. Dimensions in the material atlas are in metres.
function backStrip(body,p,x,y){
  const xs=Array.from({length:49},(_,i)=>x+(i-24)*.002)
  const row=backSection(body,p,xs,y)
  if(!row||row.some(r=>r.point[2]>=0||Math.abs(r.point[0])>.196))return null
  const z=row.map(r=>r.z*1000)
  return {yMm:y*1000,rangeMm:Math.max(...z)-Math.min(...z),
    recessMm:z[24]-(z[9]+z[39])/2,sideDifferenceMm:z[9]-z[39]}
}

// Same ray query from the front by reversing the Z axis. Record both
// the projecting surface and the midline to separate volume from posture.
function frontPeak(body,p,frame,levels){
  const {base,center,height,radius}=frame
  const xs=Array.from({length:25},(_,i)=>center+(i-12)*radius*.05)
  let peak,middle
  for(const level of levels){
    const y=base+height*level
    const row=backSection(body,p,xs,y)
    if(!row||row.some(r=>r.point[2]<=0||Math.abs(r.point[0])>.196))return null
    for(const [i,{z}] of row.entries()){
      const hit={heightFraction:level,xMm:1000*(xs[i]-center),yMm:y*1000,zMm:-1000*z}
      if(!peak||hit.zMm>peak.zMm)peak=hit
      if(i===12&&(!middle||hit.zMm>middle.zMm))middle=hit
    }
  }
  return {peak,middle}
}

export function torsoDepth(body,model){
  const frame=backFrame(body,model.restJoints)
  const p=model.restPositions
  if(!frame||!p)return null
  const {center,base,height}=frame
  const reversed=p.slice()
  for(let i=2;i<reversed.length;i+=3)reversed[i]=-p[i]
  const chest=frontPeak(body,reversed,frame,[.64,.67,.70,.73,.76,.79,.82,.85,.88])
  const abdomen=frontPeak(body,reversed,frame,[.38,.41,.44,.47,.50,.53])
  const back=[.4,.78,.94,1,1.02].map(level=>({level,strip:backStrip(body,p,center,base+height*level)}))
  return {chest,abdomen,back,
    chestLeadMm:diff(chest?.peak.zMm,abdomen?.peak.zMm),
    midlineLeadMm:diff(chest?.middle.zMm,abdomen?.middle.zMm),
    bladeRecessMm:back[3].strip?.recessMm??null,lumbarRecessMm:back[0].strip?.recessMm??null}
}

// Swap X and Y to sweep a vertical line in one pass through the posed
// triangles. The illustrated skull and stitched collar replace native skin.
export function napeStrip(body,model,display){
  const frame=backFrame(body,model.joints),joint=body.jointNames.indexOf('neck_01')*3
  if(!frame||joint<0)return null
  const shoulder=frame.base+frame.height,neck=model.joints[joint+1]
  if(!(neck>shoulder&&neck-shoulder<.25))return null
  const positions=display?display(model).positions:model.positions
  const p=positions.slice()
  for(let i=0;i<p.length;i+=3){
    p[i]=positions[i+1]
    p[i+1]=positions[i]
  }
  const ys=Array.from({length:Math.floor((neck-shoulder)*1000)+109},(_,i)=>shoulder+(i-60)*.001)
  const row=backSection({anchor:p,triangles:display?.triangles??body.triangles},p,ys,model.joints[joint])
  return row?.map(({z},i)=>[ys[i]*1000,-z*1000])??null
}

// Match by original hip-to-neck station, never by rank among visible
// edges. The span itself can disappear before edgeSamples sees the row.
export function chestGaps(edges,sign,baseline){
  const gapsMm={}
  for(const {axis,gap,region,sign:s} of edges){
    if(region!=='Chest'||sign!==s||!Number.isFinite(gap))continue
    if(!Number.isInteger(axis.station))throw Error('Missing outline station. Use the matching development editor.')
    gapsMm[axis.station]=gap
  }
  const seen=Object.keys(gapsMm).map(Number)
  const mae=(rows,values)=>rows.length?rows.reduce((s,i)=>s+Math.abs(values[i]),0)/rows.length:null
  const result={n:seen.length,gapsMm,meanAbsMm:mae(seen,gapsMm),
    meanMm:seen.length?seen.reduce((s,i)=>s+gapsMm[i],0)/seen.length:null}
  if(baseline){
    const stations=seen.filter(i=>Number.isFinite(baseline.gapsMm[i]))
    const reference=mae(stations,baseline.gapsMm),trial=mae(stations,gapsMm)
    result.paired={n:stations.length,stations,baselineMaeMm:reference,probeMaeMm:trial,
      deltaMaeMm:diff(trial,reference)}
  }
  return result
}

export function sideChest(body,model,views,baseline){
  const side=views.find(v=>v.side)
  if(!side)return null
  const edges=edgeSamples(outlineRows(body,model,[side]))
  return {front:chestGaps(edges,-1,baseline?.front),back:chestGaps(edges,1,baseline?.back)}
}

// Probe each direction independently, skipping out-of-range edits.
function trials(detail){
  const out=[]
  for(const [fields,group,id,step] of [
    [primaryProportions,'proportions','ribZ',5],[primaryProportions,'proportions','ribDepth',5],
    [breastControls,'breasts','projection',5],[contourControls,'localContours','bladeRelief',2],
    [contourControls,'localContours','spineRelief',2]
  ]){
    const {min,max,unit}=fields.find(c=>c.id===id)
    for(const delta of [step,-step]){
      const next=structuredClone(detail)
      let entries
      if(group==='breasts'){
        const volume=next.breasts??={}
        volume.left??={}
        volume.right??={}
        entries=[volume.left,volume.right]
      }else if(group==='proportions')entries=[editProportions(next)]
      else{
        next.localContours??={}
        entries=[next.localContours]
      }
      if(!entries.every(o=>(o[id]??0)+delta<=max&&(o[id]??0)+delta>=min))continue
      for(const o of entries)o[id]=(o[id]??0)+delta
      out.push({id,delta,unit,next})
    }
  }
  return out
}

export function depthProbes(ctx,views,after,baseline){
  if(!after)return []
  const {body}=ctx,state=ctx.snapshot(),reference=ctx.model.restPositions.slice()
  try{
    return trials(state.detail).map(({id,delta,unit,next})=>{
      const m=ctx.fitIdentity(false,{...state,detail:next})
      const value=torsoDepth(body,m)
      const change=key=>diff(value?.[key],after[key])
      return {id,delta,unit,
        chestLeadDeltaMm:change('chestLeadMm'),midlineLeadDeltaMm:change('midlineLeadMm'),
        bladeRecessDeltaMm:change('bladeRecessMm'),lumbarRecessDeltaMm:change('lumbarRecessMm'),
        foldRisk:folded(body.triangles,reference,m.restPositions,body.vertexCount),
        sideChest:sideChest(body,m,views,baseline),
        overlap:views.map(v=>({angle:v.angle,full:v.scoreShared(m)}))}
    })
  }finally{
    // The editor reuses pose buffers during evaluation.
    ctx.draw()
  }
}
