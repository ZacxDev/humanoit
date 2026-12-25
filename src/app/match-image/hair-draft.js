// A drafted, editable hairstyle for the viewport photo match, made the way
// upstream drafts one from a portrait (skills/humanoit-hair/references/photo.md
// "First draft"): measure the photo's hair outline in scalp-relative mm
// (scripts/fit/photo-hair.py measure()), then build the design with the Hair
// Studio's own design tools (hair-studio/design/fit.js designHair, author.js
// authorHair, finishDesign). Everything runs locally in the page, with the
// match's own face landmarks and hair mask: no model download, no service.
//
// Pure except draftHair(), which saves the strand asset (storage.js).

// The scanner works on a portrait shrunk to at most 800 px (photo-hair.py
// load_pixels: thumbnail 800 x 800); its pixel-count thresholds below assume
// that size, so the mask is read at that size too.
export const SCAN_SIZE=800
// Keep photo-hair.py's 92 mm eye span and 9 mm scalp offset. Upstream
// refuses |sin(roll)| > .12. Here we level every scan up to the limit below.
const EYE_SPAN_MM=92,PIVOT_MM=9
// Padded ±25° development rotations measured up to 25.08° at the eyes.
const MAX_ROLL_SIN=Math.sin(26*Math.PI/180)

// Linear-interpolated percentile, as numpy.percentile's default.
export function percentile(values,p){
  const s=Float64Array.from(values).sort(),n=s.length
  if(!n)return NaN
  const r=(n-1)*p/100,lo=Math.floor(r),hi=Math.ceil(r)
  return s[lo]+(s[hi]-s[lo])*(r-lo)
}

// Use the same rounded scan dimensions for the fit and its diagnostics.
// Report signed roll in degrees (positive counterclockwise), even for
// faces outside the fit limits. The projection itself uses y-down pixels.
export function scanGeometry(mask,points){
  if(!mask?.width||!mask.height||![33,263,1].every(i=>points?.[i]))return null
  const W0=mask.width,H0=mask.height
  const k=Math.min(1,SCAN_SIZE/W0,SCAN_SIZE/H0)
  const w=Math.max(1,Math.round(W0*k)),h=Math.max(1,Math.round(H0*k))
  const ratio=W0/H0
  const px=p=>[(.5+p.x/ratio)*w,(.5-p.y)*h]
  const [a,b]=[px(points[33]),px(points[263])]
  const center=[(a[0]+b[0])/2,(a[1]+b[1])/2]
  // Coordinates here are y-down. A mirrored retry can reverse the two
  // landmark indices. Keep the positive axis pointing to image right.
  const dx=b[0]-a[0],dy=b[1]-a[1],span=Math.hypot(dx,dy)
  if(!(span>0))return null
  const cos=Math.abs(dx)/span,sin=(dx<0?-dy:dy)/span
  const nose=px(points[1])
  const offset=cos*(nose[0]-center[0])+sin*(nose[1]-center[1])
  if(!Number.isFinite(offset))return null
  return {w,h,k,center,span,cos,sin,offset,roll:sin?-Math.atan2(sin,cos)*180/Math.PI:0}
}

