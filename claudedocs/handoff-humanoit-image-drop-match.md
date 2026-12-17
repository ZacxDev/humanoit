# Handoff: humanoit-image-drop-match — 2026-12-16

## Run this first — the index, one command
```bash
$DEVRC/scripts/cairn-ops/read.sh recall --repo "/home/zach/workspace/humanoit"
```
Pointers to VERIFY, not live readings. Non-blocking.

## Goal
Drag-and-drop a photo onto the humanoit editor viewport and have the character match whatever is visible in it (face close-up → face, back view → back, full body → pose + everything), as one undo step with a summary toast. Fork only (ZacxDev/humanoit), never upstream azakhary/humanoit.
- **closing-condition:** judgement — Zach reading a source-vs-render side-by-side of his own reference photo (head + full body) after the `feat/match-refine` work lands, and saying it matches; then check — `gh pr view 1 -R ZacxDev/humanoit --json state` = MERGED.

## State now
- Remotes: `fork` = git@github.com:ZacxDev/humanoit.git (ALL pushes), `origin` = azakhary upstream (NEVER push/PR).
- `feat/image-drop-match` @ 0ac62cc (pushed) — proposal `claudedocs/proposal-image-drop-match.md` + this doc. The main clone `/home/zach/workspace/humanoit` is checked out on it (it also serves the :5848 demo).
- `local/nixos-demo` @ 0caa924 (pushed) — the 4 NixOS patches (f5c8494) + `handoff-humanoit-local-demo.md`.
- **PR #1** `feat/image-drop-match-s1` @ 0ed120e → base `feat/image-drop-match`, OPEN — https://github.com/ZacxDev/humanoit/pull/1. Worktree `/home/zach/workspace/humanoit-drop`. Includes merged PRs #2 hands (`feat/match-hands`), #3 hair (`feat/match-hair`), #4 skin/freckles (`feat/match-skin`). Merged-tree scoped tests: 154/154.
- **IN FLIGHT:** background agent on `feat/match-refine` (worktree `/home/zach/workspace/humanoit-refine`, scratch `/tmp/hd-refine`, headless port 5873). At handoff: 1 commit 4d015e0 (hair renders photo colour on library styles), uncommitted WIP in `auto-align/{fit-iris,index}.js`, `match-image/{expression,index}.js`, new `auto-align/eye-open.js`, `match-image/mouth.js`, `tests/app/match-image-refine.test.mjs`. Brief: (1) hair colour black-not-brown, (2) lips fuller/narrower from bite-robust cues, (3) eyes size/openness + no smile→squint double count, (4) NOSE fit from MediaPipe nose landmarks (scale-free, pitch-corrected ratios vs rig, confidence gate; Mona/David must not regress). It opens a PR on the fork with `--base feat/image-drop-match-s1`. If the agent is gone, the worktree survives: inspect, finish, commit, push, PR yourself.
- **Deployed locally, verified on 0ed120e (browser, full-res photo):** toast "Close-up · Pose 11 · Head tilt · Expression · Face 38 · skin · White balance · Brows skipped (hidden by hair) · Freckles (N spots) · Hairstyle Shadow Blonde · Layered Waves · Hair colour · Lips and chin not fitted (expression) · Undo to restore". Hand on chest, long layered hair with bangs, freckles, rosy cheeks, smile, tilt. One Undo restored all sliders (checked on the David drop). The refine branch is NOT verified in the browser.
- Remaining visual gaps on 0ed120e: hair dark brown vs black; nose (photo: longer, wider bridge, bulbous down-pointing tip, visible nostrils); lips thinner; eyes smaller; no pigtails (no tied library style exists); possible ghost sleeve beside the forearm (needs a manual check).

## Next steps (ranked)
1. humanoit: when the refine agent reports, merge its PR into `feat/image-drop-match-s1` (test-merge first if s1 moved), run scoped tests, rebuild, re-drop, side-by-side (see How to verify). Push s1. forcing: user
2. humanoit: re-verify agent claims (red→green matrix, mutation results) yourself before merging. forcing: none
3. humanoit: wrap-up cleanup — kill 5850/5868 by resolved PID (check `/proc/<pid>/cwd` = `humanoit-drop`), restart the ORIGINAL Companion from the main clone: `cd /home/zach/workspace/humanoit && HUMANOIT_CHARACTER_PYTHON=/home/zach/Humanoit/PrivateAssets/Companion/character-python312-venv/bin/python npm run companion`; consider switching main clone back to `local/nixos-demo`; remove merged worktrees (`humanoit-hands/-hair/-skin`, later `-refine`); delete scratch `/tmp/hd-*` (incl. `/tmp/hd-lm/private/` photo fixtures), `/tmp/integ-*`, `/tmp/merge-*.log`, `/tmp/controls.js.bak`, `humanoit-drop/output/web/hdtest/`. forcing: none
4. humanoit: later candidates — pigtails/tied hair (needs a library style), sleeve/cloth check, Gemini fallback for region classification (not built). forcing: none

