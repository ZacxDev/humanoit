# Compare one revision privately

Run from the checkout with project dependencies installed. Keep a stable directory outside Git per study. Save originals once, a recoverable baseline and one folder per candidate. Keep a short note with the project and origin, reference roles, marked defect and side, pose or frame, light, renderer, lens, exclusions, controls varied, outcome and remaining uncertainty. Use the same registration, region definitions and held-out view for every candidate. If any changes, repeat the baseline. The following JSON examples use synthetic values.

## Compare color, silhouette and gaps

[compare.mjs](../../../scripts/fit/compare.mjs) uses installed Chrome through Playwright in an offline context. Provide matching PNG dimensions and **already registered** views. For a quick check run `node scripts/fit/compare.mjs ref.png candidate.png regions.json` with your private paths. The optional third file contains just the options object from a view below.

For repeated comparisons, keep a private `study.json` beside the images. Change filenames and revision for each pass. For two renders captured at the same camera add `"cameraKeys":[firstKey,secondKey]` to the view using the two actual strings from current-angle captures. Unequal keys reject the batch. Omit for an independently registered photograph. Without keys the script only checks image sizes.

```json
{
  "revision":"trial-02",
  "views":[
    {"name":"skin","reference":"ref.png","render":"candidate.png",
     "options":{"regions":{"joint":[30,50,30,18],"shaft":[30,70,30,30]}}},
    {"name":"outline","reference":"ref-mask.png","render":"candidate-mask.png",
     "options":{"regions":{"tips":[10,10,110,84]},"mask":"light","threshold":128,"rows":[45,48,51]}}
  ]
}
```

```sh
node scripts/fit/compare.mjs --batch "$study/study.json" --pairs > "$study/report.json"
```

Set `study` to the private directory first. Use a fresh report path. Open each returned `pair` path after success. The original is on the left. Pairs are temporary private PNGs. Omit `--pairs` for numbers only. SHA-256 identifies each input. Relative image paths resolve beside the manifest.

- Rectangles are [x, y, width, height] in pixels from top left. Color stats use common visible pixels. Keep skin strips inside both silhouettes and exclude occluders. Inspect RGB, luma and p98 in sRGB code values. X/Y gradients compare the last third to the first, including the change in red minus green. Compare signs even if means agree. A reversed gradient across several fingers suggests a light direction or fill problem.
- Mask modes are `light` for bright foreground, `dark` for dark foreground and `alpha` for genuine transparency. Normal MCP images include the background. Use separate clean masks for geometry. Shadows, dark nails and ink can create false gaps. Rows are absolute y coordinates. Check several nearby rows, each edge and each gap. Width includes gaps. Confirm the same features bound each gap before comparing.
- Deltas are candidate minus original. Missing, empty or incompatible observations can produce null. Inspect the actual failure before grading. A perfect overlap of two opaque rectangles tells you nothing.

## Check a hidden profile

[sections.mjs](../../../scripts/fit/sections.mjs) accepts open, ordered 2D or 3D sections in millimetres. Use the same pose, anatomical endpoints, direction and physical span. Intersect the actual skin with a plane or sample the surface with rays. Avoid unordered vertex neighborhoods.

```json
{"pointsMm":[[0,0],[6,-2],[12,0]],"referenceMm":[[0,0],[6,-1],[12,0]],"spanMm":10,"depthAxis":1}
```

Run `node scripts/fit/sections.mjs "$study/strip.json"`. The span extends half to either side along the strip. Check peak turn for a kink, excursion from the chord for flattening and local depression against both flanks for a crease. Use an outward-positive depth axis, numbered from zero. Compare location as well as magnitude. Check adjacent sections. Widen strips for peaks on search boundaries and resample when `maxStepMm` approaches half the span. The sparse example illustrates the format only.

For the unposed back, reuse the editor's rear envelope. With the loaded body, model, center and row height in metres, run this inside a local JS analysis from the repo root.

```js
import {measureBackSection} from './scripts/fit/sections.mjs'
const xs=Array.from({length:97},(_,i)=>centerX+(i-48)/1000)
const strip=measureBackSection({body,positions:model.restPositions,xs,y,spanMm:10})
```

Keep arms out of the row. Missing hits invalidate the section. Use `referenceMm:strip.pointsMm` on the next call at the same landmarks. Choose the width and height for that body.

## Turn measured control responses into a candidate

For simple dimensions start with the editor's Measure panel. For coupled controls, [propose.mjs](../../../scripts/fit/propose.mjs) reuses the bounded least-squares step from the face fitter. It never opens the editor or applies changes.

1. Record baseline features and tolerances in their own units. Include protected neighbors with target equal to baseline. Tolerance scales influence. A small value gives a feature more weight.
2. Read each writable control from `humanoit_list_controls`. From the exact same baseline each time, try one distinct absolute value and measure **every** feature. Undo fully. Copy the real slider metadata and add `trial` and `measured`. Add one row per control.
3. Run `node scripts/fit/propose.mjs "$study/probes.json"` with this shape.

```json
{
  "features":{"widthMm":{"baseline":12,"target":13,"tolerance":0.2},"tipPx":{"baseline":40,"target":40,"tolerance":1}},
  "probes":[{"id":"digits.left.indexWidth","value":0,"min":-20,"max":20,"step":1,"trial":4,"measured":{"widthMm":12.8,"tipPx":40.3}}]
}
```

This example predicts a wider digit but flags a worse tip. Check `regressions`, `oppositeDirection` and `noResponse`. Treat tiny changes below repeatability as noise. The prediction is local, rounded and bounded by the probed distance. Validate any opposite direction separately. Only after review, pass the proposed `changes` in one `humanoit_set_controls` call from the same baseline. Confirm actual results and undo regressions. Reprobe when the rig responds nonlinearly. Never loop blindly on modeled residuals.

## Catch failures between key poses

For Creator heads run the [face sweep](../../humanoit-face/SKILL.md) on a private export. For body and digits test the actual contact transition with side, underside and rear witnesses. Reuse the same time samples and compare response off and on. Check first and last decoded frames, velocities and contact through a loop. A projection check cannot certify penetration, and a mesh check cannot certify identity.
