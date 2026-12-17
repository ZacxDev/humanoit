// The CLI installer and optional native launchers start the same service.
// No Vite server, static file mount, project routes or unrestricted file paths are exposed.
import {createServer} from 'node:net'
import {mcpPorts} from './ports.mjs'
import {readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {homedir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {createCompanion} from './server.mjs'
import {nativeCapabilities} from './native.mjs'
import {libraryProtocol} from '../services/content-catalog.mjs'
import {packageRoutes} from '../services/package-catalog.mjs'
import {companionPaths} from '../services/companion-install.mjs'
import {packageHandler} from '../services/package-service.mjs'
import {apiKeys} from '../services/api-keys.mjs'
import {hairService} from '../services/hair-studio.mjs'
import {lipService} from '../services/lips.mjs'
import {matchService} from '../services/match.mjs'
import {voiceService} from '../services/speech.mjs'
import {clothService} from '../services/cloth-bake.mjs'

function origins(){
  const allowed=[5850,5848,5872].flatMap(port=>['http://127.0.0.1:'+port,'http://localhost:'+port])
  try{
    const config=JSON.parse(readFileSync(new URL('./origin.json',import.meta.url),'utf8'))
    allowed.push(config.origin)
  }catch(e){if(e.code!=='ENOENT')throw e}
  if(process.env.HUMANOIT_EDITOR_ORIGIN)allowed.push(process.env.HUMANOIT_EDITOR_ORIGIN)
  return allowed
}

// Test binding locally. Never send probes or a pairing challenge to an
// unrelated application already occupying the default bridge port.
export async function chooseBridgePort(candidates=mcpPorts){
  for(const port of candidates){
    const available=await new Promise(resolve=>{
      const probe=createServer(socket=>socket.destroy())
      probe.once('error',()=>resolve(false))
      probe.listen(port,'127.0.0.1',()=>probe.close(()=>resolve(true)))
    })
    if(available)return port
  }
}

export async function capabilities(key){
  const services={packages:{available:true,tools:true,library:libraryProtocol},connection:{available:true},keys:{available:true},hair:{available:true},lips:{available:true},match:{available:true}}
  if(!key||key==='mcp'){
    const port=await chooseBridgePort()
    services.mcp=port?{available:true,backend:'stdio',port,command:process.execPath,
      args:[fileURLToPath(new URL('../mcp/server.mjs',import.meta.url))]}:
      {available:false,reason:'All MCP ports are busy. Close another assistant connection, then check again.'}
  }
  // A prompt for keys or MCP should never start Python or warm up the GPU.
  if(key&&Object.hasOwn(services,key))return {[key]:services[key]}
  const native=await nativeCapabilities(key)
  return key?native:{...services,...native}
}

export function companionServer({origins:allowed=origins(),port=5868}={}){
  const handlers=[]
  const grantFile=join(homedir(),'Humanoit','PrivateAssets','Companion','connections.json')
  const server=createCompanion({origins:allowed,port,capabilities,services,grantFile})
  // Adapt only the mount-prefix convention used by our local middleware.
  // The companion validates the exact route and origin before dispatch.
  const middlewares={use(prefix,handler){
    if(typeof prefix==='function')handlers.push({prefix:'',handler:prefix})
    else handlers.push({prefix,handler})
  }}
  for(const service of [apiKeys,hairService,lipService,matchService,voiceService,clothService])
    service.configureServer({middlewares,httpServer:server})
  const packages=packageHandler(companionPaths())
  function services(req,res){
    if(packageRoutes.has(req.url))return packages(req,res)
    const entry=handlers.find(({prefix})=>!prefix||req.url===prefix||req.url.startsWith(prefix+'/'))
    req.url=req.url.slice(entry.prefix.length)||'/'
    return entry.handler(req,res,()=>res.writeHead(404).end())
  }
  return server
}

export function startCompanion(){
  const server=companionServer()
  server.on('error',error=>{
    console.error(error.code==='EADDRINUSE'?'Port 5868 is in use. Check whether Humanoit Companion is already running.':'Could not start Humanoit Companion.')
    process.exitCode=1
  })
  server.listen(5868,'127.0.0.1',()=>console.log('Humanoit Companion ready at http://127.0.0.1:5868'))
  function stop(){
    server.close()
    server.closeAllConnections()
  }
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))startCompanion()
