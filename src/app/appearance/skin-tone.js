import {clamp} from './transfer.js'
import {toLab,fromLab} from '../../math/cielab.js'

// Closed-loop skin colour step. Pure: the look, the photo's zone colours
// (goal) and the studio render's zone colours (measured) in, the next look
// out. Zone colours are sRGB medians from measure() in transfer.js.
export const hex=rgb=>'#'+rgb.map(x=>Math.round(clamp(x,0,255)).toString(16).padStart(2,'0')).join('')
export const avg=(a,b,t=.5)=>a.map((n,i)=>n*(1-t)+b[i]*t)
// A control channel stops at 255. A very fair photo asks for more red than
// the material gives at #ff (control pinned, render red still short), and a
// loop correcting each channel on its own then keeps raising green and blue:
// the render goes lighter and yellow (hue 70° for a 51° photo). So once a
// channel is pinned with its render short, the most it renders is what it
// renders now, and all three targets are scaled down together to that,
// keeping the photo's channel ratios (its hue) at a lower lightness. Only a
// measured pin counts (no response model). Skin only: the lip's low end is a
// different limit (lipPinnedLow below).
//
// The loop keeps the tightest reach of all passes. Open, unbounded on
// purpose: if the renderer coupled the channels (a pinned red that renders
// lower when the loop lowers green and blue), each pass would measure a lower
// pin and the target would darken pass by pass (a stand-in render whose red
// follows the green control fell from .81 to .52 in five passes). A floor on
// the reach was tried and removed: on a hard red ceiling (what the material
// does for the fair rows) it brings the yellow render back for any photo
// needing a reach below the floor. Neither case occurs on the eval (lowest
// reach .9426); the eval records each row's reach, so a ratchet would show.
export const STEP_LIMIT=48
export function reachScale(color,goal,current){
  let scale=1
  for(let i=0;i<3;i++)
    if(parseInt(color.slice(i*2+1,i*2+3),16)>=255&&goal[i]>current[i])scale=Math.min(scale,current[i]/goal[i])
  return scale
}
export const adjusted=(color,goal,current,gain,scale=1)=>hex(goal.map((v,i)=>
  parseInt(color.slice(i*2+1,i*2+3),16)+clamp((v*scale-current[i])*gain,-STEP_LIMIT,STEP_LIMIT)))

// The lip colour is a partial coat over the lip tissue: lipTint is its
// coverage (a finite Kubelka-Munk layer, portrait/vermilion.js colourLips),
// and below full coverage the tissue shows through it. That is a floor the
// colour control cannot go under: a red lipstick (photo green 15) rendered
// green 67 at control 0 and coverage .65, its hue kept and its chroma 15 short.
// Scaling the target (the skin's reach, turned round) cannot fix it: no
// brightness of the photo's channel ratios is inside the coat's gamut, and a
// target scaled up by 67/15 asks for red 1000 and a bluer lip. So once a lip
// channel is at control 0 with its render still above the photo, the next
// pass renders the coat at full coverage, with that pass's colour and skin
// steps. The loop keeps that pass only if it scores better, and tries the jump
// at most once (skinPasses): a jump that loses costs one pass, and the loop
// refines on from the best pass at its old coverage.
export const LIP_FULL_COVER=100
export const lipPinnedLow=(color,goal,current)=>
  [0,1,2].some(i=>parseInt(color.slice(i*2+1,i*2+3),16)<=0&&current[i]>goal[i])

// Sun pigment (forehead, cheekbones, shoulders) for a photo fit. The light
// is not fitted with skin colour, so a cheek darker than the chin in the
// photo is shading and flush as much as pigment; one front photo cannot
// tell them apart. Keep the control's own default instead of guessing a tan.
export const PHOTO_SUN=0

