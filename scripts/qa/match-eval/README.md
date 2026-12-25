# match-eval: skin drift gate

`run.mjs` runs the photo-match evaluation and writes one `<key>.json` per manifest row into a run
directory (see its header), plus `meta.json`: the label, HEAD sha, the files that were dirty in the
tree, and any `--overrides`. `gate.mjs` checks such a run against each face's skin bar.

## Renderer: GPU (default) or SwiftShader (`--software`)
`run.mjs` renders on the host GPU by default: `--enable-gpu --ignore-gpu-blocklist --use-angle=gl`,
~60–80 ms a render on an RTX 5080, so a full 33-row run takes ~15–20 min rather than hours.
- **OpenGL is pinned.** The same card through ANGLE/Vulkan fits different sliders. Use `gl`, not
  `gl-egl`: on a hybrid host `gl-egl` picked the integrated GPU.
- `--software` renders with SwiftShader instead (~5 s a render). It is the only switch, and there is no
  environment variable, so a run's renderer mode is always on its command line. SwiftShader is the only
  byte-deterministic mode.

- Every run writes `mode` and the page's `UNMASKED_RENDERER_WEBGL` string to `meta.json` as `renderer`,
  and each row's own editor context string to `<key>.json`. `chromium` (the browser version) and
  `gpuDriver` (the NVIDIA driver, from `nvidia-smi`, or null) are recorded for information. They are
  not gated.
- In GPU mode the run **fails with exit 3 and writes no report**, printing a hint to re-run with
  `--software`, in any of these cases:
  - the renderer is a software rasteriser (SwiftShader, llvmpipe, softpipe, lavapipe);
  - the renderer is unreadable;
  - the renderer changes between rows;
  - the renderer probe takes more than 30 s.

  `meta.json` then carries `rendererError`. There is no silent fallback.
- **Fitted sliders and scores depend on the renderer**, so runs on different renderers are not
  comparable. With the same code:
  - obama-face's fitted wingFlare was −9 on GPU/OpenGL, +30 on GPU/Vulkan and −25 on SwiftShader.
  - Per-face skinRaw.dE moved from −0.94 to +0.65 between SwiftShader and GPU (2026-12-21, at 2dc3ced).
- `report.mjs <run> <second run>` and `compare.mjs` refuse (exit 2) when the two `meta.json` renderer
  strings differ, including when only one run has a string. Pass `--allow-renderer-mismatch` to compare
  anyway; a WARNING line is printed. Two runs that both predate the field still compare as before.
- **`gate.mjs` refuses (exit 2) a run whose renderer differs from the bar file's `renderer`**, or that
  has no recorded renderer. There is no override. Run the eval on the bars' renderer, or re-baseline the
  bars (see "Renderer re-baseline").
