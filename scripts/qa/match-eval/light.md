# Post-match light study

Run from the repository root in an isolated Vite session on 127.0.0.1:5899. Use the supplied public JPG cache and CHROME. The runner accepts no extra manifest, overrides or alternate source directory.

    node scripts/qa/match-eval/light-run.mjs OUT pilot
    node scripts/qa/match-eval/light-run.mjs OUT A
    node scripts/qa/match-eval/light-run.mjs OUT B
    node scripts/qa/match-eval/light-summary.mjs OUT

Repeat the same commands after a timeout. The output root is shared across arms. An atomic hard link publishes each complete result. A concurrent writer, invalid row or changed commit or source fails closed. Temporary files left by a hard timeout are ignored. Each new photo gets an independent context with a GPU check and at most three editor-load attempts. Scoring never triggers another fit.

The pilot records the ordinary drop's final digests. The two study passes repeat that drop before any trial. A studio cell uses the existing direct render and depth masks. Display uses the same camera and stage with no target bound, through the editor's quality pipeline in still mode. Check processing and pipeline in each record. A default profile with no grading may legitimately give almost identical cells. The probe excludes CSS backdrop, browser colour management, monitor calibration and interactive temporal effects.

The baseline shown detection fixes the four site locations. Sample a radius of 0.10 outer-eye spans using normalized offsets in the photo and render. Exclude non-skin, any hair opacity and duplicate pixels per disc. Require both cheeks, at least three supported sites and nose support. Each site reports median Lab coordinates. Bias is render minus source. Gradient is the absolute difference between signed viewer-left minus viewer-right cheek contrasts. Chroma-plane error is Euclidean distance in a*,b*. Nose clipping counts any channel reaching 250 on a central disc around landmark 1. This is a proxy for clipping, not a specular decomposition.

The bounded subset of the wizard search uses current and Softbox rigs at five relative rotations. Rank direction, fill power and elevation by gradient error plus mean absolute deviation of site lightness residuals about their mean. The studio rig rotates key and fill together. Softbox actually changes shadow radius but also changes rig intensities, angle and colour. Do not attribute its gain to softness alone. Rank EV candidates and the final choice by mean absolute site error plus half gradient error. Keep exposure-only on ties. Search the even offsets, score odd. These samples are spatially correlated; independent confirmation remains essential.

In verdict output, repeatDrift lists independent fit differences. pilotDrift lists a control unmatched by either study. A within-page digest change is a hard veto. Conditions with missing site coverage are inconclusive. Factor shifts are absolute paired bias changes, signed values are second minus first. Positive paired gains indicate improvement over exposure alone.
