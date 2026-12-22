// Pose accuracy measures of the photo-match evaluation (scripts/qa/match-eval/pose.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {POSE_VISIBLE,angleDiff,poseAngles,handPositions,poseScore,poseAggregate,poseRowMeans,poseMarkdown,alignSides,photoFrame,stableRead}
  from '../../scripts/qa/match-eval/pose.js'
import {rowOf,aggregate,markdown} from '../../scripts/qa/match-eval/measures.js'

const near=(a,b,eps=.05)=>assert.ok(Math.abs(a-b)<=eps,`${a} != ${b}`)
// A 33-point pose in detect()'s frame (image heights, y up), all visible.
// Subject's left shoulder (11) at image right for a front view.
function skeleton(over={}){
  const p=Array.from({length:33},()=>({x:0,y:0,confidence:.99}))
  const set={11:[.1,.3],12:[-.1,.3],13:[.12,.1],14:[-.12,.1],15:[.12,-.08],16:[-.12,-.08],
    23:[.06,-.05],24:[-.06,-.05],25:[.07,-.25],26:[-.07,-.25],27:[.07,-.45],28:[-.07,-.45],...over}
  for(const [k,v] of Object.entries(set))p[k]={x:v[0],y:v[1],confidence:v[2]??.99}
  return p
}
const rotate=(points,deg,s=1,dx=0,dy=0)=>{
  const a=deg*Math.PI/180,c=Math.cos(a),n=Math.sin(a)
  return points.map(p=>({...p,x:s*(p.x*c-p.y*n)+dx,y:s*(p.x*n+p.y*c)+dy}))
}

test('limb directions are image angles, y up, from the joint nearer the trunk', ()=>{
  const a=poseAngles(skeleton())
  // Upper arm 11→13: (.02,-.2); forearm straight down; shin straight down.
  near(a.upperArmL,Math.atan2(-.2,.02)*180/Math.PI)
  near(a.forearmL,-90);near(a.forearmR,-90)
  near(a.shinL,-90)
  near(a.torsoLean,90)
  near(a.shoulderTilt,0)
  // A raised forearm (wrist above the elbow) points up.
  near(poseAngles(skeleton({15:[.12,.3]})).forearmL,90)
  // Tilted shoulders: left shoulder higher on the image.
  near(poseAngles(skeleton({11:[.1,.35]})).shoulderTilt,Math.atan2(.05,.2)*180/Math.PI)
})

test('a limb counts only when both ends reach POSE_VISIBLE', ()=>{
  assert.equal(POSE_VISIBLE,.55)
  const lowWrist=poseAngles(skeleton({15:[.12,-.08,.54]}))
  assert.equal(lowWrist.forearmL,null)
  assert.ok(Number.isFinite(lowWrist.upperArmL))
  assert.ok(Number.isFinite(poseAngles(skeleton({15:[.12,-.08,.55]})).forearmL))
  // A hidden hip removes the torso lean and both thighs on that side only.
  const hip=poseAngles(skeleton({24:[-.06,-.05,.2]}))
  assert.equal(hip.torsoLean,null);assert.equal(hip.thighR,null)
  assert.ok(Number.isFinite(hip.thighL))
})

test('angle differences wrap to (-180, 180]', ()=>{
  assert.equal(angleDiff(170,-170),-20)
  assert.equal(angleDiff(-170,170),20)
  assert.equal(angleDiff(10,-10),20)
  assert.equal(angleDiff(0,180),180)
  assert.equal(angleDiff(-90,90),180)
})

