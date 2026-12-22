# Fit a body to reference photos

Open **References** on an editable MetaHuman body. Add front, side and back photos of the same pose. Use the side view to check depth. Check the floor, scale and lens on each photo first. A camera you have set stays fixed during fitting. For best results keep the arms clear of the torso and use the same camera height across views.

1. Under **Body → Params**, pin measurements you want to keep. Auto Align can refine measurements labelled **Auto** on the next run. Moving one of those sliders makes it a manual pin. Older projects keep every saved measurement target as a pin because the file does not identify its source. **Clear pins** releases manual targets.
2. Enable **Apply Humanoit sculpt** under **Body → Sculpt** for the full contour pass. **Body profile** separates waist position, lumbar arch, upper thigh position, the seat transition, shoulder position and attachment, and the nape. A pinned measurement constrains the underlying Creator body. Sculpt can still change the visible contour and the final tape reading.
3. Choose **Body + pose** and click **Auto Align**. The fitter checks all usable body views even when a single photo fills the viewport. Choose **Body only** to keep the current pose. Use **Outline** on its own to inspect the current registration without fitting.
4. Read **Fit details** before refining. Each percentage measures the overlap of projected body and photo masks divided by their union. Green dots are within 4 mm at model scale. Red dots fall outside the photo, blue dots inside. Grey dots lack a reliable edge. The millimetres describe projected gaps. Clothing, cropped limbs and camera differences limit their accuracy.
5. Click a colored dot for the controls that affect that region, or drag along the comparison line for a proposed change. The white dots preview the new contour. Adjust the sliders to see the effect in every view. Values show changes from the current body. **Apply** creates one undo step. **Discard** leaves the project unchanged. A loss of more than 0.2 percentage points in any checked view or broken foot support blocks the preview from being applied.

Check the shoulders from above and inspect seated or deeply bent poses before rigging. A hand pointing into the camera can obscure the neck. Use **Body → Sculpt → Landmark offsets → Palm thickness** with an unoccluded reference when judging hand depth.

## Fitting a standing character drawing

Open **References** on an editable MetaHuman character. Choose **Drawings** in the **Reference type** menu next to **Auto Align**. Changing the viewport renderer leaves that choice and the Side gesture intact. Older projects with a calibrated view or a fitted Side gesture open as drawings. The additional proportions and local contours change the rest mesh after the underlying Creator measurements, even with **Apply Humanoit sculpt** off. Proportions also move joint centres. Creator targets stay pinned, but the final dimensions can change.

1. Add full-length drawings on plain light backgrounds. Leave margins around the figure. Use a left-facing profile and a straight front or back view with visible space between the arms and waist.
2. To include an illustrated head in the preview and the outline measurements, choose **Full**, set **Viewport settings → Advanced → Fill render pipeline** to **Anime** and enable **Anime face rig**. This is an authored face that follows the fitted head scale and head joint. The fitter does not infer a new identity from the drawings. Use **Face → Expression** to edit gaze, lids, brows, smile, purse and jaw.
3. In **References**, choose **Body + pose** and click **Auto Align**. The fitter estimates one standing body and stance across the views. **Body only** keeps the joint angles and gestures, so start with a similar stance. The drawing solver measures horizontal sections, refines the projected outlines and checks foot support and folded rest triangles. Hand and foot passes use smaller regions so a better torso cannot hide a worse hand.
4. The **Calibrate drawing views** button next to **Drawings** allows the fitter to register a sheet and estimate separate Side and Back cameras. A little pitch or perspective can explain a second foot or a hidden toe. These are estimates. Turn calibration off to hold the current framing. An existing manually adjusted camera is preserved. Use default orthographic views when making the initial measurements.
5. For a standing character with a different arm position in profile, use **Side arm pose** or **Shared pose** on the Side image to compare. The alternate arm and finger rotations belong to that reference alone. The shared pose remains in the main viewport and exports. When posing, animating or using fitted garments the editor shows the shared pose.
6. Check **Fit details**. The percentages measure projected foreground intersection divided by union. Compare whole views, body regions, hands and fingers separately. A dash means that region could not be measured reliably. Two dimensions cannot specify hidden depth, finger contacts, individual toe lines or the exact back curvature behind the arm. Inspect the intermediate angles and new poses too.
7. Refine **Body → Params → Proportions** or **Local contours**. Under **Back & shoulders**, the controls shape the spine, shoulder blades, lower ribs and lumbar curve. Automatic depth estimates use cross sections of the mesh, constrained by visible silhouettes. **Reset section** clears the selected group. **Reset proportions** clears proportions and local contours. Use **Undo** to revert a whole fit, including its pose and calibration.

## Preview settings

