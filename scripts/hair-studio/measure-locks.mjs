// Node 24+, launched from Humanoit. Pass the hair archive as the first positional argument.
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {cpus} from 'node:os'
import {parseArgs} from 'node:util'
import assert from 'node:assert/strict'
import {strFromU8,unzipSync} from 'fflate'
import {BufferAttribute,BufferGeometry,DoubleSide,Group,Ray,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {rig} from '../../scripts/qa/shape.mjs'
import {follower} from '../../src/portrait/surface.js'
import {N,stride} from '../../src/hair-studio/curves.js'
import {packLockMotion,unpackLockMotion} from '../../src/hair-studio/locks/codec.js'
import {blocksPerFiber,blockSize} from '../../src/hair-studio/locks/view-bins.js'

const string={type:'string'}
const {values:opt,positionals}=parseArgs({allowPositionals:true,options:{
  fixture:{...string,default:'anchor'},parents:string,leaves:string,
  runs:{...string,default:'3'},warmup:{...string,default:'1'},quality:{...string,default:'0'},dense:{type:'boolean'},
  compareSupport:{type:'boolean'},allFibers:{type:'boolean'},inspectHits:{type:'boolean'},subframe:{...string,default:'0'},
  singleSpan:{type:'boolean'}
}})
const path=positionals[0]
assert.ok(path,'Provide a .hair file to measure')
const number=(v,a,b)=>assert.ok(Number.isInteger(+v)&&+v>=a&&+v<=b)
number(opt.runs,1,100);number(opt.warmup,0,10);number(opt.quality,0,50)
if(opt.subframe!=='all')number(opt.subframe,0,2)
if(opt.parents)number(opt.parents,1,960)
if(opt.leaves)number(opt.leaves,1,960)
assert.ok(['anchor','sweater','fitted'].includes(opt.fixture))

// Measure exported functions without editing the editor or changing its
// results. Optional parent and leaf budgets are only applied in this process.
let metrics={}
const names={
  'locks/field':'createLockField','locks/motion':'createLockSolver','contact':'contactField',
  'dynamics':'simulate','follower-contact':'followerContacts','locks/cluster':'clusterLocks',
  'locks/frames':'buildFrames','locks/optics':'bakeOptics','locks/cards':'buildCards'
}
const direct={contactField:'fieldMs',followerContacts:'contactMs',clusterLocks:'clusterMs',
  buildFrames:'framesMs',bakeOptics:'opticsMs',buildCards:'cardsMs'}
function timed(name,fn){
  return (...args)=>{
    const t=performance.now(),result=fn(...args)
    metrics[name]=(metrics[name]??0)+performance.now()-t
    return result
  }
}
globalThis.measureHair=(name,fn)=>{
  if(direct[name])return timed(direct[name],fn)
  if(name==='createLockField')return (...args)=>timed('fieldMs',fn(...args))
  return (...args)=>{
    const solver=fn(...args),step=timed('solverMs',solver.step)
    solver.step=(...args)=>{
      const result=step(...args)
      metrics.steps=(metrics.steps??0)+1
      if(solver.stats)for(const k of ['active','split','nodes','sleeping','rails','chords'])
        metrics[k]=(metrics[k]??0)+solver.stats[k]
      return result
    }
    return solver
  }
}
const hook=registerHooks({load(url,ctx,next){
  const loaded=next(url,ctx)
  const key=Object.keys(names).find(k=>url.endsWith('/hair-studio/'+k+'.js'))
  if(!key)return loaded
  const name=names[key]
  let source=Buffer.from(loaded.source).toString()
  function replace(old,replacement){
    if(!source.includes(old))throw Error('Update measurement hook for '+name)
    source=source.replace(old,replacement)
  }
  if(name==='clusterLocks'){
    if(opt.parents)replace('Math.min(240,Math.ceil(fine.length*.275))','Math.min(fine.length,'+Number(opt.parents)+')')
    if(opt.leaves)replace('Math.round(4*Math.sqrt(n))',String(+opt.leaves))
  }
  replace('export function '+name+'(','function benchmarkOriginal(')
  source+='\nexport const '+name+'=globalThis.measureHair("'+name+'",benchmarkOriginal)\n'
  return {...loaded,source}
}})
const {hairStudio}=await import('../../src/hair-studio/index.js')
const {fitHairLoop,fitLoopJoin}=await import('../../src/hair-studio/preview.js')
const {buildLocks}=await import('../../src/hair-studio/locks/build.js')
const {lockInput}=await import('../../src/hair-studio/locks/session.js')
const {localOffset,transportFrames,worldPoint}=await import('../../src/hair-studio/locks/frames.js')
const {detailOrder,detailSpan}=await import('../../src/hair-studio/locks/render-geometry.js')
const {projectSpan}=await import('../../src/hair-studio/locks/support.js')
const {sectionRisks,guardTip,projectBend}=await import('../../src/hair-studio/locks/contact-bends.js')
const {contactField,garmentSurfaces}=await import('../../src/hair-studio/contact.js')
const {blendContacts}=await import('../../src/hair-studio/follower-contact.js')
hook.deregister()

const body=await rig()
const head={anchor:body.anchor,scale:1}
const parent=new Group(),stage=new Group()
stage.add(parent)
// The optional fitted case reads a detached project archive directly. Avoid
// the editor importer, which would install attachments in the local library.
function loadFixture(){
  const data=readFileSync(path)
  if(opt.fixture!=='fitted'){
    const files=unzipSync(data)
    return {...JSON.parse(strFromU8(files['style.json'])),wig:files['wig.bin']}
  }
  const files=unzipSync(data,{filter:f=>['project.json','wardrobe.json'].includes(f.name)})
  assert.ok(files['project.json']&&files['wardrobe.json'],'Expected a detached .ultrahuman archive with wardrobe')
  const state=JSON.parse(strFromU8(files['project.json']))
  const item=JSON.parse(strFromU8(files['wardrobe.json'])).items.find(s=>s.type==='sweater'&&s.visible)
  const key='assets/'+state.attachments?.groom?.id
  const wig=unzipSync(data,{filter:f=>f.name===key})[key]
  assert.ok(wig&&item&&state.look.groom,'Expected a fitted groom and visible sweater')
  return {state,item,wig,groom:state.look.groom,color:state.look.hairColor}
}
const {groom:settings,color,wig,state:saved,item:garment}=loadFixture()
globalThis.cancelAnimationFrame??=()=>{}
const scene=hairStudio(body,parent)
const dressed=opt.fixture!=='anchor'
let model={head,positions:body.anchor},sweater,item,actor
if(dressed){
  const {calculate,project}=await import('../../src/app/models.js')
  const {applyPetiteFit}=await import('../../src/survey/petite-fit.js')
  const {createGarment}=await import('../../src/clothing/wardrobe.js')
  const {createTailored}=await import('../../src/clothing/tailored.js')
  const {loadRoutine}=await import('../../src/motion/routines.js')
  const {animateIdentity}=await import('../../src/motion/frame.js')
  const state=saved??applyPetiteFit(project('asian'))
  model=calculate(body,state)
  // Headless rig has no facial database. Use the same anchor scalp as the
  // lateral test, following the actual articulated skull through the clip.
  model.head=head
  follower(body.anchor,parent)(model.positions,head.anchor)
  item=garment??createGarment('sweater')
  sweater=createTailored(body,item)
  sweater.update(model,item,0)
  sweater.group.userData.ultrahumanGarment=true
  stage.add(sweater.group)
  const clip=await loadRoutine('standard')
  actor=animateIdentity(body,model,state,clip,{ground:false,faceTrack:false})
}
const layouts=[{meshes:garmentSurfaces(sweater?.group).map(({index})=>({index}))}]
scene.attach('benchmark',wig)
const fitStart=performance.now()
scene.update(model,{hair:'studio',hairColor:color,groom:settings})
const fitMs=performance.now()-fitStart
const fibers=scene.view.fibers,{ids}=fibers
metrics={}
const start=performance.now()
const bake=buildLocks(lockInput(scene.base,scene.styled,fibers))
const buildMs=performance.now()-start
const {clusterMs,framesMs,opticsMs,cardsMs}=metrics
const projection={clusterMs,framesMs,opticsMs,cardsMs,buildMs,fitMs}
const groom={settings,rig:bake.rig,scale:1,lockKey:'measure'}
const reference={settings,src:scene.asset.src,rest:scene.styled.out,fibers}
const samples=Array.from({length:50},(_,i)=>{
  if(actor){
    const frame=actor.pose(i/10)
    sweater.update(frame,item,0)
    const positions=[frame.positions.slice(),head.anchor,null,null,null,null,
      ...garmentSurfaces(sweater.group).map(({positions})=>positions.slice())]
    return {id:0,positions}
  }
  const p=body.anchor.slice(),dx=.015*Math.sin(i*2*Math.PI/50)
  for(let j=0;j<p.length;j+=3)p[j]+=dx
  return {id:0,positions:[p,head.anchor]}
})
console.log(JSON.stringify({path,fixture:opt.fixture,node:process.version,cpu:cpus()[0].model,
  fibers:ids.length,locks:bake.rig.parent.length,parents:bake.rig.parentCount,
  cards:bake.cards.cards.length,triangles:bake.cards.indices.length/3,
  garmentTriangles:layouts[0].meshes.reduce((n,m)=>n+m.index.length/3,0),
  touched:scene.stats.touched,projection}))

function measure(style){
  const input={body,model,groom:style}
  // Empty array slots keep the legacy seam interpolator's channel layout.
  const keys=samples.map(({positions})=>({id:0,positions:positions.map(p=>p??new Float32Array())}))
  metrics={}
  const cpu=process.cpuUsage(),t=performance.now()
  fitHairLoop(input,keys,layouts,10,()=>{})
  const seam=performance.now(),counts={...metrics}
  fitLoopJoin(input,keys,layouts,3)
  const finish=performance.now(),elapsed=process.cpuUsage(cpu)
  if(!counts.steps||!counts.fieldMs||!counts.solverMs)throw Error('Missing measurement hooks')
  if(style.rig)for(const k of ['active','split','nodes','sleeping','rails','chords'])counts[k]/=counts.steps
  const remainingMs=seam-t-counts.solverMs-counts.fieldMs-(counts.contactMs??0)
  const stats={...counts,remainingMs,seamMs:finish-seam,totalMs:finish-t,cpuMs:(elapsed.user+elapsed.system)/1000,
    bytesPerKey:keys[0].motion.byteLength,supportBytesPerKey:keys[0].support?.byteLength??0}
  assert.ok(keys.every(s=>s.motion.every(Number.isFinite)))
  return {keys,stats}
}
function series(style){
  const times=[]
  let last
  for(let i=-opt.warmup;i<+opt.runs;i++){
    const {keys,stats}=measure(style)
    if(i>=0){last=keys;times.push(stats)}
    console.log(JSON.stringify({mode:style.rig?'locks':'dense',index:i,...stats}))
  }
  const median={}
  for(const key in times[0]){
    const a=times.map(r=>r[key]).sort((a,b)=>a-b)
    median[key]=.5*(a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])
  }
  console.log(JSON.stringify({mode:style.rig?'locks':'dense',median}))
  return last
}
const keysMotion=series(groom),denseMotion=opt.dense?series(reference):null
const packets=keysMotion.map(k=>packLockMotion(k.motion,bake.rig))
const decoded=keysMotion[0].motion.slice()
let maxPositionError=0,maxAngleError=0
const tDecode=performance.now()
for(const packet of packets)unpackLockMotion(packet,decoded)
const decodeMs=performance.now()-tDecode
for(const [i,packet] of packets.entries()){
  unpackLockMotion(packet,decoded)
  const raw=keysMotion[i].motion
  for(let j=0;j<raw.length;j+=4){
    const distance2=(raw[j]-decoded[j])**2+(raw[j+1]-decoded[j+1])**2+(raw[j+2]-decoded[j+2])**2
    maxPositionError=Math.max(maxPositionError,distance2)
    maxAngleError=Math.max(maxAngleError,Math.abs(raw[j+3]-decoded[j+3]))
  }
}
const stored=packets.reduce((sum,p)=>sum+p.byteLength,0)
assert.ok(Math.sqrt(maxPositionError)<.000015,'Position codec error exceeded 15 micrometres')
assert.ok(maxAngleError<.000017,'Twist codec error exceeded 17 microradians')
console.log(JSON.stringify({packedMotionBytes:stored,supportBytes:keysMotion.reduce((sum,k)=>sum+(k.support?.byteLength??0),0),
  decodeMs,maxPositionErrorMm:Math.sqrt(maxPositionError)*1000,maxAngleErrorRad:maxAngleError}))
