// Only process configuration selects an interpreter. Editors and projects
// supply neither commands nor paths to this adapter.
import {execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import {promisify} from 'node:util'
import {isAbsolute,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {lstat,writeFile} from 'node:fs/promises'
import {humanoitPaths} from '../humanoit-home.mjs'
import files from '../pack-files.json' with {type:'json'}
import pins from '../character-pins.json' with {type:'json'}
import {SetupError} from '../character-download.mjs'
import {compressHead} from './archive.mjs'
import {conversionEnv,verifiedPython} from '../character-tools/python.mjs'

const run=promisify(execFile)
const windows=process.platform==='win32'
const program=fileURLToPath(new URL('./convert.py',import.meta.url))
const packageKey='Runtime/head/model-v1.bin'
const payloadSize=34893516
const payloadHash='90ef72cd732260578abc779c5f3678b02c6944ee3b01bf956458fe279b76c9f5'
const sha=data=>createHash('sha256').update(data).digest('hex')

export function verifyAndPackHead(payload){
  const hash=sha(payload)
  if(payload.length!==payloadSize||hash!==payloadHash)
    throw new SetupError('Face model data differed after conversion. Please report '+process.platform+' '+process.arch+
      ', '+payload.length+' bytes, SHA-256 '+hash+'. Verified downloads were kept.')
  const packed=compressHead(payload)
  const expected=files[packageKey]
  if(packed.length!==expected.bytes||sha(packed)!==expected.sha256)
    throw new SetupError('Face model data verified, but compression failed verification. Update Companion. Verified downloads were kept.')
  return packed
}

export async function checkPython({signal,modules=['numpy','scipy']}={}){
  signal?.throwIfAborted()
  const ready=verifiedPython()
  if(ready&&modules.every(name=>['numpy','scipy'].includes(name)))return {available:true,python:ready}
  const explicit=process.env.HUMANOIT_CHARACTER_PYTHON
  if(explicit&&!isAbsolute(explicit))
    return {available:false,reason:'HUMANOIT_CHARACTER_PYTHON requires an absolute path.'}
  const momentum=process.env.MHR_ASSETS_DEST||join(humanoitPaths().sourceModels,'Momentum')
  const candidates=explicit?[explicit]:[
    join(momentum,'venv',windows?'Scripts/python.exe':'bin/python'),windows?'python.exe':'python3'
  ]
  // -I ignores the working directory, PYTHONPATH and user customization.
  const probe='import sys,importlib;sys.version_info >= (3,10) or sys.exit(2);[importlib.import_module(m) for m in sys.argv[1:]]'
  for(const python of candidates){
    try{
      await run(python,['-IB','-c',probe,...modules],{env:conversionEnv(),windowsHide:true,signal,timeout:120000})
      return {available:true,python}
    }catch{signal?.throwIfAborted()}
  }
  const needs=modules.length?' with '+modules.join(' and '):''
  return {available:false,reason:'Set HUMANOIT_CHARACTER_PYTHON to a Python 3.10+ interpreter'+needs+' and restart the local service.'}
}

export async function checkHead({signal}={}){
  const {available,reason}=await checkPython({signal,modules:['numpy']})
  return available?{available}:{available,reason}
}

export async function convertHead({sources,output,signal,progress=()=>{}}){
  signal?.throwIfAborted()
  if(!output||!isAbsolute(output)||await lstat(output).catch(e=>{if(e.code!=='ENOENT')throw e}))
    throw Error('Expected a new head package staging path.')
  const job={}
  for(const key of pins.groups.head.inputs){
    const path=sources?.[key],pin=pins.inputs[key]
    if(!path||!isAbsolute(path)||!pin?.sha256)throw Error('Missing head model input: '+key)
    const info=await lstat(path)
    if(!info.isFile()||info.size!==pin.bytes)throw Error('Incompatible head model input: '+key)
    job[key]=[path,pin.bytes,pin.sha256]
  }
  const {available,reason,python}=await checkPython({signal,modules:['numpy']})
  if(!available)throw Error(reason)
  progress('Building the head, rig and expression tables')
  signal?.throwIfAborted()
  // Python rechecks each source's digest before decoding it. Pass paths on
  // stdin to avoid command line exposure. Only verified output goes to disk.
  const task=run(python,['-IB',program],{signal,env:conversionEnv(),timeout:180000,windowsHide:true,
    encoding:'buffer',maxBuffer:payloadSize+65536})
  task.child.stdin.on('error',()=>{}) // Early exit rejects task itself.
  task.child.stdin.end(JSON.stringify(job))
  let data
  try{
    data=(await task).stdout
  }catch(error){
    signal?.throwIfAborted()
    const reason=error.killed?'timeout':Number.isInteger(error.code)?'exit '+error.code:'process error'
    throw new SetupError('The head model could not be built. Python conversion failed ('+reason+'). Verified downloads were kept.')
  }
  progress('Verifying the head model')
  signal?.throwIfAborted()
  const packed=verifyAndPackHead(data)
  signal?.throwIfAborted()
  await writeFile(output,packed,{flag:'wx',mode:0o600})
}
