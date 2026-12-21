import {contentFiles} from '../../../services/content-catalog.mjs'
import {packResponse} from './pack.js'

// In-page transport for embedded browsers. Nothing is mounted over HTTP.
// The route decoder checks each file digest before an image or worker sees it.
export function pagePack(present,readFile){
  const keys=new Set(present),images=new Map()
  let closed=false
  const root={present,async read(key){
    if(closed||!keys.has(key)&&!contentFiles.has(key))throw Error('Missing package file.')
    return new Blob([await readFile(key)])
  }}
  async function read(path,signal){
    signal?.throwIfAborted()
    if(closed)throw Error('Workspace closed.')
    const response=await packResponse(root,path).catch(()=>
      new Response('Private character data unavailable',{status:404,headers:{'Cache-Control':'private, no-store'}}))
    signal?.throwIfAborted()
    return response
  }
  return {images,read,
    async prepare(bytes){
      this.tables=JSON.parse(new TextDecoder().decode(bytes))
      // Only images assigned synchronously to <img> or CSS need blob URLs.
      await Promise.all(present.map(async key=>{
        if(!/^(Runtime\/thumbs\/.*\.(jpg|webp|png)|Addons\/(stockings|textiles)\/.*\.png)$/.test(key))return
        const path=key.slice(key.indexOf('/')+1)
        try{
          const blob=await (await read(path)).blob()
          if(!closed&&blob.type.startsWith('image/'))images.set(path,URL.createObjectURL(blob))
        }catch{/* A missing optional preview must not block the workspace. */}
      }))
    },
    close(){
      closed=true
      for(const url of images.values())URL.revokeObjectURL(url)
      images.clear()
    }
  }
}