if(+opt.quality){
  const {projectSupport}=keysMotion[0].support?await import('../../src/hair-studio/locks/support.js'):{}
  const residuals=[]
  for(const sub of opt.subframe==='all'?[0,1,2]:[+opt.subframe]){
    if(opt.compareSupport&&projectSupport)quality(+opt.quality,null,sub)
    quality(+opt.quality,projectSupport,sub,residuals)
  }
  if(dressed&&projectSupport)reportHits(residuals)
}
scene.dispose()
sweater?.dispose()

// Quality pass outside all profile windows. Probe the rendered lock frame
// for every original fiber or a fixed 2,048-path reference subset. Use the
// dense contact grid as an independent proxy, plus exact rays against the
// moving sweater triangles for every sampled centerline segment.
function quality(count,projectSupport,sub,residuals){
  const rest=bake.rig.frames,{cards}=bake
  const centers=rest.centers.slice(),twist=rest.twist.slice(),local=new Float32Array(3),p=new Float32Array(3)
  // Angular selection can reveal sections of any fiber. The ranked draw
  // list is capped, so bypass it entirely when auditing all candidates.
  const order=opt.allFibers?Uint32Array.from(ids,(_,i)=>i):detailOrder(bake,fibers).slice(0,2048)
  const span=new Uint8Array(fibers.ids.length)
  if(projectSupport)for(const id of order)span[id]=detailSpan(fibers.out,id,scene.contact)
  const useSections=projectSupport&&!opt.singleSpan
  const out=fibers.out,risk=useSections?sectionRisks(out,scene.contact):null
  const sectionOf=(id,j)=>id*blocksPerFiber+Math.floor((j-1)/blockSize)
  const lengthMm=k=>1e3*Math.hypot(out[k]-out[k-3],out[k+1]-out[k-2],out[k+2]-out[k-1])
  const heightMm=k=>1e3*Math.min(out[k+1],out[k-2])
  let riskyBlocks=0,visible=0,visibleRisk=0,guardedTips=0,beforeGuard=0
  if(useSections){
    const {masks}=bake.exposure,words=Math.ceil(risk.length/32)
    for(const id of order)for(let b=0;b<blocksPerFiber;b++){
      const row=id*blocksPerFiber+b
      if(risk[row])riskyBlocks++
      for(let v=row>>5;v<masks.length;v+=words)if(masks[v]&(1<<(row&31))){
        visible++
        if(risk[row])visibleRisk++
      }
    }
  }
  let minRestMm=Infinity,maxHeightMm=-Infinity,missedByRisk=0
  const skull=new Group(),follow=follower(body.anchor,skull),ray=new Ray()
  const blend=sub/3
  const mix=(a,b)=>blend?a.map((x,i)=>x+blend*(b[i]-x)):a
  let moving=null,support,nextSupport
  const proxy=()=>({points:0,under2mm:0,worstMm:0,tipCount:0,tipUnder2mm:0})
  const probes={detail:proxy(),card:proxy(),dense:proxy(),span:proxy()}
  let tested=0,denseTested=0,crossings=0,denseCrossings=0,rootDelta=0,maxStep=0,wrapStep=0
  let cardSegments=0,cardCrossings=0,coveredCrossings=0
  let nonzero=0,over1pct=0,maxCoverage=0,bilinearNonzero=0,maxBilinear=0,maxSweaterY=0
  const tipDistance=[],detailTipMotion=[],denseTipMotion=[]
  const shirt=layouts[0].meshes[0]
  const geometry=new BufferGeometry()
  let tree
  if(shirt){
    geometry.setAttribute('position',new BufferAttribute(samples[0].positions[6].slice(),3))
    geometry.setIndex(new BufferAttribute(shirt.index.slice(),1))
    tree=new MeshBVH(geometry)
  }
  const from=new Vector3(),to=new Vector3(),refFrom=new Vector3(),refTo=new Vector3()
  const a=new Float32Array(3),b=new Float32Array(3),mid=new Float32Array(3),extra=new Vector3()
  let beforeSpan=0,introduced=0
  const corrected=new Uint8Array(Math.ceil(ids.length*N/1024)*4096)
  function rayHits(a,b){
    if(!tree||Math.min(a.y,b.y)>1.53)return null
    ray.origin.copy(a)
    const distance=ray.direction.subVectors(b,a).length()
    if(distance<1e-9)return null
    ray.direction.multiplyScalar(1/distance)
    const hit=tree.raycastFirst(ray,DoubleSide,0,distance)
    return hit?hit.distance/distance:null
  }
  // Inspect residuals against the triangles themselves. Count the separation
  // of the first and last intersections. On a folded or open surface this
  // is a geometric span, not a signed depth or proof of being inside.
  function extent(a,b){
    const first=rayHits(a,b),last=rayHits(b,a)
    if(first===null||last===null||1-first-last<1e-6)return 0
    return (1-first-last)*a.distanceTo(b)*1e3
  }
  function inspect(stats,field,v,tip){
    assert.ok(Number.isFinite(v.x+v.y+v.z),'Non-finite reconstructed vertex')
    if(v.y>1.53)return
    const mm=-1000*field.gap(v.x,v.y,v.z)
    stats.points++
    if(mm>2)stats.under2mm++
    if(tip){stats.tipCount++;if(mm>2)stats.tipUnder2mm++}
    stats.worstMm=Math.max(stats.worstMm,mm)
  }
  function reconstruct(s,points,k,j,v){
    localOffset(rest,s,points,k,local)
    worldPoint(moving,s,local,0,p)
    if(j&&projectSupport)projectSupport(p,0,support,nextSupport,blend)
    if(j)scene.scalp.project(p,0,margin(j))
    v.fromArray(p)
  }
  function margin(j){
    const t=Math.min(j*.25,1)
    return .00055+.00225*t*t*(3-2*t)
  }
  function legacy(i,j,k,v,delta){
    const t=fibers.times?.[i*N+j]??j,a=Math.floor(t),f=t-a
    const q=4*(ids[i]*N+a)
    for(let d=0;d<3;d++){
      const x=delta[q+d],motion=f?x+(delta[q+d+4]-x)*f:x
      p[d]=fibers.out[k+d]+motion+(corrected[4*(i*N+j)+d]-128)*.001
    }
    if(j)scene.scalp.project(p,0,margin(j))
    v.fromArray(p)
  }
  for(let i=0;i<50;i++){
    const delta=keysMotion[i].motion,last=keysMotion[(i+49)%50].motion
    for(let s=0;s<delta.length;s+=4){
      const d=Math.hypot(delta[s]-last[s],delta[s+1]-last[s+1],delta[s+2]-last[s+2])
      if(i===0)wrapStep=Math.max(wrapStep,d)
      else maxStep=Math.max(maxStep,d)
      if(s%(N*4)===0)rootDelta=Math.max(rootDelta,Math.hypot(delta[s],delta[s+1],delta[s+2]))
    }
  }
  assert.equal(rootDelta,0)
  for(let sample=0;sample<count;sample++){
    const i=count===1?0:Math.round(49*sample/(count-1)),next=(i+1)%50
    const positions=samples[i].positions.map((p,j)=>p&&mix(p,samples[next].positions[j]))
    const delta=mix(keysMotion[i].motion,keysMotion[next].motion)
    support=keysMotion[i].support
    nextSupport=keysMotion[next].support
    for(let s=0;s<twist.length;s++){
      for(let d=0;d<3;d++)centers[s*3+d]=rest.centers[s*3+d]+delta[s*4+d]
      twist[s]=delta[s*4+3]
    }
    moving=transportFrames(rest,centers,moving,twist)
    const baseline=denseMotion?.[i]
    const ref=baseline&&mix(baseline.motion,denseMotion[next].motion)
    if(baseline){
      const join=baseline.joinContacts?.[sub]
      blendContacts(corrected,join??baseline.contact,join??denseMotion[next].contact,join?0:blend)
    }
    follow(positions[0],positions[1])
    const inverse=skull.matrix.clone().invert()
    const layers=layouts[0].meshes.map(({index},l)=>({index,positions:positions[l+6]}))
    const field=contactField([{positions:positions[0],index:body.triangles,anchor:body.anchor},...layers],inverse)
    if(tree){
      const attr=geometry.attributes.position
      attr.array.set(positions[6]);attr.applyMatrix4(inverse)
      for(let j=1;j<attr.array.length;j+=3)maxSweaterY=Math.max(maxSweaterY,attr.array[j])
      assert.ok(maxSweaterY<=1.53,'Raise the garment ray test ceiling')
      tree.refit()
    }
    const moved=cards.positions.slice()
    for(let h=0;h<cards.lockIds.length;h++){
      const j=cards.stations[h]
      reconstruct(cards.lockIds[h]*N+j,cards.positions,3*h,j,to)
      to.toArray(moved,3*h)
      inspect(probes.card,field,to,j===N-1)
    }
    // Longitudinal samples on the actual triangle plane (halfway between
    // each pair of rails). The diagonal midpoint splits a nonplanar span.
    if(tree)for(const {first,columns,count:n} of cards.cards){
      for(let h=first;h<first+n-columns;h++){
        if((h-first)%columns===columns-1)continue
        const coords=cards.uv,{size,coverage}=cards.atlas
        for(const [a,b,c,d] of [[h,h+1,h+1,h+columns],[h+1,h+columns,h+columns,h+columns+1]]){
          from.fromArray(moved,3*a).lerp(refFrom.fromArray(moved,3*b),.5)
          to.fromArray(moved,3*c).lerp(refTo.fromArray(moved,3*d),.5)
          if(Math.min(from.y,to.y)>1.53)continue
          cardSegments++
          const t=rayHits(from,to)
          if(t===null)continue
          cardCrossings++
          const pixel=k=>.5*size*((coords[2*a+k]+coords[2*b+k])*(1-t)+(coords[2*c+k]+coords[2*d+k])*t)
          const clamp=v=>Math.min(size-1,Math.max(0,v))
          const texel=(x,y)=>coverage[4*(clamp(x)+size*clamp(y))]
          const u=pixel(0)-.5,v=pixel(1)-.5,x=Math.floor(u),y=Math.floor(v)
          const value=texel(Math.round(u),Math.round(v))
          const row=y=>texel(x,y)*(1-u+x)+texel(x+1,y)*(u-x)
          const filtered=row(y)*(1-v+y)+row(y+1)*(v-y)
          if(filtered>0)bilinearNonzero++
          maxBilinear=Math.max(maxBilinear,filtered)
          if(value>0)nonzero++
          if(value>2)over1pct++
          if(value>51)coveredCrossings++
          maxCoverage=Math.max(maxCoverage,value)
        }
      }
    }
    for(const id of order){
      for(let j=0;j<N;j++){
        const k=id*stride+3*j
        from.copy(to)
        reconstruct(bake.fiberLocks[id]*N+j,fibers.out,k,j,to)
        const guarded=j===N-1&&useSections&&
          guardTip(to.toArray(b),from.toArray(a),lengthMm(k)*.001,support,nextSupport,blend)
        if(guarded){
          guardedTips++
          if(rayHits(from,to)!==null)beforeGuard++
          to.fromArray(b)
        }
        if(j&&Math.min(from.y,to.y)<=1.53){
          tested++
          const hit=rayHits(from,to)!==null
          if(hit&&!guarded)beforeGuard++
          if(hit){
            beforeSpan++
            minRestMm=Math.min(minRestMm,lengthMm(k))
            maxHeightMm=Math.max(maxHeightMm,heightMm(k))
            if(useSections&&!risk[sectionOf(id,j)])missedByRisk++
          }
          // Count each original interval once, even when the moving
          // renderer inserts a second segment over a clothing ridge.
          let crossed=hit
          const selected=useSections?risk[sectionOf(id,j)]:span[id]===j
          const bend=useSections?projectBend:projectSpan
          const bent=selected&&bend(mid,from.toArray(a),to.toArray(b),support,nextSupport,blend)
          if(bent){
            extra.fromArray(mid)
            inspect(probes.span,field,extra,false)
            crossed=rayHits(from,extra)!==null||rayHits(extra,to)!==null
            if(crossed&&!hit)introduced++
          }
          if(crossed){
            crossings++
            if(residuals){
              // Diagnostic only. Would the existing midpoint rule fix this
              // hit if its bind-time slot had been assigned to this span?
              let retarget=false
              if(!selected&&bend(mid,from.toArray(a),to.toArray(b),support,nextSupport,blend)){
                extra.fromArray(mid)
                retarget=rayHits(from,extra)===null&&rayHits(extra,to)===null
              }
              const restLength=Math.hypot(...[0,1,2].map(d=>fibers.out[k+d]-fibers.out[k-3+d]))
              const section=sectionOf(id,j)
              const words=Math.ceil(ids.length*blocksPerFiber/32)
              let views=0
              for(let v=section>>5;v<bake.exposure.masks.length;v+=words)
                if(bake.exposure.masks[v]&(1<<(section&31)))views++
              const event={frame:3*i+sub,id,j,bound:selected?j:span[id],bent:!!bent,retarget,
                views,wisp:ids[id]>=scene.base.wispStart,
                restMm:restLength*1000,movingMm:1000*from.distanceTo(to),
                hitSpanMm:bent?extent(from,extra)+extent(extra,to):extent(from,to)}
              if(opt.inspectHits)console.log(JSON.stringify({hit:event}))
              residuals.push(event)
            }
          }
        }
        inspect(probes.detail,field,to,j===N-1)
        if(baseline){
          refFrom.copy(refTo)
          legacy(id,j,k,refTo,ref)
          inspect(probes.dense,field,refTo,j===N-1)
          if(j&&Math.min(refFrom.y,refTo.y)<=1.53){
            denseTested++
            if(rayHits(refFrom,refTo)!==null)denseCrossings++
          }
        }
        if(j===N-1){
          const origin=new Vector3().fromArray(fibers.out,k)
          detailTipMotion.push(to.distanceTo(origin)*1000)
          if(baseline){
            denseTipMotion.push(refTo.distanceTo(origin)*1000)
            tipDistance.push(to.distanceTo(refTo)*1000)
          }
        }
      }
    }
  }
  function summary(a){
    if(!a.length)return
    a.sort((a,b)=>a-b)
    return {p50:.5*(a[(a.length-1)>>1]+a[a.length>>1]),p95:a[Math.ceil(.95*a.length)-1],max:a.at(-1)}
  }
  if(!denseMotion)delete probes.dense
  geometry.dispose()
  console.log(JSON.stringify({qualityKeys:count,subframe:sub,projectSupport:!!projectSupport,detail:order.length,probes,
    detailTriangles:useSections?undefined:order.length*2*(N-1+(span.some(Boolean)?1:0)),
    sections:useSections?{blocks:order.length*blocksPerFiber,riskyBlocks,visible,visibleRisk,guardedTips}:undefined,
    sweater:tree?{segments:tested,beforeGuard,beforeSpan,crossings,introduced,cardSegments,cardCrossings,coveredCrossings,
      nonzero,over1pct,maxCoverage,bilinearNonzero,maxBilinear,maxSweaterY,
      minRestMm,maxHeightMm,missedByRisk:useSections?missedByRisk:undefined,
      denseSegments:denseTested,denseCrossings:denseMotion?denseCrossings:undefined}:undefined,
    rootDelta,wrapStepMm:wrapStep*1000,maxStepMm:maxStep*1000,detailTipFromRestMm:summary(detailTipMotion),
    denseTipFromRestMm:summary(denseTipMotion),tipDifferenceMm:summary(tipDistance)}))
}

