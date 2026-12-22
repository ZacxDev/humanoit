// The release catalog describes a slice of the publisher’s Commit.gitdeps.xml at one
// commit. No project, tab, environment override or remote manifest supplies
// a package URL. The raw cache is never mounted on the web server.
import {createHash,randomUUID} from 'node:crypto'
import {lstat,mkdir,readFile,realpath,rename,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {gunzip} from 'node:zlib'
import {sourceHost} from './character-catalog.mjs'

const expand=promisify(gunzip)
const hash=(bytes,algorithm='sha256')=>createHash(algorithm).update(bytes).digest('hex')
export class SetupError extends Error {}

export async function privateDirectory(parent,name){
  const path=join(await realpath(parent),name)
  await mkdir(path,{recursive:true,mode:0o700})
  if(await realpath(path)!==path)throw new SetupError('Unexpected link in the local package directory.')
  return path
}

export async function verifiedSource(path,source){
  try{
    const stat=await lstat(path)
    return stat.isFile()&&stat.size===source.bytes&&hash(await readFile(path))===source.sha256
  }catch(error){
    if(error.code==='ENOENT')return false
    throw error
  }
}

export function checkBlob(bytes,item){
  if(bytes.length!==item.bytes||hash(bytes)!==item.sha256)
    throw new SetupError('Source verification failed for '+item.name+'. No new package was mounted.')
  return bytes
}

async function saveBlob(root,item,bytes,signal){
  checkBlob(bytes,item)
  const path=join(root,item.sha256),temp=path+'.'+randomUUID()+'.part'
  try{
    await writeFile(temp,bytes,{signal,mode:0o600,flag:'wx'})
    signal.throwIfAborted()
    await rename(temp,path)
  }finally{await rm(temp,{force:true})}
}

export function characterSourceUrl(item){
  if(!/^UnrealEngine-\d+$/.test(item.remote)||!/^\w{40}$/.test(item.pack))throw Error('Invalid dependency pack.')
  return sourceHost+'/'+item.remote+'/'+item.pack
}

// Use the upstream pack digest for identifying the archive and a release
// SHA-256 digest for every extracted member before passing it to any reader.
export async function unpackSources(items,compressed){
  const [spec]=items
  if(compressed.length!==spec.compressed)throw new SetupError('Incomplete source download. Retry the package.')
  const raw=await expand(compressed,{maxOutputLength:spec.expanded})
  if(raw.length!==spec.expanded||hash(raw,'sha1')!==spec.pack)
    throw new SetupError('Unexpected Epic dependency archive. Check for a package update.')
  return items.map(item=>checkBlob(raw.subarray(item.offset,item.offset+item.bytes),item))
}

async function receive(item,report,signal){
  const timeout=AbortSignal.timeout(10*60*1000)
  const response=await fetch(characterSourceUrl(item),{redirect:'error',headers:{'accept-encoding':'identity'},
    signal:AbortSignal.any([timeout,signal])})
  const length=response.headers.get('content-length')
  if(response.status!==200||length!==null&&Number(length)!==item.compressed){
    await response.body?.cancel()
    throw new SetupError('Publisher response changed or was unavailable for '+item.name+' (HTTP '+response.status+').')
  }
  const archive=Buffer.alloc(item.compressed)
  let offset=0
  for await(const chunk of response.body){
    if(offset+chunk.length>archive.length)throw new SetupError('Publisher response exceeded the expected size.')
    archive.set(chunk,offset)
    offset+=chunk.length
    report(offset)
  }
  return archive.subarray(0,offset)
}

export async function fetchSources(root,items,{progress,signal,receivePack=receive}){
  const byPack=new Map(),sources={}
  for(const item of items){
    const key=item.pack
    if(!byPack.has(key))byPack.set(key,[])
    byPack.get(key).push(item)
    sources[item.name]=join(root,item.sha256)
  }
  let done=0
  for(const group of byPack.values()){
    signal.throwIfAborted()
    const missing=[]
    for(const item of group)if(!await verifiedSource(sources[item.name],item))missing.push(item)
    const [first]=group
    if(missing.length){
      progress({bytes:done,message:'Downloading '+missing[0].name})
      let next=0
      const archive=await receivePack(first,n=>{
        if(n>=next){progress({bytes:done+n});next=n+262144}
      },signal)
      signal.throwIfAborted()
      const parts=await unpackSources(missing,archive)
      for(const [i,item] of missing.entries())await saveBlob(root,item,parts[i],signal)
    }
    done+=first.compressed
    progress({bytes:done,message:(missing.length?'Verified ':'Reused ')+first.name})
  }
  return sources
}
