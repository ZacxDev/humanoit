---
name: humanoit-smoothing
description: Diagnose and correct a dent, diagonal highlight, uneven cheek, or stepped shadow at the Humanoit chin and neck. Separate surface shape from lighting, hair shadows and attachment problems before using regional or local face smoothing.
---

# Fix the exact patch

Mark the suspect line on the original crop. Name the two structures it separates and specify viewer left or right. A cheek beside the mouth and the underside of the chin can both look asymmetric in one image. If the target is ambiguous, show a marked crop or test both locations on a copy before changing the saved face.

Freeze pose, expression, camera, exposure and light. Keep a recoverable baseline. Use [matched comparisons and sections](../humanoit-fitting/SKILL.md) to track the dark strip, bright strip beside it and an unaffected patch separately. A brighter edge can make a shallow hollow look deeper. Preserve deliberate planes and graphic shadow boundaries in stylized references.

## Find the cause before brushing

Change one variable, then restore the baseline. Reproduce the effect twice before attributing it.

| Observation | Next test and action |
| --- | --- |
| Left and right swap when the key light reverses | Inspect under moving light and in Clay. Reversal alone cannot distinguish a contour from a shading artifact. Compare equal-angle views of both sides. |
| Steps under the jaw disappear when hair shadows are disabled | Isolate the shadow pass with the groom still present in a diagnostic render if possible. Hiding hair alone only implicates the groom. Check shadow sampling, rim and ambient contribution, hairline contact and the transition from rest to the first moving frame. Leave the face unchanged. |
| A line follows color or surface detail | Disable the suspect map alone. Check lip relief, tint boundaries, skin detail and specular response before sculpting. |
| A break follows the jaw through head turns, or the profile changes abruptly | Check the bare throat, nape, chin underside and shoulder transition. Inspect neck fit, attachment and motion for folds or gaps. Route structural changes to [face fitting](../humanoit-face/SKILL.md). |
| The same extra ridge survives in bare geometry | Compare slopes across the line on the **final surface after precision offsets**. Inspect the largest local bend and depth relative to the reference. A low average mesh distance can hide a sharp ridge. Correct misplaced volume first. Smoothing a flat but recessed patch can deepen the visible error. |

## Pick the smallest effective edit

Check the rig lock before editing. A rigged identity needs an unrigged working copy. The regional mask excludes the throat and suppresses downward-facing surfaces. For a structural chin break check **Lower jaw → Under-chin curve** and **Jaw to neck transition**.

Open **Face → Precision → Smooth** or **Face → Shape → Surface smoothing**. Check the actual panel and connected MCP tool list. A checkout and an already open editor may offer different versions.

- **Broad roughness.** Adjust Cheeks, Chin or Forehead one at a time. MCP exposes `smoothing.cheeks`, `smoothing.chin` and `smoothing.forehead` as percentages. Setting one to zero leaves paint and local strokes intact. For a narrower region drag **Paint** and reduce with **Erase**. Inspect the edge of the mask, especially near the mouth. Check Mirror explicitly. Older panels can start mirrored and offer only Orbit, Paint and Erase. Holding Paint still does not progressively relax a point. Avoid copying another face's slider percentages.
- **Local brush, when present.** Close References and end comparison. Choose **Smooth**, Mirror off for a unilateral defect. Start at 12 mm, 40%, one short press on exposed skin. Inspect before holding longer or dragging. Esc cancels, release ends one Undo step. **Restore** reduces local edits while keeping regional smoothing. Avoid Reset all. Respect protected lids, lip opening, pins and neck attachment. A protected pick is a reason to reassess the target.
- **MCP, only if the server advertises `humanoit_smooth_face` with point preview.** Point picks need control and capture access. Call `humanoit_capture` with e.g. `{"focus":"mouth","angle":"front","width":512,"height":512}`. Measure fractions from the left and top of that image. For a triptych use a single tile's size, angle and fractions. Match focus, side and framing. Use your measured coordinates in place of the sample point below.

```json
{"point":{"focus":"mouth","angle":"front","width":512,"height":512,"x":0.25,"y":0.52},"radiusMm":12,"strength":40,"passes":1,"mirror":false,"preview":true}
```

Check `vertex`, `count`, `peakMm` and `applied:false`. If appropriate, repeat the same point and settings with `preview:false` and `expectedVertex` set to the returned vertex ID. Recapture after each edit or stale pick. A changed pick requires a fresh preview. One applied call creates one Undo step. Save separately.

Reject a smoother center if a new ring appears at the boundary, the lip roll flattens, the opposite side moves unintentionally or the silhouette drifts. Recheck the original crop, profile, glancing light, smile, blink and jaw motion in the actual editor. Verify the saved face after reopening. Report the weakest remaining view and any cause still untested.
