# Handoff: humanoit-local-demo — 2026-12-16

## Run this first — the index, one command
```bash
$DEVRC/scripts/cairn-ops/read.sh recall --repo "/home/zach/workspace/humanoit"
```
Pointers to VERIFY, not live readings. Non-blocking.

## Goal
Get azakhary/humanoit (3D character editor) running as a playable local demo on this NixOS workstation: editor on :5848 plus Companion on :5868, character files downloaded and verified, Petite character rendering in Brave.
- **closing-condition:** check — `cd ~/workspace/humanoit && npm run packages:check` prints `Character editor · 112/112 verified`, and http://localhost:5848/editor (with Companion running under the env var in How to verify) renders the Petite character instead of the Companion/tables error screens.

## State now
- Branch/PR: `main` @ `0ec53f4` of upstream clone `https://github.com/azakhary/humanoit.git` at `~/workspace/humanoit`; no PR; 4 files modified, uncommitted (`git diff --stat`: archive.mjs +41, results.mjs +3, managed-python.mjs +18/−5, pack-files.json 21 re-pins).
- DONE (local, uncommitted): `npm ci` (132 pkgs, Node 24.22.3); editor built+serving :5848; Companion serving :5868 under `HUMANOIT_CHARACTER_PYTHON=~/Humanoit/PrivateAssets/Companion/character-python312-venv/bin/python`; ~652 MB of packages downloaded/verified into `~/Humanoit/PrivateAssets/Companion/Packages`.
- Verified: `npm run packages:check` → `Character editor · 112/112 verified · 181.46 MB · required` (Soft Porcelain 3/3, Sora 05 1/1, Shadow Blonde 2/2 also verified; other optionals missing by design). Screenshot `/tmp/opencode/humanoit-editor.png` (2026-12-16 14:13) shows the fully rendered Petite character, T-pose, starter outfit, Body → Params live.
- Deployed: local processes only (editor pid via `ss -ltnp | grep 5848`, Companion :5868); nothing pushed anywhere.