// Adapt photo-hair.py measure() to the levelled eye frame. Mask: the hair segmenter's
// {width,height,data} (1 = hair; match-image detect: confidence > .5, where
// the script uses > .55); points: the face landmarks in detect()'s frame
// (image heights about the centre, y up); pixels: the photo at the mask's
// size ({width,height,data} RGBA top-down). Returns {spec, warnings} or
// throws with the script's reason.
export function scanHair(mask,points,pixels){
  const frame=scanGeometry(mask,points)
  if(!frame)throw Error('Use one front face.')
  const {w,h,k,center,span,cos,sin,offset}=frame
  const {width:W0,height:H0}=mask
  if(span<42||Math.abs(sin)>MAX_ROLL_SIN||Math.abs(offset)>.18*span)
    throw Error('Use a larger, upright frontal crop or measure the rows by hand.')
  const scale=span/EYE_SPAN_MM
  // Project the source samples into the eye frame, carrying each mask
  // sample and its RGB together. No interpolation or invented background.
  // Keep the original integer sample convention even at zero roll.
  const xs=[],ys=[],rgb=[]
  let edge=false
  for(let v=0;v<h;v++){
    const sv=Math.min(H0-1,Math.floor((v+.5)/k))
    for(let u=0;u<w;u++){
      const su=Math.min(W0-1,Math.floor((u+.5)/k))
      if(!mask.data[sv*W0+su])continue
      const du=u-center[0],dv=v-center[1]
      const across=cos*du+sin*dv,down=cos*dv-sin*du
      const x=across/scale,y=-down/scale-PIVOT_MM
      if(!(Math.abs(x)<240&&y<185))continue
      // Levelling cannot clip a sample that the source already contains.
      if(v===0||v===h-1||u===0||u===w-1)edge=true
      xs.push(x);ys.push(y)
      const sx=Math.min(pixels.width-1,Math.floor(su*pixels.width/W0)),sy=Math.min(pixels.height-1,Math.floor(sv*pixels.height/H0))
      const i=4*(sy*pixels.width+sx)
      rgb.push([pixels.data[i],pixels.data[i+1],pixels.data[i+2]])
    }
  }
  if(xs.length<500)throw Error('Too little visible hair for a reliable outline.')
  const front=[]
  for(let level=110;level>=-500;level-=20){
    const stripe=xs.filter((x,i)=>Math.abs(ys[i]-level)<4)
    if(stripe.length>10){
      const lo=Math.round(percentile(stripe,2)),hi=Math.round(percentile(stripe,98))
      if(lo<-20&&hi>20)front.push([level,lo,hi])
    }
  }
  const tips=[]
  for(const side of [-1,1]){
    const visible=ys.filter((y,i)=>xs[i]*side>23)
    if(visible.length<80)throw Error('One side is missing. Set the two ends manually.')
    tips.push(Math.trunc(Math.min(5,Math.max(-680,percentile(visible,.8)))))
  }
  const peak=percentile(ys,99)
  const luma=rgb.map(([r,g,b])=>.2126*r+.7152*g+.0722*b)
  const swatch=p=>{
    const at=percentile(luma,p),near=rgb.filter((c,i)=>Math.abs(luma[i]-at)<6)
    const m=[0,1,2].map(c=>Math.trunc(percentile(near.map(x=>x[c]),50)))
    return '#'+m.map(v=>v.toString(16).padStart(2,'0')).join('')
  }
  const length=Math.min(...tips)
  const family=length>-82?'crop':length>-175?'bob':'layers'
  const spec={family,front,color:swatch(64),accent:swatch(86),rootColor:swatch(18),
    lift:Math.trunc(Math.min(30,Math.max(2,peak-111)))}
  if(family!=='crop')spec.ends=tips
  return {spec,warnings:edge?['cropped hair']:[]}
}

// The scan leaves the fringe to the author (photo.md: "Choose family, tuck,
// part, fringe, wave and root length yourself"). The match decides it from
// its own forehead measure (hair.js measureHair, FRINGE): no bangs in the
// photo, an open front; bangs, the lighter 'wispy' fringe, so a drafted
// fringe covers no more forehead skin than needed. Everything else stays at
// the design library's defaults.
export function draftDesign(spec,{fringe}){
  const design={...spec,name:'Photo draft',fringe:fringe?'wispy':'open'}
  // designSchema: at most 32 rows per view.
  if(design.front.length>32)design.front=design.front.slice(0,32)
  return design
}

// Build the drafted groom, as the editor's humanoit_apply_hair_design does
// (automation/design.js). The strand asset is NOT saved here: item carries the
// id saveAsset will store it under, and persist() stores it. The photo match
// calls persist() only when it commits, so a cancelled or refused match leaves
// no asset behind. Returns {groom, color, item, name, fibers, persist}.
export async function draftHair(design){
  const [{designHair,finishDesign},{authorHair},{encodeAsset},{saveAsset,assetId},{validateGroom},{recordDraft}]=await Promise.all([
    import('../../hair-studio/design/fit.js'),import('../../hair-studio/author.js'),import('../../hair-studio/import.js'),
    import('../storage.js'),import('../../hair-studio/curves.js'),import('../../hair-studio/draft-registry.js')])
  const {data,groom,color,name}=authorHair(designHair(design).recipe)
  finishDesign(groom,design)
  validateGroom(groom,true)
  const bytes=encodeAsset(data)
  const item={id:await assetId(bytes),name:name.slice(0,144)}
  // Provenance for the asset terms (export-terms.js photoDraft): drafted here, from these strands.
  groom.source={kind:'photo-draft',asset:item.id}
  const persist=async()=>{
    const saved=await saveAsset(bytes,name)
    if(saved.id!==item.id)throw Error('Drafted hair asset changed before it was saved.')
    // This browser drafted it: the only place the research-label exemption comes from.
    await recordDraft(item.id)
  }
  return {groom,color,item,name,fibers:data.fibers,persist}
}

// The toast's words for why no draft was made (scanHair and the hair step's
// own refusals). Unknown failures keep a generic reason.
export function draftReason(message=''){
  if(/upright frontal crop/.test(message))return 'photo not upright and frontal'
  if(/Too little visible hair/.test(message))return 'too little hair to draft'
  if(/One side is missing/.test(message))return 'one side of the hair not visible'
  if(/Use one front face/.test(message))return 'no single front face'
  return 'hair draft failed'
}
