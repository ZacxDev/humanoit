// The editor ships the allowlisted service, without a native launcher or bundled Node.
import {createHash} from 'node:crypto'
import {copyFile,mkdir,mkdtemp,readdir,readFile,realpath,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,relative,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {zipSync} from 'fflate'
import pkg from '../package.json' with {type:'json'}
import {stageShared} from './build.mjs'
import {maxCompanionBytes} from '../src/platform/web/install-command.js'

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')

export async function buildCli(emit,origin){
  const temp=await mkdtemp(join(tmpdir(),'humanoit-cli-'))
  try{
    const stage=join(temp,'Humanoit Companion')
    await stageShared(stage,origin)
    await mkdir(join(stage,'companion/windows'))
    for(const name of ['install.mjs','windows/setup.mjs']){
      const path=fileURLToPath(new URL(name,import.meta.url))
      if(await realpath(path)!==path)throw Error('Unexpected CLI source '+name)
      await copyFile(path,join(stage,name==='install.mjs'?name:'companion/'+name))
    }
    const files={}
    const paths=[]
    for(const entry of await readdir(stage,{recursive:true,withFileTypes:true})){
      if(entry.isDirectory())continue
      if(!entry.isFile())throw Error('Unexpected Companion entry '+entry.name)
      paths.push(relative(temp,join(entry.parentPath,entry.name)).split(sep).join('/'))
    }
    // Sort ZIP names rather than OS paths and give each file the same timestamp.
    for(const path of paths.sort())files[path]=await readFile(join(temp,path))
    // The editor pins this one entry point for offline restarts. Include the
    // hashes of every other file in it so no local manifest has to be trusted.
    const prefix='Humanoit Companion/'
    const installer=prefix+'install.mjs'
    const inventory={}
    for(const [name,bytes] of Object.entries(files)){
      if(name!==installer)inventory[name.slice(prefix.length)]=digest(bytes)
    }
    files[installer]=Buffer.concat([Buffer.from('const releaseFiles='+JSON.stringify(inventory)+'\n'),files[installer]])
    const installerSha256=digest(files[installer])
    const source=Buffer.from(zipSync(files,{level:6,mtime:new Date(2020,0,1)}))
    if(source.length>maxCompanionBytes)throw Error('Companion ZIP exceeds the installer download limit.')
    const sha256=digest(source)
    const file='humanoit-companion-cli-'+sha256.slice(0,16)+'.zip'
    const item={platform:'cli',arch:'any',label:'Node.js',file,size:source.length,sha256,installerSha256}
    emit({type:'asset',fileName:'companion/'+file,source})
    emit({type:'asset',fileName:'companion/manifest.json',source:JSON.stringify({protocol:1,version:pkg.version,downloads:[item]})})
  }finally{await rm(temp,{recursive:true,force:true})}
}
