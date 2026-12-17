// Verdict → slider step tables for the nose fit (nose.js). Pure data.
//
// Each attribute moves ONE slider. `slope` is the change of a rig measure
// per slider unit, in inner-canthus spans (rig vertex 4009 and its mirror,
// x span, front projection), measured by rendering nothing: the head mesh
// from ctx.fitIdentity at slider travel -40, -20, -10, 0, 10, 20, 40, on two
// base heads (the default head, and a broad one: noseWidth +50, bridgeSpan
// +40, tipSpan +40). Every slope below was linear (the ±20 and ±40 secants
// agree to 4 digits) and identical on both bases. Sweep: 2026-12-16,
// fork/main 3d12dc7 (tools in the PR description).
//
// `target` is how far one "narrower/wider" step moves that measure, in
// inner-canthus spans: about 5 % of the feature's own size on the default
// head (a just-noticeable difference for a side-by-side comparison), so a
// step is visible but not a jump. "much …" moves MUCH × target.
//
//   attribute  slider      measure (rig vertices)               default  slope/unit  target  units
//   width      noseWidth   alar span 11424↔mirror                 1.105    0.002441   0.055   23
//   bridge     bridgeSpan  bridge span 3836↔mirror                0.439    0.000909   0.022   24
//   tipSize    tipSpan     tip span 5596↔mirror                   0.364    0.000866   0.018   21
//   tipUpturn  tipLift     tip 17088 height above alar 11424      0.074    0.000821   0.030   37
//   length     nasalDrop   nasion 2935 to subnasale 17148, y      1.084    0.001264   0.054   43
//
// Why these sliders: noseLength moves the nasion-subnasale length only
// 0.000189/unit (5 % would need 290 units), so length uses nasalDrop
// (0.001264/unit, no width or tip side effect). tipLift raises the tip as
// tipAngle does (0.000821 vs 0.000853/unit) but without tipAngle's width
// change on a broad nose (-0.000207/unit). tipUpturn's own size (0.074) is
// too small for a 5 % rule; its target is 0.03 spans (about 1 mm at a
// 33 mm intercanthal width), a design choice, not a measurement.
// Nostril visibility is asked but not mapped: in a front view it follows
// the tip lift that tipUpturn already moves, so mapping both would step
// one slider twice. It is recorded for review.
export const NOSE_STEPS={
  width:{key:'noseWidth',label:'width',slope:.002441,target:.055},
  bridge:{key:'bridgeSpan',label:'bridge',slope:.000909,target:.022},
  tipSize:{key:'tipSpan',label:'tip',slope:.000866,target:.018},
  tipUpturn:{key:'tipLift',label:'upturn',slope:.000821,target:.03},
  length:{key:'nasalDrop',label:'length',slope:.001264,target:.054}
}
export const MUCH=2.5
// Total travel per slider and drop.
export const MAX_TRAVEL=60