// The base tone is matched on the lit skin of the photo, picked per photo by
// luminance: of the forehead, cheek, nose bridge, chin and jaw zones, the
// 2nd and 3rd brightest. The brightest is often a specular highlight (a
// bluish nose bridge); the darkest are shadow (the jaw under a tilted head,
// a hand under the chin). The old fixed chin/jaw mix (.35/.65) followed the
// jaw into shadow: a fair face resting on her hand rendered dark brown, and
// the judged faces rendered darker than the photo on median.
export const TONE_ZONES=['forehead','cheek','bridge','chin','jaw']
const luma=([r,g,b])=>.2126*r+.7152*g+.0722*b
export function litZones(goal,measured=goal){
  const ranked=TONE_ZONES.filter(k=>goal[k]&&measured[k]).sort((a,b)=>luma(goal[b])-luma(goal[a]))
  return ranked.length>=3?ranked.slice(1,3):ranked.slice(0,2)
}
// Zone keys are chosen on the photo (goal) and read the same on the render.
// With a face-wide lit-skin reading on both sides (zones.lit), that wins.
export const baseTone=(zones,keys=litZones(zones))=>zones.lit??avg(zones[keys[0]],zones[keys.at(-1)],keys.length>1?.5:0)
// The loop's first skin control: the photo's base tone (the face-wide lit
// skin when there is one), lifted by SKIN_SEED_LIFT.
export const SKIN_SEED_LIFT=[10,12,10]
export const seedSkin=goal=>hex(baseTone(goal).map((x,i)=>x+SKIN_SEED_LIFT[i]))

// Face-wide lit skin. Two zones match, but the rest of the face follows the
// studio light, not the photo's: seen through the photo's own camera (the
// studio probe already uses it; its image read by the eval's reader agrees
// with the eval render within 0.2 L* on 7 of 8 faces) the skin away from the
// matched zones rendered darker than the photo on 21 of 22 faces. So the base
// tone is matched on the skin of the whole face instead: atlas texels whose
// skin confidence (transfer.js confidence(): no rim, eyes, mouth, nostrils or
// hair-coloured texels) is at least LIT_CONFIDENCE, the brightest LIT_FRACTION
// of them by PHOTO luma (the rest is shadow, a hand, a beard), and the render
// is read on exactly the same texels. The two constants were chosen on the
// derivation photos only (the freckle study, n=10 with a skin fit), by a rule
// written before any judged face was predicted: the pair predicting the lowest
// median skin error with the median render-minus-photo lightness within ±1
// L*, over confidence .3/.5/.7 and fraction .2/.3/.5/.7/1.
//
// Highlights are reflection, not skin colour, and on a fair face they ran to
// half the lit set (a bluish nose-bridge glare): a texel is also dropped when
// its saturation is below LIT_SATURATION x the median of the confident skin,
// or its luma above (1 + LIT_GLARE) x that median. The three constants were
// re-chosen together on the derivation photos only (round 4), by the same
// rule, over saturation off/.5/.6/.7/.8, glare off/.15/.3, fraction
// .5/.7/.85/1.
export const LIT_CONFIDENCE=.3,LIT_FRACTION=.5,LIT_SATURATION=.7,LIT_GLARE=.15,LIT_MIN=24
const saturation=c=>{const M=Math.max(...c),m=Math.min(...c);return M?(M-m)/M:0}
const upperMedian=v=>v.sort((a,b)=>a-b)[v.length>>1]
export function litTexels(photo,weight){
  const skin=[]
  for(let i=0;i<photo.length;i++)if(photo[i]&&weight(i)>=LIT_CONFIDENCE)skin.push(i)
  if(skin.length<LIT_MIN)return null
  const s=upperMedian(skin.map(i=>saturation(photo[i]))),l=upperMedian(skin.map(i=>luma(photo[i])))
  const ids=skin.filter(i=>saturation(photo[i])>=LIT_SATURATION*s&&luma(photo[i])<=(1+LIT_GLARE)*l)
  ids.sort((a,b)=>luma(photo[b])-luma(photo[a]))
  const keep=ids.slice(0,Math.ceil(ids.length*LIT_FRACTION))
  return keep.length>=LIT_MIN?keep:null
}
// Per-channel median over the chosen texels the atlas has, or null.
export function litTone(atlas,ids){
  const s=ids?.filter(i=>atlas[i])
  if(!s||s.length<LIT_MIN)return null
  return [0,1,2].map(k=>{const v=s.map(i=>atlas[i][k]).sort((a,b)=>a-b);return v[v.length>>1]})
}

