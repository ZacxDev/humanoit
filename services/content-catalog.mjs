// A revision identifies the exact UTF-8 manifest by byte length and digest.
// Stable routes let a newer editor request data with an existing Companion.
import files from './pack-files.json' with {type:'json'}
import accessories from './accessory-catalog.json' with {type:'json'}

export const libraryProtocol=1
export const libraryRoute='/api/humanoit/packages/library'
export const libraryStatusRoute=libraryRoute+'/status'
export const contentOrigin='https://humanoit.dev/library/'
export const contentItems=[{
  id:'porcelain',version:1,kind:'skin',title:'Soft Porcelain',publisher:'Humanoit',
  revision:'352-b6ee93e729b81ed55b88fc9f5599908c621bd523b036131b0ee9b46eaa04cfa6',
  dependencies:['character'],starter:true,distributable:true,
  terms:'./licenses/index.html#porcelain',license:'MIT',source:contentOrigin,
  use:'Color, roughness and bump maps for Style → Skin.',
  keys:['color','gray','normal'].map(name=>'Addons/skin/porcelain/'+name+'.png')
},{
  id:'sora-05',version:1,kind:'face',title:'Sora 05',publisher:'Humanoit',
  revision:'162-278592f2d8e9c534225df37605fc9c1d24a217d70a363bc8a896c4abd51714dd',
  dependencies:['character'],starter:true,distributable:true,
  terms:'./licenses/index.html#library',license:'Humanoit content terms',source:contentOrigin,
  use:'Editable face, complexion, lips and neck fit for Face → Shape → Face presets.',
  keys:['Addons/faces/sora-05.face']
},{
  id:'shadow-blonde',version:1,kind:'hairstyle',title:'Shadow Blonde · Layered Waves',publisher:'Humanoit',
  revision:'260-36cbfc6e572a9b5df1538591a09d6e774dac82c895196cce42721eb3c70c556c',
  dependencies:['character'],starter:true,distributable:true,
  terms:'./licenses/index.html#library',license:'Humanoit content terms',source:contentOrigin,
  use:'Editable layered waves with dark roots for Hair → Hairstyle → Library.',
  strandSha256:'e4cfa0fa964cc28c4384a9133553e5d188f32d342d74d69f188c04f16e162815',
  // Measured from the strands by match-image groomAttributes (a test keeps
  // them equal when the pack is installed); the photo match reads them only
  // to suggest this pack before it is downloaded.
  traits:{length:'long',fringe:true},
  keys:['Addons/hairstyles/shadow-blonde.jpg','Addons/hairstyles/shadow-blonde.hair']
},...accessories.map(item=>({...item,kind:'accessories',dependencies:['character'],source:contentOrigin}))
].map(item=>Object.freeze({...item,route:libraryRoute,bytes:item.keys.reduce((sum,key)=>sum+files[key].bytes,0)}))
export const contentFiles=new Map(contentItems.flatMap(item=>item.keys.map((key,index)=>[key,{item,index}])))
export const manifestBytes=({id,version},records)=>JSON.stringify({format:'humanoit-content-1',id,version,
  files:records.map(({bytes,sha256})=>({bytes,sha256}))})
export const contentManifest=item=>manifestBytes(item,item.keys.map(key=>files[key]))
export function manifestRecord(revision){
  const match=typeof revision==='string'&&/^([1-9][0-9]{0,4})-([a-f0-9]{64})$/.exec(revision)
  if(!match||Number(match[1])>16384)throw Error('Invalid library revision.')
  return {bytes:Number(match[1]),sha256:match[2]}
}
export const objectName=record=>'library/'+record.sha256
export const libraryItems=contentItems.filter(item=>item.distributable)
export const libraryObjects=new Map(libraryItems.flatMap(item=>[manifestRecord(item.revision),...item.keys.map(k=>files[k])]
  .map(record=>[objectName(record),record])))
