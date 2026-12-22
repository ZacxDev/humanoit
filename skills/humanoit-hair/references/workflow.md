# Repeatable hair fitting

## Build a base when the cut is missing

Start with the [working JSON example](author.md). For a new procedural groom, start from the measured scalp, ears, nape and garment on the target character. Preserve body and shoulder pose. In a private study, label root regions and sketch a few 3D centerlines for the part, fringe, sweeps, supporting layers, tuck, face-framing curls and waves. Place a root, exit tangent, first bend, depth changes and tip for each. Check the projected paths in both cameras before expanding them. An ear tuck and a curl in front of the ear need different depths even if their projections coincide.

Fit smooth arcs with more samples near the first bend. Transport a transverse frame along each curve without flipping it. Spread roots over the scalp, narrow some bundles mid-length and vary thickness, roll, separation and tip length. Give neighboring guides correlated waves and followers smaller deviations. Keep a fixed seed and stable guide assignments for repeatable edits. Reallocate hidden density before adding more fibers.

For strand-only authoring, read [curve constants and styling](../../../src/hair-studio/curves.js) and the [asset codec](../../../src/hair-studio/import.js). The current HAI5 path uses portrait-local metres, 480 guides, 20,000 followers and 24 samples per curve. These are format constraints for this path. Use links to associate followers with guides. Preserve the original solver and its notices separately. Check guide bends, root attachment, hair rising away from the scalp, coverage behind the ear and tips relative to the shoulder **before and after** the editor fits and settles the groom. A clean raw curve can change on contact.

## Measure a candidate in one pass

Use the [comparison setup](../../humanoit-fitting/references/measure.md) and [compare.mjs](../../../scripts/fit/compare.mjs) from the repository root. Register the original and render once per camera. Save a private study like this synthetic example. Each pair has identical dimensions. Choose **Hair silhouette → Save mask PNG** at each saved view while at rest. This projects fitted centerlines against opaque scene depth at viewport CSS size, omitting shader thickness and opacity. For the registered reference trace visible hair as white on black at the same size, leaving margins on all sides. Exclude face, clothing, background and cast shadows. Keep the gaps between waves. Use a true hair-only alpha pass when available. A brightness threshold on a beauty image can erase pale hair or count skin. The last pair uses the actual texture.

```json
{
  "revision":"trial-02",
  "views":[
    {"name":"wholeFront","reference":"front-mask.png","render":"trial-front-mask.png",
     "options":{"mask":"light","mass":5,"rows":[65,98,140,215,260]}},
    {"name":"wholeSide","reference":"side-mask.png","render":"trial-side-mask.png",
     "options":{"mask":"light","mass":5,"rows":[65,98,140,215,260]}},
    {"name":"front","reference":"front-mask.png","render":"trial-front-mask.png",
     "options":{"regions":{"crown":[20,5,180,85]},"mask":"light","outline":{"run":3,"crests":[45,95,115,165]}}},
    {"name":"profile","reference":"side-mask.png","render":"trial-side-mask.png",
     "options":{"regions":{"roof":[10,5,180,85]},"mask":"light","outline":{"run":3},"rows":[55,70]}},
    {"name":"direction","reference":"front.png","render":"trial-front.png",
     "options":{"regions":{"leftTurn":[65,40,16,16],"rightTurn":[132,40,16,16]},"flow":true}}
  ]
}
```

```sh
node scripts/fit/compare.mjs --batch "$study/study.json" --pairs > "$study/trial-02.json"
```

Set `study` to your private folder. Open the returned pairs. Reuse the same regions, mask procedure and registration for every revision. Use matching camera keys for render-to-render comparisons when available. No automatic registration takes place.

- **Mass** comes first. Use full views with scan rows at the same anatomical heights. The example assumes at least 200 × 261 pixels. A row or column needs at least `mass` foreground pixels to count toward the bounding box. Compare width, height and all four edges. Positive right and bottom deltas mean farther right and lower. A wider front with correct profile depth needs a lateral change. Repeat with `mass: 1` to inspect stray ends. Individual scan rows always include every visible pixel. Width spans gaps, while `filled` excludes them. Matching width with excess fill over the shoulder can indicate a solid curtain. Cropped ends cannot establish total length.
- **Outline** finds the first vertical run of foreground pixels in each column. Keep the whole crest below the top of the region. Inspect `columns` against `total`. Missing or clipped columns can make an average misleading. `meanAbsolute` is vertical error in pixels. Positive `worst.dy` means the candidate sits lower. Use rows for temple widths. Check nearby thresholds and the original image for artifacts.
- **Crests** takes two inclusive x windows in full-image coordinates, left then right. Enclose each peak with margin in **both** masks. Spacing measures the horizontal distance. Dip is the largest vertical drop from the line joining them. Missing columns between the bounds, a boundary minimum or separated equal minima return a null shape. Inspect ambiguous peaks manually. Omit crests for single sweeps, profiles and other cuts. These mask measurements differ from a smoothed subpixel photo trace.
- **Flow** estimates the dominant texture axis in small interior patches. Use textured images with no mask threshold, away from skin, specular edges and the outer contour. Zero degrees runs horizontally, 90 vertically. The signed difference wraps at ±90°. This cannot distinguish roots from tips. Low coherence, mixed locks, flat patches and unresolved fibers make the direction unreliable. Inspect the actual arcs.
- Keep front and profile errors separate. A better front with a worse side calls for a depth adjustment or a deliberate choice by the user. Inspect the fringe shadow, part and lower waves even when the numbers agree.

