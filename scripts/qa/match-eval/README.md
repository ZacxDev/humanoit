# match-eval: skin drift gate

`run.mjs` runs the photo-match evaluation and writes one `<key>.json` per manifest row into a run
directory (see its header). `gate.mjs` checks such a run against the best skin each face has
reached on main.

## Why
PRs #9–#21 lowered the median judged skin error (skinRaw.dE) from 11.8 to 3.2, but 7 faces got
worse, mostly in PR #18 (watkins also in #17). Each PR was gated on "no judged face worse than this
PR's base", so a face could get a little worse in each PR and every PR still passed. Render noise
is zero (skinRaw.dE was identical on 176/176 row pairs across same-code reruns), so a fixed bar
with a small tolerance doesn't flake. Replaying main's history against "best on main so far + 0.5"
fails #17 (watkins 1.8 → 5.0) and #18.

## Files
- `tests/app/fixtures/match-eval-skin-best.json`: per face (judged faces and derivation rows,
  public manifest rows only), the best skinRaw.dE measured on main and the main sha where it was
  measured.
- `tests/app/fixtures/match-eval-skin-accepted.json`: accepted regressions. Each entry is
  `{face, from, to, pr, sha, reason}` and moves that face's bar from `from` to `to`. Entries chain
  in file order. An entry whose `from` is not the face's current bar is stale: the gate prints it and
  ignores it, so a leftover entry can't loosen the bar.

## Run

    node scripts/qa/match-eval/gate.mjs /tmp/hd-eval/runs/<name> \
      --gate tests/app/fixtures/match-eval-skin-best.json --tol 0.5

`--accepted <file>` overrides the accepted file. The default is `match-eval-skin-accepted.json`
next to the reference. Exit 0 = pass. Exit 1 = some face is more than tol above its bar, or a
reference face is missing from the run or has no skinRaw. Exit 2 = usage error. Each failure prints
`FAIL <face> <bar> → <new> (ref <sha>[, accepted in PR #n], +<delta> > tol <tol>)`.
Run every reference row: a run limited with `--only` fails on the rows it skipped. That is
deliberate, because a missing row counts as a failure, not a skip.

## When it fails
A regression is either fixed or recorded as accepted. Never raise a value in the best file.
- Fix it, rerun, and gate again.
- Or accept it: in the same PR, append `{face, from: <current bar>, to: <new value>, pr, sha, reason}`
  to the accepted file. The reason says what the change gained, what it cost this face, and that it
  is a measured trade-off, not a judgement that the face looks good.

When main improves a face, lower its value and sha in the best file. Any accepted entry for that face
then goes stale and can be deleted.
