---
muster-task: 1405
---
# Handoff: humanoit-image-drop-match — 2026-12-25

## Run this first — the index, one command
```bash
$DEVRC/scripts/cairn-ops/read.sh recall --repo "/home/zach/workspace/humanoit"
```
Pointers to VERIFY, not live readings. Non-blocking.

## Goal
Drag-and-drop a photo onto the humanoit editor viewport and have the character match whatever is visible in it (face close-up → face, back view → back, full body → pose + everything), as one undo step with a summary toast. Fork only (ZacxDev/humanoit), never upstream azakhary/humanoit. **Operator requirement (2026-12-16): generalise, never overfit the operator's own photo** — every change is judged on the licence-clean eval set (median improves, no image regresses beyond a pre-stated tolerance, visual crops).
- **closing-condition:** judgement — Zach reading a source-vs-render side-by-side of his reference photo AND the eval-set report (`/tmp/hd-eval/report-<sha>.md`) on the latest fork/main, and saying it matches well enough; then check — no open non-parked PRs on ZacxDev/humanoit (`gh pr list -R ZacxDev/humanoit --state open`).

## State now
- Remotes: `fork` = git@github.com:ZacxDev/humanoit.git (ALL pushes/PRs, `gh pr create -R ZacxDev/humanoit --base main`); `origin` = azakhary upstream (NEVER). `handoff_doc.py --push` pushes to `origin` → it is refused (no access); push the commit to `fork` by hand.
- **fork/main @ 008a8b9 (2026-12-22).** Merged 2026-12-22: **#39** (008a8b9), audit follow-ups. It covers four items:
  - a draft sweep: the asset bytes of unreferenced, locked photo drafts are deleted at page start, at most once a day, within a 3 s budget; registry records are kept;
  - the cropped-hair scanner warning shown as a toast;
  - a nose-fit skip on WebGL context loss;
  - a test tying the ORT version and notice to package.json.
  - Its follow-up (a library too large to read in 3 s is never swept) was PR #40, a resumable sweep with a write guard on every library save. **Closed unmerged 2026-12-22 (operator decision):** the case has never been observed, #39 fails safe (running out of time deletes nothing), and the guard cost every save an extra read. Branch `feat/draft-sweep-resumable` kept for reference.
- **Before that, fork/main @ ca0e1d2.** Merged 2026-12-21/22, each after audit rounds and the operator's OK:
  - **#30** (b3bc220): handoff doc.
  - **#31** (2dc3ced): real merge of upstream Humanoit 1.2 (b995bd4). It brings upstream's wizard, skills, MCP, companion and precision solvers.
    - **Hair:** the photo drop drafts hair with upstream's portrait tools (`match-image/hair-draft.js`, a JS port of `scripts/fit/photo-hair.py`). Refused scans fall back to a library style without a fringe, or leave the hair unchanged. Non-MetaHuman characters skip the hairstyle.
    - **Mouth-width regression:** it was a measurement artifact, hair occluding the mouth corners. No constant was changed.
    - **Accepted trade-offs** (in `match-eval-skin-accepted.json`): curlysenior-face (scan refused, retired cut gone), venezuelan94 (drafted cut raises its skin reading), n_ascalon. Also accepted: the sclera median, an order-statistic artifact.
    - **Measured:** shape measures (nose, jaw, chin, upper lip) move up to ~10 pp with hair alone on a fixed face, so the shape bars partly measure hair. Drop latency +5–19 s.
  - **#32** (18fe430): photo-drop drafts are exempt from upstream's SAFE-Hair "research only" label. This is a deliberate departure from upstream's blanket policy, by operator choice, after a read-only trace found the drop path CLEAN (MediaPipe + procedural design code; no SAFE-Hair or USC-HairSalon data).
    - An exempt groom needs all three of: the marker `source:{kind:'photo-draft',asset:<sha256>}`, a matching attached asset, and that id in this browser's registry (`hair-studio/draft-registry.js`). External projects fail closed.
    - The "hide research hair" setting no longer gates drafting.
  - **#33** (3602a6b): dead 'epic' hair-source branch removed (#31 round-0 D1).
  - **#34** (493b1a2): **closed-loop nose fit in the photo drop.**
    - **How it runs:** in-browser onnxruntime-web 1.31.1. Three models, 3 × 89 MB, MIT, synthetic-only training. They are published as release `nose-models-v1` on the fork and are part of the default one-click download, by operator choice.
    - **Fit:** noseWidth, noseLength and tipAngle, with a travel cap of 55 and protections. wingFlare was dropped from the fit (`feat/nose-no-wingflare`): it stays at the look's value and its slider is manual. Progress plus Esc. Silent skip without models, without a face, or on a non-front/non-MetaHuman character.
    - **Companion:** downloads follow a narrow redirect rule (fork release path → `release-assets.githubusercontent.com`), gated on a Companion `noseModels` capability, and verified live.
    - **Results:** synthetic error about 3–5× lower than before; real-photo nose gap 1.84 → 1.11 (20/23 closer). Accepted nose-confounded readings: upperLip +3.26 pp and chinHeight +1.03 pp. Rig lips and chin move 0.00%; MediaPipe moves.
    - **Cost:** about +205 s per drop on a GPU-less headless host (estimated 15–45 s with a GPU, not measured). About 0.6–1 GB of WASM memory stays resident.
  - **#35** (ca0e1d2): the drafted-hair colour correction moved into the strand renderers (`hair-studio/shell-tint.js`; `finishDesign` sets `shellTint`).
    - `look.hairColor` now keeps the photo sample. The console portrait export and thumbnails are corrected too. Old projects render unchanged.
    - **Raw by design:** GLB, bake and anime locks still read the raw `hairColor`, because they use their own shaders.
