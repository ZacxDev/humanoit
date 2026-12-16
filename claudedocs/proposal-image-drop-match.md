# Proposal: drop an image on the viewport → character matches what's visible — 2026-12-16

Status: PROPOSAL (not implemented). Target: ZacxDev/humanoit fork, feature branch + PR per slice.

## Operator decisions (fixed)
- Region detection: MediaPipe landmarks (Face, Pose, + new HandLandmarker), deterministic; Gemini via Companion only as fallback (ambiguous body view, hair on back views). Gemini opt-in, off by default.
- May change: shape (face + body), appearance (skin/eyes/brows), hair (colour; style stretch), pose/expression.
- Apply immediately as ONE undo step (`ctx.edit`), toast summarises per-region changes + low-confidence skips.

## Findings that shape the design
- `autoAlign` (`src/app/auto-align/index.js:145`) and `solveAppearance` (`src/app/appearance/solve.js:177`) each call `ctx.edit` + `ctx.notify` themselves → must split into compute/apply or a chain produces several undo steps.
- Fitters take a Reference-board "pair" (`angle`, `key`, `item()`, `layer.img`); commit writes `s.attachments[key]` → needs a headless pair.
- `features.js:40,48` already handles a Back view (shoulder swap, skip nose).

## Pipeline
drop → decode → detect (Face/Pose/Hand) → classify regions + view → plan → fitters chained on one detached state → one `ctx.edit` → toast.

Modify:
- `src/app/dialogs.js:264-269` — window drop: image file, no dialog open, target inside `.viewport` → `matchImage(ctx,file)` (reference cells already stopPropagation).
- `src/app/auto-align/index.js` — split `computeAlign(ctx,pairs,face,scope,{base,progress})` + pure `applyAlign(s,outcome)` (from :145-156); `autoAlign` becomes a thin wrapper; `:80` `let state=base??ctx.snapshot()`.
- `src/app/appearance/solve.js:138-171` — `computeAppearance` / `applyAppearance`.
- `src/app/auto-align/detect.js:7-18` — face `outputFaceBlendshapes` + `outputFacialTransformationMatrixes`; add `hand` HandLandmarker.
- `services/package-catalog.mjs:45-52` — `hand_landmarker.task` entry (Apache-2.0; pin bytes/sha at implementation).
- `src/app/editor.js:92` — `notify` optional duration (2.8 s too short).

Add `src/app/match-image/`: `index.js` (orchestrator), `classify.js` (pure), `plan.js` (region → fitter + allowed state paths), `pair.js` (`headlessPair`), `expression.js`, `fit-hands.js`, `hair-color.js`, `diff.js`.

## Classifier (deterministic)
- Landmark visible at confidence ≥ 0.5 (`min(visibility,presence)`, already 0 at image edge).
- Pose groups: head 0-10, torso 11/12/23/24 (≥3), arms 13-16, hands 15-22 or HandLandmarker, legs 23-28, feet 27-32.
- Region confidence = mean visibility × visible fraction. Apply ≥ 0.6; 0.35–0.6 → "skipped (low confidence)"; < 0.35 → absent, silent.
- Close-up: face box (10→152) ≥ 0.25 of image height, or face without pose → face portrait path.
- Face yaw (transform matrix): < 20° Front; > 55° profile; between → appearance + expression only, no shape.
- Body view: `w = x11 − x12` / torso length. |w| < 0.35 → Side. Front = w>0 + face hit + nose ≥ 0.6; Back = w<0 + no face + nose/eyes < 0.4. Agreement → conf 0.9, else `ambiguous`. (Pose often mirrors a back as a front, so shoulder order alone is not trusted.)
- Gemini only when: ambiguous view with torso visible, or hair needed with no face visible; and capability + setting enabled. Otherwise skip with "view unclear". Spy test: never called at high deterministic confidence.

## Companion route (slice 4)
`/api/forma-match/status` (GET), `/api/forma-match/classify` (POST) in `companion/server.mjs:6-25`; `match` in `selectedStatus` regex `:29`; register in `companion/main.mjs:45,68`, `vite.config.js:26`, `src/platform/web/companion.js:15-23`; `geminiMatch` switch in `services/api-keys.mjs:13`. `services/match.mjs` cloned from `lips.mjs` (origin + `x-forma`, UUID replay guard, no provider error passthrough, injectable fetcher).
- Request: `{requestId, image: data:image/jpeg;base64 (≤768 px long side, ≤600 KB, magic-checked), ask:["view","hair"]}`
- Response (Gemini structured output, re-validated server-side): `{view: front|back|side|three_quarter|unknown, viewConfidence, regions:{head|torso|arms|hands|legs|feet:{visible,confidence}}, hair:{visible,color:#rrggbb,length:bald|buzz|short|medium|long,texture:straight|wavy|curly|coily,confidence}}`. Off-enum → invalid. Fills gaps only, never overrides landmarks.