The buttons below the viewport choose **Full**, **Clay**, **Wireframe** or **Rig**. Full remembers the selected renderer when you switch to a diagnostic view. The sliders icon opens settings for the current view.

To change the renderer, select **Full** and open the viewport gear. Under **Advanced**, choose **Fill render pipeline** and click **Settings** beside it. Adjustments preview immediately. **Apply** creates one undo step. **Cancel** or Escape discards the draft. The same picker is available under **Settings → Viewport → Advanced**, where changes wait for the outer **Save**. Save the project to keep these settings in its file.

- **Realistic** uses the authored studio materials, strand detail and Creator portrait. Adjust exposure and the gains for the scene lights.
- **Anime** lights the body, wardrobe, accessories and hair with a common key and counterlight. Adjust shadow bands, face and back shading, highlights and line weight. **Fabric texture** controls the contribution of physical weave and wear. At zero, printed color, lace coverage, seams and metal trim remain visible. Hair Studio presents locks built from the fitted groom. The editing guides, original hair and simulation stay available.
- **Clay**, **Wireframe** and **Rig** inspect the underlying Creator geometry and skeleton. Each has its own settings.

The illustrated portrait, lock meshes and lighting belong to the viewport and image captures. With **Anime face rig** enabled, eyewear follows the illustrated bridge and ears. Turn the rig off to compare both fills on the same Creator head. Native GLB and OBJ exports use the underlying Creator head and source materials. Body shape controls work in every view.

Hair Studio draws the fitted groom as tapered volumes. Edits to the dye and roots feed both fills. The illustrated volumes follow groups of strands during playback. Check collars and tight poses for intersections when a group spreads or twists. Switch to Realistic to inspect individual fibers.

The common garment fitter checks deeply embedded folds against both sides of the skin. It distributes the correction over the surrounding fabric and rechecks the surface. The result applies in either fill. Verify the waistband, seams and hem in the intended pose.

### Checking Anime shading

1. Orbit above the brow and below the chin with the light fixed. The contour should stay on the skull and ear silhouettes. Leave **Inner lines** unchanged and reduce **Line weight** to identify stray contour strokes. A surface nearly parallel to the view may be inside the face, such as the bridge of the nose.
2. Hold the camera still and sweep **Light direction** left and right. The broad cheek and shoulder shadows should move. Local hollows retain a smaller contact shadow. **Face shading** requires the illustrated rig. The face mask ends at the temples so the rear skull receives the studio light.
3. Open the jaw and rotate the head. The throat shadow follows the jaw across the join. Check a three-quarter rear view in both Anime and Clay to distinguish the shoulder-blade shape from the shader. **Back shading** adjusts lighting. **Local contours → Back & shoulders** changes geometry. In extreme bends the illustrated head may shift several centimetres to preserve neck clearance.
4. Check the same outfit in both fills at a fixed angle. A printed motif and translucent cutouts should stay in place. In Anime, compare **Fabric texture** at zero and full strength. Rotate around the hair part and inspect the tips over the collar. Return to Realistic to inspect the individual strands.

The [MeshBites shader walkthrough](https://www.youtube.com/watch?v=mmLk_pSW71c) covers [dark palettes](https://www.youtube.com/watch?v=mmLk_pSW71c&t=1023s), [lighting masks](https://www.youtube.com/watch?v=mmLk_pSW71c&t=1618s), [moving shadows](https://www.youtube.com/watch?v=mmLk_pSW71c&t=1703s) and [face shading](https://www.youtube.com/watch?v=mmLk_pSW71c&t=2077s). Humanoit uses a procedural portrait and projected contours in its WebGL renderer.

### Adding a pipeline

Register a stable ID, label, fields, defaults and preview hook in `fillPipelines` in [preview-pipelines.js](../src/studio/preview-pipelines.js). `previewModes` holds the independent Full and diagnostic controls. Existing projects store Full as `shade: "studio"` and the renderer as `renderStyle`. The same field definitions drive dialogs, validation, reset and per-project values.

For a custom surface pass, provide `createPass` with `prepare`, `restore` and `dispose`. [The stage](../src/studio/preview-materials.js) runs one pass for both figures at draw time, after any garment or hair changes. [Material variants](../src/studio/material-variants.js) cache stage-local programs, borrow maps and uniforms, and restore all original material references. The shared fabric shader exposes optional `surfaceInputs` for pigment, roughness, contact and diagnostic visibility. A new wardrobe item using that shader participates automatically. Standard and physical materials without these inputs use their regular base color, maps and opacity. A custom shader that writes its own output needs its own integration.

Run `HUMANOIT_URL=http://127.0.0.1:5848/ node scripts/qa/wardrobe-pipeline.mjs` against a local development server to compile the library programs and check synthetic swatches. Use the server's actual port.
