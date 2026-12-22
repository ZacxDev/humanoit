// node scripts/fit/design-hair.mjs study.json /private/study/trial-01
import {existsSync} from 'node:fs'
import {mkdir,readFile,realpath,stat,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {designHair,finishDesign} from '../../src/hair-studio/design/fit.js'
import {authorArchive} from './author-hair.mjs'

const [input,dest,...extra]=process.argv.slice(2)
if(!dest||extra.length)throw Error('Usage: node scripts/fit/design-hair.mjs study.json NEW_PRIVATE_DIRECTORY')
for(let d=await realpath(dirname(dest));d!==dirname(d);d=dirname(d))
  if(existsSync(join(d,'.git')))throw Error('Choose a private destination outside Git.')
if((await stat(input)).size>1e6)throw Error('Choose a design under 1 MB.')
const spec=JSON.parse(await readFile(input,'utf8'))
const start=performance.now()
const {recipe,...report}=designHair(spec)
const archive=authorArchive(recipe,g=>finishDesign(g,spec))
report.buildMs=Math.round(performance.now()-start)
for(const warning of report.warnings)console.warn(warning)
if(report.curls.changed)console.log('Curled locks',report.curls.changed,'pitch limited',report.curls.limited)
report.groups=recipe.locks.map(l=>l.name)
report.note='Approximate lock envelopes before body contact. Missing rows cost 50 mm per edge. Verify the fitted result.'
await mkdir(dest,{mode:0o700})
for(const [file,data] of Object.entries({'design.json':spec,'paths.locks.json':recipe,'report.json':report,'style.hair':archive}))
  await writeFile(join(dest,file),data===archive?data:JSON.stringify(data,null,2)+'\n',{mode:0o600,flag:'wx'})
console.log('Saved style.hair in',dest,'under default strand-only research restrictions.',report.buildMs,'ms')
console.log('Front / profile estimated edge error in mm',report.front.after.meanMm??'unmeasured',report.profile.after.meanMm??'unmeasured')
