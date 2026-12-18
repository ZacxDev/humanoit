# Photo match: generalisation audit (fork/main 3d12dc7)

The viewport photo match was developed against one private photo plus Mona Lisa and David. This
audit measures it on a public evaluation set and checks every hand-chosen constant for overfit.
No operator-photo numbers appear here.

## How it was measured
- **Set.** `tests/app/fixtures/match-eval-manifest.json` has 41 rows over 33 Wikimedia Commons photos
  (public domain, CC0, CC BY, CC BY-SA), with attribution and visual labels. They cover:
  - ages from toddler to 94, both sexes, Black, white, East, South and Southeast Asian, and Latina subjects;
  - black, brown, blonde, red, grey and white hair; bald, curly, tied, fringe;
  - beards, glasses, a headscarf, a turban, a balaclava and a cap with sunglasses;
  - neutral, smiling and laughing expressions;
  - face, upper-body, full-body, back and profile framings, plus two non-humans.
- **Harness.** `scripts/qa/match-eval/run.mjs` runs the real `matchImage` headless and renders the
  committed character from the photo's camera, the way `frontProbe` does. It then runs the same MediaPipe
  detectors on the render and scores the difference (`measures.js`).
- **Determinism.** Two full runs of the same code agree bit for bit. Toasts, steps and region match on all
  42 rows, and the run-to-run spread is **0** on every scalar measure. The noise floor is therefore 0, and
  any change a sweep causes is caused by the sweep.
- **Sweeps.** Pure gates were swept offline from the saved detections (`offline.mjs`). Render-dependent
  constants were swept through `run.mjs --overrides` on a relevant 5–8 image subset, and widened to all 22 face rows wherever a subset suggested a retune. Every override must
  match exactly once; one sweep row whose editor failed to load was reported as an error, not counted.

## Baseline (medians of |render − photo| over rows with a reliable photo target)
| measure | n | median | worst 3 |
|---|---|---|---|
| face width / height / jaw width (% of eye span) | 19–20 | 3.8 / 2.8 / 3.6 | khanna 10.5, laughboy 10.3, gambian 10.0 (width) |
| nose length / width | 22 | 2.5 / 2.8 | **gambian +34.7** (length); redhead 10.3 (width) |
| mouth width | 20 | 2.5 | duddridge 10.4, biden −10.2, jemison 7.7 |
| eye opening | 20 | 8.0 | **gambian +28.4**, redhead −15.1, obama −14.9 |
| head yaw / roll (°) | 23 | 1.2 / 0.6 | teenboy 5.2 (yaw); curlysenior −9.6 (roll: 39° photo, clamped at HEAD_LIMIT 30) |
| skin ΔE / ΔL (Lab, sclera-balanced photo) | 20 | 6.4 / 4.8 | obama −12.2, venezuelan94 −12.1, chawla −10.4 (ΔL) |
| hair ΔE / ΔL | 20 | 11.0 / 10.1 | curlysenior 39, duddridge 33, redhead 33 |
| region class | 41 | 34/41 correct | profiles 0/2, back 1/2, chawla (head-and-chest) → skip, blondefull → Side |
| hair length (photo measure / picked style) | 18 | 12/18, 11/18 | chin-length cuts read short (3); long read medium (2) |
| freckles | 22 | 14/22 correct | 8 false positives (see freckles) |

## Failure modes that generalise worst (measured)
1. **Freckles on older or stubbled skin.** Eight of the 13 faces large enough to score have no freckles
   but score above `FRECKLED=8`: khanna 31.3, yellowscarf 26.1, hirono 22.2, biden 15.8, teenboy 14.0,
   andykim 12.9, duddridge 10.5, venezuelan94 8.7. The only freckled face, redhead, scores 24.8, so **no
   threshold separates them**: wrinkles, age spots and stubble read as spots. Separately, `MIN_PUPILS=120`
   rejects 9 of 23 face crops as "too small".
2. **Hair colour.** It is written on only 7 of 22 faces (`MAX_SPREAD=60`), and **2 of those 7 are skin,
   not hair**. biden's sample is ΔE 4.7 from his skin and 16.3 from his white hair; gambian's, under a
   headscarf, is ΔE 4.6 from her skin. A bald, thinning or covered head gives a uniform band, and a
   uniform band is what the gate accepts. When the colour is skipped, the default dark hair stays
   (redhead ΔE 33; curlysenior, grey-blonde, ΔE 39). The hair segmentation mask the pipeline already
   computes matches the hair far better (teenboy ΔE 1.2, sotomayor 3.6).