## Defects (batched)
- Ghost sleeve possibly visible next to forearm after pose fit — unconfirmed; cloth can't be simulated headless.
- Freckles skip ("face too small") when the photo is downscaled to ~800 px — by design of the 120 px inter-pupil gate; use original resolution.

## Gotchas / decisions / dead-ends
- **Privacy (operator decision):** the operator's reference photo (in ~/Downloads; ask for it) and anything derived from it never go in git; from now on no photo-derived numbers in commit messages / PR bodies either (existing ones left as is). Private fixtures live only under `/tmp/hd-lm/private/`.
- **Tests:** `HUMANOIT_PACKAGES_ROOT=$HOME/Humanoit/PrivateAssets/Companion/Packages HUMANOIT_EPIC_ROOT=/tmp/hd-epic node --test --test-concurrency=1 tests/app/<file>`; count ✔ lines. `/tmp/hd-epic` is a symlink overlay merging the split Epic Runtime/Tables dirs — without it `body-fit.test.mjs` ENOENTs on `Epic/Runtime/epic/form-v1.bin` (pre-existing, not ours). `/tmp` overlay won't survive a reboot — rebuild it.
- **CSP:** editor `connect-src 'self'` + Companion only → serve test images from `humanoit-drop/output/web/hdtest/` (gitignored; WIPED on every rebuild — re-stage).
- **Hidden tabs throttle** (no rAF): fits crawl and framing-select changes don't render. `wake` helps; a visible tab is fastest. Screen-taking only with operator approval: record window + workspace, raise once, restore both.
- **Browser drop that works:** MCP `browser_eval` (single expression; wrap in IIFE; promises return null): fetch `/hdtest/<img>` → File → DataTransfer → dispatch dragenter/dragover/drop at `.viewport` centre via `elementFromPoint`; collect toasts with a MutationObserver into `window.__hdToasts`. The `browser … js` CLI path (`/tmp/hd-imgs/run-drop.sh`) hung / op_timeout — don't rely on it. Reuse tab 1642111639; a second tab gets "Another Humanoit tab is using the editor".
- **Ports:** 5848 demo (main clone, leave alone), 5850 PR editor (`npm --prefix /home/zach/workspace/humanoit-drop run dev -- --port 5850`), 5868 Companion (allowed origins 5848/5850/5872; first connect needs a human approval click, then remembered).
- **Hooks:** `cd X && git …` blocked → `git -C`. Never `git stash`, never `git add -A`.
- **Ruled out:** back-view detection via pose nose visibility — nose visibility ~0.99 on a real back view (rule is now reversed shoulders + no face). via: measurement
- **Ruled out:** landmark-geometry yaw — 23.4° vs matrix 14.5° on Mona (matrix used). via: measurement
- **Ruled out:** matrix pitch — reads ~+11° on level faces (excluded). via: measurement
- **Ruled out:** face elongation from jawOpen — jawOpen near zero; cause was smile/upper-lip absorbed as shape. via: measurement
- **Ruled out:** "pose unchanged" from visibleJoints/coversLimbs/hips/foot support — real cause solver stall on the stance seed (residual stuck); fixed with seedArms. via: measurement
- **Ruled out:** 'camera' crash as a pipeline bug — `appearance/cheeks.js:61` reads absent `faceReferenceFront`; fixed by `withPhotoReference` (9733562). via: code
- Nose "unmeasurable" — RETRACTED (was wrong); now in the refine brief.

## How to verify
```bash
git -C /home/zach/workspace/humanoit-drop fetch fork && git -C /home/zach/workspace/humanoit-drop merge --ff-only fork/feat/image-drop-match-s1
# scoped tests (from humanoit-drop):
HUMANOIT_PACKAGES_ROOT=$HOME/Humanoit/PrivateAssets/Companion/Packages HUMANOIT_EPIC_ROOT=/tmp/hd-epic node --test --test-concurrency=1 tests/app/match-image*.test.mjs tests/app/upper-body-fit.test.mjs tests/app/appearance-skin-tone.test.mjs
```
Then restart 5850 (+5868 if `services/package-catalog.mjs` changed), copy the full-resolution photo to `output/web/hdtest/user-orig.jpg`, reload tab 1642111639, drop it, screenshot head + full framing, compose beside the photo at the same scale, and compare hair colour, nose, lips, eyes. Also re-drop Mona/David (`tests/app/fixtures/match-image-real.mjs` sources) to check nothing regressed.