// Group the three interleaved subframe sweeps back into one 30 Hz timeline.
// Only a full loop can establish consecutive persistence across the seam.
function reportHits(hits){
  const frames=new Uint32Array(150),fibers=new Map(),intervals=new Map()
  function add(map,key,frame){
    if(!map.has(key))map.set(key,new Set())
    map.get(key).add(frame)
  }
  let longest=0,widest=0
  for(const h of hits){
    frames[h.frame]++
    add(fibers,h.id,h.frame)
    add(intervals,h.id*N+h.j,h.frame)
    longest=Math.max(longest,h.movingMm)
    widest=Math.max(widest,h.hitSpanMm)
  }
  function persistence(groups){
    let maxPoses=0,maxRun=0
    for(const times of groups.values()){
      maxPoses=Math.max(maxPoses,times.size)
      for(const time of times){
        if(times.has((time+149)%150)&&times.size<150)continue
        let n=1
        while(n<150&&times.has((time+n)%150))n++
        maxRun=Math.max(maxRun,n)
      }
    }
    return {unique:groups.size,maxPoses,maxRun:+opt.quality===50&&opt.subframe==='all'?maxRun:undefined}
  }
  hits.sort((a,b)=>b.hitSpanMm-a.hitSpanMm||a.frame-b.frame)
  console.log(JSON.stringify({residuals:hits.length,posesWithHits:frames.filter(Boolean).length,
    peakPerPose:Math.max(...frames),fibers:persistence(fibers),intervals:persistence(intervals),
    bound:hits.filter(h=>h.bound===h.j).length,bent:hits.filter(h=>h.bent).length,
    exposed:hits.filter(h=>h.views).length,wisps:hits.filter(h=>h.wisp).length,
    retarget:hits.filter(h=>h.retarget).length,maxLengthMm:longest,maxHitSpanMm:widest,
    examples:hits.slice(0,10)}))
}