## Open investigations — live diagnosis state
### Python installer failure on NixOS (resolved locally, upstream bug open)
- as-of: 2026-12-16
- **Symptom + exact repro:** Editor Download → `Downloading the Python installer failed. Check your connection and free disk space, then try setup again.` Repro via CLI: `node --input-type=module -e "import {installManagedPython}…"`.
- **Observed (with values):** cause chain in order: (1) `spawn /usr/bin/tar ENOENT` — `/usr/bin` on NixOS contains only `env`+nvidia tools; (2) after PATH-resolving tar: `tar (child): gzip: Cannot exec: No such file or directory` (subprocess PATH was tar's dir only); (3) after adding gzip's dir: `Could not start dynamically linked executable: …/uv` + NixOS stub-ld text (`/lib64/ld-linux-x86-64.so.2 → /nix/store/…-stub-ld-…`). System nix uv runs, but its astral managed CPython 3.12.15 fails identically (`Could not start dynamically linked executable: …/bin/python3.12`).
- **Ruled out:** GitHub unreachable — node fetch + curl of the uv release both 200 via: command. Disk full — `df -h ~` 697G avail via: measurement.
- **Next probe:** none locally; upstream fix would need managed-Python to honour a nix/system interpreter instead of downloading generic-glibc uv+CPython.
- **Sources:** this session (2026-12-16, humanoit clone + Companion log).

### PNG pin mismatch (resolved locally by re-pinning, root encoder diff unexplained)
- as-of: 2026-12-16
- **Symptom + exact repro:** Download → `Generated picker.png failed verification on linux x64. Received 74521 bytes, expected 74024. SHA-256 16766d385312f2ea4ef4955da218130ccab2dfa3036bdd4f3ba75395a89ff8f4.` then `Generated head-textures.json failed verification… Received 4663 bytes, expected 4660`.
- **Observed (with values):** Pillow PNG params identified empirically: level 6, memLevel 9, Z_FILTERED reproduces the received file byte-exactly (also level 5 for head-material). Classic zlib 1.2.13 (built from source, ctypes deflateInit2_) at those params == zlib-ng 1.4 == received (16766d…); pako == node zlib at level 6/memLevel 8. No tested deflater/filter combination (levels 5–9, mem 8/9, strategies, all-fixed filters, Pillow MSAD filters) produces the expected 74024 B / `470dd194…`. `head-textures.json` embeds each PNG's bytes+sha256, so it cascades.
- **Ruled out:** deflater version (classic 1.2.13 vs zlib-ng) — identical output via: measurement. Streaming segmentation (row-wise vs one-shot) — identical via: measurement. GitHub/disk as above via: command/measurement.
- **Next probe:** identify the macOS Pillow/libpng encoder configuration that produced the pins (libpng filter heuristics vs Pillow ZipEncoder), or upstream-accept pixel-verified PNGs.
- **Sources:** this session; captured received PNGs in `/tmp/opencode/humanoit-failed-outputs/` (may not persist).

## Next steps (ranked)
1. DONE 2026-12-16 — disposition of the 4 local patches: operator chose "make our own fork". Committed on branch `local/nixos-demo` (f5c8494), pushed to https://github.com/ZacxDev/humanoit (remote `fork`, branch tracks it). Nothing sent upstream. Work from `local/nixos-demo`, not `main`; pull upstream via `git fetch origin && git rebase origin/main` on that branch. forcing: none
2. humanoit: if Companion is restarted, relaunch it with `HUMANOIT_CHARACTER_PYTHON` set (see How to verify) or the Python setup fails again on NixOS. forcing: none
3. humanoit: optional — chase the true PNG encoder difference so upstream pins verify unmodified on Linux. forcing: none

## Defects (batched)
- `services/managed-python.mjs` hardcodes `/usr/bin/tar` and a `/usr/bin`-only subprocess PATH — breaks on NixOS/minimal images (tar ENOENT mislabeled “Downloading the Python installer failed”).
- Upstream Linux path never exercised end-to-end: generic-glibc uv + astral CPython cannot execute under NixOS stub loader at all.
- `services/pack-files.json` PNG pins are encoder-specific (mac-generated); Linux Pillow builds cannot reproduce them, and `head-textures.json` (embedding PNG hashes) cascades the failure.
- Service-worker pin trap: after re-pinning, a waiting SW + bfcache client kept serving old pins through reloads; closing the tab entirely was required.

## Gotchas / decisions / dead-ends
- Working Python route: venv at `~/Humanoit/PrivateAssets/Companion/character-python312-venv` from nix `/nix/store/p1wbfmn34mww6vad5wghzjbay5msflv1-python3-3.12.16/bin/python3.12` + the repo's pinned wheels (`services/character-tools/linux-x64.txt`, `--require-hashes`), then `patchelf --add-rpath <gcc-16.2.0-lib/lib>` on all venv `.so` files (135) for `libstdc++.so.6`. Companion must be launched with `HUMANOIT_CHARACTER_PYTHON` pointing at that venv's python.
- Dead ends: `steam-run` (marred path handling here); LD_PRELOAD classic zlib into Pillow (output unchanged — matches received, not expected); pako/node one-shot and streaming deflate (identical to zlib-ng here).
- `convert.py` imports `zlib` before PIL, which is load-bearing on NixOS (otherwise `_imaging` cannot find `libz.so.1`).
- Muster preview pane cannot serve this app: allowlist excludes 5848 and Companion only trusts origins on 5848/5850/5872. The demo runs in the operator's Brave at http://localhost:5848/editor.
- Companion approval + Download terms were clicked by the operator in their browser; the agent only re-clicked Download after fixes.

## How to verify
```bash
cd ~/workspace/humanoit
ss -ltnp | grep -E '5848|5868'
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:5848/editor   # 200
curl -s http://127.0.0.1:5868/v1/status -H 'Origin: http://localhost:5848'
npm run packages:check   # expect: Character editor · 112/112 verified
# then open http://localhost:5848/editor in Brave and screenshot — Petite character renders
# restart (two terminals):
npm run dev
HUMANOIT_CHARACTER_PYTHON=~/Humanoit/PrivateAssets/Companion/character-python312-venv/bin/python npm run companion
```
