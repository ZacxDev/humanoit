# Plan: closed-loop nose fit in the photo match

Operator decision (2026-12-21): ship the P3 closed-loop nose fitter as an improvement to the photo drop. The absolute
recovery bar (≤ 10 slider units) stays a future target; acceptance is no regression on the match eval plus a smaller
real-photo nose gap (criteria: `/tmp/hd-nose-fit/criteria.md`, written before any eval run). Research record:
ZacxDev/humanoit `feat/nose-synth` (`scripts/synth/fit/`, `scripts/synth/train/`) and its criteria file.

## Where inference runs: in the browser (onnxruntime-web, WASM)

- The editor already runs its photo detectors in the browser (MediaPipe tasks-vision, CPU/WASM) with model files from
  the package catalog. The network follows the same route: three ONNX models fetched with `modelBytes(id)` (SHA-256
  checked), run by `onnxruntime-web` on the WASM backend.
- Rejected: the Companion's managed Python. Its only torch environment (SAFE-Hair) refuses Linux and has no
  torchvision; a new torch lock set would be a ~1 GB per-platform install for a ~0.1 s/inference model.
- Cost: one new dependency (`onnxruntime-web`, MIT; its WASM files, ~10–25 MB, enter the web build and installer —
  checked with `packages:audit` and `licenses:check`); CPU inference of a ResNet-34 at 256 px per stage, measured per
  stage in the eval (criteria item 3). No GPU or Companion process is required.

## Models and packaging

- Three networks, the P3d research net: stage 1 (whole face, `p2/stage1b/best.pt`), stage 2L (native nose crop),
  stage 3L (native chin crop). Each exports to one ONNX graph that contains the input normalisation, the network,
  the soft-argmax and the point heads: input `[1,3,256,256]` float in [0,1]; outputs `xy [1,607,2]` (crop px),
  `logvar [1,607]`, `vis [1,607,3]`. Export parity is checked against torch on fixed inputs before use.
- Size: ~89 MB fp32 each, ~267 MB together (fp16 storage is a later option). They are package-catalog models (`models`
  in `services/package-catalog.mjs`: `nose-face`, `nose-crop`, `nose-chin`) with title, use, bytes, SHA-256, revision,
  publisher, licence and terms, like the MediaPipe entries. **They are part of the default one-click download** of the
  editor files (operator decision, PR #34 round 0), like the MediaPipe models, and can also be installed through
  **Settings → Integrations → Packages**. Until they are installed the nose step skips silently. `docs/packages.md`
  and `LICENSES.md` gain an entry.
- The weights never enter Git, the web build or the installer.
- **Rights — decided:** the networks are ours (random initialisation, trained only on synthetic renders of the
  editor's head, which may carry Epic terms of its own; see `LICENSES.md`). The operator released them under MIT, like
  the repository. The catalog `url`s point at the fork's `nose-models-v1` release, published after the PR's audit.

## Candidate renders inside the editor

- The fit renders the current state from the photo's fitted front camera, exactly as `frontProbe`
  (`src/app/auto-align/fit-iris.js`) does for the mouth width, with the matched look in studio shade (so skin tone and
  appearance already match the photo). No HDRI, estimator or second lighting: research arm "canonical".
- As built (changed from the first draft, which rendered the whole 640 x 768 frame and read it like the photo): the
  probe camera is `frontProbe`'s (shared as `probeView`, `src/app/auto-align/probe-view.js`), but each candidate is
  rendered as a **native 512 px view** of the nose region through `camera.setViewOffset`, framed from the exact
  projected rig vertices (the 12 measure points), so a render needs only the stage-2 network on a crop framed from
  exact points (as the research harness frames renders), and no stage-1 pass. The chin is read once, from a native
  chin view of the start state, and reused for every candidate (the chin does not move with the four nose sliders).
- The photo is read with the research pipeline's photo path: stage 1 on a square crop around the MediaPipe face box,
  refined twice on the network's own points; stage 2 and stage 3 crop the photo (long side capped at 2048 px) around the
  stage-1 nasion/subnasale and chin points. Readings are the research measures M1..M4 (alar width / inter-canthal,
  nose length / face height, tip offset / nose length, alar flare) in P2 steps.

## Where it sits in the match

- A new plan step `nose` after `mouth` (front close-up, editable identity, front face fit registered): it needs the
  face placement and the matched look. It writes `head.values.noseWidth/noseLength/tipAngle` and
  `head.anatomy.{left,right}.wingFlare` — already inside the face step's allowed `head` path. One applied result per
  match, committed with the other steps in the single undoable edit; the summary toast names the nose fit.

## What it fits

- noseWidth, noseLength, tipAngle (research sliders; wingFlare was dropped from the fit in `feat/nose-no-wingflare`
  after the GPU eval, and stays manual). Fitter unchanged from P3: forward-difference Jacobian
  (25 units), ridge 0.02, step ≤ 40 per slider, at most 4 iterations, travel cap 55 from the face fit's values, slider
  range ±100, accepted only if the re-rendered reading improves.
- Protections as faceControls: no pinned point displaced, no folded triangle against the start, motion guard (blink,
  smile, jaw open, rest). A step that fails is halved (at most twice), else the fit stops.

## Failure behaviour

- No model package, Companion down (package status unreachable), no face, a locked identity, no front face fit, a
  render that fails, an inference error: the step is skipped silently (no error toast; a skipped-step note at most),
  the look and the head are unchanged, and the rest of the match is unaffected. The fit never opens the package setup
  dialog (status is checked non-interactively).

## Tests

- Public tier (no models): fitter maths, the measures, crop/frame matrices, bilinear crop, the step's skip paths, the
  plan entry — literal expected values, mutation-checked.
- Private tier (skips without the models): ONNX-vs-torch parity on fixed inputs, one end-to-end read of a synthetic
  render.
