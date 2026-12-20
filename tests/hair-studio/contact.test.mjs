import test from 'node:test'
import assert from 'node:assert/strict'
import {BoxGeometry,Matrix4} from 'three'
import {contactField} from '../../src/hair-studio/contact.js'
import {settle} from '../../src/hair-studio/settle.js'
import {followerContacts,blendContacts} from '../../src/hair-studio/follower-contact.js'
import {N,stride} from '../../src/hair-studio/curves.js'

function box(x,y,z,w,h,d){
  const g=new BoxGeometry(w,h,d).translate(x,y,z)
  return {positions:g.attributes.position.array,index:g.index.array}
}
const lock=z=>Float32Array.from({length:stride},(_,i)=>[.11,1.69-.018*Math.floor(i/3),z][i%3])
test('settling routes buried locks over the dressed shoulder without moving the part or short fibers',()=>{
  const inv=new Matrix4().makeTranslation(-.3,0,0)
  const shoulder=box(.41,1.35,0,.16,.14,.12),sweater=box(.41,1.36,0,.18,.18,.15)
  const field=contactField([shoulder,sweater],inv)
  assert.ok(field.gap(.11,1.435,.02)<0)
  assert.ok(field.gap(.11,1.48,0)>0)
  const src=Float32Array.of(...lock(.022),...lock(-.022),...lock(.14))
  const fit=()=>{
    const styled={out:src.slice(),holds:new Float32Array(3)},fibers={out:src.slice(),ids:Uint16Array.of(0,1,2)}
    const stats=settle(styled,fibers,field)
    assert.equal(stats.touched,2)
    for(const p of [styled.out,fibers.out]){
      assert.deepEqual(p.slice(2*stride),src.slice(2*stride))
      for(const start of [0,stride]){
        assert.deepEqual(p.slice(start,start+6),src.slice(start,start+6))
        assert.ok(p[start+stride-1]*src[start+2]>0)
        let length=0
        for(let i=start+3;i<start+stride;i+=3){
          length+=Math.hypot(...p.slice(i,i+3).map((v,j)=>v-p[i+j-3]))
          for(const t of [0,.25,.5,.75,1]){
            const [x,y,z]=p.slice(i,i+3).map((v,j)=>t*v+(1-t)*p[i+j-3])
            assert.ok(field.gap(x,y,z)>0)
          }
        }
        assert.ok(Math.abs(length-.018*(N-1))<.015)
      }
    }
    return fibers.out
  }
  assert.deepEqual(fit(),fit())
})

test('sparse contacts correct a crossing between clear samples and blend signed offsets',()=>{
  const field=contactField([box(.11,1.36,0,.1,.16,.1)])
  const p=lock(.1)
  p.set([.11,1.454,.031,.11,1.418,.064],13*3)
  const fibers={out:p,ids:Uint16Array.of(0)}
  const contacts=followerContacts(fibers,new Float32Array(4*N),field)
  const buffer=new Uint8Array(N*4)
  blendContacts(buffer,contacts,contacts,0)
  const mid=[0,1,2].map(k=>.5*(p[39+k]+p[42+k]+(buffer[52+k]+buffer[56+k]-256)*.001))
  assert.ok(field.gap(...mid)>.003)
  blendContacts(buffer,Uint32Array.of(2,0x02f608),Uint32Array.of(3,0xfe0000),.5)
  assert.deepEqual([...buffer.slice(8,16)],[132,123,129,128,128,128,127,128])
})

test('loop join retains interpolated contact offsets and resolves fresh contact on the moving collar',()=>{
  const p=lock(.1),fibers={out:p,ids:Uint16Array.of(0)},motion=new Float32Array(4*N)
  const initial=new Uint8Array(N*4).fill(128)
  initial[4*13+2]+=7
  initial[4*20+2]-=20
  const field=contactField([box(.11,1.32,0,.1,.1,.18)])
  const contacts=followerContacts(fibers,motion,field,initial)
  const buffer=new Uint8Array(N*4)
  blendContacts(buffer,contacts,contacts,0)
  assert.equal(buffer[4*13+2],135)
  assert.ok(field.gap(.11,p[3*20+1],.1+(buffer[4*20+2]-128)*.001)>.004)
})

test('a tip wrapped to the front cannot drag a nape lock across the chest',()=>{
  const field=contactField([box(.11,1.36,0,.18,.18,.15)])
  const p=lock(-.025)
  for(let j=16;j<N;j++)p[j*3+2]+=(j-15)*.016
  const styled={out:p.slice(),holds:new Float32Array(1)},fibers={out:p.slice(),ids:Uint16Array.of(0)}
  settle(styled,fibers,field)
  for(const a of [styled.out,fibers.out])assert.ok(a[16*3+2]<-.075)
})

test('a curled guide retains lateral bends after shoulder contact, with clearance',()=>{
  const field=contactField([box(.11,1.36,0,.18,.18,.15)],new Matrix4())
  const src=lock(.022)
  for(let i=12;i<N;i++)src[i*3]+=.012*Math.sin(i*1.24)
  function fit(curls){
    const styled={out:src.slice(),holds:new Float32Array(1)},fibers={out:src.slice(),ids:Uint16Array.of(0)}
    const stats=settle(styled,fibers,field,null,curls)
    assert.equal(stats.touched,1)
    let drift=0
    for(let i=12*3;i<stride;i+=3){
      assert.ok(field.gap(...styled.out.slice(i,i+3))>0)
      drift+=Math.abs(styled.out[i]-src[i])
    }
    return drift
  }
  assert.ok(fit([0])<fit([]))
})
