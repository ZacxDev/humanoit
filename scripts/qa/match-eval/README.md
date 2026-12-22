# match-eval: skin drift gate

`run.mjs` runs the photo-match evaluation and writes one `<key>.json` per manifest row into a run
directory (see its header), plus `meta.json`: the label, HEAD sha, the files that were dirty in the
tree, and any `--overrides`. `gate.mjs` checks such a run against each face's skin bar.

## Renderer: SwiftShader (default) or GPU (`--gpu`)
`run.mjs` renders with SwiftShader by default (software WebGL, ~5 s a render). `--gpu` or
`HUMANOIT_EVAL_GPU=1` renders on the host GPU instead (`--enable-gpu --ignore-gpu-blocklist
--use-angle=gl`, ~60–80 ms a render on an RTX 5080; a full 33-row run is minutes, not hours). Use
`--use-angle=gl`, not `gl-egl`: on a hybrid host `gl-egl` picked the integrated GPU. Any other value of
`HUMANOIT_EVAL_GPU` than `1`/`0` is a usage error (exit 2).

- Every run writes `mode` and the page's `UNMASKED_RENDERER_WEBGL` string to `meta.json` as `renderer`,
  and each row's own editor context string to `<key>.json`.
- In GPU mode the run **fails with exit 3 and writes no report** if the renderer is a software
  rasteriser (SwiftShader, llvmpipe, softpipe, lavapipe), is unreadable, or changes between rows.
  `meta.json` then carries `rendererError`. There is no silent fallback.
- **Fitted sliders depend on the renderer**, so runs on different renderers are not comparable: the same
  code fitted obama-face wingFlare −9 on GPU/OpenGL, +30 on GPU/Vulkan and −25 on SwiftShader.
  `report.mjs <run> <second run>` and `compare.mjs` refuse (exit 2) when the two `meta.json` renderer
  strings differ, including when one run has none. Pass `--allow-renderer-mismatch` to compare anyway
  (a WARNING line is printed). Two runs that both predate the field still compare as before.
- `gate.mjs` does not check the renderer. The bars in `match-eval-skin-best.json` were measured with
  SwiftShader; gating a GPU run against them measures the renderer as well as the code.

## Why
PRs #9–#21 lowered the median judged skin error (skinRaw.dE) from 11.8 to 3.2, but 7 faces got
worse past tol, mostly in PR #18 (watkins also in #17). laughboy also drifted (6.48 → 6.94, +0.46).
That is under tol, so its bar stayed at 6.48 and it has 0.04 of headroom left. Each PR was gated on
"no judged face worse than this PR's base", so a face could get a little worse in each PR and every PR
still passed. Render noise is zero (skinRaw.dE was identical on 176/176 row pairs across same-code
reruns), so a fixed bar with a small tolerance doesn't flake.

## Files
- `tests/app/fixtures/match-eval-skin-best.json`: per face (judged faces and derivation rows,
  public manifest rows only), `bar`/`sha` is the current bar and the sha it was measured at, and
  `best`/`bestSha` is the lowest value main has measured. `scoring` is `gate.mjs`'s
  `scoringVersion()`, a hash of the source of `lab`, `labDelta`, `skinLab` and `SKIN_SITES` in
  `measures.js`. The gate refuses to run when it doesn't match the code, because bars measured with
  other scoring aren't comparable. After such a change, re-measure every bar on main and write the
  new `scoring`. The hash doesn't cover helpers those functions call, or the render itself.
- `tests/app/fixtures/match-eval-skin-accepted.json`: the accepted-regressions record, as
  `{face, from, to, pr, reason}` entries. It is history and only documents why a bar was raised.
  The gate doesn't read it.
- `tests/app/match-eval-gate.test.mjs` checks both files.
  - On the committed snapshot: a bar above its best needs an entry with `to` ≥ that bar, and every
    entry must name a known face, be a raise, and have a reason.
  - Against the base: no face removed, no `best` raised, no entry deleted, and every bar raised over
    the base needs an entry new in this change with `to` equal to the new bar.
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
   - Exit 2 = usage error, scoring-version mismatch, or a refused `--update`.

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

## When it fails
A regression is either fixed or recorded as accepted. Nothing else.
- Fix it, rerun, and gate again.
- Or accept it. Edit that face's `bar` (and `sha`) in best.json by hand, and in the same PR append
  `{face, from: <old bar>, to: <new bar>, pr, reason}` to the accepted record, with `to` exactly the
  new bar. The reason says what the change gained, what it cost this face, and that it is a measured
  trade-off, not a judgement that the face looks good. Never raise `best`, delete a face, or edit or
  delete an old entry.
