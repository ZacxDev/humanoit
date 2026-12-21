// Run after fit-footsie.mjs on the same private source and output folders.
// Vertex correspondence comes from the unrefined UV chart, so neither the
// opening pose nor the effects of standing pressure are baked into the feet.
import {readFile,writeFile,realpath} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {resolveAsset} from '../services/epic-paths.mjs'
import {readEpic} from '../src/epic/archive.js'
import {footTopology,residualFrame,installFootResidual} from '../src/extremities/foot-residual.js'
import {createDigitSculpt} from '../src/extremities/sculpt.js'
import {smooth} from '../src/math/mesh.js'
import {targetPositions} from './fit-footsie.mjs'

const sides=['left','right']
function channel(body,side,model,targets){
  const joint=name=>body.jointNames.indexOf(name+'_'+side[0])
  const {length,sin,cos}=residualFrame(model.joints,joint('foot'),joint('ball'))
  const records=[],p=model.positions
  for(const [id,q] of targets){
    const k=id*3
    // Crossfade into the original shin, leaving the upper seam stationary.
    const fade=smooth(.225,.106,body.anchor[k+1])
    if(!fade)continue
    const x=q[0]-p[k],y=q[1]-p[k+1],z=q[2]-p[k+2]
    const gain=fade/length
    records.push([id,gain*(cos*x-sin*z),gain*y,gain*(sin*x+cos*z)])
  }
  return records.sort((a,b)=>a[0]-b[0])
}

export function encodeResidual(body,model,targets){
  const [left,right]=sides.map(side=>channel(body,side,model,targets[side]))
  const bytes=new ArrayBuffer(16*(1+left.length+right.length))
  const data=new DataView(bytes)
  new Uint32Array(bytes,0,4).set([0x31524648,footTopology(body),left.length,right.length])
  let k=16
  for(const [id,x,y,z] of left.concat(right)){
    data.setUint32(k,id,true)
    data.setFloat32(k+4,x,true)
    data.setFloat32(k+8,y,true)
    data.setFloat32(k+12,z,true)
    k+=16
  }
  return bytes
}

function report(body,side,target,before,after){
  const rows=[...target].filter(([i])=>body.anchor[3*i+1]<.15)
  const rms=({positions:p})=>{
    let d=0
    for(const [i,t] of rows)for(let j=0;j<3;j++)d+=(p[3*i+j]-t[j])**2
    return (1000*Math.sqrt(d/rows.length)).toFixed(3)
  }
  console.log(side,rows.length,'vertices, RMS in mm',rms(before),'→',rms(after))
}

async function main(studio,out){
  if(!studio||!out)throw Error('Usage: node scripts/fit-foot-residual.mjs <private Studio directory> <private output directory>')
  const dir=await realpath(out)
  const root=await realpath(fileURLToPath(new URL('../',import.meta.url)))
  if(dir===root||dir.startsWith(root+'/'))throw Error('Use private storage outside the checkout')
  const identity=JSON.parse(await readFile(join(dir,'identity.json'),'utf8'))
  const body=await readEpic({bytes:await readFile(resolveAsset('public/epic/form-v1.bin'))})
  const rest={positions:body.anchor,joints:Float32Array.from(body.jointBase,x=>x*.01),rotations:body.jointRotation}
  const sculpt=createDigitSculpt(body)
  const digits=Object.fromEntries(sides.map(side=>[side,{...identity[side].digits,footResidual:100}]))
  const model=sculpt(rest,digits)
  const {createEvaluator}=await import(pathToFileURL(resolve(studio,'src/evaluator.js')))
  const actor=await createEvaluator({internal:false,fabric:false,take:'take01'})
  try{
    actor.loadFit(JSON.parse(await readFile(join(studio,'private/runtime/take01-fit.json'),'utf8')))
    actor.evaluate(0,'stand')
    const targets=Object.fromEntries(sides.map(side=>[side,targetPositions(body,actor.raw.act.rig[side],side)]))
    const bytes=encodeResidual(body,model,targets)
    installFootResidual(bytes)
    const fitted=sculpt(rest,digits)
    for(const side of sides)report(body,side,targets[side],model,fitted)
    await writeFile(join(dir,'residual.bin'),new Uint8Array(bytes),{mode:0o600})
  }finally{actor.dispose()}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  await main(process.argv[2],process.argv[3])
