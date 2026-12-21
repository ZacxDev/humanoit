// Apply the editor's fit deltas on a private copy, before character contact.
import {existsSync} from 'node:fs'
import {readFile,realpath,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {zipSync,strToU8} from 'fflate'
import {readStyle} from '../../src/hair-studio/bake.js'
import {decodeAsset} from '../../src/hair-studio/import.js'
import {style,stride} from '../../src/hair-studio/curves.js'
import {cutSource} from '../../src/hair-studio/trim.js'
import {commitShape} from '../../src/hair-studio/shape-stroke.js'
import {boxFit,fitShape} from '../../src/hair-studio/fit-shape.js'
import {checkpoint} from '../../src/hair-studio/blend-file.js'

export function resizeHair(bytes,adjust,group){
  const {recipe,asset,files}=checkpoint(bytes)
  const {groom}=recipe
  const lock=group===undefined?null:groom.lockGroups?.find(l=>l.name===group)
  if(group!==undefined&&!lock)throw Error('Unknown lock group: '+group)
  const {src}=cutSource(decodeAsset(asset),groom)
  const roots=src.filter((_,i)=>i%stride<3)
  const styled=style({src,strandOnly:true},groom,roots)
  const stroke=fitShape(styled,adjust,{guideFilter:lock&&new Set(lock.guides)})
  if(!stroke)throw Error('No guide movement. Check the settings and lock group.')
  commitShape(groom,stroke)
  const result=zipSync({...files,'style.json':strToU8(JSON.stringify(recipe)),'wig.bin':asset},{level:1})
  readStyle(result)
  return result
}

export function fitFromReport(report,pixelsPerMM){
  const view=report?.views?.find(v=>v.name==='wholeFront')
  const region=view?.regions?.full
  const mass=region?.mass
  if(!mass?.reference||!mass.render||!(pixelsPerMM>0&&Number.isFinite(pixelsPerMM)))
    throw Error('Provide wholeFront full-region mass measurements and a positive pixels/mm scale.')
  for(const rect of [mass.render,mass.reference]){
    if(![rect.left,rect.right,rect.top,rect.bottom].every(Number.isFinite)||
      !(rect.left>0&&rect.top>0&&rect.right<view.width-1&&rect.bottom<view.height-1))
      throw Error('Leave a margin around the entire hairstyle in both masks.')
  }
  return boxFit(mass.render,mass.reference,pixelsPerMM)
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [base,file,dest,group,...extra]=process.argv.slice(2)
  if(base==='--measure'&&dest&&group===undefined){
    const fit=fitFromReport(JSON.parse(await readFile(file,'utf8')),Number(dest))
    console.log(JSON.stringify(fit))
  }else{
    if(!dest?.endsWith('.hair')||extra.length)throw Error('Usage: resize-hair.mjs base.hair fit.json new.hair [group] | --measure report.json pixelsPerMM')
    for(let d=await realpath(dirname(dest));d!==dirname(d);d=dirname(d))
      if(existsSync(join(d,'.git')))throw Error('Choose a private destination outside Git.')
    const bytes=resizeHair(await readFile(base),JSON.parse(await readFile(file,'utf8')),group)
    await writeFile(dest,bytes,{flag:'wx',mode:0o600})
    console.log('Saved fitted style to',dest)
  }
}
