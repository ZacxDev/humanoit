// Blend selected guide paths in private editable .hair checkpoints.
// Keep the base finish by default. Always preserve pins, trims, groups, source data and terms intact.
import {existsSync} from 'node:fs'
import {readFile,realpath,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {zipSync,strToU8} from 'fflate'
import {readStyle} from '../../src/hair-studio/bake.js'
import {decodeAsset} from '../../src/hair-studio/import.js'
import {groupWeights,planBlend} from '../../src/hair-studio/blend.js'
import {checkpoint,checkPair} from '../../src/hair-studio/blend-file.js'

export function blendHair(baseBytes,otherBytes,weights,finish=false){
  const base=checkpoint(baseBytes),other=checkpoint(otherBytes)
  checkPair(base,other)
  const selected=groupWeights(base.recipe.groom,weights)
  const {groom,changed}=planBlend(decodeAsset(base.asset),base.recipe.groom,other.recipe.groom,selected,finish)
  base.recipe.groom=groom
  const bytes=zipSync({...base.files,'wig.bin':base.asset,'style.json':strToU8(JSON.stringify(base.recipe))},{level:1})
  readStyle(bytes)
  return {bytes,changed}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [base,other,weights,dest,...extra]=process.argv.slice(2)
  if(!dest?.endsWith('.hair')||extra.length>1||extra.length&&extra[0]!=='--finish')throw Error('Usage: node scripts/fit/blend-hair.mjs base.hair other.hair weights.json new.hair [--finish]')
  for(let d=await realpath(dirname(dest));d!==dirname(d);d=dirname(d))
    if(existsSync(join(d,'.git')))throw Error('Choose a private destination outside Git.')
  const result=blendHair(await readFile(base),await readFile(other),JSON.parse(await readFile(weights,'utf8')),extra[0]==='--finish')
  await writeFile(dest,result.bytes,{flag:'wx',mode:0o600})
  console.log('Saved',result.changed,'changed guides to',dest)
}
