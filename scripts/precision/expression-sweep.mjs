// Compare two editable identities under identical expressions. Only the head
// surface is measured, in its local frame before neck placement or animation.
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {faceSettings} from '../../src/head/catalog.js'
import {sweep} from '../../src/precision/solve/expression-sweep.js'
export {projectedAreas,sweep} from '../../src/precision/solve/expression-sweep.js'
import {stateType} from '../../src/state/binary.js'

export async function readIdentity(rig,bytes){
  if(stateType(bytes)==='face'){
    const {importCreatorFace}=await import('../../src/state/face.js')
    return (await importCreatorFace({head:rig},bytes)).head
  }
  const {parseFace}=await import('../../src/precision/document.js')
  const value=JSON.parse(new TextDecoder().decode(bytes))
  const version=value?.head?value.version??1:1
  return parseFace({version,name:'Sweep',head:value?.head??value},rig).head
}

async function main(){
  const {values,positionals}=parseArgs({allowPositionals:true,options:{baseline:{type:'string'},channel:{type:'string'}}})
  if(positionals.length!==1)throw Error('Usage: node scripts/precision/expression-sweep.mjs candidate.face.json [--baseline prior.face] [--channel blink] (JSON or binary Creator face)')
  const {readEpic}=await import('../../src/epic/archive.js')
  let data,rig
  try{
    const {loadHead}=await import('../../src/head/index.js')
    data=await readEpic()
    rig=await loadHead(data)
    await rig.enableCreator()
  }catch(error){
    throw Error('Check character packages in Settings → Integrations → Packages. '+error.message)
  }
  const read=file=>readIdentity(rig,readFileSync(file))
  const baseline=values.baseline?await read(values.baseline):faceSettings()
  const evaluate=head=>rig.apply({positions:data.anchor},head).head.anchor
  const report=sweep(data.triangles,evaluate,baseline,await read(positionals[0]),values.channel)
  console.log(JSON.stringify({baseline:values.baseline?'provided':'neutral',...report}))
  if(report.flags.length)process.exitCode=1
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(error=>{console.error(error.message);process.exitCode=2})
}
