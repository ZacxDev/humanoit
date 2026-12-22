# Photographic material review

The target is a garment a viewer could mistake for a photograph, including at close range. A stylized reference can establish the design while a real textile establishes the surface. Judge the actual moving, lit editor asset. A convincing flat texture or a successful fit test proves only part of the result.

## Before modeling

Make a short inventory by region. Identify the weave or knit, thickness, yarn direction, measurable repeat, dye variation, wear, light transmission and highlight width. Separate findings from guesses. Trace what happens at seams, specular edges, folds and contact patches. Get the large silhouette and intermediate folds right in neutral light first.

| Material | Evidence to reproduce |
| --- | --- |
| Knit, jersey and fleece | Count ribs or stitches over a known width. Turn grain with sleeves and cuffs. Keep V loops, twist, pilling and grazing fuzz at different scales. |
| Denim, flannel and checks | Align directional twill, nap and woven color at the panel scale. Keep abrasion on exposed threads, knees and raised seams. Cut pockets on the correct grain. |
| Lace, mesh and silk | Preserve holes, backing, scallops and strand density in silhouette, transmitted light and shadow. Test depth order and apparent opacity through both sides. |
| Leather, rubber, canvas and metal | Separate pores and flex creases, dull soles, woven uppers, polished bevels and thread. Check that a moving reflection crosses the right surfaces. |

## Fit a project textile locally

In New Human use `humanoit://wizard` and `humanoit://clothing` with the project tools below. Keep references, maps, proofs and project files private outside Git, web builds and installers. Use original procedural materials or authorized private inputs. Skip the Library section entirely. Never upload a reference, use a vendor swatch or spend on material generation as part of the wizard.

1. **Settle the plain cut first.** Choose the mechanical `fabric` before tuning. A fabric change can reset overrides. On a sewn layer read `humanoit_list_outfit` with `{"id":"INSTANCE","region":"cap"}`, substituting actual layer and region IDs. Read the physical controls and vary one thing at a time. For example `humanoit_adjust_garment` with `{"version":"V","id":"INSTANCE","region":"cap","changes":[{"group":"physical","key":"bend","value":18}]}` changes local bend. Re-solve and compare the cap and cuff. Weight uses g/m². NeDO averages warp, weft and shear into one stiffness. Do not assume directional mechanics from visible grain. Pins and welded boundaries can limit the response.
2. **Read the finish on a visible panel.** Call `humanoit_inspect_garment_material` with `{"id":"INSTANCE"}`. Compare `fabric`, `shader`, `liveShader`, `panelGrain`, `rotation`, scale and each map's source and status. Check the `textile` repeat against `yarnPitchMm` and inspect `channels` to see which contributions survive overrides. A default on `whole` may be unobserved. Check the actual panel. Resolve loading, failed or fallback textures. An active texture only confirms a binding. Compare the rendered effect at fixed exposure.
3. **Match the yarn.** Choose a shader such as `fineWoven`, `brushedKnit` or `washedTwill` for the optical finish. Inspect overrides before switching. Set `yarnPitch` in mm per thread or stitch, `rotation` in degrees and tune `fiberNap`, `dyeVariation`, `specularStrength`, `weaveNormalStrength` and `weaveContrast` separately. Re-read the outfit version V after every change. `whole` can overwrite several regions. Start with a single panel on a checkpoint. For a white hotspot on dark cloth, keep the dye and lighting fixed. Turn fiber sheen down, then test a higher roughness. If a hard ridge survives those changes, inspect the cut and normals under both grazing keys. Do not use a stronger grain to hide an intersecting wrap edge.

~~~text
humanoit_adjust_garment {"version":"V","id":"INSTANCE","region":"cap","shader":"fineWoven","changes":[{"group":"material","key":"yarnPitch","value":0.31},{"group":"material","key":"color","value":"#167a7b"}]}
~~~

4. **Test registered relief only where needed.** For a new local tile, try `humanoit_create_garment_maps` with `{"version":"V","id":"INSTANCE","region":"cap","weave":"rib","repeatMm":32}` on a ribbed sample. This gives eight ribs per 32 mm tile, or 4 mm pitch. `plain` and `twill` are alternatives. The tool creates periodic 256 px normal, roughness and local occlusion PNGs. An optional `colorMap` multiplies the dye. Preserve existing work and use `replace:true` only for intended replacements. A tile is a complete repeat. Changing `mapScale` (1000 / repeat in mm) changes all channels that share the scale. Check for competing frequencies between the shader and maps.
5. **Replace one map in place.** Use `humanoit_set_garment_map` with current `version`, `id`, `region`, an editable `key` and `chunk:{offset:0,data,final:true}` for a small PNG. Use raw base64 file bytes with no path or URI prefix. Split larger payloads at 49,152 base64 characters and follow `nextOffset` with the same inputs until the final chunk commits. Use PNG, JPEG or WebP up to 512 px per side and 1.5 million encoded characters including the URI prefix. To remove an override, substitute `clear:true` for the chunk. Inspect the panel again and recheck all affected looks.

### Embed private PNGs in a new .garment.json

