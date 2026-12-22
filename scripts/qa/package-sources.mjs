// Metadata only. This never accepts terms, retrieves models or updates pins.
import {readFile} from 'node:fs/promises'
import {characterSourceUrl} from '../../services/character-download.mjs'
import {managed} from '../../services/package-catalog.mjs'
import {anatomyArchive} from '../../services/anatomy-source.mjs'
import pins from '../../services/character-pins.json' with {type:'json'}
import {pythonTargets} from '../../services/managed-python.mjs'

const sources=new Map()
for(const item of Object.values(pins.inputs))
  sources.set(characterSourceUrl(item),item.compressed)
for(const item of Object.values(managed))
  sources.set(item.url,item.url===anatomyArchive.url?anatomyArchive.bytes:item.bytes)
for(const {wheels} of Object.values(pythonTargets)){
  const spec=await readFile(new URL('../../services/character-tools/'+wheels+'.txt',import.meta.url),'utf8')
  for(const line of spec.trim().split(/\r?\n/)){
    const url=new URL(line.split(' ')[0])
    if(url.origin!=='https://files.pythonhosted.org')throw Error('Unexpected wheel host')
    sources.set(url.href,null)
  }
}

async function check(url,expected){
  const response=await fetch(url,{method:'HEAD',redirect:'error',headers:{'accept-encoding':'identity'},
    signal:AbortSignal.timeout(15000)})
  if(response.status!==200)throw Error('HTTP '+response.status)
  const length=response.headers.get('content-length')
  if(expected!==null&&length!==null&&Number(length)!==expected)
    throw Error('Expected '+expected+' bytes, received '+length)
  if(url===anatomyArchive.url&&response.headers.get('accept-ranges')!=='bytes')
    throw Error('Anatomy ZIP does not advertise byte ranges')
}
const queue=[...sources]
async function worker(){
  while(queue.length){
    const [url,size]=queue.shift()
    try{await check(url,size)}
    catch{
      try{await check(url,size)}
      catch(error){
        console.error(url+' · '+error.message)
        process.exitCode=1
      }
    }
  }
}
await Promise.all(Array.from({length:4},worker))
console.log('Checked '+sources.size+' editor package and Python wheel URLs with HEAD.')