- **Merged 2026-12-20 (fork/main was then 325681c):**
  - #27 98a5e29: new skin control `skinEyeRed` (under-eye redness, −100..100, default 0) plus a fit term (`EYE_RED_PER_A=11`). Judged under-eye a* +4.53 → −0.02; skin dE median 3.19 → 2.78. It missed its rim bars (shipped by operator choice).
  - #28 325681c: new skin control `skinLidRed` (lower-lid rim band) plus a fit term (`LID_RED_PER_A=13`, `LID_RIM_OFFSET=1.14`). The rim zone is `rimZone` in `transfer.js`. `LOWER_MARGIN` in `portrait/periocular.js` is the one coefficient set for the JS and the generated GLSL lid curve, with a tie test. Judged rim a* +3.72 → +0.36; rows with a render rim redder than the photo 22 → 13. Gate 33/33.
- **Upstream Humanoit 1.2 (azakhary, b995bd4)** is an LLM wizard with skills, plus Gemini image generation and Tripo3D. Codex review: `/tmp/hd-codex/cmp/answer.md`. Operator decisions:
  - "keep fork, merge upstream soon";
  - "use upstream's portrait hair". Upstream retired the Unreal haircuts Short Casual and Bob Straight (e80dd95). Don't restore them.
  - "quality first, show progress" for drop time.
  - Branch `chore/merge-upstream-1.2` (worktree `humanoit-upstream`; real merge aa624d9).
  - Round 1 failed: gate 18/33, skin dE 2.60 → 4.85. The fallback hairstyle's fringe darkened the measured skin. Mouth width also got worse (1.00 → 2.35) after upstream's lip and teeth rendering changes.
  - Rounds 2–4 fixed it, and the merge landed as #31 (see above). Criteria and results: `/tmp/hd-merge/criteria.md`, `/tmp/hd-merge/criteria-C.md`.
- **Earlier state, fork/main @ 48a4cdf.** Earlier merges: #1 feature (+#2 hands, #3 hair styles, #4 skin/freckles), #5 to main, #6 hair colour/smile-scale/eye opening/mouth width, #8 eval harness + manifest + audit (`claudedocs/match-image-generalisation-audit.md`), #9 hair colour from hair mask + freckle detector rework, #10 region classes + stale frontProbe fix + mouth width fitted on a render, then #11/#13/#14/#17. **Skin PRs merged since:**
  - #18 efc1feb, #19 ee1a90f.
  - #20 042a409: one cielab converter, `seedSkin`/`fitOutcome`, `STEP_LIMIT` 48, no reach floor.
  - #21 6834546: when a lip channel pins at 0, the lip coat goes to full coverage (tried once per fit). The lip latch is deleted.
  - #22 0cbb4c3: `scripts/qa/match-eval/gate.mjs`, a best-so-far skin gate, plus `tests/app/fixtures/match-eval-skin-best.json` and `match-eval-skin-accepted.json`. Its output is required in every skin/appearance PR body and must be rerun after rebasing (see How to verify).
  - #23 ceb63f1: handoff doc.
  - #24 9b0d4c7: `fitSkin(state,goal,look,read,step)` seam in `solve.js`, plus `tests/app/appearance-solve-skin.test.mjs` (seed, fitOutcome, lip handling, unmeasurable-render stop; `npm test` only, it needs the private packages).
  - #25 48a4cdf: photo match writes `eyeVeins: 0` (`src/app/appearance/eye-look.js`, `matchedEyes`), and no longer clears the user's own per-side eye overrides. Judged rows with sclera >2 a* redder than the photo: 8 → 3. Gate 33/33.
- **Quality trajectory:** median `skinRaw.dE` over the 23 public judged faces.

  | Commit | Median skinRaw.dE |
  |---|---|
  | 3d12dc7 (n=22) | 11.8 |
  | bb60c26 | 12.9 |
  | r2 738938d | 5.0 |
  | efc1feb | 3.6 |
  | ee1a90f onward | 3.2 |

  Hair dE went 11.1 → 6.2. **Shape measures did not improve:** noseLength 2.5 → 3.8, eyeOpen 7.1 → 9.0, jaw 3.5 → 4.1; mouthWidth 2.1 → 1.0. The MediaPipe-based shape reading itself has a slope of only ~0.15 to the nose sliders.
- **Accepted skin drift:** 7 faces regressed in #17/#18 (watkins, horsford, duddridge, teenboy, chari, jemison, sotomayor). They are recorded as trade-offs in the gate's accepted file. Mechanisms:
  - glare cap: horsford
  - beard on 2 of 4 eval discs: duddridge
  - hue floor: teenboy
  - lit-set chroma: watkins, sotomayor
  - side light: jemison
- **Nose, resumed 2026-12-20 as a closed-loop fitter (operator: "this isn't impossible").** Gate 3 was demoted to a diagnostic, with recovered-slider error as the bar. Each round below wrote its criteria before running, on new seeds. Synthetic single-photo median error per slider, in slider units, from a start of 40 (noseWidth / noseLength / tipAngle / wingFlare):

  | Round | Median error | Note |
  |---|---|---|
  | Product today | ~40 / 30 / 40 / 40 | |
  | P3 | 10 / 14.5 / 14 / 15 | beats the product 2.5–4× |
  | P3b (fitted camera) | 11 / 15 / 15 / 18 | |
  | P3c (lighting estimated from skin outside the nose) | 9.5 / 11.5 / 15 / 15 | |
  | Oracle (true lighting/degradation) | 5–6 / 7.5–8 / 7.5–8 / 9.5–10 | |

  - All rounds fail bar A (median ≤ 10).
  - The residual is a lighting and degradation mismatch between target and candidate. P3b and P3c traded bias for spread.
  - P3d trained a lighting-invariant reading (lighting-pair consistency loss, homelab cluster). It still missed bar A, but the operator shipped the fitter as an improvement: #34.
  - **Operator decision:** if wingFlare alone fails, drop it from the photo fit and keep the slider manual.
  - Code: `feat/nose-synth`. Outputs: `/tmp/hd-nose-synth/p3/`; archive: `~/workspace/nose-train/archive/p3/`.