For an original garment, this Node example makes a private import file from two authorized, registered tile PNGs. Run in a private directory with Node in module mode. Both images cover the same 25 mm square. Use OpenGL +Y tangent normals and perceptual roughness with white rough, both linear. Keep the base color in sRGB. The sample uses a fresh dress block. For an authored cut supply its matching type, pattern and panel overrides. Prefer in-place map edits on existing layers.

~~~js
import {readFileSync, writeFileSync} from 'node:fs'
const png = path => 'data:image/png;base64,' + readFileSync(path).toString('base64')
const maps = [png('normal.png'), png('roughness.png')]
const material = {
  shader:'fineWoven', color:'#167a7b', mapScale:40, rotation:0,
  normalMap:'@map:0', roughnessMap:'@map:1'
}
const item = {
  id:'sample', name:'Weave sample', type:'dress',
  regions:{whole:{fabric:'woven',material}}
}
writeFileSync('sample.garment.json', JSON.stringify({version:1,items:[item],maps}), {flag:'wx',mode:0o600})
~~~

Here the PNGs **inside** the file include data URI prefixes. Send the complete file as raw base64 chunks via `humanoit_import_garment` with `format:"garment.json"` as described in `humanoit://wizard`. Check the new instance and live panel bindings, size, orientation and rendering after reopening. Never use a photo of existing folds as a map. Keep folds, contact and highlights responsive to geometry and light.

## Library development only

- Model volume, rolled returns, recessed channels and attached hardware that affect the outline or catch light. Use physical panel coordinates in metres for surface detail. Add a region-specific shader response where the standard fabric misses the characteristic behavior. Inspect `src/clothing/night-surface.js`, `shader.js`, `shader-glsl.js` and a matching cut in `night/`.
- Build registered maps from the same swatch. Keep base color free of highlights, use tangent-space OpenGL normals, perceptual roughness (white is rough), and a light map for **local ambient occlusion**. Keep directional illumination, cast shadows and broad folds live. Use linear data for relief, roughness and occlusion. Decode color in sRGB. Validate normal handedness on mirrored and rotated panels.
- If the user requests Nano Banana and authorizes sending a reference, use Humanoit's local Gemini provider from a private authoring process. Check availability via `keyStore().status()` in `services/api-keys.mjs`. Never put a credential in a prompt, log, workspace, URL, client bundle, or agent message. Share a small approved material-only crop and a physical scale. Deduplicate swatches across agents. Keep reference crops, raw output, intermediate maps and proofs outside the checkout.

Example prompt for a single aligned atlas

> Use this sample to infer a [width in mm] swatch of [material and construction]. Return a square 2×2 atlas with four equal, edge-to-edge, pixel-registered views of the same seamless repeat. Upper left is height, white peaks. Upper right is a tangent-space OpenGL +Y normal map. Lower left is grayscale perceptual roughness, white rough. Lower right is the local ambient-occlusion light map, white exposed. Preserve yarn scale, wear and direction. Omit borders, labels, directional shadows, perspective, broad folds, people, seams and graphics.

Inspect every quadrant. Reject wrong material, leaked graphics, obvious repeated blemishes or misplaced channels. For a square atlas use ImageMagick 7 and `node skills/humanoit-clothing/scripts/pack-swatch.mjs /private/input.jpg /private/new.png`. This finds overlapping periods and softens boundaries. It anchors normals to periodic height gradients where generated directions disagree. Output RG encodes tangent slopes about 0.5, B roughness variation about 0.5, A cavity exposure. Check a 3×3 repeat, a flat-lit patch and the actual garment. Rework poor alignment. Preserve the artist's map overrides and the procedural material when the private pack is absent. See [package delivery](packages.md) before installing anything.

## Compare the material on the wearer

1. Put the target beside the dressed editor render at matching scale. Check that the material reads correctly at full length, then inspect the same patch at 1:1. Compare repeat spacing, contrast between ridges and valleys, shadow color and highlight width. A loaded normal map can still leave the chest looking flat. If stitches resolve up close but disappear too early, check scale, filtering and relief at outfit distance.
2. Light the same fixed close-up with diffuse studio light, then a moving or grazing key. For example, use `humanoit_capture_garment_detail` with `{"id":"INSTANCE","version":"V","area":"shoulder","side":"left","angle":"front","lighting":"sweep","size":1024}`. Compare current, left and right grazing light on one camera. For wizard evidence also supply the `wizard` object from `humanoit://wizard`. Inspect shoulders, bends, cut edges, stitching, hardware and worn areas. Verify maps are sampled. Switch detail off and on at the same exposure to diagnose its contribution. Judge the result against the target. A convincing improvement over the plain shader can still be the wrong fabric.
3. Rotate the model, relax the pose and inspect full length and 1:1 detail. Reject plastic-looking cloth, uniform gloss, oversized grain, sliding texture, baked highlights, tile boundaries, mirrored wear, repeating creases, shimmer, moiré and unnaturally sharp contact shadows. Check the standard scene again. Make a specific correction for each visible problem and repeat.
4. Apply the [visual acceptance criteria](../SKILL.md#who-can-accept-the-work) to the final material in every affected look. Identify which maps were active. If a private pack changes the appearance, review the included version separately before claiming the same quality for it. Keep private proof separate from cleared library thumbnails and verify exported appearance separately if requested. Portable GLB materials approximate the textile. Compare grazing sheen, dye variation and fuzz separately.
