// Independent synthetic tagged records. No saved projects or third-party assets.
import {zipSync} from 'fflate'

function integer(n){
  const buffer=Buffer.alloc(4)
  buffer.writeUInt32LE(n)
  return buffer
}
function floats(...values){
  const buffer=Buffer.alloc(4*values.length)
  values.forEach((n,i)=>buffer.writeFloatLE(n,i*4))
  return buffer
}
function fields(record){
  const keys=Object.keys(record)
  const values=Object.values(record).map(value=>{
    if(typeof value==='string')return [15,Buffer.from(value)]
    if(typeof value==='number')return Number.isInteger(value)?[4,integer(value)]:[6,floats(value)]
    if(Buffer.isBuffer(value))return [12,value]
    if(!Array.isArray(value))return [22,fields(value)]
    const rows=value.map(fields)
    const data=rows.length?[Buffer.from([22]),...rows.map(row=>integer(row.length)),...rows]:[]
    return [20,Buffer.concat([integer(rows.length),...data])]
  })
  return Buffer.concat([
    Buffer.from([keys.length,...keys.map(key=>key.length),...values.map(([type])=>type)]),
    ...values.map(([,data])=>integer(data.length)),...keys.flatMap((key,i)=>[Buffer.from(key),values[i][1]])
  ])
}

export function zfab(){
  const mapPhysical={fSuK:100000,fSvK:10000,fBuK:500,fBvK:3500,fDensity:.00018,
    fFriction:.04,fThickness:.5,fHK:10000}
  const fabric=fields({qsFabricNameUTF8:'Synthetic cotton',mapPhysical})
  return Buffer.from(zipSync({'test.fab':fabric}))
}

export function zmod(){
  // A trapezoidal panel with an independent metric boundary and identity transform.
  const points=[[0,0],[260,0],[290,-310],[-30,-310]]
  const mapShape2D={
    mapTransformer2D:{m3Matrix:floats(1,0,0,0,1,0,0,0,1)},
    listPoint:points.map(([x,y])=>({v2Position:floats(x,y)})),
    listLine:points.map((_,i)=>{
      const j=(i+1)%points.length
      return {uiStartPointIndex:i,uiEndPointIndex:j,
        listMeshPoint:[i,j].map(uiMeshPointIndex=>({uiMeshPointIndex}))}
    })
  }
  const mapFabricShape2D={mapMesh2D:{baRest:floats(...points.flat())},listGrainLineInfo:[]}
  const panel={mapShape2D,mapFabricShape2D,mapElement:{qsNameUTF8:'Front'}}
  const mapPatternBlock={mapPatterns:{listPattern:[panel]},mapP2P:{listSeamLinePairGroup:[]}}
  const mapPatternEditor={mapPatternBlock,mapBlockInfo:{strFileName:'Synthetic apron'}}
  return Buffer.from(zipSync({'test.blo':fields({mapPatternEditor,listFabric:[]})}))
}