- **Mouth (2026-12-20; rounds 3–4 after the upstream merge).**
  - **Rig:** both a closed smile and a bite are reachable. The bite needs raw channels `upperLip .5` + lower-lip roll-in + `jawBack 1`.
  - **Round 1 (draft #29):** a render-candidate mouth-state step. Bites 1/4. Closed smiles 8 → 9.
  - **Round 2 (`feat/match-mouth-r2` a050aad):** EasyPortrait Fast-SCNN parser (CC BY-SA-style licence; every parser that also separates upper lip, lower lip and inner mouth is non-commercial) plus a brightness-rank teeth rule. Bites 3/8 against a bar of 4. Gate 32/33.
  - **Round 3 (`feat/match-mouth-r3`, pushed, not merged): FAILED.**
    - The BiSeNetV2 EasyPortrait parser was ported, pixel-exact against PyTorch.
    - Its row-share teeth/lip profile can't tell a bite from an upper smile: at most 1/5 derivation bites were picked at any of 135 settings.
    - Held-out bites rendered as bites 2/8, against a bar of 4/8.
    - The parser costs ~3.6 s per call, called ~10 times per photo.
  - **Round 4 (`feat/match-mouth-r4` 6e56a54, pushed, not merged): FAILED.** Feature F2 (visible lower lip below the teeth ÷ upper-lip height, `BITE_RATIO` 1.4835) separates bites on derivation (8/11 bites, 18/22 non-bites kept). Held-out bites now render as a bite 5/8 (bar met), but mouth distance improves only 3/8 (bar 6/8), two closed rows (blondegirl, ginsburg-face) turned into bites, and judged agreement fell 15 → 12/22. Cause: the bite is forced by the photo reading alone, and near-closed glossy lips and open laughs also read as "little lower lip below the teeth".
  - **Rounds 5–20 (2026-12-22/23): automatic bite fit NOT shipped.** Branches on fork, none merged: `feat/match-mouth-r5` (c4c691c), `feat/match-mouth-cx` (Codex r6–r8), `feat/match-mouth-cls` (synthetic-trained classifier r10–r11, failed on real photos), `feat/match-mouth-r12`…`r19` (realistic bite recipe, spatial D13 comparison, asymmetric probes, depth-tested contact masks, fresh shadows, cloud-label gating). Best derivation result 2/7 front bites with no closed/open errors (round 15, ab984c5); its held-out ship check FAILED 4 of 7 safety bars (2 closed rows lost, false bites, judged 13/22, eyeOpen drift +2.04).
  - **What was learned:** (1) the row-profile mouth distance cannot see lip-teeth contact; (2) the rig's old bite (roll-in + jawBack) looked like a tooth band, the lower-lip bite channels look like a real bite; (3) a depth-tested 3D incisor-to-lip contact measure agrees with blind human labels (precision 1.00, recall .86 on 45 definite crops); (4) chooser scores depended on a stale shadow map (5% of grid cells), so near-ties of a few thousandths were render state; (5) photo side is the wall: no feature, synthetic-trained net or cloud VLM reliably separates a bite from an upper smile. Best cloud model Claude Sonnet 5.5 on mouth crops: 51/61 blinded, 0 false bites, bites 5/11; Opus 5.5, Gemini 3.6 Flash, Kimi K2.6 and a describe-first prompt all trade recall for false bites (`/tmp/hd-mouth-vlm-results/`). Licence-clean real bite photos are exhausted.
  - **Shipped instead: #43 mouth picker (merged 2026-12-23, 859474c).** After a drop: Matched / Closed / Upper teeth / Lip bite / Open, each a small render; Lip bite picks the bite variant with measured 3D contact; match output unchanged when unused. Audit r0 (D1–D3 deleted), r1 🔴 probe poses leaking into the live figure (fixed by isolated probes), r2 no 🔴.
- **Re-baseline and Codex roadmap (2026-12-23/24).** A re-run on the operator's private photo showed the expression as the largest gap: the smile was cut to a quarter by the smile-scale search, and the rig's corner-up channels were never driven.
  - **#45 smile fit (merged 7454223):** signed per-corner lift from the photo's corner elevation; the scale search no longer trades smile for width; a narrower-pull retry when the span overshoots. Public strong smiles: corner error −65%, smile error −48%, asymmetry 4/6. Operator-accepted skin-gate trade-offs (2026-12-23): n_levandowski, smilingmodel, chawla-face. Open: smilingmodel crease, mild-path asymmetry, eye narrowing.
  - **#46 probe parity (merged fb8e710):** width and nose reads refresh shadows on every draw. A discarded probe used to change committed width/nose on 33/35 rows; now 0/35. The baseline shifted on 33/35 rows, and the gate still passes 33/33. Adds an A/repeat/B parity harness (`--parity`; exit 1 = decision change, 3 = numeric drift only) and mesh/detector geometry columns.
  - **Parked experiments (branches on fork, not merged):**
    - exp1b `feat/match-smile-exp1b`
    - exp2 hair draft-vs-preset `feat/match-hair-exp2`: only one preset exists, and it never wins
    - exp3 photo-conditioned hair draft `feat/match-hair-exp3`: 1 blind win, 3 losses; panel gaps, stringier sides
    - exp4 eye shape and lid tint `feat/match-eyes-exp4`: failed −20% bars; tint removed casts on 2 faces
  - The criteria history and every run are in `/tmp/hd-mouth/criteria.md`. Codex's roadmap is in `/tmp/hd-mouth-cx/report-roadmap.md`.
- **Mouth picker side bites (2026-12-24).**
  - **#48 (merged 1734958): Left bite / Right bite.** These are the character's own sides. The search runs only on the chosen side, contact comes from depth-tested masks positioned by welded rig anchors, there's a post-width recheck, and "No clear bite" shows when nothing qualifies. The five original options are pixel-identical.
  - **#49 (merged 17ff10a): deeper one-sided tuck** via `mouthLowerLipRollIn` (.75/.65, then .50/.65). In blind pairs the deeper tuck was preferred 10–0, with 4 the same. But a crossover blind study (8 fresh reviewers, 56 native-scale cards) found **0/56 read as a bite** (side correct 56/56); lighting is not the cause.
  - **Bite realism: PARKED by the operator 2026-12-24.** Three procedural lip-catch correctives failed on `feat/head-lip-catch` (6e7dd62, dea427a, 25c3a9b):
    - the first notched through the lip;
    - the second left a scalloped ledge;
    - the third smooth Laplacian solve kept no tuck.
  - The next option is an artist-sculpted corrective pair, LipCatch_L/R, as sparse per-vertex deltas on the posed stock base. The brief is in `/tmp/hd-mouth-cx/report-lipcatch3.md`.
  - **Codex sculpt attempt (2026-12-24):** 8 hand-authored LipCatch_L versions on the frozen neutral pose. The best, v6, still shows a sharp dip between the teeth and a pointed seam from the side, so it does not read as a catch. The study scripts are in fcd420a on `feat/head-lip-catch`; the asset stays local in `/tmp/hd-lipsculpt/`, restricted. Bite realism stays parked.
- **Independent panel2 check (2026-12-25).** A fresh set of 120 licence-clean Flickr photos (`/tmp/hd-panel2/`, deduped against every earlier pool), compared before the smile fix (2da416c) and after (83addda). Do not tune on it.
  - **Strong smiles (55):** median corner error 0.047 → 0.015. Blind preference: current 12, pre-smile 6, tie 2.
  - **Asymmetric side:** 4/8 correct (bar 2/3, fail).
  - **Neutral faces:** 4/31 gained a slight smile through #45's mild path. The detector reads mildly raised corners on all four.
  - **Geometry medians:** jaw +0.42 and mouthWidth +0.37, mostly from #45 (#46 recovers half the mouth width); eyeOpen +0.34, noisy in both steps. Few rows move by more than 2 pp.
  - **Skin:** unchanged.
  - The pre-registered bars and the attribution are under "Panel2 check" and "Panel2 attribution" in `/tmp/hd-mouth/criteria.md`.
- **Lid-tint rescue: PARKED (2026-12-25).** Branch `feat/match-lid-tint` (590e33b) is eval-only: a terminal tint choice of current, half or neutral, applied on a frozen post-fit mesh.
  - **Parity:** held on every row.
  - **Changes:** the selector changed 6 rows, but only 1 of the 14 confirmed-cast faces.
  - **Rim a\* on cast faces:** 1.047 → 1.046 (bar: 20% lower).
  - **Blind review:** 1 for the new tint, 2 against, 11 ties.
  - **Visible change:** at most 4–9 grey levels.
  - **Conclusion:** `skinLidRed` alone is too weak a lever for the grey/olive under-lid cast. Panel2 stayed sealed.
  - Levers and criteria: `/tmp/hd-mouth/criteria.md`.
- **Lid-rim runaway: PARKED.** On 6/86 rows `skinLidRed` ends at ±100. A step cap missed the redder-rim bar (18 against ≤ 16). Cap + rim term in the shared loss missed 4 bars. Untried: choose the lid control separately from the skin best-pass. Branch `feat/match-lid-runaway` d32c4ee; notes in `/tmp/hd-rim/criteria-runaway.md`.
- **Nose: PARKED after P2e (2026-12-19).** P2e added expression-paired training (neutral + smiling renders of the same face, consistency loss, λ 0.1 chosen on held-out pairs). Gate 3 still fails: M2 0.329, M3 0.230, M4 0.20003 vs < 0.2. At equal length the loss moves gate 3 by only −0.01 to −0.02 of a step; M2 does not respond. P2e code is on `feat/nose-synth` (ae11b95 and later); its outputs are in `~/workspace/nose-train/archive/p2e/`. Before P2e: branch `feat/nose-synth` @ f38f1f0 on fork. Criteria, results and parked notes are in the criteria file archived at `~/workspace/nose-train/archive/`. It is a synthetic-trained dense 607-vertex landmark net (stage 1 whole face, stage 2 native nose crop, stage 3 native chin crop). Gates 1, 2, 4 and 5 pass (held-out 0.40% IOD, slopes ~1.0). Gate 3 (smile consistency) fails: M2 0.332, M3 0.256, M4 0.238 vs a 0.20 limit. Training ran on the homelab cluster GPU (ad hoc namespace; stt-nemotron scaled down during jobs and restored).
- **Open PRs (2026-12-19):** #12 `feat/match-pose-eval` (pose agent), #15 DRAFT `feat/match-pose-arms`, #16 DRAFT parked `feat/match-pose-seed-arms`, #7 DRAFT parked `feat/match-nose-vlm`. #7 is the vision-model nose fit (Civitai orchestrator, `google/gemini-3.6-flash`); it failed 4 rounds of pre-registered criteria, 874 Buzz spent, and its plumbing + results are in the PR body. `feat/match-nose` @ 152e02e is an earlier landmark attempt, not accepted.
- **Still open:**
  - The pose agent (`feat/match-pose-eval`) resumes after Dec 22 and needs a rebase onto main.
  - **Mouth pose: parked, no code** (criteria and results in `/tmp/hd-expr/criteria.md`). MediaPipe reads a lip bite as an open mouth with a raised upper lip (lip roll 0), so a "lips closed" threshold never fires on bites; the one public case (gambian) is a detector misread. A fix needs a bite detector or a check against the render, and no derivation row has a bite.
  - **Red lid rims:** render rim redder than the photo on 30/33 rows (judged median +6.3 a*), mostly the under-eye skin taking the cheek's hue. No existing control moves it more than 2.2 a*; it needs a new under-eye hue control in the skin material plus a fit term. The sclera stays pink (~8.7 a* vs 2–6 in clear-eyed photos) from the sclera material itself.
  - The `if(iris)matchedEyes(...)` call in `solve.js` has no unit test (needs a synthetic atlas for `estimate()`); the eval shows it runs on 43/43 matched rows.
  - Progress side-by-sides (photo | Dec 16 base-a | now), built by `/tmp/hd-eval/tools/sbs-progress.py`: public `/tmp/hd-eval/sbs-progress-public.png`; the operator's row only under `/tmp/hd-eval/private/`.
- **Nothing is serving.** The 5848 editor + 5868 Companion (run from `humanoit-drop`) are down. Not verified in the browser since PR #6.

## Next steps (ranked)
0. humanoit: **SHIPPED #55 (870de61): opt-in "Match opening" picker choice.** Follow-ups are listed below. The automatic opening fit is still unconfirmed.
   - **Study path** (`feat/match-seam`, merged):
     - Stage 1 reachability passed (e47d051).
     - Stage 2 dev gate: STOP, because the closed targets were already closed.
     - The pre-registered independent check on the 44-photo set (now SPENT) was also a STOP. On 19 under-open faces the opening scored 13 wins, 0 losses, 5 ties and 1 "?". The exact tail was .084; it needed 14/19. On the full 44 there were 3 losses: false teeth on two sealed smiles, and over-opening on one open mouth.
   - **Shipped variant:** preview guards (open only; never increase the lower-crown count or span). Dev result: 7 wins, 1 loss, 3 ties on 11 changes. That is in-sample only, so it ships as a user choice and Matched stays the default.
   - **Parser:** EasyPortrait BiSeNetV2. The operator accepted local use with a user-supplied checkpoint (2026-12-25). Companion converts `bisenet-fp.pth` locally to the pinned `mouth-parser.bin`. Nothing is bundled or downloaded.
   - **Probe shadow fix (8ed8134):** picker probes now use their own key-light shadow target. This removed an intermittent PNG-only capture drift.
   - **Audit:** round 0 gave D1–D4 (all fixed) and Q1 (answered). Round 1 had no 🔴. Two 🟢 items are still open: Companion conversion is synchronous, and a hosted build fetches the parser from the site root.
   - **Next** (forcing: none):
     - (a) DONE in #57 (f48cc8b). A depth-first pre-reject plus dropping the 5 seed trials cut full reads from 355 to 199 on the dev replay, with decisions and poses unchanged. On the GPU the opening cell is −1.5 s and the seven are −73 ms (median). Overlapping inference with the seven was tried and rejected: +1.08 s on the seven under the 2-core pin.
     - (b) DONE in #57. The worker is cancellable (on hide, a new offer, project change, editor task or moved figure), and conversion errors are specific.
     - (c) A future automatic claim needs about 60 fresh, baseline-defined under-open faces, plus sealed and lower controls with mouth-centred side labels (Codex report-seam4).
     - (d) The lower-lip catch is still not reproduced; bite realism stays parked.
   - **Codex:** session `01a29ead-ad3c-7dd0-841d-885cb88fca32`. Resume with `cd /home/zach/workspace/humanoit-mouth-cx; codex exec resume <id> -`. Reports: `/tmp/hd-mouth-cx/report-seam{2..7}.md`.
   - **Importing bundles:** verify each file against the worktree, then `read-tree` plus `switch -c` (or `merge --ff-only`), then `git push fork`.
1. humanoit: Codex's fresh-look roadmap (`/tmp/hd-mouth-cx/report-fresh.md`), ranked by likeness gain on the operator photo:
   - (a) **Hair: SHIPPED #59 (d744849): opt-in "Gathered styles" shelf** under Hair → Hairstyle → Library, with low ponytail and low pigtails. The shelf works as follows:
     - Handles for tie height, spacing, length, parting and fringe, with a preview.
     - Apply is one undoable step, and the controls are restored when the project is reopened.
     - Assets use the `gather-v1:` registry plus export terms and draft-sweep.
     - Project load fails closed on bad gather metadata.
     - **Plan and registrations:** `/tmp/hd-mouth-cx/plan-hair.md`, with dated amendments. Codex reports: `report-hair0..7.md`.
     - **Stage 1 (12 dev references): registered STOP.**
     - Structure scored 10/12 (paired 4/4), but preference scored 7 wins on 9 eligible against a bar of ≥8/12.
     - The loose styles h_01 and h_02 collapse in profile (a ledge at ear height).
     - The gathered styles were 8/8 structure-correct, with 5/5 unanimous wins where eligible.
     - Votes are in `/tmp/hd-hair-review/r1–3.json`.
     - **Operator decision (2026-12-25):** continue with ties only; loose is parked. This is a post-hoc scope change, so a product claim needs a fresh confirmation.
     - **#59 audit:** round 0 dropped Twin twists (D1). Round 1 had no 🔴; its 🟡 items were fixed in 17b0c73. On the GPU stock shelf at 17b0c73, the first preview took 682 ms and both took 1273 ms (medians); all 7 heads passed.
     - **Head-tilt fix SHIPPED #61 (41cf81e):** the hair draft measures tilted heads in a levelled eye frame and accepts eye-line roll up to 26° (was about 6.9°; upstream `photo-hair.py` still refuses above .12). The operator accepted the output change inside the old tolerance (round-0 Q1). Round 1 had no 🔴. GPU rotation check: 24/24 eligible loose sources within ±25°, 4/4 refused at ±30°.
       - Open note (recorded on #61): `hair.js` `measureHair`'s fringe box is not levelled for tilted faces.
     - **Gathered confirmation: final verdict INCONCLUSIVE on support (2026-12-25), registered before collection. Nothing was selected, fitted, rendered or voted on.**
       - Three collection rounds: `/tmp/hd-gather-conf{,2,3}` (96 candidates, 2,146 requests). Blinded readers labelled 85 (A/B agreed on 74; C broke 11 ties).
       - Eligible distinct subjects at 6233d8f: single 10 (bar 12), paired 12, controls 16. Sources for single-tie photos are exhausted.
       - The tilt fix raised eligibility on the first 49 from 21 to 36.
       - The shelf stays opt-in with no likeness claim. The sets are still unseen by development: **do not tune on them.**
     - **Hair item CLOSED** (operator choice 2026-12-25: move to the lower-face refit, item (c)).
   - (b) Seam/opening: shipped as an opt-in picker choice (item 0).
   - (c) **CLOSED (stage-0 STOP): lower-contour refit at the delivered expression** (operator choice 2026-12-25). A smile of ≥ .4 currently zeroes the lower-face landmarks, and identity is never refit after pull drops. Also, face and jaw (+9.3% and +7.3%) share the eye-span denominator, while jaw-to-face width is actually −1.8%.
     - Plan with criteria frozen before measurement: `/tmp/hd-mouth-cx/plan-contour.md`. Instrument: `feat/match-contour` (9fe1d5e, eval-only, no `src/` change; pushed to fork, not a PR). Codex report: `report-contour0.md`.
     - **Stage 0: registered STOP (2026-12-25).** On 26/26 public front smiles at least 40% of the jaw outline is switched off (that half holds), but the smile hardly moves the fitted jaw shape: only 12/25 rows move more than .25 pp against a bar of 2/3, and the median is .20. Refitting at the delivered expression did not help either: 8/25 wins and a median gain of 0; on 10 rows the fit changed nothing. The pilot was identical to the control and between-run noise was 0. Output: `/tmp/hd-mouth-cx/contour0-gpu.diwBOd0F`; amendment in `plan-contour.md`.
     - **Item CLOSED.** There was no stage 1 and no public call for donor photos.
   - (d) **CLOSED (2026-12-26): optional photo-light preview.** A front drop never runs `fitLight` (`appearance/solve.js` runs it only in light modes). Plan and dated amendments: `/tmp/hd-mouth-cx/plan-light.md`. Instrument: `feat/match-light` (f4a2721, eval-only, pushed to fork, not a PR). Codex reports: `report-light0..4.md`.
     - Stage 0 (GPU, 126 rows × 2): INCONCLUSIVE on missing even-lit controls (1, needs 8). Hair and display processing do not explain the lightness gap. The light search cut the cheek-gradient error 20.6 → 1.8, but that score is effectively in-sample (fit and score gains correlate .994).
     - Control top-up stopped after batch 1 (`/tmp/hd-light-ctrl`): 0/7 visually even studio headshots passed the cheek proxy (|ΔL*| 5–21). The proxy does not track how evenly lit a face looks.
     - Stage 0b blinded visual check (3 readers, 44 panels, frozen bars): relit won only 11/38 (bar 20) and drew 3 majority harms (cap 2). Registered INCONCLUSIVE (5 rows lacked safety votes), but neither bar is reachable. No preview.
   - (e) **CLOSED (2026-12-26): separate lip gloss from facial oil.** Plan and amendment: `/tmp/hd-mouth-cx/plan-gloss.md`. Instrument: `feat/match-gloss` (604eb1e, eval-only, pushed to fork, not a PR).
     - Stage 0a found 31 usable public mouths. Three blind readers agreed on only 2 glossy and 10 matte lips, against a bar of ≥6 per class, so the result is INCONCLUSIVE on support and nothing was rendered.
     - Descriptive only: the existing lip estimator called all 10 agreed-matte lips glossy.
     - Advancing would need consented paired captures (gloss on and off, same person), which means contacting third parties.
   - **The roadmap in `report-fresh.md` is exhausted** as of 2026-12-26: (a), (c), (d) and (e) stopped or were inconclusive under pre-registered tests; (b) shipped opt-in; (f) is parked.
   - **EFFORT STOPPED (operator decision, 2026-12-26).**
     - **Closing judgement:** the operator viewed a private side-by-side of their reference photo against current main (69f880d) and judged the match not close; it reads as a different, older person. The closing condition was therefore not met, and the operator chose to stop.
     - **Ceiling test** (coordinator, local, about 4 h, private outputs only under `/tmp/hd-eval/private/ceiling`; harness copy in `/tmp/hd-eval/tools/ceiling/`): hand-tuning with every lever reached "younger generic woman", not a likeness. Write-up: `/tmp/hd-eval/private/gap-analysis-69f880d.md` (private; never commit).
     - **Code facts found (public, rig properties):**
       - `head.values` sliders move the fitted surface only about 2–11 mm at ±100, and the match also caps them at ±55 (`auto-align/controls.js:29`).
       - Stronger levers exist and the match never writes them: `head.transforms` with `bounds:false` (per-region ±35 mm, ±70°, ×0.5–1.65), `head.precision` points (exact vertex offsets ≤20 mm), `head.scale` and `dna:` neutrals (`head/library.js` `registerNeutral`).
       - There is no built-in library of real face identities.
       - Defaults that make a fit look older: the `nocturne` light preset, the fitted skin seed, and auto-applied eye makeup.
       - The gather shelf has no long wispy fringe option.
     - **Only credible route if reopened:** a whole-face identity source. Reconstruct a dense face shape from the photo and load it as a `dna:` neutral, plus a groom with long wispy bangs and photo skin projection. Multi-week, uncertain payoff; needs a written plan and a go/no-go test first.
   - (f) Loose hair regrooming (parked from stage 1; needs a fix for the profile ledge and a fresh test).
   - forcing: user
2. humanoit: pose #15 (`feat/match-pose-arms` ba12eac, draft) misses criterion 1 by about 1°. #16 is parked. forcing: none
3. humanoit: nose drop time and memory in a GPU browser, plus a before/after visual check. forcing: none
4. humanoit: close the superseded drafts #7 and #29 (ask the operator). forcing: user
5. humanoit: parked; reopen only on new evidence. forcing: none
   - Automatic bite.
   - Bite realism: 3 procedural correctives plus an 8-version sculpt (`feat/head-lip-catch`). The artist brief is in `/tmp/hd-mouth-cx/report-lipcatch3.md`.
   - Lid-rim runaway.
   - Lid tint: `skinLidRed` is too weak.
7. humanoit: nose accuracy beyond P3d (`feat/nose-synth`). forcing: none
8. humanoit: skin drift ideas (target the light from the studio light; beard mask). forcing: none
9. humanoit: wrap-up cleanup. forcing: none
   - Worktrees: DONE 2026-12-26. 21 worktrees were removed after checking each was clean and its commit was on the fork. The local `feat/match-pose-eval` tip 42c6e29 had diverged from the fork, so it was pushed to `fork/backup/match-pose-eval-local` first. Remaining: the base clone, `humanoit-doc-seam` and `/tmp/hd-skin/wt-main` (restricted; untouched). Codex's working tree `humanoit-mouth-cx` is gone, so recreate it from a fork branch before resuming that Codex session.
   - `/tmp` scratch was left in place by choice (cheap, partly sealed, and needed if the reconstruction route is ever taken).
   - Scratch: `/tmp/hd-mouth*`, `/tmp/hd-mouth-cx`, `/tmp/hd-mouth-vlm*`, `/tmp/hd-lipsculpt` (restricted derived asset), `/tmp/rx-review-*`, `/tmp/hd-panel2*` (sealed), `/tmp/hd-hair-*`, `/tmp/hd-gather-conf*` and `/tmp/hd-gather-read*` (keep: unseen by development, reusable for a future hair confirmation), `/tmp/hd-mouth-cx/contour0-gpu.*`, `/tmp/hd-mouth-cx/light0-gpu.*`, `light-stills.*`, `light-visual-review`, `/tmp/hd-light-ctrl{,-tools}`, `/tmp/hd-light-read{1,2,3}`, `/tmp/hd-light-keyhash.txt`.
   - Private operator data: everything under `/tmp/hd-eval/private` (mode 700), plus `~/opening-study.*` and `~/opening-picker.*`. Keep it until the effort ends.

## Defects (batched)
- Upper-lip measure +1.11 vs +1.0 tolerance after PR #9 on 4 rows — accepted: committed values identical outside hair (detector reads a render with different hair).
- Obama hair possibly too light grey after PR #9.
- Mouth slider still at limit on 6/23 faces after PR #10.
- burnettside (side view, pose reads wide shoulders) was skipped, is now fitted as Back.
- Toast still starts "Close-up" for upper-body photos that now get face fits (left alone in #10 because PR #7 edits the adjacent line).
- Profiles/turned-away heads get no detection (5 eval rows; a low-confidence retry produced fake faces, not shipped); capback: face detected on a cap blocks Back.
- No darker-skinned freckled face in the eval set; arm-fit priors unmeasured (the eval has no arm metric).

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

- **Privacy:** the operator's reference photo (in ~/Downloads; ask for it) and anything derived from it never go in git, commit messages or PR bodies. Private rows/crops live only under `/tmp/*/private`.
- **Generalisation (memory `feedback-generalize-not-overfit-photo`):** pre-state criteria before running; constants come from sweeps or stated rationale; judge on medians across the eval set + crops; two eval runs on the same code agree exactly (noise floor 0), but tiny input changes move fits a lot, so only large consistent effects count.
- **Eval set:** images in `/tmp/hd-eval/img` (NOT in git; licences in `/tmp/hd-eval/tools/meta`), manifest `tests/app/fixtures/match-eval-manifest.json`, harness `scripts/qa/match-eval/`, README `/tmp/hd-eval/README.md`. `/tmp` dies on reboot → re-download with `scripts/qa/match-eval/download.mjs`.
- **Tests:** `HUMANOIT_PACKAGES_ROOT=$HOME/Humanoit/PrivateAssets/Companion/Packages HUMANOIT_EPIC_ROOT=/tmp/hd-epic node --test --test-reporter=tap --test-concurrency=1 tests/app/<file>`; read `# pass/# fail` (default reporter output doesn't match a TAP grep — use `--test-reporter=tap`). `/tmp/hd-epic` is a symlink overlay of the split Epic Runtime/Tables dirs (rebuild after reboot). Worktrees symlink `node_modules` from `humanoit-refine` (keep it until the effort ends). Last measured on bb60c26 head of #10: 158/158.
- **Civitai orchestrator:** ignores `image_url` (model answers blind) — use camelCase `imageUrl`; `reasoningEffort: "minimal"`; identical calls billed 1–10 Buzz. Token = civitai CLI OAuth (≈1 h), never refresh it from a second process (refresh-token rotation logs the CLI out).
- **Agents after a crash:** resuming via SendMessage spawned a DUPLICATE of each running agent (both edited the same worktree/branch; nose branch was reset + re-split at 23:09). Check for a still-live old instance before resuming.
- **Host load:** at load 35–50 the devrc heavy-command hook times out (>5 s) and fails CLOSED with a misleading "guard_core.py must sit beside this hook" message — it's load, not a missing file.
- **Outbound requests:** subagents twice put the operator's email in a "polite" User-Agent when calling public APIs (Poly Haven 2026-12-18, Openverse 2026-12-20; one request each). Every brief that may call the web must forbid the operator's name or email in any request.
- **Eval runs on this host (2026-12-21):**
  - A host reaper kills any process over ~200% CPU, so pin every eval's Vite, run.mjs and Chromium to exactly 2 cores (`taskset -c 0,1` / `2,3`), with separate cores per concurrent eval. Two evals sharing 0,1 doubled row times, and moving one to 4 cores got its Chromium reaped.
  - Renders are byte-identical across core pairs (verified).
  - Under load the Vite dev server sometimes times out serving `editor.js`. Re-run that row into the same run dir at the same sha; never stitch different runs.
  - Worktrees need a node_modules with `onnxruntime-web` since #34 (e.g. `humanoit-match-nose/node_modules`). A tree without it fails `licenses.test.mjs` and silently skips the nose step.
  - The nose models for evals live in `/tmp/hd-nose-fit/packages` (pass it as `HUMANOIT_PACKAGES_ROOT`). The default Packages root lacks them, so the nose step skips.
- **Audit ladder:** a claims block must cover the fix range (`--audited <tip the round read>`). Posting a self-range (X..X) makes the next round refuse to assemble.
- **Host saturation (2026-12-20):** load ~90 with 4 agents plus other sessions; k3s restarted twice and the orchestrating session crashed twice. Run evals at `--jobs 2`, and re-run cut-off runs cleanly instead of stitching rows.
- `/proc/<pid>/cmdline` has NULs: the `grep` wrapper (ugrep) won't match it; use `tr '\0' ' ' </proc/<pid>/cmdline | command grep -q …`.
- **Browser:** `browser_read` with `url` opened a NEW tab (hits "Another Humanoit tab is using the editor"); reload the existing tab via `browser_eval` `location.reload()` instead. Drop recipe: fetch `/hdtest/<img>` → File → DataTransfer → dragenter/dragover/drop at `.viewport` centre; toasts via MutationObserver into `window.__hdToasts`. Test images must be served from `<tree>/output/web/hdtest/` (CSP) and are wiped by every rebuild.
- **Ruled out:** nose width from MediaPipe landmarks — alar points track rig width ~0.15× and the smile ~1.5×; a broad nose and the operator's small one read the same ratio. via: measurement
- **Ruled out:** pairwise vision-model nose comparison — systematic "photo wider" bias, 7/8 noses widened. via: measurement
- **Ruled out:** forced-choice vision-model nose fit — render-vs-render exact 53% width / 57% length; live photos swing to range ends, test-retest 8/16. via: measurement
- **Ruled out (skin drift):** 168 texel-selection variants. None was feasible against criteria written first. via: measurement
- **Ruled out (skin drift):** a lighting-aware, shading-removed target, 30 variants. 0 feasible; it darkens fair, evenly lit faces. via: measurement
- **Round B2 findings:** teenboy's mauve comes from the scene's cast (his teeth read blue). A full correction conflicts with `skinRaw`, which scores against the raw photo. laughboy is split-lit, and the glare cap drops the sunlit side.
- **Nose gate-3 options, with costs:**
  - paired smile/neutral consistency loss: ~half a day plus ~6 h
  - 768 px renders with a 384 px stage-2 input: ~1 day
  - multi-photo median: needs a gate decision
  - beards/eyewear assets: days

## How to verify
```bash
R=/home/zach/workspace/humanoit; git -C $R fetch fork
gh pr list -R ZacxDev/humanoit --state all --limit 12
# demo on fork/main:
git -C $R-drop checkout --detach fork/main
cd $R-drop && HUMANOIT_CHARACTER_PYTHON=/home/zach/Humanoit/PrivateAssets/Companion/character-python312-venv/bin/python node companion/main.mjs   # :5868
npm --prefix $R-drop run dev -- --port 5848                                                                                              # :5848/editor
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:5848/editor
# scoped tests (from a worktree at the sha under test):
HUMANOIT_PACKAGES_ROOT=$HOME/Humanoit/PrivateAssets/Companion/Packages HUMANOIT_EPIC_ROOT=/tmp/hd-epic node --test --test-reporter=tap --test-concurrency=1 tests/app/match-image*.test.mjs tests/app/match-eval.test.mjs tests/app/upper-body-fit.test.mjs tests/app/body-fit.test.mjs tests/app/appearance-skin-tone.test.mjs
```
Eval: see `/tmp/hd-eval/README.md` and `scripts/qa/match-eval/README.md` (run.mjs → report.mjs / compare.mjs → **gate.mjs**).
**The eval renders on the GPU by default** (ANGLE/OpenGL, since #37):
- A 33-row run takes ~15–20 min, pinned to 2 cores.
- `--software` gives SwiftShader, which takes hours.
- The bar file is GPU-measured. The gate refuses (exit 2) a run on any other renderer, and so do report and compare across renderers.
- A GPU run exits 3 if Chromium falls back to software rendering.

Example:
```bash
HUMANOIT_URL=http://127.0.0.1:5896/ CHROME=<chromium> HUMANOIT_PACKAGES_ROOT=<packages> taskset -c 2,3 node scripts/qa/match-eval/run.mjs --jobs 1 --out /tmp/hd-eval/runs/<name>
grep renderer /tmp/hd-eval/runs/<name>/meta.json   # must be the bar file's renderer (ANGLE … NVIDIA … OpenGL 4.5.0)
```
**Required for every skin/appearance PR:** a full run of all bar rows, then `node scripts/qa/match-eval/gate.mjs <run> --gate tests/app/fixtures/match-eval-skin-best.json --tol 0.5`. Paste its output in the PR body; audits check it. Before merging, rebase onto current main, re-run the eval and the gate, and paste that output too (the gate checks the branch, not the merged tree). A regression is fixed or recorded as accepted with a reason (`scripts/qa/match-eval/README.md`). An improvement commits the `--update`d best.json.
## Open investigations — live diagnosis state
### Skin renders wrong on some faces (curlysenior fair woman → dark brown)
- as-of: 2026-12-17. **Superseded 2026-12-19:** skin landed in #17–#22 (median skinRaw.dE 12.9 → 3.2, see State now). Kept for its ruled-out list; its "Next probe" is done.
- **Symptom + exact repro:** run the eval on fork/main, look at curlysenior-face crop (e.g. `/tmp/hd-appear/crops-hair.png`): fair elderly woman renders dark brown.
- **Observed (with values):** photo chin/jaw zones read L* 37/26 (hand + shadow), nose bridge 69 (bluish highlight); old jaw-weighted mix → base ≈ L* 30, render L* 31.6. Old sclera reference [1,.97,.94] vs measured G/R .86, B/R .80 → red cut on all 25 measured photos (hirono a*/b* 23/26 → 0.5/6.5). Chin/jaw mix sweep 0.65/0.35/0: skin ΔE 6.45/5.55/4.83 but hue jumps (3.70/1.70/3.65) — not consistent, not shipped.
- **Ruled out:** dark-skin-specific error — median |ΔL| 5.0 (L<66) vs 4.8 (lighter) over 21 faces. via: measurement
- **Ruled out:** "main renders the Gambian woman pale" — main commits skin #4e4e42, render L within 0.1 of the photo; the pale crop came from a harness that rendered the unmatched state. via: measurement
- **Ruled out:** white-balance clamp causing hue loss — gambian gains ×0.98/1.01/1.01, no clamp hit. via: measurement
- **Next probe:** with load < ~12, in `/home/zach/workspace/humanoit-skin`: run the bb60c26 baseline on the 23 judged face rows (`scripts/qa/match-eval/run.mjs`, see `/tmp/hd-eval/README.md`), then the branch, then `compare.mjs` on `skinRaw` against `/tmp/hd-skin/criteria.md` (curlysenior must land in the light-skin range; dark faces stay dark); make crops.
### Gambian face features placed one eye-height low by MediaPipe
- as-of: 2026-12-17
- **Observed:** causes her grey eye colour (#676b68 sampled from lower lid/cheek), +28% eye opening, +35% nose length. Iris-vs-skin ΔE 8.5 vs ~30+ on every other face, but the set has only one face with skin L* < 50, so a gate on it can't be shown safe. Not built.
