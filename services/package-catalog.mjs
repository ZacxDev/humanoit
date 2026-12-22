import {libraryProtocol,libraryRoute,libraryStatusRoute,contentItems} from './content-catalog.mjs'
// Fixed publisher inputs. The library also accepts a manifest ID, resolved
// only against allowlisted Humanoit objects. No client-supplied URLs or paths.
import {characterRoutes,requiredKeys} from './character-catalog.mjs'
import {anatomyArchive} from './anatomy-source.mjs'
import files from './pack-files.json' with {type:'json'}

const unreal='https://www.unrealengine.com/eula/unrealengine'
const epic={publisher:'Epic Games',terms:unreal,license:'Unreal Engine EULA · 5.9'}
export const groups={
  character:{...epic,title:'Character editor',use:'Body, head, rig, DNA and generated tables.'},
  skin:{...epic,title:'Skin detail',use:'Nine optional 2K normal and cavity maps in Skin.'},
  ...Object.fromEntries(contentItems.map(item=>[item.id,item])),
  athletic:{...epic,title:'Athletic shape',use:'Optional body source in BodySources.'},
  momentum:{title:'Momentum Human Rig',publisher:'Meta',license:'Apache 2.0',terms:'./body/NOTICE.txt',
    use:'Legacy body rig and studio shading. Repack the v1.2.2 rig locally.'},
  anatomy:{title:'Facial anatomy',publisher:'BodyParts3D',license:'CC BY 4.0',terms:'./licenses/BodyParts3D.txt',
    use:'Skull geometry for tissue simulation. Run the atlas converter locally.'},
  mouthParser:{title:'Mouth parts',publisher:'EasyPortrait authors',license:'EasyPortrait licence',terms:'./licenses/EasyPortrait.txt',
    use:'Lips and teeth in a dropped photo, for the photo match\'s mouth state. Run the converter locally.'},
  textiles:{title:'After Hours textile detail',publisher:'Humanoit · private authoring',revision:'after-hours-textiles-v1',
    license:'Local use only · distribution pending review',terms:'https://ai.google.dev/gemini-api/terms',
    source:'Local material swatches generated with Google Nano Banana from user-supplied references',
    use:'Optional garment surface maps. Import only an authorized local copy and reopen the workspace.'},
  stockings:{title:'Stocking detail',publisher:'Sakura Rabbit',license:'Rights review pending',
    use:'Fold, weave and tear maps. Only use locally converted files from a source you have permission to use.'}
}
// Verify size and digest together, including supported earlier versions.
export function fileVersions(record){
  return [record,record.legacy,record.original,...(record.previous??[])].filter(Boolean)
}
export function expectedHash(record,size){
  return fileVersions(record).find(pin=>pin.bytes===size)?.sha256
}
export function matchesHash(record,size,hash){
  return Number.isSafeInteger(size)&&typeof hash==='string'&&
    fileVersions(record).some(pin=>pin.bytes===size&&pin.sha256===hash)
}
export const entries=Object.entries(files)
export const footsieKeys=entries.filter(([,record])=>record.group==='footsie2'||record.group==='footsie2-profile').map(([key])=>key)
export const textileKeys=entries.filter(([,record])=>record.group==='textiles').map(([key])=>key)
export const packageBase='/api/humanoit/packages'
export const fileRoute=key=>packageBase+'/file/'+key
export const modelRoute=id=>packageBase+'/model/'+id
const mediapipe={
  face:{title:'Face landmarks',use:'Find facial features in a reference photo.',bytes:3758596,
    url:'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    sha256:'64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'},
  pose:{title:'Body landmarks',use:'Match a pose and silhouette to a reference photo.',bytes:9398198,
    url:'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
    sha256:'5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1'},
  hair:{title:'Hair segmentation',use:'Find the hair in a dropped photo to choose a hairstyle.',bytes:781618,
    url:'https://storage.googleapis.com/mediapipe-models/image_segmenter/hair_segmenter/float32/1/hair_segmenter.tflite',
    sha256:'2628cf3ce5f695f604cbea2841e00befcaa3624bf80caf3664bef2656d59bf84',path:'hair.tflite'},
  hand:{title:'Hand landmarks',use:'Find the hands in a dropped photo to place and turn them.',bytes:7819105,
    url:'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    sha256:'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1'},
  segment:{title:'Person segmentation',use:'Read side-on and turned-away heads (hair and face skin) in a dropped photo.',bytes:16371837,
    url:'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite',
    sha256:'c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0',path:'segment.tflite'}
}
for(const [id,file] of Object.entries(mediapipe))Object.freeze(Object.assign(file,{
  publisher:'Google MediaPipe',license:'Apache 2.0',terms:'./licenses/MediaPipe.txt',
  revision:'mediapipe-v1-'+file.sha256,path:file.path??id+'.task'
}))
// The photo match's nose fit (src/app/match-image/nose/): three landmark networks, randomly initialised and trained
// only on synthetic renders (see the notice). MIT; release assets on the fork's nose-models-v1 release.
const noseRelease='https://github.com/ZacxDev/humanoit/releases/download/nose-models-v1/'
const nose={
  'nose-face':{title:'Nose fit · face landmarks',use:'Fit the nose shape to a dropped front photo (whole face).',bytes:89118443,
    sha256:'de7fff1f3552e608ef68fe6d16530a2712f9d70381fc1c60e3712b42c6944672'},
  'nose-crop':{title:'Nose fit · nose landmarks',use:'Fit the nose shape to a dropped front photo (nose detail).',bytes:89118443,
    sha256:'a5f0d2867ae14311b0fec703a29da9b4765179b481a02b3f0a363a8b873e1228'},
  'nose-chin':{title:'Nose fit · chin landmarks',use:'Fit the nose shape to a dropped front photo (face height).',bytes:89118443,
    sha256:'7e6d844a70ecd65c631584e5873b784426e0cef533f1aa3d816c4be17b8afa50'}
}
for(const [id,file] of Object.entries(nose))Object.freeze(Object.assign(file,{
  url:noseRelease+id+'.onnx',publisher:'Humanoit contributors',license:'MIT',
  terms:'./licenses/Humanoit-nose-fit.txt',revision:'nose-models-v1-'+file.sha256,path:id+'.onnx'
}))
export const models=Object.freeze({...mediapipe,...nose})
// A Companion that knows the nose-fit models says so; older ones reject unknown routes and end the session.
export const noseModelsProtocol=1
const noseRoutes=new Set(Object.keys(nose).map(id=>modelRoute(id)))
// Same for the photo match's mouth-part parser: only a Companion that converts it gets its route.
export const mouthParserProtocol=1
const mouthParserRoute=modelRoute('mouthParser')
export const conversions={
  anatomy:{...groups.anatomy,bytes:2797236,key:'Addons/anatomy/atlas.json',path:'atlas.json',
    url:anatomyArchive.url,
    use:'Download selected skull surfaces and simplify them locally for tissue simulation.'},
  mouthParser:{...groups.mouthParser,bytes:177881173,key:'Addons/match/mouth-parser.bin',path:'mouth-parser.bin',
    url:'https://rndml-team-cv.obs.ru-moscow-1.hc.sbercloud.ru/datasets/easyportrait/experiments/models/bisenet-fp.pth',
    sha256:'25187d0a8c0822af58df0f259ef09e6adceb323ba4ac7ee08236a226c92ee881',
    use:'Download the EasyPortrait face parser (178 MB) and convert it locally to a 13 MB file (BatchNorm folded, same outputs).'}
}
for(const [id,item] of Object.entries(conversions))Object.freeze(Object.assign(item,{
  revision:id+'-v1-'+files[item.key].sha256
}))
export const managed=Object.freeze({...models,...conversions})

export const packageRoutes=new Map([
  [packageBase,['GET']],
  [libraryRoute,['GET','POST']],[libraryStatusRoute,['GET']],
  ...characterRoutes,
  ...entries.map(([key])=>[fileRoute(key),['GET']]),
  ...Object.keys(managed).map(id=>[modelRoute(id),['GET','POST']])
])

// Older Companions reject unknown routes before CORS. Probing one would
// look like a network failure and disconnect the entire editor session.
export function supportsPackageRoute(path,service){
  if(path===libraryRoute||path===libraryStatusRoute)return service?.library===libraryProtocol
  if(noseRoutes.has(path))return service?.noseModels===noseModelsProtocol
  if(path===mouthParserRoute)return service?.mouthParser===mouthParserProtocol
  return packageRoutes.has(path)
}

// The catalogued models the editor-files download should fetch, and those it withholds because the connected
// Companion cannot serve their routes (an unknown route ends its session; it needs an update). `service`: the
// Companion's packages record, or undefined without one (desktop, development: every route is local).
export function setupModels(installed,service,{referenceOnly=false}={}){
  const wanted=Object.entries(managed).map(([id,item])=>({...item,id,route:modelRoute(id)}))
    .filter(item=>!(referenceOnly&&item.key)&&!installed.includes(item.id))
  const served=item=>!service||supportsPackageRoute(item.route,service)
  return {models:wanted.filter(served),withheld:wanted.filter(item=>!served(item))}
}

export function inventory(present){
  const found=new Set(present)
  return Object.fromEntries(Object.keys(groups).map(id=>{
    const list=id==='character'?requiredKeys:groups[id].keys??entries.filter(([,record])=>record.group===id).map(([key])=>key)
    const missing=list.filter(key=>!found.has(key))
    return [id,{count:list.length,bytes:list.reduce((n,key)=>n+files[key].bytes,0),missing}]
  }))
}

// Only these add-ons can be requested by their legacy asset URLs.
export const addonPaths=new Map(entries.filter(([key])=>key.startsWith('Addons/')&&(!/\.(txt|json)$/.test(key)||key.startsWith('Addons/accessories/')||footsieKeys.includes(key)))
  .map(([key])=>[key.slice('Addons/'.length),key]))
export const atlasKey='Addons/anatomy/atlas.json'
export const contactKey='Addons/stockings/contact.txt'
