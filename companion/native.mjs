import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {homedir} from 'node:os'
import {posix,win32} from 'node:path'
import {fileURLToPath} from 'node:url'
import {cacheEnv,humanoitPaths} from '../services/humanoit-home.mjs'

const solve=fileURLToPath(new URL('../scripts/cloth-bake/solve.py',import.meta.url))
const garment=fileURLToPath(new URL('../scripts/cloth-bake/garment.py',import.meta.url))
const speech=fileURLToPath(new URL('../scripts/speech/metahuman.py',import.meta.url))

function runProbe({program,args,options},timeout,input){
  return new Promise((resolve,reject)=>{
    const child=execFile(program,args,{...options,timeout,killSignal:'SIGKILL',maxBuffer:256*1024,
      encoding:'buffer'},(error,stdout)=>error?reject(error):resolve(stdout))
    child.stdin.on('error',()=>{}) // Early exit is handled by the callback.
    child.stdin.end(input)
  })
}

function cachedProbe(check,reason){
  let pending,expires=0
  return async()=>{
    if(!pending||Date.now()>=expires){
      // Share a cold kernel build across tabs. Recheck failures promptly after setup.
      expires=Infinity
      pending=check().then(backend=>({available:true,backend}),
        ()=>({available:false,backend:null,reason})).then(status=>{
        expires=Date.now()+(status.available?60000:2000)
        return status
      })
    }
    return pending
  }
}

// The probes and jobs must use identical interpreters, checkpoints and import paths.
// Only pass variables needed by the native libraries, never the editor's API keys.
export function nativeRuntime({platform=process.platform,arch=process.arch,env=process.env,home=homedir(),probe=runProbe}={}){
  const windows=platform==='win32'
  const path=windows?win32:posix
  const paths=humanoitPaths({env,home,platform,arch})
  const root=paths.cloth
  const python=windows?'Scripts/python.exe':'bin/python'
  const source=path.join(root,'source')
  // Kernel and native-library caches stay under the data root.
  const base={HOME:home,PYTHONNOUSERSITE:'1',PYTHONUTF8:'1',...cacheEnv(paths)}
  for(const key of ['PATH','TMPDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','SYSTEMROOT',
    'PROGRAMDATA','PROGRAMFILES','SYSTEMDRIVE','COMSPEC','INCLUDE','LIB','LIBPATH','CUDA_PATH',
    'CUDA_VISIBLE_DEVICES','LD_LIBRARY_PATH']){
    if(env[key]!==undefined)base[key]=env[key]
  }

  function bakeCommand(backend,progress=false,optimizer){
    const metal=backend==='metal'
    const args=backend?['-u','-B',garment]:['-B',solve]
    if(backend&&backend!=='auto')args.push('--backend',backend)
    if(!backend&&optimizer==='metal')args.push('--metal-optimizer')
    if(!backend&&progress)args.push('--progress')
    const imports=backend?[source,path.join(root,'metal/src')]:[source]
    const childEnv={...base,NEDO_PATH:source,PYTHONPATH:metal?'':imports.join(path.delimiter)}
    if((backend==='auto'||backend==='cuda')&&env.HUMANOIT_CUDA_GRAPH==='1')childEnv.HUMANOIT_CUDA_GRAPH='1'
    return {program:path.join(root,metal?'metal/.venv':'venv',python),args,
      options:{windowsHide:true,env:childEnv}}
  }

  const assets=paths.speech
  const voiceCommand={program:path.join(assets,'.venv',python),args:['-B',speech,'--pcm'],
    options:{windowsHide:true,env:base}}
  const voiceFiles=[voiceCommand.program,path.join(assets,'face.bin'),
    path.join(assets,'epic/Source/MetaHumanSpeech2Face/Private/DataDefs.h'),
    ...['AnimationDecoder','AudioEncoder'].map(kind=>path.join(assets,'epic/data/NNE_AudioDrivenAnimation_'+kind+'.uasset'))]
  const voiceInstalled=()=>voiceFiles.every(file=>existsSync(file))

  async function checkBake(backend,timeout,allowed,optimizer){
    const command=bakeCommand(backend,false,optimizer)
    command.args.push('--probe')
    const result=await probe(command,timeout)
    const report=JSON.parse(result.toString().trim().split('\n').at(-1))
    if(!allowed.includes(report.backend))throw Error('Unexpected cloth backend')
    return report.backend
  }

  const probes={
    cloth:cachedProbe(async()=>{
      if(platform==='darwin'&&arch==='arm64'){
        try{return await checkBake(null,15000,['metal'],'metal')}
        catch{/* A CPU-only install can still fit every tailored cut. */}
      }
      return checkBake(null,15000,['cpu'])
    },'The local NeDO cloth solver is missing or failed its self-test.'),
    garment:cachedProbe(async()=>{
      if(platform==='darwin'){
        try{return await checkBake('metal',12000,['metal'])}
        catch{return checkBake('cpu',23000,['cpu'])}
      }
      // The portable probe tries CUDA first and exercises the CPU if needed.
      return checkBake('auto',35000,['cuda','cpu'])
    },'No working pattern solver was found on this machine.'),
    voice:cachedProbe(async()=>{
      // Test the actual encoder, decoder and face mapping with 200 ms of silence.
      const frames=3200
      const result=await probe(voiceCommand,15000,Buffer.alloc(frames*4))
      if(result.length<16||result.toString('ascii',0,4)!=='UHV1'||result.readUInt32LE(4)!==frames||
        result.length!==16+result.readUInt32LE(8)+result.readUInt32LE(12)*2*(frames/320))
        throw Error('Invalid speech result')
      return 'cpu'
    },'The local MetaHuman speech models or Python environment are missing or failed their self-test.')
  }

  async function nativeCapabilities(key){
    const keys=Object.keys(probes).filter(name=>key===undefined||key===name)
    return Object.fromEntries(await Promise.all(keys.map(async name=>[name,await probes[name]()])))
  }
  return {root,paths,nativeCapabilities,bakeCommand,voiceCommand,voiceInstalled}
}

export const {nativeCapabilities,bakeCommand,voiceCommand,voiceInstalled}=nativeRuntime()
