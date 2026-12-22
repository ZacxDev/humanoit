import {mkdir,readFile,realpath,rename,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {humanoitPaths} from '../services/humanoit-home.mjs'
import {privateDirectory} from '../services/character-download.mjs'
import {releaseItem} from '../companion/update.mjs'

// Publish the local build from disk. A site on an allowed loopback port
// cannot choose a different ZIP or supply an executable over HTTP.
export async function stageLocalCompanion(web,root=humanoitPaths().releases){
  const bytes=await readFile(join(web,'companion/manifest.json'))
  const manifest=JSON.parse(bytes)
  const item=releaseItem(manifest,manifest.downloads[0].sha256)
  const archive=await readFile(join(web,'companion',item.file))
  if(archive.length!==item.size||createHash('sha256').update(archive).digest('hex')!==item.sha256)
    throw Error('Invalid local Companion build.')
  await mkdir(root,{recursive:true,mode:0o700})
  const dir=await privateDirectory(await realpath(root),'.local')
  for(const [name,data] of [[item.file,archive],['manifest.json',bytes]]){
    const temp=join(dir,randomUUID()+'.part')
    try{
      await writeFile(temp,data,{flag:'wx',mode:0o600})
      await rename(temp,join(dir,name))
    }finally{await rm(temp,{force:true})}
  }
  return item
}
