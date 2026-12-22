import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {controlsFor,toes} from '../../src/extremities/controls.js'
import {footPadding,footProportions} from '../../src/extremities/foot-shape.js'
import {gapPatch,skinGap} from '../../src/extremities/foot-shape-distance.js'
import {applyToeGaps} from '../../src/extremities/foot-shape-gaps.js'
import {captureFeet,validateFeet,applyFeet} from '../../src/extremities/foot-presets.js'

const close=(actual,expected,tol=.000002)=>assert.ok(Math.abs(actual-expected)<tol,actual+' vs '+expected)

// Five synthetic triangular prisms with unequal initial clearances. Each
// carries two pivots and an unbroken top edge representing the nail bed.
function toesFixture(sign=1,overlap=0){
  const site={names:toes,vertices:[],joints:[]}
  const across=new Vector3(sign,0,0)
  const positions=[],joints=[],triangles=[]
  let x=.1
  for(let i=0;i<5;i++){
    const k=positions.length/3
    for(const u of [x,x+.01])for(const [y,z] of [[.01,.10],[.01,.12],[0,.11]]){
      site.vertices.push({k:positions.length,parts:[[i,1]]})
      positions.push(u*sign,y,z)
    }
    for(const [a,b,c] of [[0,1,2],[3,5,4],[0,3,1],[1,3,4],[1,4,2],[4,5,2],[2,5,0],[5,3,0]]){
      triangles.push(k+a,k+b,k+c)
    }
    for(const z of [.09,.11]){
      site.joints.push({k:joints.length,parts:[[i,1]]})
      joints.push(sign*(x+.005),.005,z)
    }
    x+=.01+.0005*(i+1)-(i===0?overlap:0)
  }
  return (settings,fitted=false)=>{
    const p=positions.slice(),j=joints.slice()
    applyToeGaps(site,controlsFor(settings,'left','shape'),p,j,across,triangles,fitted)
    for(let i=0;i<5;i++){
      const d=p[18*i]-positions[18*i]
      for(let k=i*18;k<(i+1)*18;k++)close(p[k]-positions[k],k%3?0:d)
      for(let k=i*6;k<(i+1)*6;k++)close(j[k]-joints[k],k%3?0:d)
    }
    return [1,2,3,4].map(i=>sign*(p[18*i]-p[18*i-9]))
  }
}

test('all gaps and independent pairs multiply on the fitted surface, preserving nails and pivots',()=>{
  for(const sign of [-1,1]){
    const edit=toesFixture(sign)
    const result=edit({toeGapScale:50,toeGap23:-50,toeGap34:100})
    const expected=[.00075,.00075,.003,.003]
    result.forEach((n,i)=>close(n,expected[i]))
    edit({toeGapScale:-75,toeGap12:-75}).forEach((n,i)=>close(n,(i+1)*.000125))
    assert.deepEqual(edit({toeGapScale:50,toeGap23:-50,toeGap34:100}),result)
  }
})

test('an installed surface correction opens a crossed pair without moving the other gaps',()=>{
  const edit=toesFixture(1,.001)
  const inactive=edit({footResidual:100})
  close(inactive[0],-.0005)
  const active=edit({footResidual:100},true)
  close(active[0],.0001)
  active.slice(1).forEach((gap,i)=>close(gap,inactive[i+1]))
})

test('triangle distance includes interior edges and piercing, even without close vertex pairs',()=>{
  const triangle=gapPatch([0,3,6],[0,1,2])
  const opposite=gapPatch([0,3,6],[0,1,2])
  const a=triangle([0,-1,0,0,1,0,-1,0,-1])
  const b=opposite([.02,0,-1,.02,0,1,.8,1,0])
  const axis=new Vector3(1,0,0)
  close(skinGap(a,b,axis,0).distance,.02)
  close(skinGap(a,b,axis,.05).distance,.07)
  close(skinGap(a,b,axis,-.03).distance,0)
})

test('masters compound with local edits, retain individual settings and respect native limits',()=>{
  const input={left:{bigtoeWidth:10,indextoeLength:-10,toesLength:10,toesPulp:20,toesFullness:10}}
  const c=controlsFor(input,'left','shape')
  const shaped=footProportions(c,toes)
  close(shaped.bigtoeWidth,20)
  close(shaped.indextoeLength,-1)
  close(shaped.littletoeWidth,10)
  close(shaped.middletoePulpWidth,20)
  close(shaped.middletoePad,.76)
  assert.equal(c.indextoeLength,-10)
  assert.equal(controlsFor(input,'right','shape'),null)
  const identity=validateFeet(JSON.parse(JSON.stringify(captureFeet({digits:input}))))
  const copy=applyFeet({digits:{},look:{}},identity,'both',{pose:false})
  assert.deepEqual(copy.digits.left,{...input.left,relax:identity.left.relax})
})

test('regional padding leaves the floor height and proximal shin alone',()=>{
  const axis=new Vector3(0,0,1),across=new Vector3(1,0,0)
  function sample(settings,h,t){
    const v=new Vector3()
    footPadding(controlsFor(settings,'left','shape'),across,axis,.13)(v,h,t,.025)
    return v
  }
  assert.equal(sample({footFat:100},2.3,0).length(),0)
  assert.equal(sample({heelPadding:100},0,-.25).y,0)
  assert.ok(sample({heelPadding:100},.23,-.25).x>0)
  assert.equal(sample({heelPadding:100},.2,.9).length(),0)
  assert.ok(sample({ballPadding:100},.2,.9).x>0)
  assert.ok(sample({anklePadding:-50},1.1,0).x<0)
})
