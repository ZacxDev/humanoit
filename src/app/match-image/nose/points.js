// Nose fit (claudedocs/plan-match-nose-fit.md): the measure points of the landmark networks and the four nose
// measures, as the research harness defines them (feat/nose-synth scripts/synth/train/measures.py).
//
// The networks output 607 rig-vertex points; these are the indices the measures read, with the head-mesh vertex id
// each stands for (used to project the same points on a render) and the network stage that reads it.
export const POINTS={
  al:[311,479],      // alae (the fit's 'wing' vertex and its mirror)
  ac:[98,6],         // alar crests (vertex 3654 and its mirror)
  en:[106,14],       // inner canthi
  ex:[105,13],       // outer canthi
  nasion:83,tip:456,base:462,chin:86
}
export const VERTEX={al:[11424,17468],ac:[3654,583],en:[4009,938],ex:[3896,825],nasion:2935,tip:17088,base:17148,chin:2977}
// Stage 2 (nose crop) replaces these; stage 3 (chin crop) the chin; stage 1 keeps the outer canthi.
export const NOSE_STAGE=[...POINTS.al,...POINTS.ac,...POINTS.en,POINTS.nasion,POINTS.tip,POINTS.base]
export const CHIN_STAGE=[POINTS.chin]
export const N_POINTS=607
// P2 steps: ground-truth change of M1..M4 per 50 slider units (median over the sweep identities).
export const STEPS=[0.1263,0.0084,0.0542,0.0303]

const dist=(p,a,b)=>Math.hypot(p[a][0]-p[b][0],p[a][1]-p[b][1])

// p: array of [x, y] indexed like the network output (sparse is fine: only POINTS are read).
// M1 alar width / inter-canthal width; M2 nose length / face height (nasion to chin); M3 tip-to-subnasale offset
// along 'up' (perpendicular to the outer-canthus line) / nose length; M4 alar-crest width / alar width.
export function noseMeasures(p){
  const P=POINTS
  const ex=[p[P.ex[1]][0]-p[P.ex[0]][0],p[P.ex[1]][1]-p[P.ex[0]][1]],n=Math.hypot(...ex)
  const up=[-ex[1]/n,ex[0]/n]
  const length=dist(p,P.nasion,P.tip)
  const m1=dist(p,...P.al)/dist(p,...P.en)
  const m2=length/dist(p,P.nasion,P.chin)
  const m3=Math.abs((p[P.base][0]-p[P.tip][0])*up[0]+(p[P.base][1]-p[P.tip][1])*up[1])/length
  const m4=dist(p,...P.ac)/dist(p,...P.al)
  return [m1,m2,m3,m4]
}

// The reading the fit compares: the measures in P2 steps.
export const inSteps=m=>m.map((v,i)=>v/STEPS[i])
