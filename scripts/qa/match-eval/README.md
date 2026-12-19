# match-eval: skin drift gate

`run.mjs` runs the photo-match evaluation and writes one `<key>.json` per manifest row into a run
directory (see its header). `gate.mjs` checks such a run against each face's skin bar.

## Why
PRs #9–#21 lowered the median judged skin error (skinRaw.dE) from 11.8 to 3.2, but 7 faces got
worse, mostly in PR #18 (watkins also in #17). Each PR was gated on "no judged face worse than this
PR's base", so a face could get a little worse in each PR and every PR still passed. Render noise
is zero (skinRaw.dE was identical on 176/176 row pairs across same-code reruns), so a fixed bar
with a small tolerance doesn't flake.

## Files
- `tests/app/fixtures/match-eval-skin-best.json`: per face (judged faces and derivation rows,
  public manifest rows only), `bar`/`sha` is the current bar and the sha it was measured at, and
  `best`/`bestSha` is the lowest value main has measured.
- `tests/app/fixtures/match-eval-skin-accepted.json`: the accepted-regressions record, as
  `{face, from, to, pr, reason}` entries. It is history and only documents why a bar was raised.
  The gate doesn't read it. `tests/app/match-eval-gate.test.mjs` fails when a bar above its best has
  no entry with `to` ≥ that bar, or when an entry names an unknown face, isn't a raise, or has no reason.

## Eval procedure (required for every skin/appearance PR)
1. Run the full eval (every row in the bar file; see `/tmp/hd-eval/README.md`) at the PR head.
2. Gate it:

       node scripts/qa/match-eval/gate.mjs /tmp/hd-eval/runs/<name> \
         --gate tests/app/fixtures/match-eval-skin-best.json --tol 0.5

   Exit 0 = pass. Exit 1 = some face is more than tol above its bar, or a bar row is missing from the
   run or has no skinRaw. Exit 2 = usage error. Each failure prints
   `FAIL <face> <bar> → <new> (ref <sha>, +<delta> > tol <tol>)`. A run limited with `--only` fails
   on the rows it skipped, because a missing row counts as a failure, not a skip.
3. **Paste the gate's output into the PR body.** Audits check that it is there, that it is for the
   PR's head, and that it passes.

## When it passes and a face improved: ratchet the bar down
Run the gate with `--update --sha <PR head sha>`. Every face the run beats gets the run's value and
that sha written into best.json, and `best` moves with it when the run goes below that too. `--update`
never raises a bar. Commit the updated best.json in the PR that made the improvement.

## When it fails
A regression is either fixed or recorded as accepted. Nothing else.
- Fix it, rerun, and gate again.
- Or accept it. Edit that face's `bar` (and `sha`) in best.json by hand, and in the same PR append
  `{face, from: <old bar>, to: <new bar>, pr, reason}` to the accepted record. The reason says what the
  change gained, what it cost this face, and that it is a measured trade-off, not a judgement that
  the face looks good.
