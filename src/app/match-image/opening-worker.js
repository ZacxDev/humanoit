import {readMouthParser,parseFace,argmax} from './mouth-parser.js'
import {photoBand} from './opening.js'

self.onmessage=({data:{bytes,rgba,a,b}})=>{
  const model=readMouthParser(bytes)
  self.postMessage(photoBand(argmax(parseFace(model,rgba)),model.size,a,b))
}