- **GPU renders are not byte-identical run to run:** 2–12 pixels per image differ by 1–2 levels.
  Comparing two full 33-row runs at 9d7450b, these were identical on every row:
  - skinRaw.dE (the gate's value),
  - the fitted nose sliders,
  - the hair result.

  Landmark-based measures moved on a few rows, by up to 0.03 (redelf upperLip by 0.25), and no median
  moved. Compare scores, not PNG bytes.

## Pose sweeps (`--pose-only`)
`run.mjs --pose-only` skips the face-scope fits (face shape, appearance, mouth, nose, hairstyle and
hair draft), so a body-row sweep takes minutes instead of hours. The report's Pose section is the
measure (`pose.js`).
- No later step writes a limb angle, but on close-up rows the render the pose detector reads still
  differs (face, look, hair), so pose-only and full runs are not comparable.
- Every run writes `poseOnly` (true or false) to `meta.json`. A run made before the field existed reads
  as a full run, even if it was made with `--pose-only`.
- **Compare runs only in the same mode and on the same renderer.** `report.mjs <run> <second run>` and
  `compare.mjs` refuse (exit 2) a pose-only run beside a full one, as they refuse two renderers. Pass
  `--allow-mode-mismatch` to compare anyway (e.g. an old pose-only run with a new one); a WARNING line is
  printed.
- A row whose pose render never settled (five draws, no two read-backs equal) is marked `(unstable)` in
  the per-row table and left out of the pose medians and of `compare.mjs`'s pose groups. The report
  states how many there were.

## Why
PRs #9–#21 lowered the median judged skin error (skinRaw.dE) from 11.8 to 3.2, but 7 faces got
worse past tol, mostly in PR #18 (watkins also in #17). laughboy also drifted (6.48 → 6.94, +0.46).
That is under tol, so its bar stayed at 6.48 and it has 0.04 of headroom left. Each PR was gated on
"no judged face worse than this PR's base", so a face could get a little worse in each PR and every PR
still passed. Score noise is zero (skinRaw.dE was identical on 176/176 row pairs across same-code
SwiftShader reruns, and on 33/33 faces across two same-code GPU runs), so a fixed bar with a small
tolerance doesn't flake.

## Files
- `tests/app/fixtures/match-eval-skin-best.json`: per face (judged faces and derivation rows,
  public manifest rows only), `bar`/`sha` is the current bar and the sha it was measured at, and
  `best`/`bestSha` is the lowest value main has measured. `scoring` is `gate.mjs`'s
  `scoringVersion()`, a hash of the source of `lab`, `labDelta`, `skinLab` and `SKIN_SITES` in
  `measures.js`. The gate refuses to run when it doesn't match the code, because bars measured with
  other scoring aren't comparable. After such a change, re-measure every bar on main and write the
  new `scoring`. The hash doesn't cover helpers those functions call, or the render itself.
  `renderer` is the WebGL renderer string the bars were measured on. The gate refuses a run on any
  other renderer. `rebaseline` records the last renderer re-baseline as `{renderer, sha, run, reason}`.
- `tests/app/fixtures/match-eval-skin-accepted.json`: the accepted-regressions record, as
  `{face, from, to, pr, reason, renderer}` entries. It is history and only documents why a bar was
  raised. `renderer` is the renderer the entry was measured on. The gate doesn't read this file.
- `tests/app/match-eval-gate.test.mjs` checks both files.
  - On the committed snapshot: a bar above its best needs an entry, measured on the bar file's
    renderer, with `to` ≥ that bar. Every entry must name a known face, be a raise, and have a reason
    and a renderer.
  - Against the base: no face removed, and no entry deleted or edited. An entry may gain fields, but
    none may change. Then one of two cases:
    - Same renderer: no `best` raised, and every bar raised over the base needs an entry new in this
      change with `to` equal to the new bar.
    - Renderer changed (a re-baseline, see below): a new `rebaseline` record for the new renderer whose
      `sha` is the base commit, and every face with `bar = best` from that one run
      (`sha = bestSha = rebaseline.sha`).
  - An old entry that only gained fields counts as kept, not as new, so it can't explain a raise.
  - The base is `MATCH_EVAL_BASE_REF`, else the merge-base with `fork/main` or `origin/main`. When
    neither exists, the test reports SKIPPED with the reason. That is not a pass.

## Eval procedure (required for every skin/appearance PR)
1. Run the full eval (every row in the bar file; see `/tmp/hd-eval/README.md`) at the PR head, from a
   clean tree with no `--overrides`.
2. Gate it:

       node scripts/qa/match-eval/gate.mjs /tmp/hd-eval/runs/<name> \
         --gate tests/app/fixtures/match-eval-skin-best.json --tol 0.5

   The first line is `run: <label>`, the code the run was made at. `WARNING` lines flag a run with
   `--overrides`, a dirty tree, or no `meta.json` (runs made before `run.mjs` recorded it).
   - Exit 0 = pass.
   - Exit 1 = some face is more than tol above its bar (rounded to 2 decimals), or a bar row is
     missing from the run or has no skinRaw.
   - Exit 2 = usage error, scoring-version mismatch, a run on a different renderer than the bars, or
     a refused `--update`.
   - Run on the default renderer (GPU/OpenGL). A `--software` run is refused against GPU bars.

   Each failure prints `FAIL <face> <bar> → <new> (ref <sha>, +<delta> > tol <tol>)`. A run limited
   with `--only` fails on the rows it skipped, because a missing row counts as a failure, not a skip.
3. **Paste the gate's output into the PR body.** Audits check that it is there, that its `run:` label
   is the PR's head, that there are no WARNING lines, and that it passes.
4. **Before merging, rebase onto current main, re-run the eval and the gate, and paste that output.**
   The gate checks the branch it ran on, not the tree the merge creates. Another skin PR merged in the
   meantime can make the merged result fail.

## When it passes and a face improved: ratchet the bar down
Run the gate with `--update --sha <PR head sha>`. It only writes when the run passes. Every face the
run beats gets the run's value and that sha written into best.json, and `best` moves with it when
the run goes below that too.

`--update` never raises a bar. It refuses when `--sha` isn't the run's sha (from `meta.json`, else
the report title) and when the run used `--overrides` or a dirty tree. Commit the updated best.json
in the PR that made the improvement.

## Renderer re-baseline
When the eval's renderer changes (another ANGLE backend, another default), every bar is re-measured.
`--update` can't do this, because it never raises a bar. Instead:
- Make one clean full run (every bar row, no `--overrides`, clean tree) on the new renderer at the
  commit the change will land on, i.e. the base the test resolves (the merge-base with main).
- Set every face to `bar = best = <that run's skinRaw.dE>` and `sha = bestSha = <its sha>`.
- Set `renderer` to the run's `meta.json` renderer, and write `rebaseline: {renderer, sha, run, reason}`.
- Add `renderer` (the OLD one) to every existing accepted entry. Never change or drop an entry's fields.
- List old → new bar per face in the commit and the PR body.

The test's base diff accepts this only in that shape, and only when:
- `rebaseline` is a new record that differs from the base's;
- `rebaseline.sha` is that base commit.

A renderer flip that reuses an old record, or claims a sha other than the one it lands on, is refused.

The last re-baseline was SwiftShader → GPU/OpenGL at 9d7450b (PR #37). The bars of the faces with
accepted trade-offs were re-measured like every other face. Their entries keep their reasons and
SwiftShader values as history, and each entry gains a `rebaselined` note with its face's GPU bar.

## When it fails
A regression is either fixed or recorded as accepted. Nothing else.
- Fix it, rerun, and gate again.
- Or accept it. Edit that face's `bar` (and `sha`) in best.json by hand, and in the same PR append
  `{face, from: <old bar>, to: <new bar>, pr, reason, renderer: <the run's meta.json renderer>}` to the
  accepted record, with `to` exactly the new bar. The reason says what the change gained, what it cost this face, and that it is a measured
  trade-off, not a judgement that the face looks good. Never raise `best`, delete a face, or edit or
  delete an old entry.

### Experiment 0 · opt-in portrait diagnostics

`--smile-trace` adds a per-row `smileTrace`. `--ablate-fit` includes the trace plus isolated renders of the final fitted head after ordinary scoring. Use a local output directory outside the checkout. These renders and measurements are derived from the input and must stay with its approved study data. Neither flag updates the gate. Keep the standard RGB, detector, pose and skin results for comparison.

* `photo.rawSmile` and `final.rawSmile` are detector left/right in original order. `measures.left/right` are anatomical sides corrected for retry. Corner height is signed in an outer-eye roll frame, positive upward from the central seam, divided by mouth span. Cheek height is relative to the outer-eye midpoint in eye spans. Aperture is the central lid gap divided by that eye's width. Compare each with the smile-off probe for motion.
* `mapped`, `trials`, `scale`, `stages`, `committed`, `rig`, `final` trace expression transfer. Corner fitting starts at full pull and can test one reduced pull for severe excess span. Each valid trial logs anatomical L/R in `reading.lift` and signed elevations in `reading.left/right`. `target.lift` records the selected pair. Clipped or missing corner landmarks leave the mapped expression intact. A null scale means no search ran. A missing stage was not planned. Pose status is skipped without a body registration, pending when the existing draw budget is exhausted without stability, failed on error, settled on consecutive equal readbacks. Elapsed time includes detection.
* Files ending in `.exp0-NAME.png` are diagnostic RGB frames. `-hair.png` encodes effective visible strand opacity over occluder depth. `-skin.png` is the opaque head surface passing depth before transparent strand exclusion. Combine the two for hair-free skin. Skin samples require category 3 and no predicted hair on the photo, visible head and zero hair alpha on the render. Samples correspond by normalized site offset in each eye frame. Each disc has 317 offsets. Fewer than 20 common samples marks it missing. Aggregate each Lab channel by median at each site and then median across supported sites. Always inspect site coverage and missingness alongside legacy scores.
* `current` is the fresh-shadow matched condition and doubles as `draft` if one was applied. All three smile counterfactuals clear fitted vertical lift. `off` and `unscaled` change the smile scalar. `asymmetric` keeps the current scalar's coupled cheek/dimple effects and overrides just the two pulls. `preset` and `hidden` reuse the same fitted model and camera. Inspect skipped variants and detector failures. The mouth, cheek and jaw mesh anchors are proxies, not exact detector correspondences.

### Probe history and geometry

Full front Epic fits log three span columns in the row's geometry and
public geometry.tsv, outside the scoring version. Neutral is 3D anchor
distance in mm on the fitted identity with expression and raw channels
cleared. Posed is projected mesh distance in pixels through the final
640×768 face camera. Detector is 2D distance in the same pixel units
(including the 80% retry crop at native scale). The projection matrix
product is recorded for parity. The correspondences in parity.js use the
face solver's anchors. Jaw proxy 136/365 differs from the scored 172/397,
and bridge-base 6/2 differs from 168/2. Nasion-chin avoids guessing an
anatomical hairline. Compare deltas within each column, not 3D mm to pixels.
A missing measurement is unavailable. No geometry column updates the gate.

Run three separate public-only directories with `--parity A`, a repeat of
`--parity A`, and `--parity B`. B adds one discarded isolated full-smile
read just after the appearance solver. These diagnostic runs cannot update
the gate.

Use `compare-parity.mjs` with a comma-separated list of public keys and
three distinct directories in order A, repeat A, B. For a noise self-check,
supply a third independent A run in place of B. The output marks this with
`selfCheck: true`. It tests repeatability only. BA always means the third
run minus the first.

The comparator checks committed controls and discrete decisions exactly.
For each floating field it compares the third run's maximum absolute
difference from A against the A/repeat maximum across the same cohort
(landmark coordinates pooled by axis, 1e-12 rounding allowance). A single
repeat gives a noisy estimate. Inspect `outside` and the self-check before
attributing excess drift to the probe.

| Exit | Status | Meaning |
| --- | --- | --- |
| 0 | `pass` | Decisions match and numeric drift is within spread. |
| 1 | `decision-change` | A committed decision or control digest changed in the repeat or third run, even if numeric drift also occurred. |
| 2 | `invalid` | Invalid inputs, incompatible readings or a mismatched camera. Input errors may only print to stderr. |
| 3 | `numeric-drift` | Decisions and digests match but numeric drift exceeds the observed repeat spread. |

## Frozen mouth study

With a local backend Vite on loopback port 5899 and CHROME set to the browser,
run `node scripts/qa/match-eval/seam.mjs PHOTO NEW_DIRECTORY [gpu|software]`.
Pass `-` for stdin. Use a fresh directory outside the repository. It contains a
copy of the source in sheet.png and face-derived measurements in seam.json.
Keep both local. The study uses an ephemeral browser, blocks non-local page
requests and never writes a shared eval run. No project is saved.

The six columns after the source reuse one front camera and the committed
width. L and R are anatomical. Raise is .20 on one side from the closed
candidate. The gap array is ordered from viewer left to right in mouth spans.
Each gap is a signed normal projection in the lip-corner frame. Corner heights
use the roll-corrected outer-eye frame relative to the central seam. Missing
landmarks give null. The depth pass counts all visible crown pixels, including
upper teeth outside the incisors. Left and right occupancy are pixel counts.
Centroid X is positive toward character left, Y upward, in mouth spans from
the corner midpoint. An empty band has span zero and null centroid. Photo
tooth extent needs independent annotation.

## Bidirectional seam study (eval only)

Run `node scripts/qa/match-eval/seam.mjs PHOTO NEW_DIRECTORY gpu oracle MARKS.json`
on development rows. With `gpu auto` instead of `gpu oracle MARKS.json` no
annotations enter the search. The automatic arm needs the archived parser
source in local Git at ab984c5 and a locally installed converted model at
`$HUMANOIT_PACKAGES_ROOT/mouth-parser.bin` or `$SEAM_MODEL`. No download.
The original CLI without an arm still runs the stage-one ablations.

Manual development marks use the schema below. Numbers are illustrative.
L/R in the target bands are anatomical. Positive centroid and larger
leftFraction indicate viewer-right exposure. Gap order is viewer left to right.

```json
{"group":"short","band":{"span":0.4,"centroid":0.02,"leftFraction":0.55},
 "gaps":[0,0.02,0.03,0.04,0.03,0.02,0],"open":false,"lower":false}
```

Use zero span and seven zeros for a sealed mouth. Set open for open controls,
lower for visible lower teeth and uncertain for unsupported oracle evidence.
The three panels in sheet.png are source, delivered original and result.
They include photo-derived data and must stay outside source control.

For blind review, use a study directory named dev or final with images/KEY.jpg
and marks.json keyed by KEY. Run `python3 scripts/qa/match-eval/opening-review.py
ROOT freeze` before fitting. For dev only, this writes per-row oracle targets.
Save each run in ROOT/ARM/KEY. Run the same helper with `ROOT cards ARM`,
show only the cards directory to three independent reviewers, then use
`ROOT score ARM` with r1.json through r3.json in ROOT/ARM. Each file maps
the exact card filename to an array of seven answers. Give preference
(A/B/tie/?), then for A and B in turn give visible tooth side (viewer
left/right/both/none/?), open cavity or lower row (yes/no/?) and lower
teeth (yes/no/?). The helper refuses oracle review for final rows.

### Independent opening confirmation

The original development decision stays in force in the dev report. The
final auto-only scorer separately prints the original 24-face verdict,
opening, closing and per-group summaries. The final exit status applies
only to the primary opening claim. A nonzero status includes insufficient
opportunities. A closing claim requires its own PASS after opening passes.

Freeze the source roster and marks before fitting. At card generation the
scorer records baseline-defined membership and evidence hashes in
`opportunities.json`. Keep this file, the key, all measurements and source
filenames away from reviewers. Seal the three vote files before scoring.
An identical-panel preference is logged and treated as a tie. Changed
evidence or inconsistent retained fits invalidate scoring.

Run `python3 -B scripts/qa/match-eval/test_opening_confirmation.py` for
synthetic-only checks of the scorer and panel workflow.

### Opening-only preview study after confirmation

Use `seam.mjs PHOTO NEW_DIRECTORY gpu preview` with the auto arm's local
parser setup. This offline study exercises the guards used by the optional
**Match opening** picker control. It does not apply changes to a project.
The original and chosen panels are identical when the arm abstains.
The source needs parsed teeth, a mean nonnegative gap over .02 mouth
spans and a deficit of at least .02 relative to the source in Current.
Candidates must increase the gap without increasing lower-crown pixels
or horizontal span, including on recheck. This conservative rule can veto
good openings. It cannot establish which arch is visible in the source.

The additional `fixedGaps` read interpolates both inner contours at
−3/8 through +3/8 of the corner span, in eighths, without extrapolation.
Null means insufficient coverage or ambiguous geometry. The original
landmark-pair `gaps` remain the scoring input. Review preview cards with
the dev workflow only. Never reuse the previous final panel for confirmation.
