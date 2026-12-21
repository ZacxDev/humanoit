// Inputs, outputs and conversion programs are fixed by the release. The
// caller owns the staging directory. No character data is served from here.
import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {lstat,mkdtemp,open,readFile,rm,unlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {basename,isAbsolute,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {humanoitPaths} from '../humanoit-home.mjs'
import {conversionEnv,verifiedPython} from '../character-tools/python.mjs'
import {pythonFailure,verifiedOutput} from '../character-tools/results.mjs'
import pins from '../character-pins.json' with {type:'json'}
import recipe from './recipe.json' with {type:'json'}

const script=fileURLToPath(new URL('./convert.py',import.meta.url))

function runDna(args,{cwd,signal,input}){
  signal?.throwIfAborted()
  const configured=verifiedPython()||process.env.HUMANOIT_CHARACTER_PYTHON
  if(configured&&!isAbsolute(configured))throw Error('HUMANOIT_CHARACTER_PYTHON requires an absolute path.')
  const win=process.platform==='win32'
  const venv=join(humanoitPaths().sourceModels,'Momentum','venv',win?'Scripts/python.exe':'bin/python')
  const python=configured||(existsSync(venv)?venv:win?'python.exe':'python3')
  const env={PATH:process.env.PATH,HOME:cwd,TMPDIR:cwd,LANG:'en_US.UTF-8'}
  if(win)Object.assign(env,{SystemRoot:process.env.SystemRoot,USERPROFILE:cwd,TEMP:cwd,TMP:cwd})
  return new Promise((resolve,reject)=>{
    const job=execFile(python,['-IB',script,...args],{
      cwd,env:conversionEnv(env),windowsHide:true,maxBuffer:96*1024*1024,encoding:'buffer',timeout:300000
    },(err,stdout,stderr)=>{
      if(signal?.aborted)return reject(signal.reason)
      if(!err)return resolve(stdout)
      if(err.code==='ENOENT'||stderr?.includes('ModuleNotFoundError'))
        return reject(Error('Set HUMANOIT_CHARACTER_PYTHON to an absolute Python 3.10+ path with NumPy and restart the local service.'))
      reject(pythonFailure('DNA and posing',{...err,stderr}))
    })
    // Wait for the child to exit before the caller removes its staging files.
    const abort=()=>job.kill()
    signal?.addEventListener('abort',abort,{once:true})
    job.on('close',()=>signal?.removeEventListener('abort',abort))
    job.stdin?.on('error',()=>{}) // Child may exit before reading input.
    job.stdin?.end(input)
  })
}

async function sandbox(signal,run){
  signal?.throwIfAborted()
  const cwd=await mkdtemp(join(tmpdir(),'humanoit-dna-'))
  try{
    return await run(cwd)
  }finally{
    await rm(cwd,{force:true,recursive:true,maxRetries:3})
  }
}

export async function checkDna({signal}={}){
  try{
    await sandbox(signal,cwd=>runDna(['--check'],{cwd,signal}))
    return {available:true}
  }catch{
    signal?.throwIfAborted()
    const reason='Set HUMANOIT_CHARACTER_PYTHON to an absolute Python 3.10+ path with NumPy and restart the local service.'
    return {available:false,reason}
  }
}

export async function convertDna({sources,outputs,progress=()=>{},signal}){
  signal?.throwIfAborted()
  const paths=recipe.outputs.map(key=>outputs[key])
  if(paths.some(path=>!path||!isAbsolute(path))||new Set(paths).size!==paths.length)
    throw Error('Expected distinct staging paths for all dna outputs.')
  const records={}
  for(const expected of recipe.inputs){
    signal?.throwIfAborted()
    const name=basename(expected),pin=pins.inputs[name],path=sources[name]
    if(!path||!isAbsolute(path)||pin?.path!==expected||!pin.sha256)
      throw Error('Missing dna input · '+name)
    const info=await lstat(path).catch(()=>null)
    if(!info?.isFile()||info.size!==pin.bytes)throw Error('Invalid dna input · '+name)
    records[name]={path,bytes:pin.bytes,sha256:pin.sha256}
  }
  await sandbox(signal,async cwd=>{
    progress('Building DNA templates, posing controls and topology')
    await runDna([],{cwd,signal,input:JSON.stringify(records)})
    signal?.throwIfAborted()
    progress('Checking the DNA and posing files')
    // Verify all outputs before the first write. Only clean up files that
    // this invocation opened exclusively, never a caller's original files.
    const buffers=[]
    for(const [i,key] of recipe.outputs.entries()){
      signal?.throwIfAborted()
      buffers.push(verifiedOutput(key,await readFile(join(cwd,String(i)),{signal})))
    }
    const created=[]
    try{
      for(const [i,path] of paths.entries()){
        signal?.throwIfAborted()
        const file=await open(path,'wx',0o600)
        created.push(path)
        try{await file.writeFile(buffers[i],{signal})}finally{await file.close()}
      }
      signal?.throwIfAborted()
    }catch(error){
      await Promise.allSettled(created.map(path=>unlink(path)))
      throw error
    }
  })
}
