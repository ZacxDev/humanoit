---
name: humanoit-stylization
description: Plan a stylized Humanoit character or change a preview between Realistic and Anime through MCP or New Human. Separate illustrated proportions, native likeness, the optional Anime face rig and scene shading.
---

# Stylize a character in Humanoit

Identify what the user wants to keep. An illustration can guide the silhouette while the final render stays realistic. A photo can guide a native face shown with Anime shading. Record the intended head, proportions and fill separately. Check the front and profile for head height relative to stature, shoulder span in head widths, eye line, jaw taper, limb gaps, hair masses and the edges of the shadows.

## Choose the least disruptive change

| Request | Action |
| --- | --- |
| Change the preview only | Keep the current project, face, pose, groom and outfit. Switch the fill. Check the saved rig flag before returning to Anime. |
| Preserve a specific person's likeness in Anime | Choose Anime with the native face visible. Fit and inspect native features in that view. |
| Use the built-in illustrated head | Enable **Anime face rig** with Anime fill on a supported head. This displays one authored design over the underlying identity. It follows head placement, gaze, lids and jaw. Native iris and face sliders can change the hidden head. |
| Change silhouette or reproduce a sheet | Fit the body, pose and digits on a recoverable editable copy. Choose the intended head before measuring the outline. Use the source medium to choose Drawings or Photos. |
| Reproduce the entire built-in look | In the editor open the **Anime** starter on a new project. **Apply body only** transfers shape including digit shape, preserves the receiving face and gesture, and can switch the fill. A head preset can replace native identity. |

## Operate through MCP

Call `humanoit_inspect`, check control and wait until idle. Use only advertised tools. Read `humanoit_get_preview {}` before editing. Keep the result for restoration. `mode:"studio"` means **Full**. Clay, Wireframe and Rig conceal the saved fill. `animeFace` is the saved choice, `animeFaceAvailable` indicates head support and `animeFaceActive` reports what the figure actually displays.

Choose one example for `humanoit_set_preview`. Add the **complete latest** preview result as `expected` to protect user edits. Each change is one Undo. Omitted settings and the other fill's adjustments survive.

| Goal | Arguments |
| --- | --- |
| Anime shading using the existing rig choice | `{"renderStyle":"anime"}` |
| Anime with a fitted native head on a supported character | `{"renderStyle":"anime","animeFace":false}` |
| Authored head with lighter outlines | `{"renderStyle":"anime","animeFace":true,"settings":{"ink":35,"detailInk":50}}` |
| Realistic with a small exposure lift | `{"renderStyle":"realistic","settings":{"exposure":0.25}}` |

The setter enters Full by default. Pass a prior `mode` explicitly to restore a diagnostic view. Supply only the selected fill's fields in the flat `settings` patch. To undo temporary tests through MCP, restore touched fields from the original `settings.anime` or `settings.realistic`, restore any changed rig flag while in Anime, then restore the original fill and mode. Re-read after a conflict, reconnect or preset change. If the tools are missing, report the gap and give the editor path **Full → Viewport settings → Advanced → Fill render pipeline → Settings**.

- **Anime**. Start with the existing adjustments. Set key direction with `azimuth` (−180…180°) and `elevation` (−30…90°). Set shadow mass with `shadow`, `bands`, `softness` and `warmth`. Then adjust `highlight`, `ink` for outlines and `detailInk` for interior marks. `faceLight` requires the illustrated rig. `relief` changes back shading. `surfaceDetail` controls fabric texture while retaining print and cutouts. These strengths are whole percentages from 0 to 100.
- **Realistic**. `exposure` offsets Scene by −2…2 EV in 0.05 steps. `key`, `fill`, `ambient` and `edge` multiply Scene levels from 0 to 200% with 100% neutral. Edge covers rim and back lights.

## How the Anime starter was built

The [starter](../../src/content/body-presets.js) uses Petite with an editable [fit](../../src/content/anime.js), the Anime face card over Neutral, Drawings enabled, a waves groom with dark roots, boots, a choker, cross chain and plaid dress. It recommends Anime fill. Opening a preset can carry the previous project's renderer adjustments. Switching fill alone applies none of the starter's shape or wardrobe.

Use these values as landmarks for understanding that particular design. **Do not paste them over another identity.** Search `humanoit_list_controls` and check live units, limits, steps and locks. Some fitted values have finer precision than MCP slider edits permit. Send small `humanoit_set_controls` batches with each current value as `expected`.

1. **Establish the silhouette.** The 40 proportions include `proportion.head` +17.5%, `headWidth` +12.5%, `neck` −15.5%, `shoulder` −19.9% and `shoulderY` −16 mm. The higher pelvis and knees (+21.4 and +17.3 mm) change the leg read. Inspect profile depth and forward placement independently of width.
2. **Separate stance from contour.** The starter uses Relaxed with rotations on twelve arm, wrist, leg and foot joints. Check shared stance, wrist direction and planted soles before adjusting limb lengths. In the editor use **References → Drawings → Body + pose → Auto Align** for a standing sheet. Compare shared pose and any Side-only gesture separately. See `humanoit://anime` for calibration and oblique checks.
3. **Refine local shape.** Two survey offsets adjust the nape and shoulder blades. The 161 authored contour values include outer, inner, front, back and depth profiles by region. Search by station label, such as Lower ribs. Check adjacent rows and the opposite view after a correction. The starter moves the elbow with `contour.upperArmLength` −10.25 mm and `contour.forearmLength` +18.85 mm. Check `contour.bladeRelief`, `contour.spineRelief` and `contour.lumbarFill` at rear obliques before changing light.
4. **Finish the extremities and silhouette.** The 60 digit settings combine gesture and shape. Check both sides with `digits.left.` and `digits.right.`. Compare palm width, finger fan and overlaps, ankle, forefoot taper and toe headings. Recheck after restoring the actual groom and layers. Anime groups the fitted hair into locks. Inspect the part, cheeks, tips, collar and eyewear on a head turn.

## Review in the requested style

In **New Human**, follow `humanoit://wizard` for progress, approval, working copies and saves. Carry the approved proportions, head choice and shading through all views. Share the same choices with every specialist. One writer sets the preview on the working copy. Keep it stable during comparisons. Wizard `fitPhotos` uses photo landmarks even when the viewport shows Anime. `fitPortrait` solves on a temporary Realistic view. Check their evidence on the native face. Report unreliable landmarks and use available editable controls for corrections. Never present the stock head as proof of a fitted likeness. Recheck the requested renderer before publishing each matched `fit-preview` and requesting fresh review sheets.

With capture permission, compare matching `humanoit_capture` views. Use `angle:"current"` with equal dimensions and matching `cameraKey` for lighting trials. To isolate shading, use the native head for both fills. Then restore the intended head and inspect front, profile, jaw underside, blink and neck motion. Check `animeFaceActive` again. In the wizard use the approved front and side pairs for delivery. Keep study images private.

Verify the requested output. Viewport images show the illustrated rig and locks. Native GLB and OBJ exports use the underlying head and materials. Report the distinction when handing off a stylized project.