// Skin hue floor. Without white balance a photo's colour cast reaches the
// skin target as is; under a cool cast the skin reads magenta (a teen in blue
// shade: hue angle 10°). No skin photo in the derivation set (the freckle
// study and blondefull, none of them judged) reads below 19.8° at the eval's
// skin sites, so a target below SKIN_HUE_FLOOR is rotated up to it in CIELAB,
// keeping its lightness and chroma. Warmer targets are left alone.
export const SKIN_HUE_FLOOR=19.8
export function hueFloor(rgb,floor=SKIN_HUE_FLOOR){
  if(!rgb)return rgb
  const [L,a,b]=toLab(rgb),C=Math.hypot(a,b),h=Math.atan2(b,a)*180/Math.PI
  if(C<1||h>=floor||h<floor-180)return rgb
  const t=floor*Math.PI/180
  return fromLab([L,C*Math.cos(t),C*Math.sin(t)])
}

// The base-tone pair the loop matches: the face-wide lit skin when both sides
// have it, else the lit zones chosen on the photo.
export function tonePair(goal,m){
  if(goal.lit&&m.lit)return [goal.lit,m.lit]
  const keys=litZones(goal,m)
  return [baseTone({...goal,lit:null},keys),baseTone({...m,lit:null},keys)]
}

// Error of a measured render against the photo, the photo's skin zones
// scaled by the loop's reach (scale.skin; see reachScale), the lip unscaled.
// lit: the face-wide lit skin (litTone), weighted as the heaviest zone;
// skipped when either side has no reading. rim: the lower-lid rim zone
// (transfer.js rimZone), so the best-pass choice and fitOutcome see a rim
// that got worse; 2 is the largest of .5/1/2/3 that leaves the best pass
// unchanged on the derivation rows whose rim already matched (numbers in the
// commit).
export const LOSS_WEIGHTS={cheek:3,chin:1.8,jaw:1,lip:2,under:1,bridge:.5,lit:3,rim:2}
export function skinLoss(goal,m,keepLips,scale={skin:1}){
  let error=0,total=0
  for(const [k,w] of Object.entries(LOSS_WEIGHTS)){
    if(keepLips&&k==='lip'||!goal[k]||!m[k])continue
    const s=k==='lip'?1:scale.skin
    for(let i=0;i<3;i++)error+=w*Math.abs(goal[k][i]*s-m[k][i])
    total+=3*w
  }
  return error/total
}

// Under-eye redness (skinEyeRed, -100..100) closes on the CIELAB a* of the
// under-eye zone, photo against render. The base tone and the cheek flush
// carry their redness onto the skin below the eyes and along the lower lid,
// which in most photos is less red than the cheek: on 30 of 33 eval rows the
// render's lid rim was redder than the photo's (median +6.3 a*), and neither
// skinEye nor skinFlush moves it by more than ~2. EYE_RED_PER_A is the control
// step per a* unit: 1 / the median slope (.091 a* per unit) measured on the
// 10 derivation rows of the match eval (numbers in the commit).
export const EYE_RED_PER_A=11
// Lower-lid redness (skinLidRed) closes on the lid-rim zone (transfer.js
// rimZone) the same way: the render's rim sits ~+2 a* above its own under-eye
// skin and the photo's rim is its own (from -6 to +21 a* off the under-eye on
// the derivation rows), which skinEyeRed cannot follow. LID_RED_PER_A: 1 /
// the median rim slope (.077 a* per unit) on the 10 derivation rows. No term
// when either side has no rim reading. LID_RIM_OFFSET: at control 0 the zone
// reads the photo's rim as less red than the eval's rim band does (median
// zone gap minus eval gap -1.14 a* on the derivation rows), so the gap is
// raised by that much (numbers in the commit).
// LID_STEP_MAX caps one pass's step. The zone moves .08-.13 a* per unit on
// the derivation rows, faster than the eval band the step was calibrated on
// (.077), so an uncapped first step overshot the zone (a gap of -8.75 went to
// +7.58) and rows with a large zone gap reached -100 in one pass. The cap
// was chosen on the derivation rows' pass traces (numbers in the commit).
export const LID_RED_PER_A=13,LID_RIM_OFFSET=1.14,LID_STEP_MAX=25
const lidRed=(look,goal,m,gain)=>!goal.rim||!m.rim?{}:{skinLidRed:Math.round(clamp((look.skinLidRed??0)+
  clamp(gain*LID_RED_PER_A*(toLab(goal.rim)[1]-toLab(m.rim)[1]+LID_RIM_OFFSET),-LID_STEP_MAX,LID_STEP_MAX),-100,100))}