test('pose score is render minus photo, only where both sides see the limb', ()=>{
  const photo={points:skeleton()},render={points:skeleton({15:[.22,-.04]})}
  const s=poseScore(photo,render)
  // Render forearm 13→15 = (.1,-.14); photo = straight down.
  near(s.forearmL,Math.atan2(-.14,.1)*180/Math.PI+90,.1)
  assert.equal(s.forearmR,0);assert.equal(s.upperArmL,0)
  // The photo hides the left wrist: no forearm and no hand measure on that side.
  const hidden=poseScore({points:skeleton({15:[.12,-.08,.1]})},render)
  assert.equal(hidden.forearmL,undefined);assert.equal(hidden.handL,undefined)
  assert.ok(hidden.handR)
  // The render hides it instead: same.
  assert.equal(poseScore(photo,{points:skeleton({15:[.22,-.04,.1]})}).forearmL,undefined)
  assert.equal(poseScore({points:null},render),null)
})

test('hand positions are in the shoulder frame: rotation, scale and shift free', ()=>{
  const h=handPositions(skeleton())
  // Wrist (.12,-.08) from mid-shoulder (0,.3) over a .2 shoulder width.
  near(h.l.x,.6,.001);near(h.l.y,-1.9,.001)
  near(h.r.x,-.6,.001)
  const moved=handPositions(rotate(skeleton(),25,1.7,.3,-.1))
  near(moved.l.x,h.l.x,.002);near(moved.l.y,h.l.y,.002)
  // Shoulders too close (a side view) give no frame.
  assert.equal(handPositions(skeleton({11:[.005,.3],12:[-.005,.3]})),null)
  // A hand moved by one shoulder width scores 1.
  const s=poseScore({points:skeleton()},{points:skeleton({15:[.12,.12]})})
  near(s.handL.d,1,.001)
})

test('head yaw and roll are scored when both body images gave a face', ()=>{
  const s=poseScore({points:skeleton(),head:{yaw:10,roll:-4}},{points:skeleton(),head:{yaw:4,roll:1}})
  assert.equal(s.headYaw,-6);assert.equal(s.headRoll,5)
  assert.equal(poseScore({points:skeleton(),head:{yaw:10,roll:0}},{points:skeleton(),head:null}).headYaw,undefined)
})

test('aggregate pools both sides per limb with the worst three samples', ()=>{
  const rows=[
    {key:'a',score:{pose:{upperArmL:10,upperArmR:-30,forearmL:5,handL:{d:.5}}}},
    {key:'b',score:{pose:{upperArmL:-2,upperArmR:4,forearmR:-9,thighL:12}}},
    {key:'c',score:{}}]
  const s=poseAggregate(rows)
  assert.equal(s.upperArm.n,4);assert.equal(s.upperArm.median,7)
  assert.deepEqual(s.upperArm.worst,[['a.r',30],['a.l',10],['b.r',4]])
  assert.equal(s.hand.median,.5)
  assert.equal(s.forearm.n,2);assert.equal(s.forearm.median,7)
  assert.deepEqual(s.forearm.worst,[['b.r',9],['a.l',5]])
  assert.deepEqual(poseRowMeans(rows[0].score.pose),{arms:15,limbs:15})
  assert.deepEqual(poseRowMeans(rows[1].score.pose),{arms:5,limbs:6.8})
  assert.equal(s.armsMean.median,10)
})

