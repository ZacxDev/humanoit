// Separate from Playwright so restart semantics can be tested without a GPU.
import {readFile,writeFile,link,unlink} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'

export async function complete(path,pins){
  try{
    const row=JSON.parse(await readFile(path,'utf8'))
    if(Object.keys(pins).some(k=>pins[k]!==row[k])||!row.before?.mesh||!row.before?.pigment||
      (row.mode!=='pilot'&&!row.skip&&!row.scores))throw Error('Incompatible result '+path)
    return true
  }catch(e){if(e.code!=='ENOENT')throw e;return false}
}
export async function publish(path,row){
  const temp=path+'.'+randomUUID()+'.tmp'
  await writeFile(temp,JSON.stringify(row),{flag:'wx'})
  // Same filesystem. A concurrent winner cannot be overwritten.
  try{await link(temp,path)}finally{await unlink(temp)}
}
export async function openWithRetry(open){
  for(let attempt=1;;attempt++){
    try{return await open()}
    catch(e){
      if(e.name!=='TimeoutError'||attempt>=3)throw e
      console.error('Retrying editor load',attempt)
    }
  }
}