## Resize a saved cut

Use **Edit → Fit silhouette → Apply fit file** with a small JSON object. For example, `{"width":-8,"crown":4,"depth":-6,"drop":25}` narrows the hair, raises the crown, reduces rear projection and lengthens the lower ends. The panel applies to the current Section and Lock group. Always start a new trial from the same baseline. Each value is a relative adjustment, not an absolute dimension.

| Key | Range | Effect |
| --- | --- | --- |
| width | −35 to 55 % | Scale lateral spread around the head axis |
| crown | −30 to 45 mm | Lift the upper mass |
| depth | −35 to 60 % | Scale rear projection |
| front | −25 to 35 mm | Move the forehead layer forward |
| lower | −45 to 65 % | Add lateral spread below the head |
| drop | −80 to 160 mm | Extend hanging ends downward |
| forward | −100 to 100 mm | Move hanging ends toward the chest front |
| crests | −45 to 55 % | Widen the arcs close to the top center |
| part | −18 to 25 mm | Lift the center of the crown |

To estimate a starting file from a registered `wholeFront` mask comparison, supply the measured vertical pixels per portrait-local millimetre at the head. The example assumes 2 px/mm. If scale is unknown use **Match front box** in the editor. Inspect any limit reached. A clipped mask or wrong camera invalidates the estimate.

```sh
node scripts/fit/resize-hair.mjs --measure "$study/trial-02.json" 2 > "$study/fit.json"
node scripts/fit/resize-hair.mjs "$study/base.hair" "$study/fit.json" "$study/fitted.hair"
```

The [resize tool](../../../scripts/fit/resize-hair.mjs) accepts an optional exact group name after the new output path. The CLI uses editable strand-only saves before character binding and contact. The editor works from the fitted guides. Inspect the settled result in both cameras. For very short hair with no hanging ends, use individual lock shaping or add new paths.

## Blend two shape trials

When one checkpoint has the better fringe and another the better outer sweep, save both with **Bake → Save editable style**. Use [blend-hair.mjs](../../../scripts/fit/blend-hair.mjs) for two strand-only saves with identical source bytes and notices. Use named groups from the **base**. For example, put `{"Bangs":0.25,"Right sweep":0.75}` in a private weights file if those groups are disjoint. Weights are fractions toward the other shape. Omit a group to keep its guides unchanged unless they also belong to a selected group. Set a weight of zero to protect a whole group, including shared guides. For example, `{"Bangs":0.3,"Crown":0}` changes only the fringe outside Crown. Overlaps with different positive weights on unprotected guides are rejected.

```sh
node scripts/fit/blend-hair.mjs "$study/base.hair" "$study/other.hair" "$study/weights.json" "$study/trial-02.hair"
```

Choose a new path outside Git. The script uses the styled 3D guide paths before contact and writes native **Shape** edits after the root. It keeps the base color, tint, local widths, refinements, cuts, pins, groups and source. Changes in length or curl in the other recipe can affect those guide paths. To also blend tint strengths, root offsets and local widths, append `--finish` or check **Include local finish** in **Blend saves**. The base palette, trim and pins remain in effect. Neither route transfers motion. Reopen the result in the editor, inspect the settled followers in both views and adjust individual locks, widths and roots separately. Never transfer guide IDs from a fresh solve.

For scripted strokes, use [sculptStroke](../../../src/hair-studio/sculpt.js) with the actual camera, head transform, viewport and guide filter. Pass real visible hits unless explicitly working through layers. Use [commitShape](../../../src/hair-studio/shape-stroke.js) and re-evaluate `style` after each stroke. Check that roots and protected guides stayed fixed, then validate the recipe and source together with `readStyle` for a saved file. Keep the exact approved project, archive, preview, input hashes and comparison together. A later style can have identical strand bytes and different geometry on screen.
