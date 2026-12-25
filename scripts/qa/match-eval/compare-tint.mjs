// Emits only crop coordinates until all three runs have been supplied.
import {readFile} from 'node:fs/promises'
import {isDeepStrictEqual as same} from 'node:util'
import {decisions} from './compare-parity.mjs'
import {readTint} from './report.mjs'
import {runRenderer} from './renderer.mjs'

const [file,current,repeat,selected]=process.argv.slice(2)
const {images}=JSON.parse(await readFile(file))
const dirs=selected?[current,repeat,selected]:[current]
if(!current||!images.length||!!repeat!==!!selected||new Set(dirs).size!==dirs.length)
  throw Error('manifest current [repeat selected]')
const renderers=await Promise.all(dirs.map(runRenderer))
if(!renderers[0]||new Set(renderers).size!==1)throw Error('Inconsistent renderer')
const arms=await Promise.all(dirs.map((dir,i)=>readTint(dir,images,i===2?'select':'current')))
function frame(face){
  const a=face.points[33],b=face.points[263],s=face.recropped?.8:1
  return [s*(a.x+b.x)/2,s*(a.y+b.y)/2,s*Math.hypot(a.x-b.x,a.y-b.y)]
}
function frozen(r){
  const fit=decisions({...r,parity:r.tint})
  return {...fit,camera:r.camera,mesh:r.tint.mesh,original:r.tint.trials[0].value}
}
let failed=false
const rows=arms[0].map((r,i)=>{
  const key=r.image.key
  const crops={key,photo:frame(r.found.face),render:frame(r.render)}
  if(!selected)return crops
  const base=frozen(r)
  for(const arm of arms.slice(1)){
    const other=frozen(arm[i])
    const changes=Object.keys(base).filter(k=>!same(base[k],other[k]))
    if(changes.length){
      failed=true
      console.error(key,arm===arms[1]?'repeat':'selected',changes)
    }
  }
  const {trials,index,ms}=arms[2][i].tint
  return {...crops,values:trials.map(t=>t.value),errors:trials.map(t=>t.error),index,ms}
})
console.log(JSON.stringify(rows))
if(failed)process.exitCode=1
