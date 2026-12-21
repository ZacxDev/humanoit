// Local conversion only. No fitted shape or reference data belongs in the build.
import {readFile,writeFile,mkdir,realpath,rename,rm} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {resolveAsset} from '../services/epic-paths.mjs'
import {readEpic} from '../src/epic/archive.js'
import {Mesh} from 'three'
import {createNailMask} from '../src/extremities/nails.js'
import {createToePlates} from '../src/extremities/toe-plates.js'
import {fitFootsieLook} from './fit-footsie-look.mjs'
import {captureFeet,validateFeet} from '../src/extremities/foot-presets.js'
import {digitControls,toes} from '../src/extremities/controls.js'
import {createDigitSculpt} from '../src/extremities/sculpt.js'

// Match the fitted *rest* cage to native joint axes. Standing positions
// already contain pose, ground response and heel compression.
export function targetPositions(body,rig,side){
  return register(body,rig,side).target
}
function register(body,rig,side){
  const suffix=side==='left'?'_l':'_r'
  const joint=name=>3*body.jointNames.indexOf(name+suffix)
  const uv=rig.skin.geometry.attributes.uv.array
  // Studio stores the two native tiles in one normalized UV domain.
  // The welded index is the stable correspondence across UV seams.
  const lookup=new Map()
  for(let i=0;i<body.baseIndex.length;i++)
    lookup.set(body.uv[2*i]*.5+','+body.uv[2*i+1],body.baseIndex[i])
  const ids=Array.from({length:uv.length/2},(_,i)=>lookup.get(uv[2*i]+','+uv[2*i+1]))
  if(ids.includes(undefined)||rig.rest.length!==3*ids.length)throw Error('Incompatible foot UV topology')
  function frame(j,a,b,unit,read){
    const theta=Math.atan2(j[b]-j[a],j[b+2]-j[a+2])
    const c=Math.cos(theta),s=Math.sin(theta)
    const points=ids.map((id,i)=>{
      const [x,y,z]=read(id,i)
      return [c*x-s*z,y,s*x+c*z]
    })
    const z=points.filter((_,i)=>body.anchor[3*ids[i]+1]<.11).map(p=>p[2])
    const heel=Math.min(...z),length=Math.max(...z)-heel
    if(!(length>0&&Number.isFinite(length)&&j[a+1]>0))throw Error('Degenerate foot calibration')
    return {points,c,s,heel,length,ankle:j[a+1]*unit}
  }
  const a=joint('foot'),j=body.jointBase,p=body.anchor
  const native=frame(j,a,joint('ball'),.01,id=>
    [p[3*id]-.01*j[a],p[3*id+1],p[3*id+2]-.01*j[a+2]])
  const q=rig.rest,b=rig.bindJoints
  const source=frame(b,3,6,1,(_,i)=>[q[3*i],q[3*i+1]+b[4],q[3*i+2]])
  const {c,s}=native,scale=native.length/source.length
  const target=new Map()
  for(const [i,id] of ids.entries()){
    const [x,y,z]=source.points[i],u=x*scale,v=(z-source.heel)*scale+native.heel
    target.set(id,[.01*j[a]+c*u+s*v,y*native.ankle/source.ankle,.01*j[a+2]-s*u+c*v])
  }
  return {target,scale}
}

