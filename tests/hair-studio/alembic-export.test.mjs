import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {exportGroomAlembic} from '../../src/hair-studio/alembicExport.ts'

// Synthetic strands only: a seeded ring of curves, no hair assets.
function groom(seed,guides,render,N){
  let s=seed>>>0
  const r=()=>{s^=s<<13;s>>>=0;s^=s>>>17;s^=s<<5;s>>>=0;return s/4294967296}
  const out={}
  for(const [name,n] of [['guide',guides],['render',render]]){
    const offsets=new Int32Array(n+1),P=new Float32Array(n*N*3),radius=new Float32Array(n*N),color=new Float32Array(n*N*4)
    const uv=new Float32Array(n*2),lock=new Int32Array(n)
    for(let c=0;c<n;c++){
      offsets[c+1]=(c+1)*N;uv[2*c]=r();uv[2*c+1]=r();lock[c]=(r()*40|0)-2
      const a=r()*2*Math.PI
      for(let j=0;j<N;j++){
        const q=c*N+j,t=j/(N-1)
        P.set([Math.cos(a)*(.09+.02*t),Math.sin(a)*(.09+.02*t),1.6-.3*t+.001*r()],3*q)
        radius[q]=.00004*(1-.9*t);color.set([r(),r(),r(),1],4*q)
      }
    }
    Object.assign(out,{[name+'Offsets']:offsets,[name+'Positions']:P,[name+'Radius']:radius,[name+'Color']:color,
      [name+'RootUv']:uv,[name+'LockId']:lock,[name+'Count']:n,[name+'PointCount']:n*N})
  }
  return out
}

const sha=async blob=>createHash('sha256').update(new Uint8Array(await blob.arrayBuffer())).digest('hex')

test('Alembic groom export stays byte-identical, including content keys of large arrays',async()=>{
  // Hashes of the files written before content keys moved from BigInt to 32-bit lanes.
  // The second groom has arrays over 64 KiB, which use the sampled key path.
  assert.equal(await sha(exportGroomAlembic(groom(7,12,40,8))),'9c3ee2244c98a39d495f732cee38d6ee3d241093941d19aa69a4940fa1820b49')
  assert.equal(await sha(exportGroomAlembic(groom(11,64,1200,32))),'5fc3a4e7225016f18e6cad3e510dc7a864c027e15a7c2348641881737268a917')
  assert.equal(await sha(exportGroomAlembic(groom(11,64,1200,32),true)),'778e2d17c315c5eade37bffc00e963bc4508f04f7a3746dbe8b3f4d80057d6aa')
})
