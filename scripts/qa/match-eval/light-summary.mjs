import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {rendererProblem} from './renderer.mjs'
import {verdict} from './light-score.js'

const root=process.argv[2]
const manifest=JSON.parse(readFileSync('tests/app/fixtures/match-eval-manifest.json')).images
const pilots=new Set(['harris','chari-face','jemison-face','smithlake','bonanni','andykim'])
const rows=[],missing=[],pilotDrift=[],repeatDrift=[],skips={}
let sha,renderer
function read(mode,key){
  try{
    const row=JSON.parse(readFileSync(join(root,mode,key+'.json')))
    sha??=row.sha
    renderer??=row.renderer
    if(row.mode!==mode||row.key!==key||!row.sha||row.sha!==sha||row.renderer!==renderer||
      !row.before?.mesh||!row.before.pigment||rendererProblem('gpu',row.renderer))
      throw Error('Incompatible record '+mode+'/'+key)
    return row
  }catch(error){
    if(error.code!=='ENOENT')throw error
    missing.push([mode,key])
  }
}
for(const {key} of manifest){
  const a=read('A',key),b=read('B',key),p=pilots.has(key)&&read('pilot',key)
  if(!a||!b)continue
  if(a.source!==b.source||p&&a.source!==p.source)throw Error('Image changed '+key)
  const same=(x,y)=>JSON.stringify(x.before)===JSON.stringify(y.before)
  if(!same(a,b))repeatDrift.push(key)
  if(p&&!same(p,a)&&!same(p,b))pilotDrift.push(key)
  for(const r of [a,b])if(r.skip)skips[r.skip]=(skips[r.skip]??0)+1
  rows.push([a,b])
}
const result=verdict(rows)
if((missing.length||pilotDrift.length)&&!result.reason)result.status='INCONCLUSIVE'
console.log(JSON.stringify({sha,renderer,complete:rows.length,missing,skips,pilotDrift,repeatDrift,...result},null,2))
console.log(result.status)