3. **Region classes outside face, upper and full.**
   - Both profiles fail: no face and no pose detected.
   - The back view of a seated woman is called "ambiguous" (the pose gives a front-view shoulder order and there is no face).
   - A head-and-chest official portrait (chawla, face 0.199 of image height) gets **nothing at all**: it is not
     a close-up and has no torso.
   - Close-up versus upper body flips on face heights 0.239/0.248/0.251 (watkins/blondegirl/chari).
4. **Mouth width.** The `mouthWidth` slider sits at the +20 bound on **17 of 22** faces. Widening the range
   makes the detector-measured mouth worse (see MOUTH_RANGE below). That fits a mismatch between the
   rig-vertex ratio the fit targets and what the detector reads, though the mismatch itself was not measured
   directly.
5. **Hair length.** Chin-length cuts (hirono, teenboy, sotomayor: lowest hair 0.09–0.12 face heights
   *above* the chin) read short. Voluminous long hair (redhead) is clipped by the ±1.5 face-width box.
6. **Dark skin: no dark-specific failure on fork/main.**
   - Across 22 rendered faces with a reliable skin target, median |ΔL| is 5.0 for photo L<66 (n=10) and 5.3
     for L≥66 (n=12). The general bias is *dark*: signed median ΔL −4.8, with 15 of 22 negative.
   - gambian commits skin `#e7bbaa → #4e4e42`, and the render's skin L is within 0.1 of the photo's. The
     residual is hue: the base settles at R≈G (a* −0.06 against the photo's 2.07; Δh 17°).
   - Hue errors over 15° (gambian 16.9, venezuelan94 31.8, hirono 17.7, redhead 18.1) are mostly on
     low-chroma skin (photo chroma < 8, except redhead at 12.5), whatever the lightness.
   - The appearance fit also turns gambian's brown eyes grey (`eyeColor #845229 → #676b68`).
   - A render that shows her pale with brown eyes shows the **pre-match look** (`skin #e7bbaa`,
     `eyeColor #845229` are the defaults before the match), not the result.
   - Traced: no clamp or limit is involved. Her sclera white balance is ×0.98/1.01/1.01, nowhere near
     `GAIN_LIMIT` [.75,1.33]. `estimate()` seeds the base from the photo's chin/jaw, and `refineSkin` moves
     the hex by up to ±48 per channel per pass with no darkness floor; the loop converges on chin/jaw RGB. Why the
     hue lands at R≈G is **not established**. One hypothesis, not measured here: the loop matches chin and jaw
     only, while this eval also samples cheeks and forehead.
7. **Elderly eyes and noses.** gambian has eye opening +28% and nose length +35%. venezuelan94 has
   chin height −15% and skin Δh 32°.

## Constant audit
Origins are from `git log -S`/blame and commit messages. "Op" means the commit says it was tuned on, or
could only have been exercised by, the operator photo. Sensitivity is measured on this set; "not
measured" means this eval has no metric for it.

| constant | value | file | origin | op | sensitivity (this set) | verdict |
|---|---|---|---|---|---|---|
| VISIBLE | .5 | classify.js:7 | 0fdc467 | no | .3–.7: 0 of 41 rows change | OK |
| APPLY | .6 | classify.js:8 | 0fdc467 | no | ≤.5: chawla skip→upper; ≥.7: curlysenior full→upper | OK (one row either side) |
| CLOSE_UP | .25 | classify.js:10 | 0fdc467 | unknown | best value (34/41). .22: obama, watkins, blondegirl → face (−1 net). .28: harris, khanna → **skip** | FRAGILE: two-sided cliff (rows at .239/.248/.251), and below it a head-and-chest photo gets nothing |
| FRONT_YAW | 20° | classify.js:11 | 0fdc467 / 4e88a0b | no | 15–30: 0 flips; 10: 4 flips | OK (few close-ups at 20–35°; balaclava at −20.1° is the only boundary case) |
| PROFILE_YAW | 55° | classify.js:12 | 0fdc467 | no | 45: david full→profile; 65: none | OK (no real profile is detected at all) |
| SIDE_WIDTH | .35 | classify.js:13 | 0fdc467 | no | blondefull at .334 is called Side; .25 fixes it, no losses | FRAGILE (cliff; no true side-view photo to check a lower value) |
| FRONT_NOSE | .6 | classify.js:14 | 0fdc467 | no | .4–.8: 0 flips | OK |
| torso 3-of-4 | 3 | classify.js:120 | 0fdc467 | yes | 2 or 4: 0 flips | OK |
| upper-body / back rule | — | classify.js:96–112 | ad949c3 / 4e88a0b | yes | ponytail back view → ambiguous → skip | FRAGILE (works only when the pose gets the shoulder order right) |
| HEAD_DEADBAND | 2° | plan.js:31 | 6b5b3de | likely | 0 (17 rows): roll median 0.89→0.14°, yaw 0.91→0.71°, face width 5.79→3.84%, but eye opening 5.96→8.39% and mouth width 3.73→4.37% worse; 15 of 17 rows move on every measure | FRAGILE: a sub-2° head-pose change re-runs the shape fit to a different optimum (several % per row either way); a trade-off, not a retune |
| HEAD_LIMIT | 30° | plan.js:31 | 6b5b3de | unknown | curlysenior (39° roll) clamped: roll error −9.6°; 45 changes only her row | OK (n=1 hits it; rig plausibility past 30° not measured) |
| NOISE | .1 | expression.js:9 | ad949c3 | unknown | not measured | — |
| SMILE_SQUINT | .5 | expression.js:10 | 2e6b309 | likely | 0: eye opening median 9.64→13.35% (obama −14.9→−53.2); 1: 9.64→12.44% (6 rows) | OK (.5 beats both ends) |
| MOUTH_LIMIT | .4 | expression.js:11 | ad949c3 | likely | not measured | — |
| MOUTH_RANGE | 20 | mouth.js:8 | 2e6b309 | likely | at the bound on 17/22. 40: slider at +40 on 7/8, detector mouth width **worse** (median 4.37→6.05%). 10, all 22 face rows: mouth width 2.08→1.87% but eye opening 7.08→8.77% and nose length 2.51→3.51% worse (on an 8-row subset 10 looked better on both: it did not generalise). 0 (fit off): worse on most measures | FRAGILE: the rig-vertex ratio the fit targets disagrees with the detector, and the bound is what limits the damage |
| SMILE_SCALES | [1,.75,.5,.25] | eye-open.js:31 | 2e6b309 | yes | adding scale 0: identical outputs on 8/8 (never chosen) | OK |
| SCALE_GAIN | .02 | eye-open.js:31 | 2e6b309 | likely | 0: identical outputs on 6/6 | OK |
| GLOSS_PER_LUMA / GLOSS_MIN | 1.2 / 8 | hair-pigment.js:8 | 4d015e0 | yes | off (cap 1e9) on the 5 rows with a written colour: hair ΔE/ΔL identical to 0.01. The built-in cuts carry gloss 45, so the cap binds only on near-black samples (sotomayor 35, jemison 44) | UNTESTED: the eval cannot see the cap; dark hair still renders 9–15 L lighter than the photo (jemison +14.7, sotomayor +9.0), whatever the cause |
| MAX_SPREAD | 60 | hair.js:17 | ad949c3 | yes | writes 5/7/12/15/20 of 22 at 45/60/75/90/120; 2 of the 7 written at 60 are skin. 90 (render, the 7 rows it newly writes): hair ΔE median 11.1→16.5; light hair better (redhead 33.2→10.1, obama-face 30.4→18.0, curlysenior 39.3→29.6), dark hair worse (harris 9.6→26.2, hirono 6.9→16.5) | FRAGILE: spread measures uniformity, not hair |
| HAIR_MIN_AREA | .25 | hair.js:69 | f6b913a | unknown | biden .262, andykim .252, laughboy .263 sit within .015 above it, and obama .245 just below; .1 adds 2 correct "short" calls on bald or thinning heads (horsford .213, duddridge .192), .5 drops 10 | FRAGILE (cliff) |
| FRINGE | .45 | hair.js:70 | f6b913a | likely | photo side .3–.65: 0 flips; strand side not measured | OK (photo side) |
| short cutoff | .1 | hair.js:111/123 | f6b913a | unknown | .05–.2: ≤1 flip; misses are chin-length cuts that end *above* the chin | OK |
| long cutoff without shoulders | 1 | hair.js:112 | f6b913a | unknown | .6–1.2: 0 flips | OK |
| head box | ±1.5 face widths | hair.js:90 | f6b913a | no | 2–3: redhead medium→long (+1), no losses | OK (n=1; not a retune) |
| shoulder confidence | .5 | hair.js:108 | f6b913a | no | .3/.8: 0 flips | OK |
| EYE_AT/BROW_AT/BROW_SPAN/SHOULDER_BELOW | .677/.848/.696/.35 | hair.js:138 | cee0d5e | yes (n=2) | not measured (needs strand data of every pack) | — |
| BROW_HIDDEN | .35 | hair.js:216 | 7a29008 | yes | .25–.3: 0 flips; .2: +hirono (.226); ≥.4: −balaclava | OK on this set |
| SCLERA / GAIN_LIMIT | [1,.97,.94] / [.75,1.33] | skin.js:12–13 | 6230a92 | no | clamp hit by 1/28 (yellowscarf, lit by her yellow scarf) | OK |
| MIN_SCLERA | 30 | skin.js:14 | 6230a92 | no | every face had ≥ 30 samples | OK |
| PHOTO_SUN | 0 | skin-tone.js:15 | 5c782ca | yes | 35 (the old value): skin ΔE worse on 6 of 7 scored rows (chawla-face improves), median 8.9→10.1 | OK (generalises) |
| chin/jaw mix | .65 | skin-tone.js:20 | pre-existing | no | not measured | — |
| FRECKLED | 8 | freckles.js:30 | 10efb53 | unknown | 4–20: never TP without ≥ 2 FP; at 8: 1 TP, 8 FP of 13 | FRAGILE (detector, not threshold) |
| MIN_PUPILS / CANON | 120 px | freckles.js:15–16 | 10efb53 | no | 9/23 face crops "too small" | OK (conservative; no false skip of a freckled face here) |
| SHARP | .24 | freckles.js:35 | 10efb53 | no | every face scored .27–.32, so the gate never fires | OK (inactive on this set) |
| arm-fit priors, bounds and seeds (SWING_PRIOR, photoArmRanges, REST, handDepth, armSeeds, HAND_MIN) | — | controls.js, features.js | b9ab926, 5f72b4e, e43055d | yes | not measured: this eval has no arm or hand metric | — (most likely overfit by origin; needs an arm metric) |
| 15° yaw/pitch gate (smile, iris) | 15° | fit-iris.js:43,63 | inherited | no | not measured | — |

**Perturbation floor.** Two runs of the same code agree exactly, but any edit that touches the face
chain moves almost every shape measure on almost every row. HEAD_DEADBAND 0 moved 15 of 17 rows;
MOUTH_RANGE 10 moved 17–20 of 22 rows on face width, jaw, nose and eye opening. Each median shifts by
roughly 1–2.5 points in either direction. Shape-median differences smaller than that are not evidence that
a change helps. This applies to any fit compared on this set, the nose fit included.

**RETUNE: none.** No constant met the bar of a different value that improves the medians with no
regression and evidence from more than one image. The two single-image improvements (head box 2,
HEAD_LIMIT 45) and SIDE_WIDTH .25 (one image, no side-view negatives) are recorded and left unchanged.

## Follow-up: region classes and mouth width (feat/match-region-gen)
Acceptance criteria were written before the runs. Public rows only; noise floor 0 (two runs of one code agree).

**Region classes.** Scored as a set (`regionSet`/`regionOk` in measures.js): the body class the plan fits
plus `face` when the face fits run; the single label is still reported. 23 Commons rows were added where
classes were thin (9 profiles, 5 back views, 9 close-ups turned 15–44°). On the same detections:
fork/main 52/64 (set) and 51/64 (single label); branch 57/64. No row fork/main got right is wrong.
- `CLOSE_UP` is gone: the face fits run when the face detector resolved the face on the whole photo (not
  only on the pose-head crop), with `MIN_FACE_PX` 128 beside a body. Fixes blondegirl and chawla; the
  .239/.248/.251 cliff no longer exists. Upper-body rows now also get the face fits: on 6–8 reliable
  wide/cropped pairs of the same face, the wide frame's median |error| is within 0.7 pt of the crop's
  except face height (6.1 vs 3.1) and nose width (4.5 vs 2.6); better on jaw (3.7 vs 6.6) and hair.
- Side needs narrow shoulders and no contradicting face (blondefull: Front). A missing face where the pose
  sees the head reads front-ordered shoulders as Back (ponytail).
- Still wrong: profile1/2, nazarbayev, johnstonside, vestback (no face and no usable pose; now skipped with
  a reason naming side-on/turned-away heads), capback (a face found on the back of a cap vetoes Back),
  burnettside (side view the pose reads with wide shoulders: now Back, was skipped).
- Low-confidence face detection on profiles is not usable: at confidence 0.1 profile2 is found but with a
  matrix yaw of −45° (true ≈ 80°), and crops of the ponytail back view yield frontal faces at ~0°.

**Mouth width.** Two causes, measured with render probes: the rig vertices (6135/3896) sit 1–7 px medial
of where the detector puts the corners on a render of that mesh (vertex ratio 0.013–0.05 low), and the
matched look moves the detected corners by ±2.5 %. The width is now fitted after the appearance step on
the detector's read of a render. MOUTH_RANGE 40 (pre-registered against 20). On the 23 old face rows:
mouth width median 2.49 → 0.90 % (15 better, 5 worse), slider at the bound 19 → 6 of 23 (20: 1.42 %,
14 of 23). Every other median within the stated tolerance (largest: nose length 2.48 → 3.28).
Re-run after rebasing onto 779aa2e (PR #9, hair colour and freckles): mouth width 0.96 %, 6 of 23 at the
bound; other medians again within tolerance (largest: nose width 2.75 → 3.42, nose length 2.48 → 3.25).

**frontProbe's first frame was stale**: it showed the viewport's figure, not the probed model, so the
smile-scale fit compared against a wrong baseline and the iris fit started from a wrong "before". Fixed
by drawing the first model twice; alone it changes 3 smile-scale choices and moves eye opening
7.97 → 7.33, nose length 2.48 → 3.54 (within the perturbation floor above).

## Follow-up: side-on and turned-away heads (feat/match-views)
Criteria were written before any branch run. Public rows only. Same harness both sides (fork/main's
code served with this branch's `scripts/qa/match-eval`); 48 rows run on each side: every back,
profile, upper, full and skip row plus 6 face rows. On the other 39 face rows, fork/main's and the
branch's classify + plan were compared offline on the saved detections and give the same plan.

**What the detectors see** (probed directly on the images):
- Pose: vestback, johnstonside, profile1 and profile2 get no pose from pose_landmarker_full or
  _heavy at the shipped thresholds or at .1/.1 (only zero-visibility ghosts), nor on a crop around
  the person. Not recoverable with MediaPipe pose.
- The selfie multiclass segmenter (new package `segment`) labels hair and face skin on those heads.
  The head (largest hair + face-skin component) shows face skin on one side on a side-on head,
  and almost none from behind. No-face rows: back views 0–0.19 face skin, side-on heads 0.395–0.877.
- capback's face came from the pose-head crop and holds 0.000 face skin in its oval; every real face
  the pipeline detected on the set holds ≥ 0.524 (balaclava).

**Region classes** (set scoring, 48 rows): fork/main 39/48, branch 44/48; no row fork/main got
right is wrong. Fixed: profile1, profile2, nazarbayev, hatprofile (side-on, read from the segmenter),
capback (cap face rejected → Back).

**New fits on back and profile rows** (hair colour and a cut; the face is not fitted):
- Hair colour, render from the view camera read with the same segmenter as the photo, against the
  same render with the pre-match colour: median ΔE 7.9 vs 12.6 over the 14 rows with a new colour
  (12 better, 2 worse: back, officeman — dark hair already near the default near-black).
- Hair length class (labels by eye): the picked cut matches on 14 of 18 labelled rows with a new
  hair step, against 0 for doing nothing (no hair) and 11 for always "short".
- Body and face steps are unchanged on every back/profile row (capback gains its Back body fit).

**Still wrong, with the reason:**
- vestback, johnstonside: no pose at any setting and no head in the segmentation (white hair over a
  dark vest is not labelled; a full-length B&W figure's head is ~6 segmenter pixels).
- burnettside, soldierside: the pose reads a side-on body with wide shoulders as Back; their heads
  are below `MIN_HEAD_AREA`. soldierside's body fit then fails on both sides ("Could not register").
- Inside the "short" class the reach tie-break picks Bob Straight when the hair reaches the nape,
  which sits near chin level from behind; a shaved scalp (policeback) reads as hair to the segmenter.
- A cap or headset is labelled hair (profile1, sailorprofile): those rows carry `headwear` and are
  excluded from the colour medians.