## Per-region fit
| Region | Fitter | Writes only |
|---|---|---|
| Face shape (Front/profile) | `computeAlign(face=true,'face'/'shape')` | `head` shape sliders (+`angles` if pitch) |
| Expression | new `expression.js`: ARKit blendshapes → `head/catalog.js:78-109` ids | `head.expression` |
| Appearance | `computeAppearance('all'` / `'skin'` if rigged) | `look` skin/eyes/lips, `head` brows/cheeks |
| Body + pose | `computeAlign(face=false)` angle Front/Side/Back; `['pose','body']` only if torso+legs visible, else `['pose']` | `targets`, `fitTargets`, `pose`, `angles` |
| Hands | new `fit-hands.js`: 21 landmarks → MCP/PIP/DIP + spread → `s.digits[side]`; wrist via `extremityControls` (`controls.js:189`) | `digits[L/R]`, `angles.hand_*` |
| Hair colour | new: sample masked pixels above brow, outside face oval; Gemini only when no face | `look.hairColor` |
| Hair style | stretch: `length/texture` → groom via `applyStyle` | opt-in |

Gaps: `poseControls` (`controls.js:96`) needs a `visibleJoints` filter so hidden legs don't move. Smile-absorbed-into-shape: if mouth blendshapes sum > 0.4, apply expression first and down-weight mouth landmarks in shape fit.

Order: body/pose → face shape → expression → appearance → hands → hair. One `ctx.edit(..., 'commit', {measure, resetFit:true, panel:true})`, preceded by a guard: `diff(base,final) ⊆ plan.allowedPaths(regions)`, else abort with error.

Reference board keeps calling the `autoAlign` wrapper (one code path, no duplicated fit logic). The dropped image is transient — not stored as a reference attachment.

## Tests (synthetic fixtures only — `tests/app/fixtures/match-image.mjs`)
- Invariant: classifier cases front/back/side/face-only/hands-only/full-body/none/ambiguous; merge guard rejects an out-of-region write; face-only leaves `targets/pose/digits` byte-identical.
- Regression: threshold boundaries; blendshape→slider table; hand angles on synthetic fist/open hand; `applyAlign` ≡ old inline commit.
- Companion: exact-route variants (`%2e`, trailing `/`) in `tests/companion/server.test.mjs:184`; `tests/companion/match.test.mjs` (schema reject, error non-passthrough, replay, disabled switch, missing key); hand model in `package.test.mjs`.
- Manual Playwright: dispatch `drop` on `.viewport` with a local (untracked) photo → one toast, one undo entry, one Ctrl+Z restores exactly.

## Slices
1. Viewport drop + auto-scope: compute/apply refactor, drop branch, Face+Pose classifier, `headlessPair`, `visibleJoints`, face shape + body/pose incl. deterministic Back, one edit, toast, classifier + merge tests. **← the visible value**
2. Expression from blendshapes, `computeAppearance` refactor, deterministic hair colour.
3. HandLandmarker package + `fit-hands`, docs/packages.md.
4. Companion `forma-match` (Gemini) for ambiguous view + back-view hair; hair-style mapping stretch.

## Risks / open questions
- Accuracy is a first pass, not a likeness: body fitter assumes full-length calibrated refs; 3/4 faces weak; 2D hand shape unreliable (pose only).
- Privacy: Gemini sends personal photos to Google → off by default, consent text.
- Gemini ~1-3 s/call; cache by image hash per session; Esc cancels.
- Abort the run if `ctx.s` changes mid-fit (undo during fit).
- Rigged characters: `isRigged`/`ctx.fixed` block identity edits → toast "identity locked".
- NixOS dev: model downloads go through Companion `ensureModel` → needs `HUMANOIT_CHARACTER_PYTHON`. Detection is CPU WASM, ~300-800 ms/model at 1280 px.
- Open: also save a confident drop as a reference (by view)? Recommend no for v1. Applying an expression clears `rawExpression` like face-panel presets (`face-panel.js:159`)? Recommend yes.
