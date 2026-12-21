// A stdio host may recycle its process between tool calls. Keep the next
// challenge key in the local user's app data, separate from projects and
// provider keys. The one-time code is never written here.
import {createHash,randomUUID} from 'node:crypto'
import {mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {mcpPorts} from '../companion/ports.mjs'

function directory(){
  if(process.platform==='darwin')return join(homedir(),'Library','Application Support','Humanoit','MCP')
  if(process.platform==='win32')return join(process.env.LOCALAPPDATA||join(homedir(),'AppData','Local'),'Humanoit','MCP')
  return join(process.env.XDG_CONFIG_HOME||join(homedir(),'.config'),'humanoit','mcp')
}

export function pairedEditor(origin,client,dir=directory()){
  const id=createHash('sha256').update(JSON.stringify([process.argv[1],origin,client])).digest('hex')
  const file=join(dir,id+'.json')
  function load(){
    try{
      const record=JSON.parse(readFileSync(file,'utf8'))
      if(mcpPorts.includes(record.port)&&typeof record.key==='string'&&/^[0-9a-f]{64}$/.test(record.key))return record
    }catch{}
  }
  function save(port,key){
    if(!mcpPorts.includes(port)||typeof key!=='string'||!/^[0-9a-f]{64}$/.test(key))return false
    const tmp=join(dir,randomUUID()+'.tmp')
    try{
      mkdirSync(dir,{recursive:true,mode:0o700})
      writeFileSync(tmp,JSON.stringify({port,key}),{flag:'wx',mode:0o600,flush:true})
      renameSync(tmp,file)
      return true
    }catch{
      // In-memory reconnection continues to work on a read-only host.
      try{rmSync(tmp,{force:true})}catch{}
      return false
    }
  }
  function revoke(key){
    try{if(load()?.key===key)rmSync(file,{force:true})}catch{}
  }
  return {load,save,revoke}
}
