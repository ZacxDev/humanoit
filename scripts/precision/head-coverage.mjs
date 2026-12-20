// Independent checks beyond fitSurface's facial crop. The welded rest
// template determines the bands, so an edit cannot drop a difficult area.
import {Matrix4} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {allPresets} from '../../src/head/catalog.js'
import {HEAD} from '../../src/head/archive.js'
import {point,skinSamples} from '../../src/precision/solve/surface.js'

function region({x,y,z}){
  if(y>=87)return 'Crown'
  if(y>=-60&&z<=-104)return 'Back'
  if(y>=-46&&y<=14&&z>=-85&&z<=-25&&Math.abs(x)>=78)return x>0?'LeftEar':'RightEar'
}

// Query in the prepared scan frame. Building a second BVH over the uncut
// mesh is necessary because the slider solver trims off the back of the head.
export function headSampler({data,scan,registration}){
  const matrix=new Matrix4().fromArray(registration.matrix)
  const scale=matrix.getMaxScaleOnAxis()
  if(!Number.isFinite(scale)||!scale||!matrix.determinant())throw Error('Invalid scan registration')
  matrix.invert()
  const bvh=new MeshBVH(scan,{indirect:true})
  const rows=[]
  const seen=new Set()
  for(let i=0;i<Math.min(HEAD,data.anchor.length/3);i++){
    const u=point(data.anchor,i),name=region(u)
    if(!name)continue
    const bin=name+u.toArray().map(x=>Math.floor(x/5)).join('/')
    if(seen.has(bin))continue
    seen.add(bin)
    rows.push({i,name})
  }
  return positions=>{
    const groups={Crown:[],Back:[],LeftEar:[],RightEar:[]}
    for(const {i,name} of rows){
      const q=point(positions,i).applyMatrix4(matrix)
      const d=bvh.closestPointToPoint(q)?.distance*scale
      if(!Number.isFinite(d))throw Error('Missing head coverage sample')
      groups[name].push(d)
    }
    return Object.fromEntries(Object.entries(groups).map(([name,row])=>{
      const n=row.length
      row.sort((a,b)=>a-b)
      return [name,{n,meanMm:n?row.reduce((a,b)=>a+b,0)/n:null,p90Mm:row[Math.floor(.9*n)]??null,maxMm:row.at(-1)??null}]
    }))
  }
}

export function headCoverage(args){
  return headSampler(args)(args.positions)
}

// Measure real responses in both directions from the same identity. Scans
// can include hair or lack the back entirely. Never apply a probe blindly.
export function coverageProbes({data,head,pose,measure,positions}){
  const skin=skinSamples(data).filter(s=>s.hold)
  const rows=[]
  for(const id of ['forehead','skullDepth','earAngle','earHeight','earSize']){
    const expected=head.values?.[id]??allPresets[head.preset]?.values?.[id]??0
    for(const delta of [-20,20]){
      const value=Math.min(100,Math.max(-100,expected+delta))
      if(value===expected)continue
      const trial=pose({...head,values:{...head.values,[id]:value}})
      const coverage=measure(trial)
      let facePeakMm=0
      for(const {i} of skin)facePeakMm=Math.max(facePeakMm,point(positions,i).distanceTo(point(trial,i)))
      rows.push({id:'face.'+id,expected,value,coverage,facePeakMm})
    }
  }
  return rows
}