const sides=['left','right']
const rounded=x=>Math.round(x*1000)/1000
const dot=(u,v)=>{
  let d=0
  for(let i=0;i<u.length;i++)d+=u[i]*v[i]
  return d
}
// Bounded ridge solve in normalized slider units. Regularizing each slider
// discourages combinations that push neighboring toes through each other.
function solve(controls,measure){
  const bounds=controls.map(c=>Math.max(c.max,-c.min))
  const current=controls.map(()=>0)
  const digits=x=>Object.fromEntries(controls.map(({id},i)=>[id,rounded(bounds[i]*x[i])]))
  const evaluate=x=>measure(digits(x))
  const initial=evaluate(current)
  let base=initial
  for(let pass=0;pass<2;pass++){
    const columns=controls.map((c,i)=>{
      const step=(current[i]+.12>c.max/bounds[i]?-.12:.12)
      const x=current.slice()
      x[i]+=step
      return evaluate(x).map((v,k)=>(v-base[k])/step)
    })
    const gram=columns.map(a=>columns.map(b=>dot(a,b)))
    const b=columns.map(a=>-dot(a,base))
    const step=current.map(()=>0)
    for(let sweep=0;sweep<120;sweep++){
      for(let i=0;i<step.length;i++){
        const penalty=36
        const change=(b[i]-dot(gram[i],step)-penalty*(current[i]+step[i]))/(gram[i][i]+penalty)
        const limit=controls[i].min/bounds[i],high=controls[i].max/bounds[i]
        step[i]=Math.max(limit-current[i],Math.min(high-current[i],step[i]+change))
      }
    }
    const next=current.map((v,i)=>v+step[i])
    const error=evaluate(next)
    if(dot(error,error)>=dot(base,base))break
    current.splice(0,current.length,...next)
    base=error
  }
  const rms=x=>rounded(Math.sqrt(3*dot(x,x)/x.length))
  console.log('Native foot RMS in mm',rms(initial),'→',rms(base))
  return Object.fromEntries(Object.entries(digits(current)).filter(([,v])=>v!==0))
}
function fitSide(body,rig,side,sculpt,rest){
  const points=Array.from(targetPositions(body,rig,side)).filter(([i])=>body.anchor[3*i+1]<.15)
  // Leave the artist's aggregate controls and post-fit gap ratios neutral.
  const controls=digitControls.filter(c=>c.area==='Feet'&&c.kind==='shape'&&!c.plate&&
    c.group!=='Proportions'&&c.group!=='Toe gaps'&&c.id!=='footResidual'&&!c.id.includes('Nail'))
  const digits=solve(controls,values=>{
    const {positions:p}=sculpt(rest,{[side]:values})
    const error=new Float64Array(points.length*3)
    for(let i=0;i<points.length;i++){
      const [j,q]=points[i]
      for(let k=0;k<3;k++)error[3*i+k]=(p[3*j+k]-q[k])*1000
    }
    return error
  })
  return {...digits,toePlates:100,footResidual:100}
}
// Recover physical dimensions along the center lines of the original
// enamel UV chart. The fitted nail axes can diverge from the foot axis.
function dimensions({position,attributes},scale){
  const uv=attributes.uv.array
  return [0,1].map(axis=>{
    const indices=[0,1].map(end=>{
      let best=Infinity,index
      for(let i=0;i<uv.length;i+=2){
        const d=(uv[i+axis]-end)**2+(uv[i+1-axis]-.5)**2
        if(d<best){best=d;index=3*i/2}
      }
      return index
    })
    return scale*Math.hypot(...[0,1,2].map(j=>position[indices[0]+j]-position[indices[1]+j]))
  })
}
function fitPlates(body,actor,stand,digits){
  body.nailMask=createNailMask(body)
  const rest=body.anchor.slice(),wanted={}
  for(const side of sides){
    const {target,scale}=register(body,actor.raw.act.rig[side],side)
    for(const [i,point] of target)rest.set(point,3*i)
    wanted[side]=stand[side].digits.map(d=>dimensions(d.plate,scale))
    for(const id of toes)digits[side][id+'NailSeat']=60
  }
  const mesh=new Mesh()
  for(let pass=0;pass<3;pass++){
    const plates=createToePlates({body,mesh,rest,digits,look:{clothing:false,shade:'clay'}})
    let error=0
    for(const {name,geometry:g} of plates.group.children){
      const [side,id]=name.split(' ')
      const limits=g.groups[0]
      for(const [axis,dimension] of ['Width','Length'].entries()){
        const indices=g.index.array.subarray(limits.start,limits.start+limits.count)
        const points=Array.from(indices,i=>g.attributes.position.array[3*i+axis])
        const size=Math.max(...points)-Math.min(...points)
        const target=wanted[side][toes.indexOf(id)][axis]
        error+=(size-target)**2
        if(pass===2)continue
        const key=id+'NailPlate'+dimension
        const {min,max}=digitControls.find(c=>c.id===key)
        const value=(100+(digits[side][key]??0))*target/size-100
        digits[side][key]=rounded(Math.max(min,Math.min(max,value)))
      }
    }
    plates.dispose()
    console.log('Plate width/length RMS in mm',rounded(Math.sqrt(error/20)*1000))
  }
}
async function main(studio,out){
  if(!studio||!out)throw Error('Usage: node scripts/fit-footsie.mjs <private Studio directory> <private output directory>')
  await mkdir(out,{recursive:true,mode:0o700})
  const dir=await realpath(out)
  const root=await realpath(fileURLToPath(new URL('../',import.meta.url)))
  if(dir===root||dir.startsWith(root+'/'))throw Error('Use private storage outside the checkout')
  const body=await readEpic({bytes:await readFile(resolveAsset('public/epic/form-v1.bin'))})
  const rest={positions:body.anchor,joints:Float32Array.from(body.jointBase,x=>x*.01),rotations:body.jointRotation}
  const sculpt=createDigitSculpt(body)
  const runtime=resolve(studio,'private/runtime')
  const {createEvaluator}=await import(pathToFileURL(resolve(studio,'src/evaluator.js')))
  const actor=await createEvaluator({internal:false,fabric:false,take:'take01'})
  try{
    actor.loadFit(JSON.parse(await readFile(join(runtime,'take01-fit.json'),'utf8')))
    const stand=actor.evaluate(0,'stand')
    const digits={}
    for(const side of sides)digits[side]=fitSide(body,actor.raw.act.rig[side],side,sculpt,rest)
    fitPlates(body,actor,stand,digits)
    const identity=validateFeet(await fitFootsieLook(captureFeet({digits}),runtime))
    // Replace atomically without following a preexisting file symlink.
    const temp=join(dir,'.identity-'+randomUUID())
    try{
      await writeFile(temp,JSON.stringify(identity),{mode:0o600,flag:'wx'})
      await rename(temp,join(dir,'identity.json'))
    }finally{await rm(temp,{force:true})}
  }finally{actor.dispose()}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  await main(process.argv[2],process.argv[3])
