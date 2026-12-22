// Conversion tools live in Companion's private store. Only the local installer
// and a reviewed package install may download them. A check stays offline.
import {execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import {realpathSync} from 'node:fs'
import {lstat,mkdir,mkdtemp,readFile,realpath,rename,rm,writeFile} from 'node:fs/promises'
import {release} from 'node:os'
import {basename,isAbsolute,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {companionPaths} from '../humanoit-home.mjs'
import {privateDirectory,SetupError} from '../character-download.mjs'
import {version,pythonVersion,pythonTargets,managedPython,installManagedPython} from '../managed-python.mjs'
import {conversionEnv,useCharacterPython} from './python.mjs'

const run=promisify(execFile)
const probe=[
  'import sys,numpy,scipy',
  'from scipy.ndimage import map_coordinates',
  'from scipy.spatial.transform import Rotation',
  'from scipy.cluster.vq import kmeans2',
  'from scipy.interpolate import RBFInterpolator',
  'sys.version_info>=(3,10) or sys.exit(1)'
].join('; ')
const overrideHelp='Set HUMANOIT_CHARACTER_PYTHON to an absolute Python path with NumPy and SciPy, or clear it to use automatic setup.'

async function verify(python,signal){
  signal?.throwIfAborted()
  if(!python||!isAbsolute(python))return false
  try{
    await run(python,['-IB','-c',probe],{signal,env:conversionEnv(),timeout:120000,windowsHide:true})
    return true
  }catch{signal?.throwIfAborted();return false}
}

// These exact previous environments have identical Python, NumPy and SciPy
// pins plus Pillow. Future tool revisions must not inherit this exception.
const previousRevision={
  b8b8db7e6becc76a:'592556faf3ec758b',
  '868d2f8f3eab56ed':'f2ec91bde9f03a18',
  bcf9b18031afa7a6:'3fcc7afd3cd62447',
  '58d39ebdf2072bcd':'b67a9add07dc2860'
}

async function plan(){
  const target=pythonTargets[process.platform+'-'+process.arch]
  if(!target)throw new SetupError('Automatic Python setup supports Apple silicon, Intel Mac, Windows x64 and Linux on x64 or ARM64. '+overrideHelp)
  if(process.platform==='darwin'&&parseInt(release())<23)
    throw new SetupError('Automatic Python setup requires macOS 14 or newer. '+overrideHelp)
  const requirements=fileURLToPath(new URL(target.wheels+'.txt',import.meta.url))
  const revision=createHash('sha256').update(JSON.stringify([version,pythonVersion,target]))
    .update(await readFile(requirements)).digest('hex').slice(0,16)
  return {requirements,folder:'character-tools-'+revision,previous:previousRevision[revision]}
}

// Virtual environments contain absolute paths. Publish only the name of a
// verified environment, never move the environment or overwrite a working one.
async function current(root,folder){
  const dir=join(root,folder)
  const marker=join(dir,'current')
  try{
    const file=await lstat(marker)
    if(!file.isFile()||file.size!==9)return
    const name=await readFile(marker,'utf8')
    if(!/^py-[A-Za-z0-9]{6}$/.test(name))return
    const home=join(dir,name)
    if(await realpath(home)!==join(await realpath(root),folder,name))return
    return managedPython(home)
  }catch(error){if(error.code!=='ENOENT')throw error}
}

async function pythonFor({install,progress,signal}){
  const override=process.env.HUMANOIT_CHARACTER_PYTHON
  if(override){
    if(await verify(override,signal))return override
    throw new SetupError(overrideHelp)
  }
  const {requirements,folder,previous}=await plan()
  const {root}=companionPaths()
  const python=await current(root,folder)
  if(await verify(python,signal))return python
  if(previous){
    const existing=await current(root,'character-tools-'+previous)
    if(await verify(existing,signal))return existing
  }
  if(!install)throw new SetupError('Python conversion tools are missing or incomplete. Run setup.mjs --install.')
  await mkdir(root,{recursive:true,mode:0o700})
  const base=await privateDirectory(root,folder)
  const home=await mkdtemp(join(base,'py-'))
  const marker=home+'.ready'
  try{
    await installManagedPython(home,{signal,progress,
      wheels:()=>({requirements,message:'Installing NumPy and SciPy'}),
      check:({python,run})=>run(python,['-IB','-c',probe])
    })
    signal?.throwIfAborted()
    await writeFile(marker,basename(home),{flag:'wx',mode:0o600})
    await rename(marker,join(base,'current'))
    return managedPython(home)
  }catch(error){
    await rm(home,{recursive:true,force:true,maxRetries:3})
    await rm(marker,{force:true})
    signal?.throwIfAborted()
    throw new SetupError(error.code?'Cannot write the local Python environment. Check permissions and free disk space.':error.message)
  }
}

async function prepare({install,signal,progress=()=>{}}){
  signal?.throwIfAborted()
  progress({message:'Checking character conversion tools'})
  const python=await pythonFor({install,signal,progress})
  useCharacterPython(python)
  return {python}
}

export function setupCharacterTools(options={}){
  return prepare({...options,install:true})
}

export function checkCharacterTools(options={}){
  return prepare({...options,install:false})
}

async function main([action,...rest]){
  if(!['--check','--install'].includes(action)||rest.length)
    throw Error('Use setup.mjs --check or --install.')
  const result=await prepare({install:action==='--install',progress:({message})=>console.log(message)})
  console.log('Character Python ready at '+result.python)
}

if(process.argv[1]?.endsWith('setup.mjs')&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
  main(process.argv.slice(2)).catch(error=>{
    console.error('Character tools unavailable. '+error.message)
    process.exitCode=1
  })
}
