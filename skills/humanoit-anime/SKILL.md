---
name: humanoit-anime
description: Match a stylized character sheet in Humanoit, fit standing drawings, or diagnose the Anime face rig and scene-wide fill. Use for illustrated proportions, contours, ink, lighting, grouped hair and preview versus export differences.
---

# Match the drawing in motion

Identify the marks that make this character recognizable before touching a slider. Trace the head-to-body ratio, eye line, jaw taper, negative spaces around limbs, major hair locks and shadow shapes. Preserve deliberate exaggeration. Reject a generic anime look if those marks differ. Inspect the actual editor beside each original and orbit between views. A beautiful front view can hide a broken profile.

For a turnaround, use the [drawing replay](../humanoit-fitting/references/first-pass.md#standing-drawings) before writing custom scripts. Compare the weakest individual finger and foot crops through a single shared pose. Repeat in the delivery project before saving.

For the starter recipe, MCP settings and wizard handoff read [Stylization](../humanoit-stylization/SKILL.md) or `humanoit://stylization`.

## Choose what changes

- **Shape** lives in **Body → Params → Proportions** and **Local contours**. For a starting point on an existing character use **Presets → Browse → Anime → ⋯ → Apply body only**. Keep a private checkpoint first. Body-only keeps the recipient face but copies digit shape and can change the recommended fill. The complete template changes the outfit too.
- **Fitting** follows **References → Reference type → Drawings** on an editable MetaHuman body. For a photograph with an illustrated output, retain **Photos** and use the [body workflow](../humanoit-body/SKILL.md).
- **Rendering** lives in **Full → Viewport settings → Advanced → Fill render pipeline → Anime**. **Anime face rig** switches in an authored illustrated head. Enable it before scoring if that head belongs in the outline. Hold the rig and fill constant across measurements. Auto Align cannot infer a new illustrated identity. For an editable native likeness use the [face workflow](../humanoit-face/SKILL.md) with the illustrated rig off.

In **Eyes → Motion**, the illustrated rig follows gaze, blink and squint. Iris, optics, shape and preset edits affect the native eyes. **Show native face** keeps the Anime fill. Re-enable **Anime face rig** in Advanced to return.

## Fit once, challenge the result

1. Start with a straight front or back drawing on a light background. Add the opposite view and a left-facing side if available. Leave margins and space between arms and waist. Hide clothing and hair for the anatomy check. Mark crown and floor with **Set height**. Compare front and mirrored back at the saved placement. A disagreement in fingertips alone suggests a gesture change.
2. Record the original overlays. Choose **Body + pose → Auto Align** or **Body only** for an established stance. The separate wrist, ankle and pose fits require **Photos**. Disable **Calibrate drawing views** for fixed framing. Where camera estimation is appropriate, compare the old body through the new cameras before attributing gains to shape. A second visible foot may come from pitch or stance. Check both soles before lengthening a leg.
3. Read **Fit details** by region. A dash means unknown. Check where the underarm gap opens, where the forearm crosses the torso, each fingertip and the far heel. Compare **Shared pose** with **Side arm pose** when available. Fitting a new side gesture needs a Side drawing, Body + pose and calibration on. Inspect it at Relaxed 100% without offsets, motion or visible clothing, outside the pose tools. The alternate gesture belongs to the Side reference alone. Resolve a front/back gesture conflict by choosing a shared pose before reshaping fingers. After a finger bend compare wrist and elbow positions against the unchanged camera. New standing drawing fits separate finger articulation from the fitted arm’s clearance. Check a hand brought close to the body for contact. Reject finger crossings, folded thighs or a hand that regresses while the torso improves.
4. Turn to about 115° and 150° from front. Inspect the nape, scapulae and lumbar curve. Use the [comparison and section tools](../humanoit-fitting/SKILL.md) on matched crops and ordered millimetre samples. In the replay, compare `depth.before.nape` and `depth.after.nape`. The peak turn spans 10 mm along the visible posed surface. `turn.pointMm` gives height and outward depth. Inspect the peak even if the join has no gaps. Compare [back relief and control trials](../humanoit-body/SKILL.md#test-the-hidden-surfaces-on-the-first-pass) separately on the unposed body. A high overlap can hide both a sharp shelf and a flat back. Correct depth under **Local contours → Back & shoulders**. Label unseen depth as inferred.
5. Open the jaw and turn the head in **Full**. Check the underside of the chin and collar in motion. Clay shows the native head, so it cannot clear the illustrated neck join. If changing the join, check collapsed faces, winding and intersections under motion even when the neutral seam is closed.

## Isolate the failure before retuning

Use **Settings** beside the fill picker. Change one factor per matched pair.

| Symptom | Discriminating check |
| --- | --- |
| Black jaw wedge, doubled lip or brow streak | Look steeply up and down. Lower **Line weight** while keeping **Inner lines** fixed. If the mark vanishes, inspect projected contour coverage. If the mouth still forms a V, inspect lip depth and jaw motion from below. |
| Painted shadow on the skull or neck | With highlights and ink down, orbit under fixed light, then hold the camera and change **Light direction**. Broad shadows should track the key. Inspect the face mask at the temples and continuity across the jaw. Separate **Back shading** from measured relief. |
| Clothing stays photographic or hair disappears | Restore the real outfit and groom early. Compare Anime → Realistic → Anime at fixed pose. Set **Fabric texture** to zero and check that print, lace holes and trim survive. Check grouped locks, glasses and hairline on head tilt. For gaps in both fills check the underlying [groom](../humanoit-hair/SKILL.md) or [clothing](../humanoit-clothing/SKILL.md). |

For renderer work, use the [shared material pass](../../docs/reference-fit.md#adding-a-pipeline). Preserve original materials and groom data. Test the comparison figure and freshly loaded items too.

## Verify the affected path

From the repository root with Chrome installed, run the relevant probes individually. Set the URL to the actual Vite root.

```sh
export HUMANOIT_URL=http://127.0.0.1:5848/
node scripts/qa/anime-angles.mjs
node scripts/qa/anime-mouth.mjs
node scripts/qa/anime-light.mjs
node scripts/qa/anime-eyes.mjs
node scripts/qa/wardrobe-pipeline.mjs
node scripts/qa/anime-preset.mjs
```

The first three isolate skull ink, lip visibility and light response. The eye probe checks motion controls and rig switching. The wardrobe probe checks shaders. The preset flow checks partial application and saved fill overrides. Inspect the dressed project separately, including the weakest close-up. For solver changes rerun from the starting copy and the fitted result. Check that repeating a stable fit adds no undo step.

For a whole look use **Presets → + Save as preset**, then reopen the full card under **Saved** on the same browser origin. Check the project separately. Saved looks can retain attached originals.

Deliver a private matched comparison and state remaining differences. **Export → Viewport image** captures the illustrated head and locks. Native mesh exports retain the underlying head and hair. Verify the requested output itself.
