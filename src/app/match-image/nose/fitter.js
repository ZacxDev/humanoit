// The closed-loop nose fit (port of feat/nose-synth scripts/synth/fit/fitter.py, constants unchanged), on three sliders
// (noseWidth, noseLength, tipAngle; the research fitter also fitted wingFlare).
//
// x = (noseWidth, noseLength, tipAngle) in slider units: wingFlare is not fitted (it stays at the look's value and its
// slider stays manual), though the residual still reads all four measures, alar flare included. Per iteration (at most MAX_ITERS): the residual
// r = target - reading(x); a forward-difference Jacobian with PROBE units per slider (toward the interior at a
// bound); u = argmin |r - J u|^2 + MU |u|^2 (u in steps, dx = UNIT u, rounded); |dx| <= MAX_DX, x within the slider
// range and within TRAVEL of the start. The step must pass `valid` (the face-control protections) and lower |r| when
// re-read, else it is halved (at most HALVINGS times) or the fit stops; it also stops when the accepted max |dx|
// < MIN_DX. evaluate(xs) -> readings (Promise), valid(x) -> boolean (Promise allowed).
export const SLIDERS=['noseWidth','noseLength','tipAngle']
export const UNIT=50
export const PROBE=25,MU=0.02,MAX_ITERS=4,MAX_DX=40,TRAVEL=55,HALVINGS=2,MIN_DX=2,LO=-100,HI=100
// Most evaluations fitNose can request: the start, then per iteration one probe per slider and up to HALVINGS + 1 tries.
export const MAX_EVALUATIONS=1+MAX_ITERS*(SLIDERS.length+HALVINGS+1)

export function limits(x0,travel=TRAVEL){
  return {lo:x0.map(v=>Math.max(LO,v-travel)),hi:x0.map(v=>Math.min(HI,v+travel))}
}

export function probeDeltas(x,x0,h=PROBE,travel=TRAVEL){
  const {hi}=limits(x0,travel)
  return x.map((v,i)=>v+h<=hi[i]?h:-h)
}

// Solve (J^T J + mu I) u = J^T r for a small square system (Gaussian elimination with partial pivoting).
function solve(A,b){
  const n=b.length,M=A.map((row,i)=>[...row,b[i]])
  for(let c=0;c<n;c++){
    let p=c
    for(let r=c+1;r<n;r++)if(Math.abs(M[r][c])>Math.abs(M[p][c]))p=r
    ;[M[c],M[p]]=[M[p],M[c]]
    if(!M[c][c])throw Error('singular system')
    for(let r=0;r<n;r++){
      if(r===c)continue
      const f=M[r][c]/M[c][c]
      for(let k=c;k<=n;k++)M[r][k]-=f*M[c][k]
    }
  }
  return M.map((row,i)=>row[n]/row[i])
}

// r [m], J [m][n] (readings in steps per step of slider) -> dx in slider units.
export function solveStep(r,J,mu=MU){
  const n=J[0].length,m=r.length
  const A=Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>{
    let s=i===j?mu:0
    for(let k=0;k<m;k++)s+=J[k][i]*J[k][j]
    return s
  }))
  const b=Array.from({length:n},(_,i)=>{let s=0;for(let k=0;k<m;k++)s+=J[k][i]*r[k];return s})
  return solve(A,b).map(u=>UNIT*u)
}

// numpy's round: halves go to the even neighbour (np.round(2.5) = 2, np.round(-3.5) = -4).
export function roundHalfEven(v){
  const f=Math.floor(v),d=v-f
  if(d<.5)return f
  if(d>.5)return f+1
  return f%2===0?f:f+1
}

export function boundStep(x,dx,x0,travel=TRAVEL){
  const {lo,hi}=limits(x0,travel)
  return dx.map((d,i)=>{
    const c=Math.min(MAX_DX,Math.max(-MAX_DX,roundHalfEven(d)))
    return Math.min(hi[i],Math.max(lo[i],x[i]+c))-x[i]
  })
}

export const halve=dx=>dx.map(d=>Math.trunc(d/2))
const norm=v=>Math.hypot(...v)

export async function fitNose(evaluate,valid,target,x0,{maxIters=MAX_ITERS,travel=TRAVEL}={}){
  let x=[...x0]
  let rc=(await evaluate([x]))[0]
  let r=target.map((t,i)=>t-rc[i]),cost=norm(r)
  const log={evaluations:1,iterations:[],startCost:cost,stop:'max_iters',travel}
  for(let it=0;it<maxIters;it++){
    const d=probeDeltas(x,x0,PROBE,travel)
    const probes=await evaluate(d.map((dj,j)=>x.map((v,i)=>i===j?v+dj:v)))
    log.evaluations+=x.length
    const J=r.map((_,k)=>d.map((dj,j)=>(probes[j][k]-rc[k])/(dj/UNIT)))
    let dx=boundStep(x,solveStep(r,J),x0,travel)
    const entry={x:[...x],cost,proposed:[...dx],tries:[]}
    let accepted=null
    for(let h=0;h<=HALVINGS;h++){
      if(dx.every(v=>!v))break
      const cand=x.map((v,i)=>v+dx[i])
      if(!await valid(cand)){entry.tries.push({dx:[...dx],invalid:true});dx=halve(dx);continue}
      const rn=(await evaluate([cand]))[0]
      log.evaluations++
      const cn=norm(target.map((t,i)=>t-rn[i]))
      entry.tries.push({dx:[...dx],cost:cn})
      if(cn<cost){accepted={dx,rn,cn};break}
      dx=halve(dx)
    }
    log.iterations.push(entry)
    if(!accepted){log.stop='no_accepted_step';break}
    x=x.map((v,i)=>v+accepted.dx[i]);rc=accepted.rn;cost=accepted.cn
    r=target.map((t,i)=>t-rc[i])
    if(Math.max(...accepted.dx.map(Math.abs))<MIN_DX){log.stop='small_step';break}
  }
  log.finalCost=cost
  log.finalX=[...x]
  return {x,log}
}