export function refineSkin(look,goal,m,gain,scale,cover=true){
  const set=(v,delta)=>Math.round(clamp(v+gain*delta,0,100))
  return {...look,skin:adjusted(look.skin,...tonePair(goal,m),.96*gain,scale?.skin),
    skinFlush:set(look.skinFlush,((m.cheek[1]-m.cheek[0])-(goal.cheek[1]-goal.cheek[0]))*1.35),
    skinEye:set(look.skinEye,((m.under[1]-m.cheek[1])-(goal.under[1]-goal.cheek[1]))*2),
    skinEyeRed:Math.round(clamp((look.skinEyeRed??0)+gain*EYE_RED_PER_A*(toLab(goal.under)[1]-toLab(m.under)[1]),-100,100)),
    ...lidRed(look,goal,m,gain),
    ...(look.lipMap?{}:{lipColor:adjusted(look.lipColor,goal.lip,m.lip,1.48*gain),
      ...(cover&&lipPinnedLow(look.lipColor,goal.lip,m.lip)?{lipTint:LIP_FULL_COVER}:{})})}
}

// The closed loop: SKIN_PASSES renders (read(look) -> measured zones), each
// refining the best pass so far. The reach is the tightest any pass has
// measured (a pin is a property of the material, not of one pass), and every
// comparison uses it, the best so far included: judged against the full
// target, a pass that keeps the photo's hue with red pinned loses to the one
// that matched green and blue and went yellow; judged against each pass's
// own reach, a best pass whose control is not pinned is judged against the
// full target again and the loop ends yellow as well. The lip coat's jump to
// full coverage (lipPinnedLow) is proposed at most once: if that pass loses,
// the best pass keeps its old coverage and re-proposing the jump from it
// would discard every later skin step with it. Returns the best pass and the
// reach.
export const SKIN_PASSES=5
export async function skinPasses(goal,read,look,keepLips,step=async()=>{}){
  const scale={skin:1}
  let best=null,cover=true
  for(let pass=0;pass<SKIN_PASSES;pass++){
    await step(pass)
    const measured=read(look)
    scale.skin=Math.min(scale.skin,reachScale(look.skin,...tonePair(goal,measured)))
    const error=skinLoss(goal,measured,keepLips,scale)
    if(best)best.error=skinLoss(goal,best.measured,keepLips,scale)
    if(!best||error<best.error)best={look,measured,error}
    look=refineSkin(best.look,goal,best.measured,pass<2?1:.55,scale,cover)
    if(look.lipTint!==best.look.lipTint)cover=false
  }
  return {...best,scale}
}

// Keep the loop's best pass only if it beats the unmatched render (initial),
// both judged against the same reach (the loop's, best.scale): the full
// target would favour an unmatched render that is yellow where the photo's
// hue was kept at a pinned channel.
export function fitOutcome(goal,initial,best,keepLips){
  const start=skinLoss(goal,initial,keepLips,best.scale),improved=best.error<start
  return {improved,start,end:improved?best.error:start}
}
