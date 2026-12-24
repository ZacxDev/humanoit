// Local stock study only. These files contain restricted geometry.
import {createHash} from 'node:crypto'
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {Vector3} from 'three'
import {head,data,rest} from '../../precision/measure.mjs'
import {faceSettings} from '../../../src/head/catalog.js'
import {buildDentition} from '../../../src/head/dentition.js'
import {posedJaws} from '../../../src/head/dental-frame.js'
import {HEAD} from '../../../src/head/archive.js'

process.umask(0o077)
export const dir='/tmp/hd-lipsculpt/'
mkdirSync(dir,{recursive:true,mode:0o700})
const h=faceSettings('neutral')
h.values.mouthWidth=2
h.expression={smile:.55}
h.rawExpression={mouthCornerUpL:.25,mouthCornerUpR:.25,mouthLowerLipBiteL:1,mouthLowerLipRollInL:.75,mouthUpperLipRaiseL:.65}
const model=head.apply(rest,h).head
export const base=model.anchor.slice(),anchor=data.anchor
const indices=[]
for(let j=0;j<data.triangles.length;j+=3){
  const [a,b,c]=data.triangles.subarray(j,j+3)
  if(Math.max(a,b,c)<HEAD)indices.push(a,b,c)
}
export const topology=Uint32Array.from(indices)
const shape=buildDentition(model.dentition)
const jaws=posedJaws(model,model.teeth,shape)
export const teeth=[],crowns=[]
for(const crown of shape.crowns){
  const offset=teeth.length/3
  for(let i=crown.start;i<crown.end;i++){
    const v=new Vector3().fromArray(shape.positions,3*i).applyMatrix4(jaws[+crown.lower])
    teeth.push(v.x,v.y,v.z)
  }
  for(let i=crown.first;i<crown.last;i++)crowns.push(shape.indices[i]-crown.start+offset)
}
export const bytes=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength)
const hash=a=>createHash('sha256').update(bytes(a)).digest('hex')
export const manifest={version:1,name:'LipCatch_L',side:'L',units:'metres',axes:'+X anatomical left, +Y up, +Z forward',space:'posed head before weld',
  pose:{preset:'neutral',mouthWidth:2,expression:h.expression,rawExpression:h.rawExpression},
  vertexCount:HEAD,baseSha256:hash(base),topologySha256:hash(topology),format:'little-endian uint32 index, float32 dx,dy,dz'}
if(process.argv[1]?.endsWith('/lip-sculpt/base.mjs')){
  for(const [key,array] of Object.entries({'base.f32':base,'head.u32':topology,'crowns.f32':Float32Array.from(teeth),'crowns.u32':Uint32Array.from(crowns)}))
    writeFileSync(dir+key,bytes(array))
  writeFileSync(dir+'base.json',JSON.stringify(manifest,null,2))
}

export function readRecords(id){
  if(!/^(v[1-8]|LipCatch_L)$/.test(id))throw Error('Expected a local Left sculpt')
  const meta=JSON.parse(readFileSync(dir+id+'.json','utf8'))
  const buf=readFileSync(dir+id+'.bin')
  if(meta.baseSha256!==manifest.baseSha256||meta.topologySha256!==manifest.topologySha256||
    meta.file!==id+'.bin'||!buf.length||buf.length!==meta.recordCount*16)throw Error('Mismatched sculpt')
  const result=[]
  let last=-1
  for(let j=0;j<buf.length;j+=16){
    const i=buf.readUInt32LE(j),delta=[4,8,12].map(k=>buf.readFloatLE(j+k))
    if(i<=last||i>=HEAD||!delta.every(Number.isFinite))throw Error('Invalid record')
    last=i
    result.push([3*i,...base.slice(3*i,3*i+3),...delta])
  }
  return result
}