test('a saved run row scores the pose and the report gets a Pose section', ()=>{
  const result={image:{key:'k',expect:{region:'upper'},labels:[]},classified:null,steps:[],
    found:{pose:{points:skeleton()}},poseRender:{points:skeleton({13:[.2,.2]})}}
  const row=rowOf(result)
  assert.ok(Math.abs(row.score.pose.upperArmL)>10)
  const md=markdown({sha:'x',rows:[row],summary:aggregate([row]),noise:null})
  assert.match(md,/## Pose/)
  assert.match(md,/\| upperArm \| 2 \|/)
  // A failed pose render becomes a note, and no pose score.
  const failed=rowOf({...result,poseRender:{error:'No clear pose'}})
  assert.equal(failed.score.pose,undefined)
  assert.match(failed.notes,/pose render: No clear pose/)
})

test('the photo frame matrix inverts the registration onto the photo NDC', ()=>{
  const placement={x:.07,y:-.31,height:1.42},ratio=.75
  const m=photoFrame(placement,ratio)
  // features.js setFrame: photo P -> p = (x + P.x*h, y + (P.y+.5)*h), p = NDC/2.
  for(const [X,Y] of [[0,0],[.3,.45],[-.2,-.5],[.375,-.1]]){
    const px=placement.x+X*placement.height,py=placement.y+(Y+.5)*placement.height
    near(m[0]*2*px+m[3],X/(ratio/2),1e-9)
    near(m[5]*2*py+m[7],2*Y,1e-9)
  }
  assert.deepEqual([m[1],m[2],m[4],m[6],m[8],m[9],m[10],m[11],m[15]],[0,0,0,0,0,0,1,0,1])
})

test('stable read redraws until two read-backs agree, skipping a stale first frame', async()=>{
  // The first draw still shows the viewport's figure (PR #10's stale frame).
  let shown='viewport',draws=0
  const draw=()=>{draws++;if(draws>1)shown='model'}
  const read=()=>Uint8Array.from(shown,c=>c.charCodeAt(0))
  const r=await stableRead(draw,read)
  assert.equal(String.fromCharCode(...r.buf),'model')
  assert.equal(r.draws,3);assert.equal(r.unstable,undefined)
  // A frame that never settles is flagged.
  let n=0
  const u=await stableRead(()=>{n++},()=>Uint8Array.of(n),4)
  assert.equal(u.unstable,true);assert.equal(u.draws,4)
})

test('manifest: at least 15 pose rows covering every arm pose, upper or full body', async()=>{
  const {readFileSync}=await import('node:fs')
  const {images}=JSON.parse(readFileSync(new URL('./fixtures/match-eval-manifest.json',import.meta.url),'utf8'))
  const pose=images.filter(i=>i.pose)
  assert.ok(pose.length>=15,String(pose.length))
  const kinds=['hips','crossed','raised1','raised2','chest','face','behind','walking','sitting','occluded','sides','outstretched']
  for(const k of kinds)assert.ok(pose.some(i=>i.pose===k),k)
  for(const i of pose)assert.ok(kinds.includes(i.pose)&&['upper','full'].includes(i.expect.region),i.key)
  assert.ok(pose.filter(i=>i.expect.region==='full').length>=5)
})

test('compare pairs pose samples present in both runs and lists rows whose arm mean moved', async()=>{
  const {comparePose}=await import('../../scripts/qa/match-eval/compare.mjs')
  const base=[{key:'a',score:{pose:{upperArmL:10,upperArmR:20,forearmL:30}}},{key:'b',score:{pose:{upperArmL:4}}}]
  const sweep=[{key:'a',score:{pose:{upperArmL:-2,forearmL:30}}},{key:'b',score:{pose:{upperArmL:4.5,upperArmR:50}}}]
  const c=comparePose(base,sweep)
  // upperArm pairs: a.l 10→2, b.l 4→4.5 (a.r and b.r are missing on one side).
  assert.deepEqual(c.groups.upperArm,{n:2,base:7,sweep:3.25})
  assert.deepEqual(c.groups.forearm,{n:1,base:30,sweep:30})
  // a: arms mean 20 → 16; b: 4 → 27.3 (worse first).
  assert.deepEqual(c.rows.map(r=>r[0]),['b','a'])
})

test('a render labelled mirror-wise (shoulder lines opposite) is relabelled to the photo', ()=>{
  const photo={points:skeleton({15:[.12,.12]})}
  // The same body with every left/right label exchanged.
  const pairs=[[11,12],[13,14],[15,16],[23,24],[25,26],[27,28]]
  const mirrored=skeleton({15:[.12,.12]})
  for(const [a,b] of pairs)[mirrored[a],mirrored[b]]=[mirrored[b],mirrored[a]]
  const s=poseScore(photo,{points:mirrored})
  assert.equal(s.swapped,true)
  assert.equal(s.shoulderTilt,0);assert.equal(s.forearmL,0);assert.equal(s.upperArmR,0)
  assert.equal(s.handL.d,0)
  // Agreeing labels are left alone.
  assert.equal(poseScore(photo,{points:skeleton({15:[.12,.12]})}).swapped,undefined)
})

// Shoulders .01 image heights apart (under MIN_SHOULDER .02): a side view.
const SIDE={11:[.005,.3],12:[-.005,.3]},SIDE_MIRRORED={11:[-.005,.3],12:[.005,.3]}
// Wide (.2) shoulders the other way round from skeleton()'s.
const MIRRORED={11:[-.1,.3],12:[.1,.3]}
test('a side view (shoulder span under MIN_SHOULDER) gives no shoulder tilt and no relabel decision', ()=>{
  assert.equal(poseAngles(skeleton(SIDE)).shoulderTilt,null)
  // Render's left wrist raised; its shoulder line points the other way. A
  // relabel would score its lowered right forearm as the left one (0).
  const s=poseScore({points:skeleton(SIDE)},{points:skeleton({...SIDE_MIRRORED,15:[.12,.3]})})
  assert.equal(s.swapped,undefined)
  assert.equal('shoulderTilt' in s,false)
  assert.equal(s.forearmL,180)
  // Either side under the floor is enough: the labels stay as read.
  for(const [photo,render] of [[{},{...SIDE_MIRRORED}],[{...SIDE},{...MIRRORED}]]){
    const r=skeleton(render),a=alignSides(skeleton(photo),r)
    assert.equal(a.swapped,false);assert.equal(a.points,r)
  }
  // Above the floor the same opposite lines are relabelled.
  assert.equal(alignSides(skeleton(),skeleton(MIRRORED)).swapped,true)
})

test('alignSides decides nothing when either shoulder is under POSE_VISIBLE', ()=>{
  // Wide, opposite shoulder lines, so only visibility can keep the labels.
  for(const [photo,render] of [[{11:[.1,.3,.2]},MIRRORED],[{},{...MIRRORED,12:[.1,.3,.54]}]]){
    const r=skeleton(render),a=alignSides(skeleton(photo),r)
    assert.equal(a.swapped,false);assert.equal(a.points,r)
  }
})

test('an unstable pose render is carried into the row, flagged, and left out of the pose medians', ()=>{
  const result={image:{key:'k',expect:{region:'upper'},labels:[]},classified:null,steps:[],found:{pose:{points:skeleton()}}}
  const unstable=rowOf({...result,poseRender:{points:skeleton({13:[.2,.2]}),draws:5,unstable:true}})
  assert.equal(unstable.poseUnstable,true);assert.equal(unstable.poseDraws,5)
  const stable=rowOf({...result,poseRender:{points:skeleton(),draws:2,unstable:false}})
  assert.equal(stable.poseUnstable,false);assert.equal(stable.poseDraws,2)
  // A run saved before page.js recorded them.
  const legacy=rowOf({...result,poseRender:{points:skeleton()}})
  assert.equal(legacy.poseUnstable,false);assert.equal(legacy.poseDraws,null)
  // Still scored, so the row shows it.
  assert.ok(Math.abs(unstable.score.pose.upperArmL)>10)
  const rows=[
    {key:'a',score:{pose:{upperArmL:10,upperArmR:-4,forearmL:6}}},
    {key:'u',poseUnstable:true,score:{pose:{upperArmL:80,upperArmR:60,forearmL:50,shoulderTilt:30}}}]
  const s=poseAggregate(rows)
  assert.equal(s.unstable,1)
  assert.deepEqual(s.upperArm,{n:2,median:7,worst:[['a.l',10],['a.r',4]]})
  assert.equal(s.shoulderTilt.n,0)
  assert.deepEqual(s.armsMean,{n:1,median:6.7})
  const md=poseMarkdown(rows,s)
  assert.match(md,/\n\| u \(unstable\) \| 80 \| 60 \|/)
  assert.match(md,/\n\| a \| 10 \| -4 \|/)
  assert.ok(md.includes('\nRows whose pose render never settled (unstable, scored but left out of the medians): 1.\n'),md)
})

test('compare leaves out a row whose pose render was unstable in either run', async()=>{
  const {comparePose}=await import('../../scripts/qa/match-eval/compare.mjs')
  const base=[{key:'a',score:{pose:{upperArmL:10}}},{key:'b',score:{pose:{upperArmL:4}}},{key:'c',poseUnstable:true,score:{pose:{upperArmL:90}}}]
  const sweep=[{key:'a',score:{pose:{upperArmL:2}}},{key:'b',poseUnstable:true,score:{pose:{upperArmL:70}}},{key:'c',score:{pose:{upperArmL:3}}}]
  const c=comparePose(base,sweep)
  assert.deepEqual(c.groups.upperArm,{n:1,base:10,sweep:2})
  assert.deepEqual(c.rows,[['a',10,2]])
})

// ---- fit mode (meta.json poseOnly) ----
const NVIDIA_GL='ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 5080/PCIe/SSE2, OpenGL 4.5.0)'
const runDir=meta=>{
  const d=mkdtempSync(join(tmpdir(),'eval-mode-'))
  if(meta)writeFileSync(join(d,'meta.json'),JSON.stringify(meta))
  return d
}

test('runPoseOnly reads meta.json; a run without the field (or without meta.json) is a full run', async()=>{
  const {runPoseOnly,modeMismatch}=await import('../../scripts/qa/match-eval/mode.mjs')
  const dirs=[runDir({renderer:NVIDIA_GL,poseOnly:true}),runDir({renderer:NVIDIA_GL,poseOnly:false}),runDir({renderer:NVIDIA_GL}),runDir(null)]
  try{
    assert.deepEqual(await Promise.all(dirs.map(runPoseOnly)),[true,false,false,false])
  }finally{for(const d of dirs)rmSync(d,{recursive:true})}
  assert.equal(modeMismatch(true,true),null);assert.equal(modeMismatch(false,false),null)
  assert.equal(modeMismatch(true,false),"runs were made in different fit modes: 'pose-only' vs 'full'")
  assert.equal(modeMismatch(false,true),"runs were made in different fit modes: 'full' vs 'pose-only'")
})

const script=name=>fileURLToPath(new URL(`../../scripts/qa/match-eval/${name}`,import.meta.url))
const cli=(name,...args)=>spawnSync(process.execPath,[script(name),...args],{encoding:'utf8'})
for(const name of ['compare.mjs','report.mjs']){
  test(`${name} refuses a pose-only run beside a full one (exit 2) unless --allow-mode-mismatch`, ()=>{
    // Same renderer, so only the mode differs; the full run predates the field.
    const pose=runDir({renderer:NVIDIA_GL,poseOnly:true}),full=runDir({renderer:NVIDIA_GL}),pose2=runDir({renderer:NVIDIA_GL,poseOnly:true})
    try{
      const refused=cli(name,pose,full)
      assert.equal(refused.status,2)
      assert.equal(refused.stderr.trim(),"refused: runs were made in different fit modes: 'pose-only' vs 'full'. "+
        `Pass --allow-mode-mismatch to ${name==='compare.mjs'?'compare anyway':'measure the spread anyway'}.`)
      const forced=cli(name,pose,full,'--allow-mode-mismatch')
      assert.equal(forced.status,0,forced.stderr)
      assert.equal(forced.stderr.trim(),"WARNING runs were made in different fit modes: 'pose-only' vs 'full'")
      const same=cli(name,pose,pose2)
      assert.equal(same.status,0,same.stderr)
      assert.equal(same.stderr,'')
    }finally{for(const d of [pose,full,pose2])rmSync(d,{recursive:true})}
  })
}
