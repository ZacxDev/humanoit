import {constants,lstatSync} from 'node:fs'
import {open} from 'node:fs/promises'
import {join} from 'node:path'
import {humanoitPaths} from './humanoit-home.mjs'

// Optional playback assets for existing projects. Only the two fixed URLs
// are handled here. Static builds and preview never load these files.
const clips=['Dance.glb','Sitting.bin']
const pathFor=name=>join(humanoitPaths().motion,name)

export async function motionRequest(req,res,next){
  const name=clips.find(file=>req.url==='/motion/'+file)
  if(!name)return next()
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Cross-Origin-Resource-Policy','same-origin')
  res.setHeader('X-Content-Type-Options','nosniff')
  const {host,origin}=req.headers
  if(req.method!=='GET'||req.headers['sec-fetch-site']!=='same-origin'||
    !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)||
    !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||
    (origin!==undefined&&origin!==(req.socket.encrypted?'https://':'http://')+host)){
    res.writeHead(403)
    return res.end()
  }
  try{
    const handle=await open(pathFor(name),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
    try{
      const stat=await handle.stat()
      if(stat.isFile()&&stat.size<=256e6){
        const bytes=await handle.readFile()
        res.setHeader('Content-Type','application/octet-stream')
        return res.end(bytes)
      }
    }finally{await handle.close()}
  }catch{/* Keep local filenames private. */}
  res.writeHead(404)
  res.end('Motion unavailable')
}

export const localMotion={
  name:'humanoit-local-motion',
  config(_,env){
    const available=env.command==='serve'&&!env.isPreview
      ?clips.filter(name=>lstatSync(pathFor(name),{throwIfNoEntry:false})?.isFile()):[]
    return {define:{__HUMANOIT_MOTION_DEMOS__:JSON.stringify(available)}}
  },
  configureServer(server){server.middlewares.use(motionRequest)}
}
