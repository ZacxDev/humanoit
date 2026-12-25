import {localGather} from './gather-registry.js'
import {preference} from '../app/preferences.js'
import {libraryItems} from '../../services/content-catalog.mjs'
import {createExportNotice} from '../epic/export-terms.js'
import {isDrafted} from './draft-registry.js'

const researchNotice=[
  'Portrait hair generated with SAFE-Hair. Internal noncommercial research only.',
  'Fitted strands may retain source data. Do not redistribute USC-HairSalon data or templates.',
  'USC-HairSalon · Liwen Hu, Chongyang Ma, Linjie Luo and Hao Li',
  'Single-View Hair Modeling Using a Hairstyle Database (2015)',
  'https://huliwenkidkid.github.io/liwenhu.github.io/',
  'https://huggingface.co/WANGAndyYucheng/SAFE-Hair',
  'https://huggingface.co/jonathandinu/face-parsing#license-and-citation'
].join('\n')

const confirmResearch=createExportNotice('humanoit.export.safe-hair.v1','Portrait hair terms',`
  <p>This hairstyle uses SAFE-Hair. Its <a href="./licenses/SAFE-Hair.txt" target="_blank" rel="noopener">model and reference data terms</a>
  limit use to internal, noncommercial research.</p>
  <p>Fitted strands can retain source data. Do not redistribute USC-HairSalon data or the reference template.</p>
  <p>By selecting “I agree and download”, I agree to these terms for this and subsequent portrait hair exports in this tab.</p>`)

export function researchHair(groom,asset,assetId){
  return groom?.cut==='custom'&&!original.has(assetId)&&!localGather(groom,assetId)&&!photoDraft(groom,assetId)&&
    !!(groom.strandOnly||asset?.strandOnly||asset?.follicleIds)
}

// A hairstyle the viewport photo match drafted (match-image/hair-draft.js):
// upstream's procedural design tools (hair-studio/design, author.js) on the
// MediaPipe hair mask and face landmarks of the user's own photo. No SAFE-Hair,
// USC-HairSalon or face-parsing data is involved, so it is not research-only.
// Still fail-closed: the marker names the content-addressed strand asset it
// was drafted as, so changed strands (a refit, another wig) no longer match
// it. Edits on the same asset keep it: brush work, and a blend, which needs
// two saves of the same strand asset (blend-file.js checkPair) and keeps the
// base groom (blend.js planBlend). The asset must also be one THIS browser drafted
// (draft-registry.js): a project or .hair file from elsewhere cannot vouch for
// itself. Imported .hair archives also drop the marker (bake.js readStyle).
export const PHOTO_DRAFT='photo-draft'
export function photoDraft(groom,assetId){
  return groom?.cut==='custom'&&!!groom.strandOnly&&groom.source?.kind===PHOTO_DRAFT&&
    typeof assetId==='string'&&groom.source.asset===assetId&&isDrafted(assetId)
}
export const photoDraftNotice=['Procedural hair drafted from your photo in Humanoit:',
  'MediaPipe hair segmentation and face landmarks, and the Humanoit hair design tools.',
  'No SAFE-Hair, USC-HairSalon or face-parsing data.'].join('\n')

// Neutral exports switch even a wireframe viewport back to Studio. Inspect
// the exported look before building the rig, independent of preview shading.
export function exportGroom(look,studio,kind){
  if(kind==='assembly')return look.groom
  if(kind==='glb'||kind==='obj')return studio?.root.visible?look.groom:null
  if(!['animation','game','voice'].includes(kind))return null
  const covered=look.clothing!==false&&look.head&&look.head!=='none'
  return look.hair==='studio'&&look.showHair!==false&&!covered?look.groom:null
}

// Strand-only is a storage format. Only a content-addressed asset from
// the approved catalog can override the default portrait terms.
const original=new Map(libraryItems.filter(item=>item.kind==='hairstyle'&&item.strandSha256)
  .map(item=>[item.strandSha256,item.title]))
function sourceTerms(groom,asset,assetId){
  if(!groom)return
  if(groom.cut==='custom'&&original.has(assetId))
    return {confirm:()=>true,notice:original.get(assetId)+' · Humanoit Content Library\nhttps://humanoit.dev/licenses/index.html#library'}
  if(localGather(groom,assetId))return {confirm:()=>true,notice:'Humanoit gathered hairstyle · locally generated procedural strands.'}
  if(photoDraft(groom,assetId))return {confirm:()=>true,notice:photoDraftNotice}
  if(researchHair(groom,asset,assetId))
    return {confirm:confirmResearch,notice:researchNotice}
}

export async function confirmHairExport(groom,asset,assetId){
  if(researchHair(groom,asset,assetId)&&preference('hideResearchHair'))
    throw Error('This project uses research-only hair. Remove or replace the hairstyle, or review Settings → Export → Asset use.')
  return sourceTerms(groom,asset,assetId)?.confirm()??true
}

export function includeHairNotice(files,groom,asset,assetId){
  const notice=sourceTerms(groom,asset,assetId)?.notice
  if(notice)files['TERMS.txt']=new TextEncoder().encode(notice)
}
